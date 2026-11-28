import { JSDOM } from 'jsdom';
import {
  type DetectedMediaItem,
  type PlatformId,
  detectPlatform,
  extractYouTubeVideoId,
  normalizePlatformMediaUrl,
} from './platformMedia.ts';
import { validateExternalUrl } from './security.ts';
import { detectChannelTarget, resolvePlatformChannelContent } from './channelResolvers.ts';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const SHORTENER_HOSTS = new Set([
  't.co',
  'pin.it',
  'vt.tiktok.com',
  'vm.tiktok.com',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  'ow.ly',
  'rb.gy',
  'is.gd',
  'cutt.ly',
  'shorturl.at',
  'youtu.be',
  'fb.watch',
  'l.facebook.com',
  'lm.facebook.com',
  'l.instagram.com',
]);

export interface ResolvedUrlResult {
  finalUrl: string;
  html: string;
  contentType: string;
  status: number;
  redirectChain: string[];
  cookies?: string;
}

function mergeCookies(base: string, additions: string[]): string {
  const map = new Map<string, string>();
  for (const part of base.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
  }
  for (const raw of additions) {
    const pair = raw.split(';')[0]?.trim() || '';
    const eq = pair.indexOf('=');
    if (eq > 0) {
      map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function extractHtmlRedirectTarget(html: string, currentUrl: string): string | null {
  try {
    // 1. <meta http-equiv="refresh" content="0;url=https://...">
    const metaMatch = html.match(
      /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url\s*=\s*([^"'\s>]+)/i
    ) || html.match(
      /<meta[^>]+content=["'][^"']*url\s*=\s*([^"'\s>]+)[^>]+http-equiv=["']?refresh["']?/i
    );
    if (metaMatch?.[1]) {
      const candidate = metaMatch[1].replace(/&amp;/g, '&').trim();
      return new URL(candidate, currentUrl).href;
    }

    // 2. t.co / shortener JS redirect: location.replace("https:\/\/...") or window.location = "..."
    const jsReplace = html.match(/location\.replace\(\s*["']([^"']+)["']\s*\)/i);
    if (jsReplace?.[1]) {
      const unescaped = jsReplace[1].replace(/\\\//g, '/');
      return new URL(unescaped, currentUrl).href;
    }
    const jsHref = html.match(/(?:window\.)?location(?:\.href)?\s*=\s*["'](https?:[^"']+)["']/i);
    if (jsHref?.[1]) {
      const unescaped = jsHref[1].replace(/\\\//g, '/');
      return new URL(unescaped, currentUrl).href;
    }

    // 3. Canonical link on pure shortener domains (e.g. api.pinterest.com/url_shortener)
    const host = new URL(currentUrl).hostname.toLowerCase();
    if (SHORTENER_HOSTS.has(host) || host.includes('url_shortener')) {
      const canon = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
      if (canon?.[1] && canon[1] !== currentUrl) {
        return new URL(canon[1], currentUrl).href;
      }
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

function isBotChallengeOrBlocked(status: number, html: string): boolean {
  const lower = html.toLowerCase();
  if (
    lower.includes('<title>just a moment...</title>') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('cf_chl_opt') ||
    lower.includes('attention required! | cloudflare') ||
    lower.includes('enable javascript and cookies to continue') ||
    lower.includes('<title>wikimedia error</title>') ||
    lower.includes('pardon our interruption') ||
    lower.includes('please verify you are a human')
  ) {
    return true;
  }
  if ((status === 403 || status === 429 || status === 503) && html.length < 25000) {
    return true;
  }
  return false;
}

async function fetchRenderedHtmlFallback(targetUrl: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 16000);
    const resp = await fetch(`https://r.jina.ai/${targetUrl}`, {
      headers: {
        'X-Return-Format': 'html',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'User-Agent': MOBILE_UA,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const text = await resp.text();
    if (text && text.includes('<') && text.length > 250) {
      return text;
    }
    return null;
  } catch {
    return null;
  }
}

export function canSkipHtmlPrefetch(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    if (SHORTENER_HOSTS.has(host)) return false;
    const platform = detectPlatform(targetUrl);
    if (platform === 'x') {
      return /\/status\/\d+/.test(parsed.pathname) || detectChannelTarget(targetUrl, 'x') !== null;
    }
    if (platform === 'tiktok') {
      return (
        /\/(video|photo)\/\d+/.test(parsed.pathname) ||
        detectChannelTarget(targetUrl, 'tiktok') !== null
      );
    }
    if (platform === 'youtube') {
      return (
        extractYouTubeVideoId(targetUrl) !== null ||
        detectChannelTarget(targetUrl, 'youtube') !== null
      );
    }
    return false;
  } catch {
    return false;
  }
}

export async function resolveShortUrlChain(
  startUrl: string,
  cookie?: string
): Promise<ResolvedUrlResult> {
  let currentUrl = startUrl;
  const redirectChain: string[] = [];
  let collectedCookie = cookie ? cookie.replace(/[\r\n\0]+/g, ' ').trim() : '';

  for (let hop = 0; hop < 8; hop += 1) {
    const parsed = await validateExternalUrl(currentUrl);
    redirectChain.push(parsed.toString());

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      'Upgrade-Insecure-Requests': '1',
      'Sec-Fetch-Dest': 'document',
      'Sec-Fetch-Mode': 'navigate',
      'Sec-Fetch-Site': 'none',
    };
    if (collectedCookie) {
      headers.Cookie = collectedCookie;
    }

    const resp = await fetch(parsed.toString(), {
      headers,
      redirect: 'manual',
      signal: controller.signal,
    });
    clearTimeout(timer);

    // Carry forward set-cookie across shortener hops in memory only
    const setCookies = resp.headers.getSetCookie?.() || [];
    if (setCookies.length > 0) {
      collectedCookie = mergeCookies(collectedCookie, setCookies);
    }

    // Handle HTTP 3xx redirects explicitly so every hop passes SSRF validation
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers.get('location');
      if (!loc) {
        break;
      }
      let nextUrl = new URL(loc, parsed.toString()).href;
      try {
        const nextParsed = new URL(nextUrl);
        if (nextParsed.hostname.includes('pinterest.')) {
          if (nextParsed.pathname.startsWith('/login') && nextParsed.searchParams.get('next')) {
            const rawNext = nextParsed.searchParams.get('next') || '/';
            const cleanTarget = new URL(rawNext, 'https://www.pinterest.com');
            cleanTarget.searchParams.delete('invite_code');
            cleanTarget.searchParams.delete('sender');
            const candidate = cleanTarget.toString();
            if (!redirectChain.includes(candidate)) {
              nextUrl = candidate;
            }
          } else if (nextParsed.searchParams.has('invite_code') || nextParsed.searchParams.has('sender')) {
            nextParsed.searchParams.delete('invite_code');
            nextParsed.searchParams.delete('sender');
            nextUrl = nextParsed.toString();
          }
        }
      } catch {
        // keep nextUrl
      }
      currentUrl = nextUrl;
      continue;
    }

    const contentType = resp.headers.get('content-type') || '';
    let html =
      contentType.includes('text/html') || contentType.includes('application/xhtml') || !contentType
        ? await resp.text()
        : '';

    // Check HTML-level redirects (t.co, pin.it interstitials, meta refresh)
    if (html) {
      const htmlTarget = extractHtmlRedirectTarget(html, parsed.toString());
      if (htmlTarget && htmlTarget !== parsed.toString() && !redirectChain.includes(htmlTarget)) {
        currentUrl = htmlTarget;
        continue;
      }
    }

    // Fallback to rendered HTML mirror when target returns Cloudflare / WAF / Wikimedia challenge
    let finalStatus = resp.status;
    const platform = detectPlatform(parsed.toString());
    if (
      (platform === 'web' || platform === 'pinterest') &&
      isBotChallengeOrBlocked(resp.status, html)
    ) {
      const fallbackHtml = await fetchRenderedHtmlFallback(parsed.toString());
      if (fallbackHtml) {
        html = fallbackHtml;
        finalStatus = 200;
      }
    }

    return {
      finalUrl: parsed.toString(),
      html,
      contentType,
      status: finalStatus,
      redirectChain,
      cookies: collectedCookie || undefined,
    };
  }

  return {
    finalUrl: currentUrl,
    html: '',
    contentType: 'text/html',
    status: 200,
    redirectChain,
    cookies: collectedCookie || undefined,
  };
}

export interface PlatformRichOverride {
  title?: string;
  byline?: string;
  siteName?: string;
  excerpt?: string;
  richArticleHtml?: string;
  richMediaItems: DetectedMediaItem[];
  isProfileOrCollection?: boolean;
}

function escapeHtmlAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function resolvePlatformRichContent(
  finalUrl: string,
  rawHtml: string,
  platform: PlatformId,
  cookie?: string,
  hasUserCookie = false
): Promise<PlatformRichOverride> {
  const channelOverride = await resolvePlatformChannelContent(
    finalUrl,
    rawHtml,
    platform,
    cookie,
    hasUserCookie
  );
  if (channelOverride) {
    return channelOverride;
  }

  const richMediaItems: DetectedMediaItem[] = [];

  // 1. X (Twitter) via public FxTwitter API
  if (platform === 'x') {
    const statusMatch = finalUrl.match(/\/(?:([a-zA-Z0-9_]+)\/)?status\/(\d+)/);
    if (statusMatch) {
      const user = statusMatch[1] || 'i';
      const tweetId = statusMatch[2];
      try {
        const resp = await fetch(`https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${tweetId}`, {
          headers: { 'User-Agent': 'LocalClipBrowser/1.0' },
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            code?: number;
            tweet?: {
              text?: string;
              author?: { name?: string; screen_name?: string };
              media?: {
                photos?: Array<{ url?: string; width?: number; height?: number }>;
                videos?: Array<{ url?: string; thumbnail_url?: string; format?: string }>;
              };
            };
          };
          const tw = data.tweet;
          if (tw) {
            const authorLabel = tw.author?.name
              ? `${tw.author.name} (@${tw.author.screen_name || user})`
              : `@${user}`;
            const title = tw.text ? tw.text.slice(0, 90) : `Bài đăng X của ${authorLabel}`;
            const blocks: string[] = [];
            if (tw.text) {
              blocks.push(`<p>${escapeHtmlAttr(tw.text).replace(/\n/g, '<br/>')}</p>`);
            }

            (tw.media?.photos || []).forEach((photo, idx) => {
              if (!photo.url) return;
              const { normalizedUrl } = normalizePlatformMediaUrl(photo.url);
              const proxyImg = `/api/image-proxy?url=${encodeURIComponent(normalizedUrl)}&referer=${encodeURIComponent(finalUrl)}`;
              blocks.push(`<figure><img src="${proxyImg}" data-original-src="${escapeHtmlAttr(normalizedUrl)}" alt="Ảnh X #${idx + 1}" /></figure>`);
              richMediaItems.push({
                id: `x_photo_${idx + 1}`,
                platform: 'x',
                type: 'image',
                url: normalizedUrl,
                originalUrl: photo.url,
                previewUrl: proxyImg,
                title: `Ảnh X #${idx + 1} · ${authorLabel}`,
                format: 'jpg',
                note: 'Đã chuẩn hóa sang ảnh gốc name=orig',
              });
            });

            (tw.media?.videos || []).forEach((vid, idx) => {
              if (!vid.url) return;
              const thumbProxy = vid.thumbnail_url
                ? `/api/image-proxy?url=${encodeURIComponent(vid.thumbnail_url)}&referer=${encodeURIComponent(finalUrl)}`
                : '';
              const videoProxy = `/api/video-proxy?url=${encodeURIComponent(vid.url)}&referer=${encodeURIComponent(finalUrl)}`;
              blocks.push(
                `<figure><video controls playsinline preload="metadata" ${thumbProxy ? `poster="${thumbProxy}"` : ''} src="${videoProxy}" style="width:100%;border-radius:12px;"></video></figure>`
              );
              richMediaItems.push({
                id: `x_video_${idx + 1}`,
                platform: 'x',
                type: 'video',
                url: vid.url,
                originalUrl: vid.url,
                previewUrl: thumbProxy,
                title: `Video X #${idx + 1} · ${authorLabel}`,
                format: 'mp4',
                note: 'Video MP4 chất lượng cao từ X',
              });
            });

            return {
              title,
              byline: authorLabel,
              siteName: 'X (Twitter)',
              excerpt: tw.text || '',
              richArticleHtml: `<article>${blocks.join('\n')}</article>`,
              richMediaItems,
            };
          }
        }
      } catch {
        // fallback to regular HTML parser
      }
    }
  }

  // 2. TikTok (full URL or resolved from vt.tiktok.com / vm.tiktok.com)
  if (platform === 'tiktok') {
    try {
      const resp = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(finalUrl)}&hd=1`, {
        headers: { 'User-Agent': MOBILE_UA },
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          code?: number;
          data?: {
            id?: string;
            title?: string;
            cover?: string;
            origin_cover?: string;
            play?: string;
            hdplay?: string;
            wmplay?: string;
            music?: string;
            images?: string[];
            author?: { nickname?: string; unique_id?: string };
          };
        };

        if (json.code === 0 && json.data) {
          const d = json.data;
          const authorLabel = d.author?.nickname
            ? `${d.author.nickname} (@${d.author.unique_id || 'tiktok'})`
            : 'TikTok';
          const title = d.title?.trim() || `Video TikTok · ${authorLabel}`;
          const coverUrl = d.origin_cover || d.cover || '';
          const coverProxy = coverUrl
            ? `/api/image-proxy?url=${encodeURIComponent(coverUrl)}&referer=${encodeURIComponent(finalUrl)}`
            : '';

          const blocks: string[] = [`<p>${escapeHtmlAttr(title)}</p>`];

          const bestVideo = d.hdplay || d.play || d.wmplay;
          if (bestVideo) {
            const videoProxy = `/api/video-proxy?url=${encodeURIComponent(bestVideo)}&referer=${encodeURIComponent(finalUrl)}`;
            blocks.push(
              `<figure><video controls playsinline preload="metadata" ${coverProxy ? `poster="${coverProxy}"` : ''} src="${videoProxy}" style="width:100%;max-height:540px;border-radius:12px;"></video><figcaption>${escapeHtmlAttr(authorLabel)}</figcaption></figure>`
            );
            richMediaItems.push({
              id: 'tiktok_hd_video',
              platform: 'tiktok',
              type: 'video',
              url: bestVideo,
              originalUrl: bestVideo,
              previewUrl: coverProxy,
              title: `${title.slice(0, 60)} (Không watermark)`,
              format: 'mp4',
              note: d.hdplay ? 'Video HD không dính watermark' : 'Video MP4 không watermark',
            });
          }

          if (Array.isArray(d.images) && d.images.length > 0) {
            d.images.forEach((imgUrl, idx) => {
              const imgProxy = `/api/image-proxy?url=${encodeURIComponent(imgUrl)}&referer=${encodeURIComponent(finalUrl)}`;
              blocks.push(`<figure><img src="${imgProxy}" data-original-src="${escapeHtmlAttr(imgUrl)}" alt="Ảnh TikTok #${idx + 1}" /></figure>`);
              richMediaItems.push({
                id: `tiktok_img_${idx + 1}`,
                platform: 'tiktok',
                type: 'image',
                url: imgUrl,
                originalUrl: imgUrl,
                previewUrl: imgProxy,
                title: `Ảnh TikTok #${idx + 1}`,
                format: 'jpg',
                note: 'Ảnh gốc từ TikTok Slideshow',
              });
            });
          }

          if (coverUrl) {
            richMediaItems.push({
              id: 'tiktok_cover',
              platform: 'tiktok',
              type: 'image',
              url: coverUrl,
              originalUrl: coverUrl,
              previewUrl: coverProxy,
              title: `Ảnh bìa · ${title.slice(0, 50)}`,
              format: 'jpg',
            });
          }

          return {
            title,
            byline: authorLabel,
            siteName: 'TikTok',
            excerpt: title,
            richArticleHtml: `<article>${blocks.join('\n')}</article>`,
            richMediaItems,
          };
        }
      }
    } catch {
      // fallback to HTML scan
    }
  }

  // 3. Pinterest (resolved from pin.it or pinterest.com/pin/...)
  if (platform === 'pinterest' && rawHtml) {
    try {
      const dom = new JSDOM(rawHtml, { url: finalUrl });
      const doc = dom.window.document;
      const ogTitle =
        doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
        doc.title?.trim() ||
        'Ghim Pinterest';
      const ogDesc =
        doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() || '';

      // Extract MP4 / HLS video streams embedded in Pinterest JSON
      const mp4Set = new Set<string>();
      const mp4Matches = rawHtml.match(/https?:\/\/v[0-9]*\.pinimg\.com\/videos\/[^\s"'<>\\]+\.mp4/gi) || [];
      for (const m of mp4Matches) {
        mp4Set.add(m.replace(/\\\//g, '/'));
      }

      const ogImg = doc.querySelector('meta[property="og:image"]')?.getAttribute('content')?.trim();
      const blocks: string[] = [];

      let idx = 0;
      for (const mp4Url of mp4Set) {
        idx += 1;
        const thumbProxy = ogImg
          ? `/api/image-proxy?url=${encodeURIComponent(ogImg)}&referer=${encodeURIComponent(finalUrl)}`
          : '';
        const videoProxy = `/api/video-proxy?url=${encodeURIComponent(mp4Url)}&referer=${encodeURIComponent(finalUrl)}`;
        blocks.push(
          `<figure><video controls playsinline preload="metadata" ${thumbProxy ? `poster="${thumbProxy}"` : ''} src="${videoProxy}" style="width:100%;max-height:540px;border-radius:12px;"></video></figure>`
        );
        richMediaItems.push({
          id: `pin_video_${idx}`,
          platform: 'pinterest',
          type: 'video',
          url: mp4Url,
          originalUrl: mp4Url,
          previewUrl: thumbProxy,
          title: `${ogTitle} (Video MP4 #${idx})`,
          format: 'mp4',
          note: 'Video Pinterest chất lượng gốc',
        });
      }

      if (ogImg) {
        const { normalizedUrl, note } = normalizePlatformMediaUrl(ogImg);
        const proxyImg = `/api/image-proxy?url=${encodeURIComponent(normalizedUrl)}&referer=${encodeURIComponent(finalUrl)}`;
        blocks.push(
          `<figure><img src="${proxyImg}" data-original-src="${escapeHtmlAttr(normalizedUrl)}" alt="${escapeHtmlAttr(ogTitle)}" /></figure>`
        );
        richMediaItems.push({
          id: 'pin_main_image',
          platform: 'pinterest',
          type: 'image',
          url: normalizedUrl,
          originalUrl: ogImg,
          previewUrl: proxyImg,
          title: ogTitle,
          format: 'jpg',
          note: note || 'Ảnh Pinterest gốc',
        });
      }

      if (ogDesc) {
        blocks.push(`<p>${escapeHtmlAttr(ogDesc)}</p>`);
      }

      if (blocks.length > 0) {
        return {
          title: ogTitle,
          siteName: 'Pinterest',
          excerpt: ogDesc,
          richArticleHtml: `<article>${blocks.join('\n')}</article>`,
          richMediaItems,
        };
      }
    } catch {
      // fallback
    }
  }

  // 4. YouTube (resolved from youtu.be or youtube.com)
  if (platform === 'youtube') {
    const vid = extractYouTubeVideoId(finalUrl);
    if (vid) {
      let ytTitle = `YouTube Video (${vid})`;
      let ytAuthor = 'YouTube';
      try {
        const oembedResp = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${vid}`)}&format=json`
        );
        if (oembedResp.ok) {
          const oembed = (await oembedResp.json()) as { title?: string; author_name?: string };
          if (oembed.title) ytTitle = oembed.title;
          if (oembed.author_name) ytAuthor = oembed.author_name;
        }
      } catch {
        // ignore
      }
      const thumbUrl = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      const thumbMax = `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
      const thumbProxy = `/api/image-proxy?url=${encodeURIComponent(thumbUrl)}`;
      return {
        title: ytTitle,
        byline: ytAuthor,
        siteName: 'YouTube',
        richArticleHtml: `<article><figure><img src="${thumbProxy}" data-original-src="${thumbMax}" alt="${escapeHtmlAttr(ytTitle)}" /><figcaption>Kênh: ${escapeHtmlAttr(ytAuthor)} · ID: ${vid}</figcaption></figure><p>Mở mục Media ở thanh đáy để tải ảnh bìa HD hoặc sao chép lệnh tải video MP4 độ phân giải cao bằng yt-dlp + FFmpeg.</p></article>`,
        richMediaItems: [
          {
            id: 'yt_stream_main',
            platform: 'youtube',
            type: 'stream',
            url: `https://www.youtube.com/watch?v=${vid}`,
            originalUrl: finalUrl,
            previewUrl: thumbProxy,
            title: ytTitle,
            format: 'mp4',
            note: 'Tải tách hình/tiếng & ghép .mp4 bằng yt-dlp + FFmpeg',
          },
          {
            id: 'yt_thumb_hd',
            platform: 'youtube',
            type: 'image',
            url: thumbMax,
            originalUrl: thumbUrl,
            previewUrl: thumbProxy,
            title: `${ytTitle} (Ảnh bìa HD)`,
            format: 'jpg',
          },
        ],
      };
    }
  }

  return { richMediaItems };
}

export { detectPlatform };
