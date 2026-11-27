const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'PRE', 'CODE', 'KBD', 'SAMP', 'SVG', 'TEXTAREA']);

function shouldTranslateText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 2) return false;
  if (/^[\d\s.,:/\-–—+|()[\]{}%$€₫@#!?*]+$/.test(trimmed)) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
  return true;
}

async function tryBrowserGoogleTranslateBatch(texts: string[], targetLang: string): Promise<string[] | null> {
  try {
    const out: string[] = [];
    for (let i = 0; i < texts.length; i += 1) {
      const text = texts[i];
      const clean = text.trim();
      if (!clean) {
        out.push(text);
        continue;
      }
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(clean.slice(0, 1800))}`;
      const resp = await fetch(url);
      if (!resp.ok) return null;
      const data = (await resp.json()) as unknown[];
      if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
      const segments = data[0] as Array<[string, ...unknown[]]>;
      const translated = segments
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('');
      const leading = text.match(/^\s*/)?.[0] || '';
      const trailing = text.match(/\s*$/)?.[0] || '';
      out.push(`${leading}${translated}${trailing}`);
    }
    return out;
  } catch {
    return null;
  }
}

export async function translateHtmlDocument(
  rawHtml: string,
  title: string,
  targetLang: string
): Promise<{ translatedHtml: string; translatedTitle: string }> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div id="root">${rawHtml}</div>`, 'text/html');
  const root = doc.getElementById('root');
  if (!root) {
    return { translatedHtml: rawHtml, translatedTitle: title };
  }

  const textNodes: Text[] = [];
  const altElements: { el: Element; alt: string }[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (el.tagName === 'IMG') {
        const alt = el.getAttribute('alt');
        if (alt && shouldTranslateText(alt)) {
          altElements.push({ el, alt });
        }
      }
      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const val = node.nodeValue || '';
      if (shouldTranslateText(val)) {
        textNodes.push(node as Text);
      }
    }
  };

  walk(root);

  const payloadTexts: string[] = [
    title,
    ...textNodes.map((n) => n.nodeValue || ''),
    ...altElements.map((a) => a.alt),
  ];

  // Try direct browser Google Translate first (if small/medium page), else server fallback
  let translatedAll: string[] | null = null;
  if (payloadTexts.length <= 60) {
    translatedAll = await tryBrowserGoogleTranslateBatch(payloadTexts, targetLang);
  }

  if (!translatedAll) {
    translatedAll = [];
    const chunkSize = 180;
    for (let i = 0; i < payloadTexts.length; i += chunkSize) {
      const chunk = payloadTexts.slice(i, i + chunkSize);
      const resp = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: chunk, targetLang }),
      });
      const data = (await resp.json()) as { translations?: string[]; error?: string };
      if (!resp.ok || !Array.isArray(data.translations)) {
        throw new Error(data.error || 'Không thể dịch nội dung trang lúc này.');
      }
      translatedAll.push(...data.translations);
    }
  }

  const translatedTitle = translatedAll[0] || title;
  let cursor = 1;

  for (const node of textNodes) {
    if (cursor < translatedAll.length) {
      node.nodeValue = translatedAll[cursor];
    }
    cursor += 1;
  }

  for (const item of altElements) {
    if (cursor < translatedAll.length) {
      item.el.setAttribute('alt', translatedAll[cursor]);
    }
    cursor += 1;
  }

  return {
    translatedHtml: root.innerHTML,
    translatedTitle,
  };
}
