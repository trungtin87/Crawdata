export type CookiePlatform = 'pinterest' | 'x' | 'tiktok' | 'general';

export interface CookieVault {
  pinterest: string;
  x: string;
  tiktok: string;
  general: string;
}

const STORAGE_KEY = 'localclip_cookie_vault_v1';

export const EMPTY_COOKIE_VAULT: CookieVault = {
  pinterest: '',
  x: '',
  tiktok: '',
  general: '',
};

export function loadCookieVault(): CookieVault {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_COOKIE_VAULT };
    const parsed = JSON.parse(raw) as Partial<CookieVault>;
    return {
      pinterest: typeof parsed.pinterest === 'string' ? parsed.pinterest : '',
      x: typeof parsed.x === 'string' ? parsed.x : '',
      tiktok: typeof parsed.tiktok === 'string' ? parsed.tiktok : '',
      general: typeof parsed.general === 'string' ? parsed.general : '',
    };
  } catch {
    return { ...EMPTY_COOKIE_VAULT };
  }
}

export function saveCookieVault(vault: CookieVault): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(vault));
  } catch {
    // ignore storage quota errors
  }
}

export function countCookiePairs(cookieStr: string): number {
  const trimmed = cookieStr.trim();
  if (!trimmed) return 0;
  return trimmed
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.includes('=') && s.indexOf('=') > 0).length;
}

export function hasAnyCookie(vault: CookieVault): boolean {
  return (
    Boolean(vault.pinterest.trim()) ||
    Boolean(vault.x.trim()) ||
    Boolean(vault.tiktok.trim()) ||
    Boolean(vault.general.trim())
  );
}

export function detectCookieTargetPlatform(urlOrDomain: string): CookiePlatform {
  const lower = urlOrDomain.toLowerCase();
  if (lower.includes('pinterest.') || lower.includes('pin.it') || lower.includes('pinimg.com')) {
    return 'pinterest';
  }
  if (
    lower === 'x.com' ||
    lower.includes('.x.com') ||
    lower.includes('//x.com') ||
    lower.includes('twitter.com') ||
    lower.includes('twimg.com') ||
    lower.includes('t.co')
  ) {
    return 'x';
  }
  if (lower.includes('tiktok.com') || lower.includes('tiktokv.com')) {
    return 'tiktok';
  }
  return 'general';
}

export function resolveCookieForUrl(vault: CookieVault, targetUrl: string): string {
  const target = detectCookieTargetPlatform(targetUrl);
  if (target !== 'general' && vault[target].trim()) {
    return vault[target].trim();
  }
  return vault.general.trim();
}

function guessPlatformFromCookieNames(pairs: Array<{ name: string; value: string }>): CookiePlatform {
  const names = new Set(pairs.map((p) => p.name.toLowerCase()));
  if (names.has('_pinterest_sess') || names.has('_auth') && names.has('csrftoken') && names.has('_pinterest_ct_rt')) {
    return 'pinterest';
  }
  if (names.has('_pinterest_sess') || names.has('_pinterest_pfob')) {
    return 'pinterest';
  }
  if (names.has('auth_token') || names.has('ct0') || names.has('twid')) {
    return 'x';
  }
  if (names.has('ttwid') || names.has('sessionid_ss') || names.has('tt_chain_token') || names.has('msToken'.toLowerCase())) {
    return 'tiktok';
  }
  return 'general';
}

function pairsToHeader(pairs: Array<{ name: string; value: string }>): string {
  const map = new Map<string, string>();
  for (const { name, value } of pairs) {
    const k = name.trim();
    const v = value.trim();
    if (!k) continue;
    map.set(k, v);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function mergeCookieHeaderStrings(existing: string, incoming: string): string {
  const map = new Map<string, string>();
  for (const source of [existing, incoming]) {
    for (const part of source.split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
      }
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export interface ParsedCookieImport {
  byPlatform: Partial<Record<CookiePlatform, string>>;
  totalCount: number;
  formatLabel: string;
}

export function parseUniversalCookieInput(
  rawInput: string,
  fallbackPlatform: CookiePlatform = 'general'
): ParsedCookieImport {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { byPlatform: {}, totalCount: 0, formatLabel: 'Trống' };
  }

  // 1. JSON Array / Object (Cookie-Editor, EditThisCookie, Chrome DevTools JSON)
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cookies?: unknown }).cookies)
          ? (parsed as { cookies: unknown[] }).cookies
          : null;

      if (list) {
        const grouped: Record<CookiePlatform, Array<{ name: string; value: string }>> = {
          pinterest: [],
          x: [],
          tiktok: [],
          general: [],
        };
        let total = 0;

        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { name?: unknown; value?: unknown; domain?: unknown };
          if (typeof rec.name !== 'string' || typeof rec.value !== 'string') continue;
          const plat =
            typeof rec.domain === 'string' && rec.domain.trim()
              ? detectCookieTargetPlatform(rec.domain)
              : fallbackPlatform;
          grouped[plat].push({ name: rec.name, value: rec.value });
          total += 1;
        }

        // If all landed in general because JSON lacked domains, auto-guess from key names
        if (total > 0 && grouped.general.length === total && fallbackPlatform === 'general') {
          const guessed = guessPlatformFromCookieNames(grouped.general);
          if (guessed !== 'general') {
            grouped[guessed] = grouped.general;
            grouped.general = [];
          }
        }

        const byPlatform: Partial<Record<CookiePlatform, string>> = {};
        (Object.keys(grouped) as CookiePlatform[]).forEach((plat) => {
          if (grouped[plat].length > 0) {
            byPlatform[plat] = pairsToHeader(grouped[plat]);
          }
        });
        if (total > 0) {
          return { byPlatform, totalCount: total, formatLabel: 'JSON (Cookie-Editor)' };
        }
      }
    } catch {
      // fall through to other formats
    }
  }

  // 2. Netscape HTTP Cookie File (Get cookies.txt LOCALLY)
  const lines = trimmed.split(/\r?\n/);
  const netscapeGrouped: Record<CookiePlatform, Array<{ name: string; value: string }>> = {
    pinterest: [],
    x: [],
    tiktok: [],
    general: [],
  };
  let netscapeCount = 0;
  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;
    // Allow #HttpOnly_ prefix used by some Netscape exporters
    const normalizedLine = cleanLine.startsWith('#HttpOnly_')
      ? cleanLine.slice('#HttpOnly_'.length)
      : cleanLine;
    if (normalizedLine.startsWith('#')) continue;
    const cols = normalizedLine.split('\t');
    if (cols.length >= 7) {
      const domain = cols[0];
      const name = cols[5];
      const value = cols.slice(6).join('\t');
      if (name) {
        const plat = detectCookieTargetPlatform(domain);
        netscapeGrouped[plat].push({ name, value });
        netscapeCount += 1;
      }
    }
  }
  if (netscapeCount > 0) {
    const byPlatform: Partial<Record<CookiePlatform, string>> = {};
    (Object.keys(netscapeGrouped) as CookiePlatform[]).forEach((plat) => {
      if (netscapeGrouped[plat].length > 0) {
        byPlatform[plat] = pairsToHeader(netscapeGrouped[plat]);
      }
    });
    return { byPlatform, totalCount: netscapeCount, formatLabel: 'cookies.txt (Netscape)' };
  }

  // 3. cURL / DevTools Request Headers
  let extractedHeader = trimmed;
  let formatLabel = 'Chuỗi Cookie';

  const curlHeaderMatch =
    trimmed.match(/(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i) ||
    trimmed.match(/(?:-b|--cookie)\s+['"]([^'"]+)['"]/i) ||
    trimmed.match(/^cookie:\s*(.+)$/im);

  if (curlHeaderMatch?.[1]) {
    extractedHeader = curlHeaderMatch[1].trim();
    formatLabel = trimmed.toLowerCase().includes('curl ') ? 'Lệnh cURL DevTools' : 'Header Cookie';
  }

  // 4. Parse key=value; key2=value2
  const pairs: Array<{ name: string; value: string }> = [];
  for (const part of extractedHeader.split(/;|\r?\n/)) {
    const clean = part.trim();
    if (!clean || clean.toLowerCase().startsWith('cookie:')) continue;
    const eq = clean.indexOf('=');
    if (eq > 0) {
      const name = clean.slice(0, eq).trim();
      const value = clean.slice(eq + 1).trim();
      if (name && !/\s/.test(name)) {
        pairs.push({ name, value });
      }
    }
  }

  if (pairs.length === 0) {
    return { byPlatform: {}, totalCount: 0, formatLabel: 'Không hợp lệ' };
  }

  const guessed = guessPlatformFromCookieNames(pairs);
  const targetPlatform = guessed !== 'general' ? guessed : fallbackPlatform;
  return {
    byPlatform: { [targetPlatform]: pairsToHeader(pairs) },
    totalCount: pairs.length,
    formatLabel,
  };
}
