import { Readability } from '@mozilla/readability';
import JSZip from 'jszip';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import type {
  AssetDownloadResult,
  BrowseResult,
  ClipDetail,
  ClipMetadata,
  DetectedMediaItem,
  PlatformId,
  SavedMediaRecord,
  SearchResultItem,
} from '../types';

const DB_NAME = 'localclip_static_db';
const DB_VERSION = 1;
const STORE_CLIPS = 'clips';
const STORE_MEDIA = 'media';

interface StoredClipRecord {
  folderName: string;
  metadata: ClipMetadata;
  markdown: string;
  assets: Record<string, Blob>;
}

interface StoredMediaEntry {
  record: SavedMediaRecord;
  blob: Blob;
}

let cachedMode: 'server' | 'static' | null = null;
let probePromise: Promise<'server' | 'static'> | null = null;

export async function detectRuntimeMode(): Promise<'server' | 'static'> {
  if (cachedMode) return cachedMode;
  if (import.meta.env.VITE_GITHUB_PAGES === 'true') {
    cachedMode = 'static';
    return cachedMode;
  }
  if (!probePromise) {
    probePromise = (async () => {
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 1800);
        const resp = await fetch('/api/health', {
          method: 'GET',
          signal: controller.signal,
          credentials: 'include',
        });
        window.clearTimeout(timer);
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        if (resp.ok && ct.includes('application/json')) {
          const data = (await resp.json()) as { ok?: boolean };
          if (data?.ok) {
            cachedMode = 'server';
            return 'server';
          }
        }
      } catch {
        // Fallback to static mode
      }
      cachedMode = 'static';
      return 'static';
    })();
  }
  return probePromise;
}

function openStaticDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_CLIPS)) {
        db.createObjectStore(STORE_CLIPS, { keyPath: 'folderName' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'record.id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không thể mở bộ nhớ trình duyệt IndexedDB.'));
  });
}

function slugifyVn(input: string): string {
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

function detectPlatformClient(urlStr: string): PlatformId {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host.includes('pinterest.') || host.includes('pinimg.com') || host === 'pin.it') {
      return 'pinterest';
    }
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com') || host === 't.co' || host.includes('twimg.com')) {
      return 'x';
    }
    if (host.includes('youtube.com') || host === 'youtu.be' || host.includes('ytimg.com')) {
      return 'youtube';
    }
    if (host.includes('tiktok.com') || host.includes('tiktokcdn')) {
      return 'tiktok';
    }
    return 'web';
  } catch {
    return 'web';
  }
}

function extractYouTubeId(urlStr: string): string | null {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
      return u.pathname.replace(/^\/+/, '').split('/')[0] || null;
    }
    if (host.includes('youtube.com')) {
      if (u.pathname.startsWith('/watch')) return u.searchParams.get('v');
      if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || null;
      if (u.pathname.startsWith('/embed/')) return u.pathname.split('/')[2] || null;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeMediaUrlClient(rawUrl: string): { normalizedUrl: string; platform: PlatformId; note?: string } {
  const platform = detectPlatformClient(rawUrl);
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('pinimg.com') && /\/\d+x(\d+)?\//.test(u.pathname)) {
      u.pathname = u.pathname.replace(/\/\d+x(\d+)?\//, '/originals/');
      return { normalizedUrl: u.toString(), platform: 'pinterest', note: 'Ảnh gốc (originals)' };
    }
    if (u.hostname.includes('pbs.twimg.com') && u.pathname.includes('/media/')) {
      u.searchParams.set('name', 'orig');
      return { normalizedUrl: u.toString(), platform: 'x', note: 'Ảnh gốc (name=orig)' };
    }
  } catch {
    // ignore
  }
  return { normalizedUrl: rawUrl, platform };
}

const AD_DOMAIN_PATTERNS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.',
  'adnxs.com',
  'criteo.com',
  'outbrain.com',
  'taboola.com',
  'mgid.com',
  'amazon-adsystem.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'facebook.com/tr',
  'mc.yandex.ru',
  'scorecardresearch.com',
];

function isAdUrlClient(urlStr: string): boolean {
  const lower = urlStr.toLowerCase();
  return AD_DOMAIN_PATTERNS.some((p) => lower.includes(p));
}

function stripAdsClient(doc: Document): number {
  let removed = 0;
  const selectors = [
    'ins.adsbygoogle',
    '[data-ad-slot]',
    '[data-ad-client]',
    '[data-google-query-id]',
    '.adsbygoogle',
    '.ad-banner',
    '.ad-container',
    '.advertisement',
    '.sponsored-post',
    '[aria-label*="advertisement" i]',
    '[aria-label*="quảng cáo" i]',
  ];
  doc.querySelectorAll(selectors.join(', ')).forEach((el) => {
    if (el.querySelector('article, main, h1')) return;
    el.remove();
    removed += 1;
  });

  doc.querySelectorAll('iframe[src], script[src], img[src]').forEach((el) => {
    const src = el.getAttribute('src') || '';
    if (src && isAdUrlClient(src)) {
      el.remove();
      removed += 1;
    }
  });
  return removed;
}

function isChallengeHtmlClient(html: string): boolean {
  const lower = html.toLowerCase();
  return (
    lower.includes('<title>just a moment...</title>') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('cf_chl_opt') ||
    lower.includes('enable javascript and cookies to continue') ||
    lower.includes('<title>wikimedia error</title>')
  );
}

async function fetchTextViaCorsRelay(targetUrl: string): Promise<{ text: string; finalUrl: string }> {
  const relayTasks = [
    (async () => {
      const resp = await fetch(`https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = (await resp.json()) as { contents?: string; status?: { url?: string } };
      if (!json.contents || isChallengeHtmlClient(json.contents)) {
        throw new Error('Blocked or empty response');
      }
      return { text: json.contents, finalUrl: json.status?.url || targetUrl };
    })(),
    (async () => {
      const resp = await fetch(`https://corsproxy.io/?url=${encodeURIComponent(targetUrl)}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      if (!text || text.length < 200 || isChallengeHtmlClient(text)) throw new Error('Blocked');
      return { text, finalUrl: targetUrl };
    })(),
    (async () => {
      const resp = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      if (!text || text.length < 200 || isChallengeHtmlClient(text)) throw new Error('Blocked');
      return { text, finalUrl: targetUrl };
    })(),
    // Slight stagger on r.jina.ai so fast direct HTML relays win first when unblocked
    (async () => {
      await new Promise((r) => window.setTimeout(r, 350));
      const resp = await fetch(`https://r.jina.ai/${targetUrl}`, {
        headers: {
          'X-Return-Format': 'html',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(7500),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      if (!text || text.length < 200) throw new Error('Empty fallback HTML');
      return { text, finalUrl: targetUrl };
    })(),
  ];

  try {
    return await Promise.any(relayTasks);
  } catch {
    throw new Error('Không thể tải trang từ các máy chủ trung gian CORS trong chế độ tĩnh.');
  }
}

function sanitizeClientHtml(container: Element, baseUrl: string): string {
  container
    .querySelectorAll(
      'script, style, noscript, template, iframe, object, embed, [hidden], svg[aria-hidden="true"], form[action^="javascript:"]'
    )
    .forEach((el) => el.remove());

  container.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if ((name === 'href' || name === 'src' || name === 'action') && /^javascript:/i.test(val)) {
        el.removeAttribute(attr.name);
      }
    }
  });

  container.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href');
    if (!href) return;
    try {
      const abs = new URL(href, baseUrl).href;
      if (abs.startsWith('http://') || abs.startsWith('https://')) {
        a.setAttribute('href', abs);
        a.setAttribute('data-clip-link', abs);
      } else {
        a.removeAttribute('href');
      }
    } catch {
      a.removeAttribute('href');
    }
  });

  container.querySelectorAll('img').forEach((img) => {
    const candidate =
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('src');
    if (!candidate) {
      img.remove();
      return;
    }
    try {
      const abs = new URL(candidate, baseUrl).href;
      if (!abs.startsWith('http://') && !abs.startsWith('https://')) {
        img.remove();
        return;
      }
      img.setAttribute('data-original-src', abs);
      img.setAttribute('src', abs);
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.removeAttribute('srcset');
      img.setAttribute('loading', 'lazy');
    } catch {
      img.remove();
    }
  });

  return container.innerHTML;
}

export async function staticSearchWeb(query: string, site = ''): Promise<SearchResultItem[]> {
  const fullQuery = site ? `site:${site} ${query}` : query;
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(fullQuery)}`;
  const { text: html } = await fetchTextViaCorsRelay(searchUrl);
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const results: SearchResultItem[] = [];
  doc.querySelectorAll('.result').forEach((card) => {
    if (card.classList.contains('result--ad')) return;
    const linkEl = card.querySelector('.result__a');
    if (!linkEl) return;

    let href = linkEl.getAttribute('href') || '';
    if (href.startsWith('//')) href = `https:${href}`;
    try {
      const parsed = new URL(href, 'https://html.duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg) href = uddg;
    } catch {
      // ignore
    }
    if (!href.startsWith('http://') && !href.startsWith('https://')) return;
    const title = (linkEl.textContent || '').trim();
    const snippet = (card.querySelector('.result__snippet')?.textContent || '').trim();
    let displayUrl = (card.querySelector('.result__url')?.textContent || '').trim();
    if (!displayUrl) {
      try {
        displayUrl = new URL(href).hostname;
      } catch {
        displayUrl = href;
      }
    }
    if (title) {
      results.push({ title, url: href, displayUrl, snippet });
    }
  });
  return results;
}

export async function staticBrowseUrl(
  queryOrUrl: string,
  adBlockEnabled: boolean,
  hasUserCookie = false
): Promise<BrowseResult> {
  const trimmed = queryOrUrl.trim();
  const normalizedUrl = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const platform = detectPlatformClient(normalizedUrl);
  const ytId = extractYouTubeId(normalizedUrl);

  const directImgExt = normalizedUrl.match(/\.(jpg|jpeg|png|webp|gif|avif)(?:\?.*)?$/i);
  const directVidExt = normalizedUrl.match(/\.(mp4|webm|mov|m4v)(?:\?.*)?$/i);
  if (directImgExt) {
    const fileName = decodeURIComponent(normalizedUrl.split('/').pop()?.split('?')[0] || 'Ảnh trực tiếp');
    const upgradedUrl =
      platform === 'pinterest'
        ? normalizedUrl.replace(/\/(?:75x75_RS|170x|236x|474x|564x|600x|736x|1200x)\//i, '/originals/')
        : normalizedUrl;
    const fmt = directImgExt[1].toLowerCase() === 'jpeg' ? 'jpg' : directImgExt[1].toLowerCase();
    return {
      url: upgradedUrl,
      platform,
      title: fileName,
      byline: '',
      siteName: new URL(upgradedUrl).hostname,
      excerpt: '',
      articleHtml: `<figure><img src="${upgradedUrl}" data-original-src="${upgradedUrl}" alt="${fileName}" referrerpolicy="no-referrer" /></figure>`,
      pageHtml: `<figure><img src="${upgradedUrl}" data-original-src="${upgradedUrl}" alt="${fileName}" referrerpolicy="no-referrer" /></figure>`,
      mediaItems: [
        {
          id: 'static_direct_img',
          platform,
          type: 'image',
          url: upgradedUrl,
          originalUrl: normalizedUrl,
          previewUrl: upgradedUrl,
          title: fileName,
          format: fmt,
          note: 'Ảnh gốc trực tiếp',
        },
      ],
      adsBlockedCount: 0,
      fetchedAt: new Date().toISOString(),
    };
  }
  if (directVidExt) {
    const fileName = decodeURIComponent(normalizedUrl.split('/').pop()?.split('?')[0] || 'Video trực tiếp');
    return {
      url: normalizedUrl,
      platform,
      title: fileName,
      byline: '',
      siteName: new URL(normalizedUrl).hostname,
      excerpt: '',
      articleHtml: `<figure><video controls playsinline preload="metadata" src="${normalizedUrl}" style="width:100%;max-height:520px;border-radius:12px;background:#000"></video></figure>`,
      pageHtml: `<figure><video controls playsinline preload="metadata" src="${normalizedUrl}" style="width:100%;max-height:520px;border-radius:12px;background:#000"></video></figure>`,
      mediaItems: [
        {
          id: 'static_direct_vid',
          platform,
          type: 'video',
          url: normalizedUrl,
          originalUrl: normalizedUrl,
          previewUrl: '',
          title: fileName,
          format: directVidExt[1].toLowerCase(),
          note: 'Video gốc trực tiếp',
        },
      ],
      adsBlockedCount: 0,
      fetchedAt: new Date().toISOString(),
    };
  }

  // Fast path for YouTube Playlist in static GitHub Pages mode
  if (platform === 'youtube') {
    try {
      const parsedYt = new URL(normalizedUrl);
      const listId = parsedYt.pathname.startsWith('/playlist') ? parsedYt.searchParams.get('list') : null;
      if (listId) {
        const rssUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`;
        const { text: xml } = await fetchTextViaCorsRelay(rssUrl);
        const feedTitle =
          xml.match(/<feed[^>]*>[\s\S]*?<title>([^<]+)<\/title>/)?.[1]?.trim() ||
          `Playlist YouTube (${listId})`;
        const entryRegex =
          /<entry>[\s\S]*?<yt:videoId>([^<]+)<\/yt:videoId>[\s\S]*?<title>([^<]+)<\/title>[\s\S]*?<\/entry>/g;
        const mediaItems: DetectedMediaItem[] = [];
        const seen = new Set<string>();
        let m: RegExpExecArray | null;
        while ((m = entryRegex.exec(xml)) !== null) {
          const vid = m[1].trim();
          const vTitle = m[2].trim();
          if (seen.has(vid)) continue;
          seen.add(vid);
          const thumbMax = `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
          const thumbHq = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
          mediaItems.push({
            id: `yt_pl_thumb_${vid}`,
            platform: 'youtube',
            type: 'image',
            url: thumbMax,
            originalUrl: thumbHq,
            previewUrl: thumbHq,
            title: `${vTitle} (Ảnh bìa HD)`,
            format: 'jpg',
          });
        }
        const blocks = mediaItems
          .map(
            (i) =>
              `<figure><img src="${i.previewUrl}" data-original-src="${i.url}" alt="${i.title.replace(/"/g, '&quot;')}" referrerpolicy="no-referrer" /><figcaption>${i.title}</figcaption></figure>`
          )
          .join('\n');
        return {
          url: normalizedUrl,
          platform: 'youtube',
          title: `Playlist YouTube: ${feedTitle}`,
          byline: 'YouTube Playlist',
          siteName: 'YouTube',
          excerpt: `${mediaItems.length} video trong playlist`,
          articleHtml: blocks || '<p>Không đọc được danh sách video từ playlist này ở chế độ tĩnh.</p>',
          pageHtml: blocks || '<p>Không đọc được danh sách video từ playlist này ở chế độ tĩnh.</p>',
          mediaItems,
          isProfileOrCollection: true,
          adsBlockedCount: 0,
          fetchedAt: new Date().toISOString(),
        };
      }
    } catch {
      // fall through
    }
  }

  // Fast path for YouTube in static GitHub Pages mode
  if (ytId) {
    const thumbMax = `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`;
    const thumbHq = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
    let title = `YouTube Video (${ytId})`;
    let byline = 'YouTube';
    try {
      const oe = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (oe.ok) {
        const j = (await oe.json()) as { title?: string; author_name?: string };
        if (j.title) title = j.title;
        if (j.author_name) byline = j.author_name;
      }
    } catch {
      // ignore
    }

    const richHtml = `
      <figure>
        <img src="${thumbMax}" data-original-src="${thumbMax}" alt="${title.replace(/"/g, '&quot;')}" referrerpolicy="no-referrer" />
        <figcaption>${title} — ${byline}</figcaption>
      </figure>
      <p><strong>Liên kết video:</strong> <a href="https://www.youtube.com/watch?v=${ytId}" data-clip-link="https://www.youtube.com/watch?v=${ytId}">https://www.youtube.com/watch?v=${ytId}</a></p>
      <p>Lưu ý ở chế độ GitHub Pages tĩnh: trình duyệt không có máy chủ FFmpeg để ghép luồng YouTube MP4 trực tiếp; bạn vẫn có thể tải ảnh bìa HD, dịch mô tả và lưu bài viết .md.</p>
    `;
    return {
      url: `https://www.youtube.com/watch?v=${ytId}`,
      platform: 'youtube',
      title,
      byline,
      siteName: 'YouTube',
      excerpt: byline,
      articleHtml: richHtml,
      pageHtml: richHtml,
      mediaItems: [
        {
          id: `yt_thumb_${ytId}`,
          platform: 'youtube',
          type: 'image',
          url: thumbMax,
          originalUrl: thumbHq,
          previewUrl: thumbHq,
          title: `${title} (Ảnh bìa HD)`,
          format: 'jpg',
        },
      ],
      adsBlockedCount: 0,
      fetchedAt: new Date().toISOString(),
    };
  }

  // Fast path for TikTok via public CORS-enabled tikwm API
  if (platform === 'tiktok') {
    try {
      const resp = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(normalizedUrl)}`, {
        signal: AbortSignal.timeout(6500),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          code?: number;
          data?: {
            title?: string;
            play?: string;
            hdplay?: string;
            cover?: string;
            author?: { nickname?: string; unique_id?: string };
          };
        };
        if (json.code === 0 && json.data) {
          const d = json.data;
          const videoUrl = d.hdplay || d.play || '';
          const title = d.title || 'TikTok Video';
          const byline = d.author?.nickname || d.author?.unique_id || 'TikTok';
          const richHtml = `
            ${videoUrl ? `<video controls playsinline preload="metadata" poster="${d.cover || ''}" src="${videoUrl}" style="width:100%;max-height:520px;border-radius:12px;background:#000"></video>` : ''}
            <p>${title}</p>
            ${d.cover ? `<img src="${d.cover}" data-original-src="${d.cover}" alt="${title.replace(/"/g, '&quot;')}" referrerpolicy="no-referrer" />` : ''}
          `;
          const mediaItems: DetectedMediaItem[] = [];
          if (videoUrl) {
            mediaItems.push({
              id: `tt_vid_${Date.now()}`,
              platform: 'tiktok',
              type: 'video',
              url: videoUrl,
              originalUrl: videoUrl,
              previewUrl: d.cover || '',
              title: `${title} (Không watermark)`,
              format: 'mp4',
              note: 'Không logo TikTok',
            });
          }
          if (d.cover) {
            mediaItems.push({
              id: `tt_img_${Date.now()}`,
              platform: 'tiktok',
              type: 'image',
              url: d.cover,
              originalUrl: d.cover,
              previewUrl: d.cover,
              title: `${title} (Ảnh bìa)`,
              format: 'jpg',
            });
          }
          return {
            url: normalizedUrl,
            platform: 'tiktok',
            title,
            byline,
            siteName: 'TikTok',
            excerpt: title,
            articleHtml: richHtml,
            pageHtml: richHtml,
            mediaItems,
            adsBlockedCount: 0,
            fetchedAt: new Date().toISOString(),
          };
        }
      }
    } catch {
      // fall through to generic web fetch
    }
  }

  let html = '';
  let finalUrl = normalizedUrl;
  try {
    const fetched = await fetchTextViaCorsRelay(normalizedUrl);
    html = fetched.text;
    finalUrl = fetched.finalUrl || normalizedUrl;
  } catch {
    const cookieLimitationNote = hasUserCookie
      ? '<p><strong>Lưu ý về Cookie:</strong> Bạn đang chạy bản <strong>GitHub Pages tĩnh</strong>. Do quy định bảo mật CORS của trình duyệt, trang tĩnh không thể gửi kèm header Cookie tới máy chủ đích — hãy chạy <code>npm start</code> trên máy tính hoặc dùng bản máy chủ để dùng Cookie.</p>'
      : '';
    const fallbackHtml = `${cookieLimitationNote}<p>Trang web này chặn đọc nội dung qua CORS từ trình duyệt tĩnh. Bạn có thể chuyển sang tab <strong>Web gốc</strong> phía trên hoặc bấm liên kết bên dưới để mở trực tiếp.</p><p><a href="${normalizedUrl}" data-clip-link="${normalizedUrl}">${normalizedUrl}</a></p>`;
    return {
      url: normalizedUrl,
      platform,
      title: new URL(normalizedUrl).hostname,
      byline: '',
      siteName: new URL(normalizedUrl).hostname,
      excerpt: hasUserCookie
        ? 'GitHub Pages tĩnh không thể gửi kèm Cookie — hãy chạy Server Mode (npm start) trên PC.'
        : '',
      articleHtml: fallbackHtml,
      pageHtml: fallbackHtml,
      mediaItems: [],
      adsBlockedCount: 0,
      fetchedAt: new Date().toISOString(),
    };
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');
  // Fix relative URLs using a base tag before Readability
  const baseEl = doc.createElement('base');
  baseEl.href = finalUrl;
  doc.head.prepend(baseEl);

  let adsBlockedCount = 0;
  if (adBlockEnabled) {
    adsBlockedCount += stripAdsClient(doc);
  }

  let pageTitle =
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
    doc.title?.trim() ||
    new URL(finalUrl).hostname;
  let byline = doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() || '';
  let siteName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
    new URL(finalUrl).hostname;
  let excerpt =
    doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
    '';

  const mediaMap = new Map<string, DetectedMediaItem>();
  doc.querySelectorAll('img').forEach((img, idx) => {
    const raw = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('src');
    if (!raw || raw.startsWith('data:')) return;
    try {
      const abs = new URL(raw, finalUrl).href;
      if (isAdUrlClient(abs)) return;
      const norm = normalizeMediaUrlClient(abs);
      if (!mediaMap.has(norm.normalizedUrl)) {
        mediaMap.set(norm.normalizedUrl, {
          id: `static_img_${idx}`,
          platform: norm.platform,
          type: 'image',
          url: norm.normalizedUrl,
          originalUrl: abs,
          previewUrl: abs,
          title: img.getAttribute('alt')?.trim() || `${pageTitle} #${mediaMap.size + 1}`,
          format: 'jpg',
          note: norm.note,
        });
      }
    } catch {
      // ignore
    }
  });

  const cloneForReadability = doc.cloneNode(true) as Document;
  const reader = new Readability(cloneForReadability);
  const parsed = reader.parse();
  if (parsed?.title) pageTitle = parsed.title;
  if (parsed?.byline) byline = parsed.byline;
  if (parsed?.siteName) siteName = parsed.siteName;
  if (parsed?.excerpt) excerpt = parsed.excerpt;

  let articleHtml = '';
  if (parsed?.content) {
    const artDoc = new DOMParser().parseFromString(`<body>${parsed.content}</body>`, 'text/html');
    articleHtml = sanitizeClientHtml(artDoc.body, finalUrl);
  } else if (doc.body) {
    articleHtml = sanitizeClientHtml(doc.body.cloneNode(true) as Element, finalUrl);
  }

  const pageHtml = doc.body ? sanitizeClientHtml(doc.body, finalUrl) : articleHtml;

  return {
    url: finalUrl,
    platform: detectPlatformClient(finalUrl),
    title: pageTitle,
    byline,
    siteName,
    excerpt,
    articleHtml,
    pageHtml,
    mediaItems: Array.from(mediaMap.values()).slice(0, 60),
    adsBlockedCount,
    fetchedAt: new Date().toISOString(),
  };
}

export async function staticSaveArticleClip(input: {
  url: string;
  title: string;
  byline?: string;
  siteName?: string;
  html: string;
  translated: boolean;
  targetLang: string;
}): Promise<{ metadata: ClipMetadata; markdown: string }> {
  const existing = await staticListClips();
  const datePrefix = new Date().toISOString().slice(0, 10);
  const baseSlug = `${datePrefix}_${slugifyVn(input.title)}`;
  const existingSet = new Set(existing.map((c) => c.folderName));
  let folderName = baseSlug;
  let n = 2;
  while (existingSet.has(folderName)) {
    folderName = `${baseSlug}-${n}`;
    n += 1;
  }

  const parsedDoc = new DOMParser().parseFromString(`<body>${input.html}</body>`, 'text/html');
  interface PendingImg {
    token: string;
    originalUrl: string;
    normalizedUrl: string;
    alt: string;
  }
  const pendingImgs: PendingImg[] = [];
  const seen = new Map<string, PendingImg>();

  parsedDoc.querySelectorAll('img').forEach((img) => {
    const raw = img.getAttribute('data-original-src') || img.getAttribute('src') || '';
    if (!raw || (!raw.startsWith('http://') && !raw.startsWith('https://'))) return;
    const { normalizedUrl } = normalizeMediaUrlClient(raw);
    const alt = (img.getAttribute('alt') || 'Hình minh họa').replace(/[\r\n]+/g, ' ').trim();
    let item = seen.get(normalizedUrl);
    if (!item) {
      item = {
        token: `__LOCALCLIP_IMG_${pendingImgs.length + 1}__`,
        originalUrl: raw,
        normalizedUrl,
        alt,
      };
      pendingImgs.push(item);
      seen.set(normalizedUrl, item);
    }
    img.setAttribute('src', item.token);
    img.setAttribute('alt', alt);
  });

  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    emDelimiter: '*',
  });
  turndown.use(gfm);
  turndown.remove(['script', 'style', 'noscript', 'iframe']);

  let markdownBody = turndown.turndown(parsedDoc.body.innerHTML);

  const assetsMap: Record<string, Blob> = {};
  const assetLogs: AssetDownloadResult[] = [];
  const tokenMap = new Map<string, string>();
  let thumbnailFile: string | null = null;

  for (let i = 0; i < pendingImgs.length; i++) {
    const img = pendingImgs[i];
    const padNum = String(i + 1).padStart(2, '0');
    let saved = false;
    let lastErr = 'Chặn CORS khi tải ảnh';

    for (const candidate of [img.normalizedUrl, `https://api.allorigins.win/raw?url=${encodeURIComponent(img.normalizedUrl)}`]) {
      try {
        const resp = await fetch(candidate);
        if (!resp.ok) {
          lastErr = `HTTP ${resp.status}`;
          continue;
        }
        const blob = await resp.blob();
        if (blob.size === 0 || blob.type.includes('text/html')) {
          lastErr = 'Tệp không phải ảnh hợp lệ';
          continue;
        }
        const ext = blob.type.includes('png')
          ? 'png'
          : blob.type.includes('webp')
            ? 'webp'
            : blob.type.includes('gif')
              ? 'gif'
              : 'jpg';
        const filename = `img_${padNum}.${ext}`;
        const relPath = `./assets/${filename}`;
        assetsMap[filename] = blob;
        if (!thumbnailFile) thumbnailFile = filename;
        tokenMap.set(img.token, relPath);
        assetLogs.push({
          index: i + 1,
          originalUrl: img.originalUrl,
          normalizedUrl: img.normalizedUrl,
          alt: img.alt,
          localRelPath: relPath,
          filename,
          status: 'ok',
          sizeBytes: blob.size,
        });
        saved = true;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Lỗi mạng';
      }
    }

    if (!saved) {
      tokenMap.set(img.token, img.normalizedUrl);
      assetLogs.push({
        index: i + 1,
        originalUrl: img.originalUrl,
        normalizedUrl: img.normalizedUrl,
        alt: img.alt,
        localRelPath: null,
        filename: null,
        status: 'failed',
        sizeBytes: 0,
        error: lastErr,
      });
    }
  }

  for (const [token, finalUrl] of tokenMap.entries()) {
    markdownBody = markdownBody.split(token).join(finalUrl);
  }

  const clippedAt = new Date().toISOString();
  const esc = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim()}"`;
  const frontmatter = [
    '---',
    `title: ${esc(input.title)}`,
    `source: ${esc(input.url)}`,
    `site: ${esc(input.siteName || new URL(input.url).hostname)}`,
    `author: ${esc(input.byline || '')}`,
    `clipped_at: ${esc(clippedAt)}`,
    `translated: ${input.translated ? 'true' : 'false'}`,
    `language: ${esc(input.translated ? input.targetLang : 'original')}`,
    `assets_downloaded: ${assetLogs.filter((a) => a.status === 'ok').length}`,
    `assets_failed: ${assetLogs.filter((a) => a.status === 'failed').length}`,
    '---',
    '',
  ].join('\n');

  const markdown = `${frontmatter}\n# ${input.title}\n\n${markdownBody.trim()}\n`;
  const plainExcerpt = markdownBody.replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/[#>*`[\]-]/g, '').trim().slice(0, 180);

  const metadata: ClipMetadata = {
    folderName,
    title: input.title,
    sourceUrl: input.url,
    siteName: input.siteName || new URL(input.url).hostname,
    author: input.byline || '',
    clippedAt,
    translated: input.translated,
    language: input.translated ? input.targetLang : 'original',
    assetsDownloaded: assetLogs.filter((a) => a.status === 'ok').length,
    assetsFailed: assetLogs.filter((a) => a.status === 'failed').length,
    excerpt: plainExcerpt,
    thumbnailFile,
    assetLogs,
  };

  const db = await openStaticDb();
  const tx = db.transaction(STORE_CLIPS, 'readwrite');
  const record: StoredClipRecord = {
    folderName,
    metadata,
    markdown,
    assets: assetsMap,
  };
  await new Promise<void>((resolve, reject) => {
    const req = tx.objectStore(STORE_CLIPS).put(record);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });

  return { metadata, markdown };
}

export async function staticListClips(): Promise<ClipMetadata[]> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_CLIPS, 'readonly');
  const records = await new Promise<StoredClipRecord[]>((resolve, reject) => {
    const req = tx.objectStore(STORE_CLIPS).getAll();
    req.onsuccess = () => resolve((req.result as StoredClipRecord[]) || []);
    req.onerror = () => reject(req.error);
  });
  return records
    .map((r) => {
      const thumbBlob = r.metadata.thumbnailFile ? r.assets?.[r.metadata.thumbnailFile] : undefined;
      return {
        ...r.metadata,
        thumbnailUrl: thumbBlob ? URL.createObjectURL(thumbBlob) : undefined,
      };
    })
    .sort((a, b) => b.clippedAt.localeCompare(a.clippedAt));
}

export async function staticGetClipDetail(folderName: string): Promise<ClipDetail> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_CLIPS, 'readonly');
  const record = await new Promise<StoredClipRecord | undefined>((resolve, reject) => {
    const req = tx.objectStore(STORE_CLIPS).get(folderName);
    req.onsuccess = () => resolve(req.result as StoredClipRecord | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!record) {
    throw new Error('Không tìm thấy bài viết trong bộ nhớ trình duyệt.');
  }
  const files: { name: string; sizeBytes: number }[] = [];
  const assetUrlMap: Record<string, string> = {};
  for (const [name, blob] of Object.entries(record.assets || {})) {
    files.push({ name, sizeBytes: blob.size });
    assetUrlMap[name] = URL.createObjectURL(blob);
  }
  return {
    metadata: record.metadata,
    markdown: record.markdown,
    files,
    assetUrlMap,
  };
}

export async function staticDeleteClip(folderName: string): Promise<void> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_CLIPS, 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = tx.objectStore(STORE_CLIPS).delete(folderName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function staticBuildClipZipBlob(folderName: string): Promise<Blob> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_CLIPS, 'readonly');
  const record = await new Promise<StoredClipRecord | undefined>((resolve, reject) => {
    const req = tx.objectStore(STORE_CLIPS).get(folderName);
    req.onsuccess = () => resolve(req.result as StoredClipRecord | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!record) throw new Error('Không tìm thấy thư mục để xuất ZIP.');

  const zip = new JSZip();
  const root = zip.folder(folderName);
  if (!root) throw new Error('Không thể khởi tạo tệp ZIP.');
  root.file('index.md', record.markdown);
  const assetsFolder = root.folder('assets');
  for (const [name, blob] of Object.entries(record.assets || {})) {
    assetsFolder?.file(name, blob);
  }
  return zip.generateAsync({ type: 'blob' });
}

export async function staticListMedia(): Promise<SavedMediaRecord[]> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_MEDIA, 'readonly');
  const items = await new Promise<StoredMediaEntry[]>((resolve, reject) => {
    const req = tx.objectStore(STORE_MEDIA).getAll();
    req.onsuccess = () => resolve((req.result as StoredMediaEntry[]) || []);
    req.onerror = () => reject(req.error);
  });
  return items
    .map((item) => ({
      ...item.record,
      downloadPath: URL.createObjectURL(item.blob),
    }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function staticSaveMedia(input: {
  url: string;
  platform: string;
  title: string;
}): Promise<SavedMediaRecord> {
  let blob: Blob | null = null;
  for (const candidate of [input.url, `https://api.allorigins.win/raw?url=${encodeURIComponent(input.url)}`]) {
    try {
      const resp = await fetch(candidate, { signal: AbortSignal.timeout(7000) });
      if (!resp.ok) continue;
      const b = await resp.blob();
      if (b.size > 0 && !b.type.includes('text/html')) {
        blob = b;
        break;
      }
    } catch {
      // try next
    }
  }
  if (!blob) {
    throw new Error('Không thể lưu tệp trực tiếp trong chế độ GitHub Pages do nguồn chặn CORS.');
  }

  const ext = blob.type.includes('mp4')
    ? 'mp4'
    : blob.type.includes('png')
      ? 'png'
      : blob.type.includes('webp')
        ? 'webp'
        : 'jpg';
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const filename = `${input.platform}_${slugifyVn(input.title).slice(0, 32)}_${ts}.${ext}`;
  const id = `static_media_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const record: SavedMediaRecord = {
    id,
    platform: input.platform,
    filename,
    sizeBytes: blob.size,
    savedAt: new Date().toISOString(),
    sourceUrl: input.url,
    format: ext,
    downloadPath: URL.createObjectURL(blob),
  };

  const db = await openStaticDb();
  const tx = db.transaction(STORE_MEDIA, 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = tx.objectStore(STORE_MEDIA).put({ record, blob });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  return record;
}

export async function staticDeleteMedia(id: string): Promise<void> {
  const db = await openStaticDb();
  const tx = db.transaction(STORE_MEDIA, 'readwrite');
  await new Promise<void>((resolve, reject) => {
    const req = tx.objectStore(STORE_MEDIA).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
