import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Readability } from '@mozilla/readability';
import dotenv from 'dotenv';
import express from 'express';
import { JSDOM } from 'jsdom';
import { createServer as createViteServer } from 'vite';
import { stripAdsFromDocument } from './server/adBlocker.ts';
import {
  buildClipZipBuffer,
  deleteSavedClip,
  deleteSavedMedia,
  ensureStorageDirs,
  getSavedClipDetail,
  listSavedClips,
  listSavedMedia,
  saveArticleClipFolder,
  saveMediaToVault,
  slugifyVietnamese,
} from './server/clipEngine.ts';
import {
  detectPlatform,
  extractYouTubeVideoId,
  normalizePlatformMediaUrl,
  scanDocumentMedia,
} from './server/platformMedia.ts';
import {
  canSkipHtmlPrefetch,
  resolvePlatformRichContent,
  resolveShortUrlChain,
} from './server/platformResolvers.ts';
import {
  MEDIA_DIR,
  WEBCLIPS_DIR,
  resolveSafeSubpath,
  validateExternalUrl,
} from './server/security.ts';
import {
  downloadYouTubeMp4ToTemp,
  saveYouTubeMp4ToVault,
} from './server/youtubeDownloader.ts';

dotenv.config();

const PORT = 3000;

function isDirectUrlInput(input: string): boolean {
  const trimmed = input.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (!trimmed.includes(' ') && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
    return true;
  }
  return false;
}

function normalizeInputToUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Vui lòng nhập URL hoặc từ khóa tìm kiếm.');
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (!trimmed.includes(' ') && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://html.duckduckgo.com/html/?q=${encodeURIComponent(trimmed)}`;
}

function sanitizeAndRewriteDomHtml(container: Element, baseUrl: string): string {
  container
    .querySelectorAll(
      'script, style, noscript, template, iframe, object, embed, [hidden], svg[aria-hidden="true"], form[action^="javascript:"]'
    )
    .forEach((el) => {
      el.remove();
    });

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
    if (candidate.startsWith('/api/image-proxy')) {
      return;
    }
    try {
      const abs = new URL(candidate, baseUrl).href;
      if (!abs.startsWith('http://') && !abs.startsWith('https://')) {
        img.remove();
        return;
      }
      img.setAttribute('data-original-src', abs);
      img.setAttribute('src', `/api/image-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent(baseUrl)}`);
      img.removeAttribute('srcset');
      img.setAttribute('loading', 'lazy');
    } catch {
      img.remove();
    }
  });

  return container.innerHTML;
}

function guessSourceLang(text: string): string {
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (/[\uac00-\ud7af]/.test(text)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh-CN';
  if (/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(text)) return 'vi';
  if (/[а-яА-ЯёЁ]/.test(text)) return 'ru';
  return 'en';
}

async function translateSingleTextFallback(text: string, targetLang: string): Promise<string> {
  const clean = text.trim();
  if (!clean) return text;
  if (clean.length > 480) {
    const parts = clean.match(/[^.!?]+[.!?]*\s*/g) || [clean];
    const chunks: string[] = [];
    let current = '';
    for (const part of parts) {
      if ((current + part).length > 450 && current) {
        chunks.push(current);
        current = part;
      } else {
        current += part;
      }
    }
    if (current) chunks.push(current);
    const out = await Promise.all(chunks.map((c) => translateSingleTextFallback(c, targetLang)));
    return out.join(' ');
  }

  try {
    const gtxUrl = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clean)}`;
    const resp = await fetch(gtxUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      redirect: 'manual',
    });
    if (resp.ok) {
      const data = (await resp.json()) as unknown[];
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const segments = data[0] as Array<[string, ...unknown[]]>;
        const translated = segments
          .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
          .join('');
        if (translated) {
          const leading = text.match(/^\s*/)?.[0] || '';
          const trailing = text.match(/\s*$/)?.[0] || '';
          return `${leading}${translated}${trailing}`;
        }
      }
    }
  } catch {
    // fallback to MyMemory
  }

  const sourceLang = guessSourceLang(clean);
  if (sourceLang === targetLang) {
    return text;
  }

  const mmUrl = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=${encodeURIComponent(`${sourceLang}|${targetLang}`)}`;
  const mmResp = await fetch(mmUrl);
  if (!mmResp.ok) {
    throw new Error('Dịch vụ dịch tạm thời không phản hồi.');
  }
  const mmData = (await mmResp.json()) as {
    responseStatus?: number;
    responseData?: { translatedText?: string };
  };
  const translated = mmData.responseData?.translatedText;
  if (!translated || mmData.responseStatus !== 200) {
    throw new Error('Không thể dịch đoạn văn bản lúc này.');
  }

  const leading = text.match(/^\s*/)?.[0] || '';
  const trailing = text.match(/\s*$/)?.[0] || '';
  return `${leading}${translated}${trailing}`;
}

async function startServer() {
  await ensureStorageDirs();
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  const webProxySessions = new Map<string, { cookie: string; expiresAt: number }>();

  const pruneWebProxySessions = () => {
    const now = Date.now();
    for (const [k, v] of webProxySessions.entries()) {
      if (v.expiresAt <= now) webProxySessions.delete(k);
    }
    while (webProxySessions.size > 200) {
      const oldest = webProxySessions.keys().next().value;
      if (!oldest) break;
      webProxySessions.delete(oldest);
    }
  };

  app.get('/api/health', (_req, res) => {
    return res.json({ ok: true, mode: 'server' });
  });

  app.post('/api/web-proxy/session', (req, res) => {
    const rawCookie = typeof req.body?.cookie === 'string' ? req.body.cookie : '';
    const cleanCookie = rawCookie.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 16384);
    if (!cleanCookie) {
      return res.json({ sid: '' });
    }
    pruneWebProxySessions();
    const sid = crypto.randomBytes(24).toString('hex');
    webProxySessions.set(sid, {
      cookie: cleanCookie,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    return res.json({ sid });
  });

  // 0. Built-in Google Suggest Autocomplete
  app.get('/api/search/suggest', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (!q || isDirectUrlInput(q)) {
        return res.json({ suggestions: [] });
      }
      const resp = await fetch(
        `https://suggestqueries.google.com/complete/search?client=firefox&hl=vi&q=${encodeURIComponent(q)}`,
        { headers: { 'User-Agent': 'Mozilla/5.0' } }
      );
      if (!resp.ok) return res.json({ suggestions: [] });
      const data = (await resp.json()) as [string, string[]];
      const suggestions = Array.isArray(data[1]) ? data[1].slice(0, 6) : [];
      return res.json({ suggestions });
    } catch {
      return res.json({ suggestions: [] });
    }
  });

  // 0b. Built-in Ad-Free Web Search
  app.post('/api/search', async (req, res) => {
    try {
      const rawQuery = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const site = typeof req.body?.site === 'string' ? req.body.site.trim() : '';
      if (!rawQuery) {
        return res.status(400).json({ error: 'Vui lòng nhập từ khóa tìm kiếm.' });
      }

      const fullQuery = site ? `site:${site} ${rawQuery}` : rawQuery;
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(fullQuery)}`;

      const resp = await fetch(searchUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8',
        },
      });
      if (!resp.ok) {
        throw new Error(`Tìm kiếm trả về lỗi HTTP ${resp.status}.`);
      }

      const html = await resp.text();
      const dom = new JSDOM(html);
      const doc = dom.window.document;

      const results: Array<{ title: string; url: string; displayUrl: string; snippet: string }> = [];
      doc.querySelectorAll('.result').forEach((card) => {
        // Skip sponsored ad cards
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
          // keep href
        }
        if (!href.startsWith('http://') && !href.startsWith('https://')) return;

        const title = (linkEl.textContent || '').trim();
        const snippet = (card.querySelector('.result__snippet')?.textContent || '').trim();
        const displayUrl = (card.querySelector('.result__url')?.textContent || new URL(href).hostname).trim();
        if (title) {
          results.push({ title, url: href, displayUrl, snippet });
        }
      });

      return res.json({ query: rawQuery, site, results });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Tìm kiếm thất bại.';
      return res.status(400).json({ error: msg });
    }
  });

  // 1. Browse & Resolve Short Links + AdBlocker + Rich Platform Media
  app.post('/api/browse', async (req, res) => {
    try {
      const queryOrUrl = typeof req.body?.queryOrUrl === 'string' ? req.body.queryOrUrl : '';
      const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie.trim() : '';
      const adBlockEnabled = req.body?.adBlockEnabled !== false;

      const targetUrl = normalizeInputToUrl(queryOrUrl);
      const cleanCookie = cookie.replace(/[\r\n\0]+/g, ' ').trim();

      // Fast path: skip slow/blocked HTML SPA pre-fetch for canonical X/TikTok/YouTube URLs handled via APIs
      if (canSkipHtmlPrefetch(targetUrl)) {
        const validated = await validateExternalUrl(targetUrl);
        const fastUrl = validated.toString();
        const fastPlatform = detectPlatform(fastUrl);
        const fastRich = await resolvePlatformRichContent(
          fastUrl,
          '',
          fastPlatform,
          cleanCookie,
          Boolean(cleanCookie)
        );
        if (fastRich.richArticleHtml || fastRich.richMediaItems.length > 0) {
          return res.json({
            url: fastUrl,
            platform: fastPlatform,
            title: fastRich.title || new URL(fastUrl).hostname,
            byline: fastRich.byline || '',
            siteName: fastRich.siteName || new URL(fastUrl).hostname,
            excerpt: fastRich.excerpt || '',
            articleHtml: fastRich.richArticleHtml || '',
            pageHtml: fastRich.richArticleHtml || '',
            mediaItems: fastRich.richMediaItems,
            isProfileOrCollection: Boolean(fastRich.isProfileOrCollection),
            adsBlockedCount: 0,
            fetchedAt: new Date().toISOString(),
          });
        }
      }

      const resolved = await resolveShortUrlChain(targetUrl, cleanCookie);
      const finalUrl = resolved.finalUrl;
      const platform = detectPlatform(finalUrl);
      const resolvedCt = (resolved.contentType || '').toLowerCase();

      // Fast path for direct image/video file URLs (useful for web & batch .txt lists)
      const escapeAttr = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const directImgExt = finalUrl.match(/\.(jpg|jpeg|png|webp|gif|avif)(?:\?.*)?$/i);
      const directVidExt = finalUrl.match(/\.(mp4|webm|mov|m4v)(?:\?.*)?$/i);
      if (resolvedCt.startsWith('image/') || (!resolved.html && directImgExt)) {
        const { normalizedUrl, note } = normalizePlatformMediaUrl(finalUrl);
        const fmt = resolvedCt.includes('png')
          ? 'png'
          : resolvedCt.includes('webp')
            ? 'webp'
            : resolvedCt.includes('gif')
              ? 'gif'
              : (directImgExt?.[1]?.toLowerCase() === 'jpeg' ? 'jpg' : directImgExt?.[1]?.toLowerCase() || 'jpg');
        const proxyImg = `/api/image-proxy?url=${encodeURIComponent(normalizedUrl)}&referer=${encodeURIComponent(finalUrl)}`;
        const nameFromUrl = decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || 'Ảnh trực tiếp');
        const safeTitleAttr = escapeAttr(nameFromUrl);
        const safeNormAttr = escapeAttr(normalizedUrl);
        return res.json({
          url: finalUrl,
          resolvedFrom: resolved.redirectChain.length > 1 ? resolved.redirectChain[0] : undefined,
          platform,
          title: nameFromUrl,
          byline: '',
          siteName: new URL(finalUrl).hostname,
          excerpt: '',
          articleHtml: `<article><figure><img src="${proxyImg}" data-original-src="${safeNormAttr}" alt="${safeTitleAttr}" /></figure></article>`,
          pageHtml: `<article><figure><img src="${proxyImg}" data-original-src="${safeNormAttr}" alt="${safeTitleAttr}" /></figure></article>`,
          mediaItems: [
            {
              id: 'direct_image_1',
              platform,
              type: 'image',
              url: normalizedUrl,
              originalUrl: finalUrl,
              previewUrl: proxyImg,
              title: nameFromUrl,
              format: fmt,
              note: note || 'Ảnh trực tiếp chất lượng gốc',
            },
          ],
          adsBlockedCount: 0,
          fetchedAt: new Date().toISOString(),
        });
      }

      if (resolvedCt.startsWith('video/') || (!resolved.html && directVidExt)) {
        const fmt = directVidExt?.[1]?.toLowerCase() || 'mp4';
        const videoProxy = `/api/video-proxy?url=${encodeURIComponent(finalUrl)}&referer=${encodeURIComponent(finalUrl)}`;
        const nameFromUrl = decodeURIComponent(new URL(finalUrl).pathname.split('/').pop() || 'Video trực tiếp');
        return res.json({
          url: finalUrl,
          resolvedFrom: resolved.redirectChain.length > 1 ? resolved.redirectChain[0] : undefined,
          platform,
          title: nameFromUrl,
          byline: '',
          siteName: new URL(finalUrl).hostname,
          excerpt: '',
          articleHtml: `<article><figure><video controls playsinline preload="metadata" src="${videoProxy}" style="width:100%;max-height:540px;border-radius:12px;"></video></figure></article>`,
          pageHtml: `<article><figure><video controls playsinline preload="metadata" src="${videoProxy}" style="width:100%;max-height:540px;border-radius:12px;"></video></figure></article>`,
          mediaItems: [
            {
              id: 'direct_video_1',
              platform,
              type: 'video',
              url: finalUrl,
              originalUrl: finalUrl,
              previewUrl: '',
              title: nameFromUrl,
              format: fmt,
              note: 'Video trực tiếp chất lượng gốc',
            },
          ],
          adsBlockedCount: 0,
          fetchedAt: new Date().toISOString(),
        });
      }

      const rawHtml = resolved.html || '';
      const dom = new JSDOM(rawHtml || '<html><body></body></html>', { url: finalUrl });
      const doc = dom.window.document;

      let adsBlockedCount = 0;
      if (adBlockEnabled) {
        adsBlockedCount += stripAdsFromDocument(doc);
      }

      let pageTitle =
        doc.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim() ||
        doc.title?.trim() ||
        new URL(finalUrl).hostname;
      let byline =
        doc.querySelector('meta[name="author"]')?.getAttribute('content')?.trim() || '';
      let siteName =
        doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
        new URL(finalUrl).hostname;
      let description =
        doc.querySelector('meta[property="og:description"]')?.getAttribute('content')?.trim() ||
        doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() ||
        '';

      const richOverride = await resolvePlatformRichContent(
        finalUrl,
        rawHtml,
        platform,
        resolved.cookies || cookie,
        Boolean(cookie)
      );
      if (richOverride.title) pageTitle = richOverride.title;
      if (richOverride.byline) byline = richOverride.byline;
      if (richOverride.siteName) siteName = richOverride.siteName;
      if (richOverride.excerpt) description = richOverride.excerpt;

      let articleHtml = '';
      if (richOverride.richArticleHtml) {
        articleHtml = richOverride.richArticleHtml;
      } else if (rawHtml) {
        const cloneDoc = new JSDOM(rawHtml, { url: finalUrl }).window.document;
        if (adBlockEnabled) {
          stripAdsFromDocument(cloneDoc);
        }
        const reader = new Readability(cloneDoc);
        const parsedArticle = reader.parse();
        if (parsedArticle?.title) pageTitle = parsedArticle.title;
        if (parsedArticle?.byline) byline = parsedArticle.byline;
        if (parsedArticle?.siteName) siteName = parsedArticle.siteName;
        if (parsedArticle?.excerpt) description = parsedArticle.excerpt;

        if (parsedArticle?.content) {
          const artDom = new JSDOM(`<body>${parsedArticle.content}</body>`, { url: finalUrl });
          if (adBlockEnabled) {
            adsBlockedCount += stripAdsFromDocument(artDom.window.document);
          }
          articleHtml = sanitizeAndRewriteDomHtml(artDom.window.document.body, finalUrl);
        } else if (doc.body) {
          articleHtml = sanitizeAndRewriteDomHtml(doc.body.cloneNode(true) as Element, finalUrl);
        }
      }

      const pageHtml = richOverride.richArticleHtml
        ? richOverride.richArticleHtml
        : doc.body
          ? sanitizeAndRewriteDomHtml(doc.body, finalUrl)
          : articleHtml;

      const scannedMedia =
        richOverride.isProfileOrCollection && richOverride.richMediaItems.length > 0
          ? []
          : rawHtml
            ? scanDocumentMedia(doc, finalUrl, rawHtml, pageTitle)
            : [];

      const seenUrls = new Set<string>();
      const mediaItems = [...richOverride.richMediaItems, ...scannedMedia].filter((item) => {
        if (seenUrls.has(item.url)) return false;
        seenUrls.add(item.url);
        return true;
      });

      const resolvedFrom =
        resolved.redirectChain.length > 1 && resolved.redirectChain[0] !== finalUrl
          ? resolved.redirectChain[0]
          : undefined;

      return res.json({
        url: finalUrl,
        resolvedFrom,
        platform,
        title: pageTitle,
        byline,
        siteName,
        excerpt: description,
        articleHtml,
        pageHtml,
        mediaItems,
        isProfileOrCollection: Boolean(richOverride.isProfileOrCollection),
        adsBlockedCount,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải trang web.';
      return res.status(400).json({ error: msg });
    }
  });

  // 1b. Safe Web Frame Proxy (bypasses X-Frame-Options & strips ads + uses ephemeral session cookie for Web gốc tab)
  app.get('/api/web-proxy', async (req, res) => {
    const escapeBasicHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const adblockParam = req.query.adblock !== '0';
      const sid = typeof req.query.sid === 'string' ? req.query.sid.trim() : '';
      const sessionEntry = sid ? webProxySessions.get(sid) : undefined;
      const activeCookie =
        sessionEntry && sessionEntry.expiresAt > Date.now() ? sessionEntry.cookie : undefined;
      const parsed = await validateExternalUrl(rawUrl);

      const resolved = await resolveShortUrlChain(parsed.toString(), activeCookie);
      const finalUrl = resolved.finalUrl;
      if (!resolved.html) {
        return res
          .status(200)
          .type('html')
          .send(
            `<!doctype html><html lang="vi"><body style="font-family:sans-serif;padding:24px;color:#334155"><p>Trang này không trả về nội dung HTML trực tiếp. Hãy dùng tab <strong>Trình duyệt</strong> hoặc bấm <a href="${escapeBasicHtml(finalUrl)}" target="_blank" rel="noopener noreferrer">Mở ngoài</a>.</p></body></html>`
          );
      }

      const dom = new JSDOM(resolved.html, { url: finalUrl });
      const doc = dom.window.document;

      if (adblockParam) {
        stripAdsFromDocument(doc);
      }

      // Strip scripts, frame-busting metas, and inline event handlers while keeping stylesheets intact
      doc
        .querySelectorAll(
          'script, noscript, object, embed, meta[http-equiv="Content-Security-Policy" i], meta[http-equiv="X-Frame-Options" i], base'
        )
        .forEach((el) => el.remove());

      doc.querySelectorAll('*').forEach((el) => {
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

      const adFlag = adblockParam ? '1' : '0';
      const sidSuffix = sid && activeCookie ? `&sid=${encodeURIComponent(sid)}` : '';
      doc.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href');
        if (!href || href.startsWith('#')) return;
        try {
          const abs = new URL(href, finalUrl).href;
          if (abs.startsWith('http://') || abs.startsWith('https://')) {
            a.setAttribute(
              'href',
              `/api/web-proxy?url=${encodeURIComponent(abs)}&adblock=${adFlag}${sidSuffix}`
            );
            a.removeAttribute('target');
          }
        } catch {
          // ignore
        }
      });

      doc.querySelectorAll('img').forEach((img) => {
        const rawSrc =
          img.getAttribute('data-src') ||
          img.getAttribute('data-original') ||
          img.getAttribute('src');
        if (!rawSrc || rawSrc.startsWith('data:')) return;
        try {
          const abs = new URL(rawSrc, finalUrl).href;
          if (abs.startsWith('http://') || abs.startsWith('https://')) {
            img.setAttribute(
              'src',
              `/api/image-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent(finalUrl)}`
            );
            img.removeAttribute('srcset');
            img.setAttribute('loading', 'lazy');
          }
        } catch {
          // ignore
        }
      });

      const baseEl = doc.createElement('base');
      baseEl.setAttribute('href', finalUrl);
      const refMeta = doc.createElement('meta');
      refMeta.setAttribute('name', 'referrer');
      refMeta.setAttribute('content', 'no-referrer');
      doc.head.prepend(refMeta);
      doc.head.prepend(baseEl);

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(dom.serialize());
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải khung web gốc.';
      return res
        .status(200)
        .type('html')
        .send(
          `<!doctype html><html lang="vi"><body style="font-family:sans-serif;padding:24px;color:#b91c1c"><p>${escapeBasicHtml(msg)}</p></body></html>`
        );
    }
  });

  // 2. Safe Image Proxy
  app.get('/api/image-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const referer = typeof req.query.referer === 'string' ? req.query.referer : '';
      const downloadName = typeof req.query.download === 'string' ? req.query.download : '';
      const parsed = await validateExternalUrl(rawUrl);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      };
      if (referer) {
        try {
          await validateExternalUrl(referer);
          headers.Referer = referer;
        } catch {
          // ignore
        }
      }

      const resp = await fetch(parsed.toString(), {
        headers,
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!resp.ok) {
        return res.status(resp.status).json({ error: `Nguồn ảnh trả về lỗi HTTP ${resp.status}.` });
      }

      const ct = (resp.headers.get('content-type') || 'image/jpeg').toLowerCase();
      if (!ct.startsWith('image/')) {
        return res.status(415).json({ error: 'Liên kết không trả về tệp ảnh hợp lệ.' });
      }

      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 20 * 1024 * 1024) {
        return res.status(413).json({ error: 'Kích thước ảnh không hợp lệ.' });
      }

      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (downloadName) {
        const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : ct.includes('gif') ? 'gif' : 'jpg';
        const safeName = `${slugifyVietnamese(downloadName).slice(0, 64)}.${ext}`;
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      }
      return res.send(buf);
    } catch {
      return res.status(404).json({ error: 'Không thể tải ảnh từ nguồn.' });
    }
  });

  // 2b. Safe Video Stream & Download Proxy
  app.get('/api/video-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const referer = typeof req.query.referer === 'string' ? req.query.referer : '';
      const downloadName = typeof req.query.download === 'string' ? req.query.download : '';
      const parsed = await validateExternalUrl(rawUrl);

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      };
      if (referer) {
        try {
          await validateExternalUrl(referer);
          headers.Referer = referer;
        } catch {
          // ignore
        }
      }
      if (typeof req.headers.range === 'string') {
        headers.Range = req.headers.range;
      }

      const resp = await fetch(parsed.toString(), {
        headers,
        redirect: 'follow',
      });

      if (!resp.ok && resp.status !== 206) {
        return res.status(resp.status).json({ error: `Nguồn video trả về lỗi HTTP ${resp.status}.` });
      }

      const ct = (resp.headers.get('content-type') || 'video/mp4').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml')) {
        return res.status(415).json({ error: 'Nguồn video trả về trang HTML thay vì dữ liệu video.' });
      }

      res.status(resp.status);
      res.setHeader('Content-Type', ct);
      const len = resp.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      const range = resp.headers.get('content-range');
      if (range) res.setHeader('Content-Range', range);
      const acceptRanges = resp.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

      if (downloadName) {
        const safeName = `${slugifyVietnamese(downloadName).slice(0, 64)}.mp4`;
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      }

      if (!resp.body) {
        return res.end();
      }
      const nodeStream = Readable.fromWeb(resp.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.pipe(res);
    } catch {
      return res.status(404).json({ error: 'Không thể tải luồng video từ nguồn.' });
    }
  });

  // 2c. Direct YouTube MP4 Download (ytdl + FFmpeg merge)
  app.get('/api/youtube/download', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      const quality = typeof req.query.quality === 'string' ? req.query.quality : 'highest';
      await validateExternalUrl(rawUrl);

      const vid = extractYouTubeVideoId(rawUrl);
      if (!vid) {
        return res.status(400).json({ error: 'Liên kết YouTube không hợp lệ.' });
      }

      const merged = await downloadYouTubeMp4ToTemp(`https://www.youtube.com/watch?v=${vid}`, quality);
      try {
        const buf = await fs.readFile(merged.filePath);
        const safeName = `youtube_${slugifyVietnamese(merged.title).slice(0, 48)}_${merged.qualityLabel}.mp4`;
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', String(buf.byteLength));
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        return res.send(buf);
      } finally {
        await merged.cleanup();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải video YouTube.';
      return res.status(400).json({ error: msg });
    }
  });

  // 3. Server-Side Translation Fallback
  app.post('/api/translate', async (req, res) => {
    try {
      const texts = Array.isArray(req.body?.texts) ? req.body.texts : [];
      const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang : 'vi';

      if (texts.length === 0) {
        return res.json({ translations: [] });
      }
      if (texts.length > 400) {
        return res.status(400).json({ error: 'Số lượng đoạn văn bản vượt quá giới hạn một lần dịch.' });
      }

      const safeTexts: string[] = texts.map((t: unknown) => (typeof t === 'string' ? t : ''));
      const translations = new Array<string>(safeTexts.length);

      const batchSize = 5;
      for (let i = 0; i < safeTexts.length; i += batchSize) {
        const chunk = safeTexts.slice(i, i + batchSize);
        const results = await Promise.all(
          chunk.map((item: string) => translateSingleTextFallback(item, targetLang))
        );
        results.forEach((val, offset) => {
          translations[i + offset] = val;
        });
      }

      return res.json({ translations, targetLang });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Dịch trang thất bại.';
      return res.status(502).json({ error: msg });
    }
  });

  // 4. Save Article Clip Folder
  app.post('/api/clip', async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url : '';
      const title = typeof req.body?.title === 'string' ? req.body.title : 'Bài viết đã lưu';
      const byline = typeof req.body?.byline === 'string' ? req.body.byline : '';
      const siteName = typeof req.body?.siteName === 'string' ? req.body.siteName : '';
      const html = typeof req.body?.html === 'string' ? req.body.html : '';
      const translated = Boolean(req.body?.translated);
      const targetLang = typeof req.body?.targetLang === 'string' ? req.body.targetLang : 'vi';
      const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie : '';

      await validateExternalUrl(url);
      if (!html.trim()) {
        return res.status(400).json({ error: 'Không có nội dung bài viết để lưu.' });
      }

      const result = await saveArticleClipFolder({
        url,
        title,
        byline,
        siteName,
        html,
        translated,
        targetLang,
        cookie,
      });

      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể đóng gói thư mục bài viết.';
      return res.status(400).json({ error: msg });
    }
  });

  // 5. Library Clips Endpoints
  app.get('/api/clips', async (_req, res) => {
    try {
      const clips = await listSavedClips();
      return res.json({ clips });
    } catch {
      return res.status(500).json({ error: 'Không thể đọc danh sách thư mục đã lưu.' });
    }
  });

  app.get('/api/clips/:folder', async (req, res) => {
    try {
      const detail = await getSavedClipDetail(req.params.folder);
      return res.json(detail);
    } catch {
      return res.status(404).json({ error: 'Không tìm thấy thư mục bài viết.' });
    }
  });

  app.get('/api/clips/:folder/assets/:file', async (req, res) => {
    try {
      const folderPath = resolveSafeSubpath(WEBCLIPS_DIR, req.params.folder);
      const assetsDir = path.resolve(folderPath, 'assets');
      const filePath = resolveSafeSubpath(assetsDir, req.params.file);
      await fs.access(filePath);
      return res.sendFile(filePath);
    } catch {
      return res.status(404).end();
    }
  });

  app.get('/api/clips/:folder/zip', async (req, res) => {
    try {
      const folderName = req.params.folder;
      const buf = await buildClipZipBuffer(folderName);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${folderName}.zip"`);
      return res.send(buf);
    } catch {
      return res.status(404).json({ error: 'Không thể xuất tệp ZIP.' });
    }
  });

  app.delete('/api/clips/:folder', async (req, res) => {
    try {
      await deleteSavedClip(req.params.folder);
      return res.json({ ok: true });
    } catch {
      return res.status(400).json({ error: 'Không thể xóa thư mục bài viết.' });
    }
  });

  // 6. Media Vault Endpoints
  app.post('/api/media/save', async (req, res) => {
    try {
      const url = typeof req.body?.url === 'string' ? req.body.url : '';
      const platform = typeof req.body?.platform === 'string' ? req.body.platform : 'web';
      const title = typeof req.body?.title === 'string' ? req.body.title : 'media';
      const referer = typeof req.body?.referer === 'string' ? req.body.referer : undefined;
      const cookie = typeof req.body?.cookie === 'string' ? req.body.cookie : undefined;
      const type = typeof req.body?.type === 'string' ? req.body.type : '';
      const quality = typeof req.body?.quality === 'string' ? req.body.quality : 'highest';

      if (platform === 'youtube' && (type === 'stream' || extractYouTubeVideoId(url))) {
        const record = await saveYouTubeMp4ToVault(url, quality);
        return res.json({ media: record });
      }

      const record = await saveMediaToVault({ url, platform, title, referer, cookie });
      return res.json({ media: record });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể tải media về kho cục bộ.';
      return res.status(400).json({ error: msg });
    }
  });

  app.get('/api/media', async (_req, res) => {
    try {
      const media = await listSavedMedia();
      return res.json({ media });
    } catch {
      return res.status(500).json({ error: 'Không thể tải danh sách media cục bộ.' });
    }
  });

  app.get('/api/media/file/:platform/:filename', async (req, res) => {
    try {
      const safePlatform = slugifyVietnamese(req.params.platform);
      const platformDir = resolveSafeSubpath(MEDIA_DIR, safePlatform);
      const filePath = resolveSafeSubpath(platformDir, req.params.filename);
      await fs.access(filePath);
      return res.sendFile(filePath);
    } catch {
      return res.status(404).end();
    }
  });

  app.delete('/api/media/file/:platform/:filename', async (req, res) => {
    try {
      await deleteSavedMedia(req.params.platform, req.params.filename);
      return res.json({ ok: true });
    } catch {
      return res.status(400).json({ error: 'Không thể xóa tệp media.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LocalClip Browser server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
