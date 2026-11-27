const AD_DOMAIN_KEYWORDS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.',
  'pagead2.googlesyndication.com',
  'tpc.googlesyndication.com',
  'taboola.com',
  'outbrain.com',
  'mgid.com',
  'criteo.com',
  'criteo.net',
  'adnxs.com',
  'pubmatic.com',
  'rubiconproject.com',
  'openx.net',
  'amazon-adsystem.com',
  'adsafeprotected.com',
  'moatads.com',
  'popads.net',
  'popcash.net',
  'adsterra.com',
  'propellerads.com',
  'exoclick.com',
  'revcontent.com',
  'mediavine.com',
  'adthrive.com',
  'ezoic.net',
  'scorecardresearch.com',
  'quantserve.com',
  'zedo.com',
  'buysellads.com',
  'carbonads.net',
  'adroll.com',
  'smartadserver.com',
  'bidswitch.net',
];

const AD_TOKEN_RE =
  /(?:^|[-_\s])(ads|advert|advertisement|adunit|adslot|adbox|adcontainer|adbanner|adsbygoogle|sponsored-post|sponsored-card|taboola|outbrain|mgid|popunder|popup-ad)(?:$|[-_\s0-9])/i;

export function isAdUrl(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase();
  try {
    const parsed = new URL(lower);
    const host = parsed.hostname;
    if (AD_DOMAIN_KEYWORDS.some((domain) => host === domain || host.endsWith(`.${domain}`) || host.includes(domain))) {
      return true;
    }
    if (/\/(adserver|adsystem|pagead|bannerads|popads)\//i.test(parsed.pathname)) {
      return true;
    }
    return false;
  } catch {
    if (AD_DOMAIN_KEYWORDS.some((domain) => lower.includes(domain))) {
      return true;
    }
    return false;
  }
}

export function stripAdsFromDocument(doc: globalThis.Document): number {
  let blockedCount = 0;

  // 1. Remove known ad widgets, sponsored containers, and ad iframes
  const explicitSelectors = [
    'ins.adsbygoogle',
    '[data-ad-slot]',
    '[data-ad-client]',
    '[data-google-query-id]',
    '[id^="google_ads_"]',
    '[id^="div-gpt-ad"]',
    '[class*="adsbygoogle"]',
    '[class*="taboola"]',
    '[class*="outbrain"]',
    '[aria-label*="advertisement" i]',
  ];

  for (const sel of explicitSelectors) {
    doc.querySelectorAll(sel).forEach((el) => {
      if (el.querySelector('article, main, h1')) return;
      el.remove();
      blockedCount += 1;
    });
  }

  // 2. Remove ad/tracker scripts, iframes, and tracking pixels pointing to known ad networks
  doc.querySelectorAll('iframe, script, img').forEach((el) => {
    const src = el.getAttribute('src') || el.getAttribute('data-src') || '';
    if (src && isAdUrl(src)) {
      el.remove();
      blockedCount += 1;
    }
  });

  // 3. Remove container blocks with clear ad-token class/id without ever touching primary content/galleries
  doc.querySelectorAll('div, aside, section').forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'body' || tag === 'main' || tag === 'article') return;
    if (el.querySelector('article, main, h1, h2, video, picture')) return;
    if (el.querySelectorAll('img').length >= 2) return;

    const idVal = el.getAttribute('id') || '';
    const classVal = el.getAttribute('class') || '';
    if (classVal.toLowerCase().includes('ad-free') || idVal.toLowerCase().includes('ad-free')) return;

    if ((idVal && AD_TOKEN_RE.test(idVal)) || (classVal && AD_TOKEN_RE.test(classVal))) {
      const textLen = (el.textContent || '').trim().length;
      if (textLen < 500) {
        el.remove();
        blockedCount += 1;
      }
    }
  });

  return blockedCount;
}
