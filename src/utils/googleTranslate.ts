declare global {
  interface Window {
    google?: {
      translate?: {
        TranslateElement: new (
          options: {
            pageLanguage: string;
            includedLanguages?: string;
            autoDisplay?: boolean;
          },
          elementId: string
        ) => unknown;
      };
    };
    __localclipGtInit?: () => void;
  }
}

let scriptLoadPromise: Promise<void> | null = null;

function setGoogTransCookie(targetLang: string | null) {
  const val = targetLang ? `/auto/${targetLang}` : '';
  const maxAge = targetLang ? 3600 : 0;
  document.cookie = `googtrans=${val}; path=/; max-age=${maxAge}`;
  const host = window.location.hostname;
  if (host && host.includes('.')) {
    document.cookie = `googtrans=${val}; domain=.${host}; path=/; max-age=${maxAge}`;
  }
}

export function clearGoogleTranslateCookie() {
  setGoogTransCookie(null);
}

export function ensureGoogleTranslateWidget(): Promise<HTMLSelectElement> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }

  let container = document.getElementById('google_translate_element');
  if (!container) {
    container = document.createElement('div');
    container.id = 'google_translate_element';
    container.className = 'notranslate';
    container.setAttribute('translate', 'no');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '-9999px';
    container.style.opacity = '0';
    container.style.pointerEvents = 'none';
    document.body.appendChild(container);
  }

  const existingCombo = document.querySelector<HTMLSelectElement>('.goog-te-combo');
  if (existingCombo) {
    return Promise.resolve(existingCombo);
  }

  if (!scriptLoadPromise) {
    scriptLoadPromise = new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('Google Translate script timeout'));
      }, 6000);

      window.__localclipGtInit = () => {
        try {
          if (window.google?.translate?.TranslateElement) {
            new window.google.translate.TranslateElement(
              {
                pageLanguage: 'auto',
                includedLanguages: 'vi,en,ja,ko,zh-CN,zh-TW,fr,de,es,th',
                autoDisplay: false,
              },
              'google_translate_element'
            );
          }
          window.clearTimeout(timeout);
          resolve();
        } catch (err) {
          window.clearTimeout(timeout);
          reject(err);
        }
      };

      const script = document.createElement('script');
      script.src = 'https://translate.google.com/translate_a/element.js?cb=__localclipGtInit';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        scriptLoadPromise = null;
        reject(new Error('Không thể tải Google Translate Element.'));
      };
      document.head.appendChild(script);
    });
  }

  return scriptLoadPromise.then(
    () =>
      new Promise<HTMLSelectElement>((resolve, reject) => {
        const started = Date.now();
        const poll = () => {
          const combo = document.querySelector<HTMLSelectElement>('.goog-te-combo');
          if (combo) {
            resolve(combo);
            return;
          }
          if (Date.now() - started > 4000) {
            reject(new Error('Không tìm thấy bộ chọn ngôn ngữ Google Translate.'));
            return;
          }
          window.setTimeout(poll, 100);
        };
        poll();
      })
  );
}

export async function triggerGoogleTranslateOnDom(
  targetLang: string,
  canvasEl: HTMLElement | null
): Promise<boolean> {
  if (!canvasEl) return false;
  const beforeText = (canvasEl.innerText || '').trim().slice(0, 400);
  if (!beforeText) return false;

  setGoogTransCookie(targetLang);
  const combo = await ensureGoogleTranslateWidget();

  // Trigger change from blank/source to targetLang
  combo.value = targetLang;
  combo.dispatchEvent(new Event('change', { bubbles: true }));

  // Wait up to 4.5 seconds for DOM text or Google <font> nodes to update
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      window.clearTimeout(timer);
      resolve(ok);
    };

    const checkChanged = () => {
      const afterText = (canvasEl.innerText || '').trim().slice(0, 400);
      const hasGtFont = canvasEl.querySelector('font[style]') !== null || document.documentElement.classList.contains('translated-ltr');
      if ((afterText && afterText !== beforeText) || hasGtFont) {
        // Give Google Translate 250ms more to finish remaining chunks
        window.setTimeout(() => finish(true), 250);
      }
    };

    const observer = new MutationObserver(() => {
      checkChanged();
    });
    observer.observe(canvasEl, {
      childList: true,
      subtree: true,
      characterData: true,
    });

    const timer = window.setTimeout(() => {
      const afterText = (canvasEl.innerText || '').trim().slice(0, 400);
      finish(afterText !== beforeText);
    }, 4500);

    checkChanged();
  });
}

export function extractCleanHtmlFromLiveCanvas(canvasEl: HTMLElement | null, fallbackHtml: string): string {
  if (!canvasEl) return fallbackHtml;
  const clone = canvasEl.cloneNode(true) as HTMLElement;

  // Unwrap Google Translate <font> wrappers while keeping translated text intact
  clone.querySelectorAll('font').forEach((fontEl) => {
    const parent = fontEl.parentNode;
    if (!parent) return;
    while (fontEl.firstChild) {
      parent.insertBefore(fontEl.firstChild, fontEl);
    }
    parent.removeChild(fontEl);
  });

  // Remove Google Translate tooltip/iframe artifacts if any
  clone.querySelectorAll('.goog-te-spinner-pos, .skiptranslate').forEach((el) => el.remove());

  return clone.innerHTML;
}
