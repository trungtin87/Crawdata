import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import JSZip from 'jszip';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { normalizePlatformMediaUrl } from './platformMedia.ts';
import {
  MEDIA_DIR,
  WEBCLIPS_DIR,
  resolveSafeSubpath,
  unwrapProxiedImageUrl,
  validateExternalUrl,
} from './security.ts';

export interface AssetDownloadResult {
  index: number;
  originalUrl: string;
  normalizedUrl: string;
  alt: string;
  localRelPath: string | null;
  filename: string | null;
  status: 'ok' | 'failed';
  sizeBytes: number;
  error?: string;
}

export interface ClipMetadata {
  folderName: string;
  title: string;
  sourceUrl: string;
  siteName: string;
  author: string;
  clippedAt: string;
  translated: boolean;
  language: string;
  assetsDownloaded: number;
  assetsFailed: number;
  excerpt: string;
  thumbnailFile: string | null;
  assetLogs: AssetDownloadResult[];
}

export interface SaveClipInput {
  url: string;
  title: string;
  byline?: string;
  siteName?: string;
  html: string;
  translated: boolean;
  targetLang: string;
  cookie?: string;
}

export async function ensureStorageDirs(): Promise<void> {
  await fs.mkdir(WEBCLIPS_DIR, { recursive: true });
  await fs.mkdir(MEDIA_DIR, { recursive: true });
}

export function slugifyVietnamese(input: string): string {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  return normalized || 'bai-viet-da-luu';
}

async function allocateUniqueClipFolder(title: string): Promise<{ folderName: string; folderPath: string; assetsPath: string }> {
  await ensureStorageDirs();
  const datePrefix = new Date().toISOString().slice(0, 10);
  const baseSlug = `${datePrefix}_${slugifyVietnamese(title)}`;

  let candidate = baseSlug;
  let counter = 2;
  while (true) {
    const candidatePath = resolveSafeSubpath(WEBCLIPS_DIR, candidate);
    try {
      await fs.access(candidatePath);
      candidate = `${baseSlug}-${counter}`;
      counter += 1;
    } catch {
      const assetsPath = path.resolve(candidatePath, 'assets');
      await fs.mkdir(assetsPath, { recursive: true });
      return { folderName: candidate, folderPath: candidatePath, assetsPath };
    }
  }
}

function extensionFromContentType(contentType: string | null, urlStr: string): string {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('image/png')) return 'png';
  if (ct.includes('image/webp')) return 'webp';
  if (ct.includes('image/gif')) return 'gif';
  if (ct.includes('image/avif')) return 'avif';
  if (ct.includes('image/svg+xml')) return 'svg';
  if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'jpg';

  try {
    const parsed = new URL(urlStr);
    const fmt = parsed.searchParams.get('format')?.toLowerCase();
    if (fmt && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(fmt)) {
      return fmt === 'jpeg' ? 'jpg' : fmt;
    }
    const ext = parsed.pathname.split('.').pop()?.toLowerCase();
    if (ext && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(ext)) {
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  } catch {
    // ignore
  }
  return 'jpg';
}

function escapeYamlString(val: string): string {
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim()}"`;
}

export async function saveArticleClipFolder(input: SaveClipInput): Promise<{
  metadata: ClipMetadata;
  markdown: string;
}> {
  const { folderName, folderPath, assetsPath } = await allocateUniqueClipFolder(input.title);

  // Parse HTML DOM and normalize image URLs to clean placeholders so Turndown preserves exact mapping
  const dom = new JSDOM(`<!doctype html><html><body>${input.html}</body></html>`, {
    url: input.url,
  });
  const doc = dom.window.document;

  interface PendingImage {
    token: string;
    originalUrl: string;
    normalizedUrl: string;
    alt: string;
  }

  const pendingImages: PendingImage[] = [];
  const urlToToken = new Map<string, PendingImage>();

  doc.querySelectorAll('img').forEach((img) => {
    const rawSrc =
      img.getAttribute('data-original-src') ||
      img.getAttribute('src') ||
      img.getAttribute('data-src') ||
      '';
    if (!rawSrc) return;

    const unwrapped = unwrapProxiedImageUrl(rawSrc, input.url);
    if (!unwrapped.startsWith('http://') && !unwrapped.startsWith('https://')) {
      return;
    }

    const { normalizedUrl } = normalizePlatformMediaUrl(unwrapped);
    const alt = (img.getAttribute('alt') || 'Hình minh họa').replace(/[\r\n]+/g, ' ').trim();

    let item = urlToToken.get(normalizedUrl);
    if (!item) {
      const idx = pendingImages.length + 1;
      const token = `__LOCALCLIP_IMG_${idx}__`;
      item = {
        token,
        originalUrl: unwrapped,
        normalizedUrl,
        alt,
      };
      pendingImages.push(item);
      urlToToken.set(normalizedUrl, item);
    }

    img.setAttribute('src', item.token);
    img.setAttribute('alt', alt);
  });

  // Convert HTML -> Clean Markdown with GFM support
  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
  });
  turndown.use(gfm);
  turndown.remove(['script', 'style', 'noscript', 'iframe']);

  let markdownBody = turndown.turndown(doc.body.innerHTML);

  // Fault-tolerant asset downloading into ./assets/img_XX.<ext>
  const assetLogs: AssetDownloadResult[] = [];
  const tokenReplacement = new Map<string, string>();

  for (let i = 0; i < pendingImages.length; i += 1) {
    const img = pendingImages[i];
    const padNum = String(i + 1).padStart(2, '0');

    const tryUrls = img.normalizedUrl !== img.originalUrl
      ? [img.normalizedUrl, img.originalUrl]
      : [img.normalizedUrl];

    let downloaded = false;
    let lastError = 'Không thể tải ảnh';

    for (const candidateUrl of tryUrls) {
      try {
        const parsed = await validateExternalUrl(candidateUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);

        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
          Referer: input.url,
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        };
        if (input.cookie) {
          headers.Cookie = input.cookie;
        }

        const resp = await fetch(parsed.toString(), {
          headers,
          redirect: 'follow',
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (!resp.ok) {
          lastError = `HTTP ${resp.status}`;
          continue;
        }

        const contentType = resp.headers.get('content-type');
        if (contentType && !contentType.toLowerCase().includes('image') && !contentType.toLowerCase().includes('octet-stream')) {
          lastError = `Loại dữ liệu không phải ảnh (${contentType})`;
          continue;
        }

        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > 20 * 1024 * 1024) {
          lastError = buf.byteLength === 0 ? 'Tệp ảnh rỗng' : 'Ảnh vượt quá giới hạn 20MB';
          continue;
        }

        const ext = extensionFromContentType(contentType, candidateUrl);
        const filename = `img_${padNum}.${ext}`;
        const destFile = resolveSafeSubpath(assetsPath, filename);
        await fs.writeFile(destFile, buf);

        const localRelPath = `./assets/${filename}`;
        tokenReplacement.set(img.token, localRelPath);
        assetLogs.push({
          index: i + 1,
          originalUrl: img.originalUrl,
          normalizedUrl: candidateUrl,
          alt: img.alt,
          localRelPath,
          filename,
          status: 'ok',
          sizeBytes: buf.byteLength,
        });
        downloaded = true;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Lỗi mạng khi tải ảnh';
      }
    }

    if (!downloaded) {
      // Fault tolerance: preserve remote URL so index.md stays valid and record failure
      tokenReplacement.set(img.token, img.originalUrl);
      assetLogs.push({
        index: i + 1,
        originalUrl: img.originalUrl,
        normalizedUrl: img.normalizedUrl,
        alt: img.alt,
        localRelPath: null,
        filename: null,
        status: 'failed',
        sizeBytes: 0,
        error: lastError,
      });
    }
  }

  // Replace placeholder tokens in Markdown body with ./assets/img_XX.ext
  for (const [token, finalPath] of tokenReplacement.entries()) {
    markdownBody = markdownBody.split(token).join(finalPath);
  }

  const assetsDownloaded = assetLogs.filter((a) => a.status === 'ok').length;
  const assetsFailed = assetLogs.filter((a) => a.status === 'failed').length;
  const clippedAt = new Date().toISOString();
  const firstOk = assetLogs.find((a) => a.status === 'ok' && a.filename);

  const frontmatterLines = [
    '---',
    `title: ${escapeYamlString(input.title)}`,
    `source_url: ${escapeYamlString(input.url)}`,
    `site_name: ${escapeYamlString(input.siteName || new URL(input.url).hostname)}`,
    `author: ${escapeYamlString(input.byline || '')}`,
    `clipped_at: ${escapeYamlString(clippedAt)}`,
    `translated: ${input.translated ? 'true' : 'false'}`,
    `language: ${escapeYamlString(input.translated ? input.targetLang : 'original')}`,
    `assets_downloaded: ${assetsDownloaded}`,
    `assets_failed: ${assetsFailed}`,
    '---',
    '',
  ];

  const fullMarkdown = `${frontmatterLines.join('\n')}# ${input.title}\n\n${markdownBody.trim()}\n`;

  const plainExcerpt = markdownBody
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);

  const metadata: ClipMetadata = {
    folderName,
    title: input.title,
    sourceUrl: input.url,
    siteName: input.siteName || new URL(input.url).hostname,
    author: input.byline || '',
    clippedAt,
    translated: input.translated,
    language: input.translated ? input.targetLang : 'original',
    assetsDownloaded,
    assetsFailed,
    excerpt: plainExcerpt,
    thumbnailFile: firstOk?.filename || null,
    assetLogs,
  };

  await fs.writeFile(resolveSafeSubpath(folderPath, 'index.md'), fullMarkdown, 'utf8');
  await fs.writeFile(resolveSafeSubpath(folderPath, 'clip_meta.json'), JSON.stringify(metadata, null, 2), 'utf8');

  return { metadata, markdown: fullMarkdown };
}

export async function listSavedClips(): Promise<ClipMetadata[]> {
  await ensureStorageDirs();
  const entries = await fs.readdir(WEBCLIPS_DIR, { withFileTypes: true });
  const results: ClipMetadata[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const folderPath = resolveSafeSubpath(WEBCLIPS_DIR, entry.name);
      const metaRaw = await fs.readFile(resolveSafeSubpath(folderPath, 'clip_meta.json'), 'utf8');
      results.push(JSON.parse(metaRaw) as ClipMetadata);
    } catch {
      // Skip incomplete directories
    }
  }

  return results.sort((a, b) => (b.clippedAt > a.clippedAt ? 1 : -1));
}

export async function getSavedClipDetail(folderName: string): Promise<{
  metadata: ClipMetadata;
  markdown: string;
  files: { name: string; sizeBytes: number }[];
}> {
  const folderPath = resolveSafeSubpath(WEBCLIPS_DIR, folderName);
  const metaRaw = await fs.readFile(resolveSafeSubpath(folderPath, 'clip_meta.json'), 'utf8');
  const markdown = await fs.readFile(resolveSafeSubpath(folderPath, 'index.md'), 'utf8');
  const assetsPath = path.resolve(folderPath, 'assets');

  const files: { name: string; sizeBytes: number }[] = [];
  try {
    const assetEntries = await fs.readdir(assetsPath, { withFileTypes: true });
    for (const f of assetEntries) {
      if (f.isFile()) {
        const st = await fs.stat(resolveSafeSubpath(assetsPath, f.name));
        files.push({ name: f.name, sizeBytes: st.size });
      }
    }
  } catch {
    // no assets folder
  }

  return {
    metadata: JSON.parse(metaRaw) as ClipMetadata,
    markdown,
    files,
  };
}

export async function buildClipZipBuffer(folderName: string): Promise<Buffer> {
  const folderPath = resolveSafeSubpath(WEBCLIPS_DIR, folderName);
  const zip = new JSZip();
  const rootFolder = zip.folder(folderName);
  if (!rootFolder) {
    throw new Error('Không thể khởi tạo tệp ZIP.');
  }

  const indexContent = await fs.readFile(resolveSafeSubpath(folderPath, 'index.md'));
  rootFolder.file('index.md', indexContent);

  const assetsPath = path.resolve(folderPath, 'assets');
  const assetsFolder = rootFolder.folder('assets');
  try {
    const assetFiles = await fs.readdir(assetsPath, { withFileTypes: true });
    for (const f of assetFiles) {
      if (f.isFile() && assetsFolder) {
        const buf = await fs.readFile(resolveSafeSubpath(assetsPath, f.name));
        assetsFolder.file(f.name, buf);
      }
    }
  } catch {
    // assets directory optional
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function deleteSavedClip(folderName: string): Promise<void> {
  const folderPath = resolveSafeSubpath(WEBCLIPS_DIR, folderName);
  await fs.rm(folderPath, { recursive: true, force: true });
}

export interface SavedMediaRecord {
  id: string;
  platform: string;
  filename: string;
  sizeBytes: number;
  savedAt: string;
  sourceUrl: string;
  format: string;
  downloadPath: string;
}

function detectMediaExtFromBuffer(buf: Buffer, contentType: string, urlStr: string): string {
  if (buf.length >= 12) {
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    // GIF: GIF8
    if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'gif';
    // WEBP: RIFF....WEBP
    if (
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'webp';
    }
    // MP4 / MOV: ....ftyp
    if (buf.subarray(4, 8).toString('ascii') === 'ftyp') return 'mp4';
    // WebM / Matroska: 1A 45 DF A3
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  }

  const ct = contentType.toLowerCase();
  if (ct.includes('video/mp4')) return 'mp4';
  if (ct.includes('video/webm')) return 'webm';
  if (ct.includes('video/quicktime')) return 'mov';
  return extensionFromContentType(ct, urlStr);
}

async function allocateUniqueMediaFilename(
  platformDir: string,
  platform: string,
  title: string,
  ext: string
): Promise<string> {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const timePart = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  const safeTitle = slugifyVietnamese(title).slice(0, 36);
  const baseName = `${platform}_${safeTitle}_${datePart}_${timePart}_${rand}`;

  let candidate = `${baseName}.${ext}`;
  let counter = 2;
  while (true) {
    const dest = resolveSafeSubpath(platformDir, candidate);
    try {
      await fs.access(dest);
      candidate = `${baseName}-${counter}.${ext}`;
      counter += 1;
    } catch {
      return candidate;
    }
  }
}

export async function saveMediaToVault(params: {
  url: string;
  platform: string;
  title: string;
  referer?: string;
  cookie?: string;
}): Promise<SavedMediaRecord> {
  await ensureStorageDirs();
  const safePlatform = slugifyVietnamese(params.platform || 'web');
  const platformDir = resolveSafeSubpath(MEDIA_DIR, safePlatform);
  await fs.mkdir(platformDir, { recursive: true });

  const parsed = await validateExternalUrl(params.url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);

  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  };
  if (params.referer) headers.Referer = params.referer;
  if (params.cookie) headers.Cookie = params.cookie;

  const resp = await fetch(parsed.toString(), {
    headers,
    redirect: 'follow',
    signal: controller.signal,
  });
  clearTimeout(timer);

  if (!resp.ok) {
    throw new Error(`Không thể tải media từ nguồn (HTTP ${resp.status}).`);
  }

  const ct = (resp.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml')) {
    throw new Error('Nguồn media trả về trang HTML thay vì tệp ảnh/video (có thể cần Cookie phiên hoặc link đã hết hạn).');
  }

  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > 80 * 1024 * 1024) {
    throw new Error('Dung lượng media rỗng hoặc vượt quá giới hạn 80MB.');
  }

  // Guard against HTML payloads served without text/html header
  const headText = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<!doctype html') || headText.startsWith('<html')) {
    throw new Error('Dữ liệu nhận được là trang web HTML, không phải tệp media.');
  }

  const ext = detectMediaExtFromBuffer(buf, ct, params.url);
  const filename = await allocateUniqueMediaFilename(platformDir, safePlatform, params.title, ext);
  const dest = resolveSafeSubpath(platformDir, filename);
  await fs.writeFile(dest, buf);

  const record: SavedMediaRecord = {
    id: `${safePlatform}/${filename}`,
    platform: safePlatform,
    filename,
    sizeBytes: buf.byteLength,
    savedAt: new Date().toISOString(),
    sourceUrl: params.url,
    format: ext,
    downloadPath: `/api/media/file/${encodeURIComponent(safePlatform)}/${encodeURIComponent(filename)}`,
  };

  const indexFile = resolveSafeSubpath(MEDIA_DIR, 'media_index.json');
  let list: SavedMediaRecord[] = [];
  try {
    list = JSON.parse(await fs.readFile(indexFile, 'utf8')) as SavedMediaRecord[];
  } catch {
    list = [];
  }
  list.unshift(record);
  await fs.writeFile(indexFile, JSON.stringify(list, null, 2), 'utf8');

  return record;
}

export async function listSavedMedia(): Promise<SavedMediaRecord[]> {
  await ensureStorageDirs();
  const indexFile = resolveSafeSubpath(MEDIA_DIR, 'media_index.json');
  try {
    const raw = await fs.readFile(indexFile, 'utf8');
    return JSON.parse(raw) as SavedMediaRecord[];
  } catch {
    return [];
  }
}

export async function deleteSavedMedia(platform: string, filename: string): Promise<void> {
  const safePlatform = slugifyVietnamese(platform);
  const platformDir = resolveSafeSubpath(MEDIA_DIR, safePlatform);
  const filePath = resolveSafeSubpath(platformDir, filename);
  await fs.rm(filePath, { force: true });

  const indexFile = resolveSafeSubpath(MEDIA_DIR, 'media_index.json');
  try {
    const list = JSON.parse(await fs.readFile(indexFile, 'utf8')) as SavedMediaRecord[];
    const next = list.filter((item) => !(item.platform === safePlatform && item.filename === filename));
    await fs.writeFile(indexFile, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // ignore
  }
}
