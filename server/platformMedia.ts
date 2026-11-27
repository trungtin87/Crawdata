import { isAdUrl } from './adBlocker.ts';

export type PlatformId = 'pinterest' | 'x' | 'youtube' | 'tiktok' | 'web';

export interface DetectedMediaItem {
  id: string;
  platform: PlatformId;
  type: 'image' | 'video' | 'stream';
  url: string;
  originalUrl: string;
  previewUrl: string;
  title: string;
  format: string;
  note?: string;
}

export function detectPlatform(urlStr: string): PlatformId {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    if (host.includes('pinterest.') || host === 'pin.it' || host.includes('pinimg.com')) return 'pinterest';
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com') || host.includes('twimg.com')) return 'x';
    if (host.includes('youtube.com') || host === 'youtu.be' || host.includes('youtube-nocookie.com')) return 'youtube';
    if (host.includes('tiktok.com')) return 'tiktok';
    return 'web';
  } catch {
    return 'web';
  }
}

export function normalizePlatformMediaUrl(rawUrl: string): {
  normalizedUrl: string;
  note?: string;
  platform: PlatformId;
} {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();

    // Pinterest: upgrade thumbnails (/236x/, /474x/, /564x/, /736x/, /1200x/) to /originals/
    if (host.includes('pinimg.com')) {
      const upgraded = rawUrl.replace(
        /\/(?:75x75_RS|170x|236x|474x|564x|600x|736x|1200x)\//i,
        '/originals/'
      );
      return {
        normalizedUrl: upgraded,
        note: upgraded !== rawUrl ? 'Đã chuẩn hóa sang ảnh gốc /originals/' : undefined,
        platform: 'pinterest',
      };
    }

    // X / Twitter: upgrade pbs.twimg.com/media/... to name=orig
    if (host.includes('pbs.twimg.com') && parsed.pathname.includes('/media/')) {
      const prevName = parsed.searchParams.get('name');
      parsed.searchParams.set('name', 'orig');
      if (!parsed.searchParams.has('format')) {
        const extMatch = parsed.pathname.match(/\.(jpg|jpeg|png|webp)$/i);
        if (extMatch) {
          parsed.searchParams.set('format', extMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : extMatch[1].toLowerCase());
        }
      }
      const nextUrl = parsed.toString();
      return {
        normalizedUrl: nextUrl,
        note: prevName !== 'orig' ? 'Đã nâng cấp tham số X sang name=orig' : undefined,
        platform: 'x',
      };
    }

    return {
      normalizedUrl: rawUrl,
      platform: detectPlatform(rawUrl),
    };
  } catch {
    return { normalizedUrl: rawUrl, platform: 'web' };
  }
}

export function extractYouTubeVideoId(urlStr: string): string | null {
  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      return parsed.pathname.slice(1).split('/')[0] || null;
    }
    if (host.includes('youtube.com')) {
      if (parsed.searchParams.has('v')) {
        return parsed.searchParams.get('v');
      }
      const match = parsed.pathname.match(/\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
      if (match) return match[1];
    }
    return null;
  } catch {
    return null;
  }
}

function guessFormat(urlStr: string, fallback = 'jpg'): string {
  try {
    const parsed = new URL(urlStr);
    const fmt = parsed.searchParams.get('format');
    if (fmt) return fmt.toLowerCase();
    const ext = parsed.pathname.split('.').pop()?.toLowerCase();
    if (ext && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'mp4', 'm3u8', 'webm', 'avif'].includes(ext)) {
      return ext === 'jpeg' ? 'jpg' : ext;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function isLikelyTrackerOrIcon(urlStr: string, widthAttr?: string | null, heightAttr?: string | null): boolean {
  const lower = urlStr.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:')) return true;
  if (
    lower.includes('pixel') ||
    lower.includes('analytics') ||
    lower.includes('doubleclick') ||
    lower.includes('favicon') ||
    lower.includes('/1x1') ||
    lower.endsWith('.svg') ||
    lower.endsWith('.ico')
  ) {
    return true;
  }
  const w = widthAttr ? parseInt(widthAttr, 10) : NaN;
  const h = heightAttr ? parseInt(heightAttr, 10) : NaN;
  if ((!Number.isNaN(w) && w > 0 && w <= 24) || (!Number.isNaN(h) && h > 0 && h <= 24)) {
    return true;
  }
  return false;
}

export function scanDocumentMedia(
  doc: globalThis.Document,
  pageUrl: string,
  rawHtml: string,
  pageTitle: string
): DetectedMediaItem[] {
  const pagePlatform = detectPlatform(pageUrl);
  const seen = new Set<string>();
  const items: DetectedMediaItem[] = [];

  const pushItem = (
    rawMediaUrl: string,
    type: 'image' | 'video' | 'stream',
    title: string,
    extraNote?: string
  ) => {
    let absUrl: string;
    try {
      absUrl = new URL(rawMediaUrl, pageUrl).href;
    } catch {
      return;
    }
    if (!absUrl.startsWith('http://') && !absUrl.startsWith('https://')) return;
    if (isAdUrl(absUrl)) return;
    if (type === 'image' && isLikelyTrackerOrIcon(absUrl)) return;

    const { normalizedUrl, note, platform } = normalizePlatformMediaUrl(absUrl);
    const key = normalizedUrl;
    if (seen.has(key)) return;
    seen.add(key);

    const effectivePlatform = platform !== 'web' ? platform : pagePlatform;
    const fmt = guessFormat(normalizedUrl, type === 'stream' ? 'm3u8' : type === 'video' ? 'mp4' : 'jpg');

    items.push({
      id: `media_${items.length + 1}`,
      platform: effectivePlatform,
      type,
      url: normalizedUrl,
      originalUrl: absUrl,
      previewUrl: type === 'image' ? `/api/image-proxy?url=${encodeURIComponent(absUrl)}&referer=${encodeURIComponent(pageUrl)}` : '',
      title: title || `${effectivePlatform.toUpperCase()} ${type}`,
      format: fmt,
      note: extraNote || note,
    });
  };

  // 1. OpenGraph & Twitter meta tags
  const metaSelectors = [
    'meta[property="og:image"]',
    'meta[property="og:image:secure_url"]',
    'meta[name="twitter:image"]',
    'meta[name="twitter:image:src"]',
  ];
  for (const sel of metaSelectors) {
    doc.querySelectorAll(sel).forEach((el) => {
      const content = el.getAttribute('content');
      if (content) pushItem(content, 'image', pageTitle || 'Ảnh bìa trang');
    });
  }

  const videoMetaSelectors = [
    'meta[property="og:video"]',
    'meta[property="og:video:url"]',
    'meta[property="og:video:secure_url"]',
  ];
  for (const sel of videoMetaSelectors) {
    doc.querySelectorAll(sel).forEach((el) => {
      const content = el.getAttribute('content');
      if (content) {
        const isStream = content.includes('.m3u8');
        pushItem(content, isStream ? 'stream' : 'video', pageTitle || 'Video từ trang');
      }
    });
  }

  // 2. <img>, <picture><source>, <video>
  doc.querySelectorAll('img').forEach((img, idx) => {
    const w = img.getAttribute('width');
    const h = img.getAttribute('height');
    const candidate =
      img.getAttribute('data-src') ||
      img.getAttribute('data-original') ||
      img.getAttribute('src');
    if (candidate && !isLikelyTrackerOrIcon(candidate, w, h)) {
      const alt = img.getAttribute('alt')?.trim();
      pushItem(candidate, 'image', alt || `Ảnh #${idx + 1}`);
    }
    const srcset = img.getAttribute('srcset');
    if (srcset) {
      const parts = srcset.split(',').map((s) => s.trim().split(/\s+/)[0]).filter(Boolean);
      const last = parts[parts.length - 1];
      if (last && !isLikelyTrackerOrIcon(last, w, h)) {
        pushItem(last, 'image', img.getAttribute('alt')?.trim() || `Ảnh độ phân giải cao #${idx + 1}`);
      }
    }
  });

  doc.querySelectorAll('video, video source').forEach((el, idx) => {
    const src = el.getAttribute('src');
    if (src) {
      const isStream = src.includes('.m3u8');
      pushItem(src, isStream ? 'stream' : 'video', `Video nhúng #${idx + 1}`);
    }
  });

  // 3. Scan raw HTML / inline JSON for .m3u8, .mp4, pinimg, twimg, tiktok video URLs
  const m3u8Matches = rawHtml.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/gi) || [];
  for (const m of m3u8Matches.slice(0, 10)) {
    const clean = m.replace(/\\u002F/g, '/').replace(/\\/g, '');
    pushItem(clean, 'stream', 'Luồng video HLS (.m3u8)', 'Hỗ trợ tải ghép qua yt-dlp + FFmpeg');
  }

  const mp4Matches = rawHtml.match(/https?:\/\/[^\s"'<>\\]+\.mp4(?:\?[^\s"'<>\\]*)?/gi) || [];
  for (const m of mp4Matches.slice(0, 10)) {
    const clean = m.replace(/\\u002F/g, '/').replace(/\\/g, '');
    pushItem(clean, 'video', 'Tệp video MP4');
  }

  if (pagePlatform === 'pinterest') {
    const pinImgMatches = rawHtml.match(/https:\/\/i\.pinimg\.com\/[^\s"'<>\\]+\.(?:jpg|jpeg|png|webp)/gi) || [];
    for (const m of pinImgMatches.slice(0, 20)) {
      pushItem(m, 'image', pageTitle || 'Ảnh Pinterest');
    }
  }

  if (pagePlatform === 'x') {
    const xMediaMatches = rawHtml.match(/https:\/\/pbs\.twimg\.com\/media\/[^\s"'<>\\]+/gi) || [];
    for (const m of xMediaMatches.slice(0, 15)) {
      pushItem(m, 'image', pageTitle || 'Ảnh bài đăng X');
    }
  }

  if (pagePlatform === 'youtube') {
    const vid = extractYouTubeVideoId(pageUrl);
    if (vid) {
      const thumbMax = `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
      pushItem(thumbMax, 'image', `${pageTitle || 'YouTube'} (Ảnh bìa HD)`);
      items.unshift({
        id: 'yt_stream_main',
        platform: 'youtube',
        type: 'stream',
        url: `https://www.youtube.com/watch?v=${vid}`,
        originalUrl: pageUrl,
        previewUrl: `/api/image-proxy?url=${encodeURIComponent(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`)}`,
        title: pageTitle || `YouTube Video (${vid})`,
        format: 'mp4',
        note: 'Tải tách hình/tiếng & ghép .mp4 bằng yt-dlp + FFmpeg',
      });
    }
  }

  return items;
}
