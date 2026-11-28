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

export function sanitizeCookieHeader(raw: string): string {
  const cleaned = raw.replace(/[\r\n\0]+/g, ' ').trim();
  if (!cleaned) return '';
  const map = new Map<string, string>();
  for (const part of cleaned.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && !/[\s;=]/.test(key)) {
        map.set(key, val);
      }
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function loadCookieVault(): CookieVault {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...EMPTY_COOKIE_VAULT };
    const parsed = JSON.parse(raw) as Partial<CookieVault>;
    return {
      pinterest: typeof parsed.pinterest === 'string' ? sanitizeCookieHeader(parsed.pinterest) : '',
      x: typeof parsed.x === 'string' ? sanitizeCookieHeader(parsed.x) : '',
      tiktok: typeof parsed.tiktok === 'string' ? sanitizeCookieHeader(parsed.tiktok) : '',
      general: typeof parsed.general === 'string' ? sanitizeCookieHeader(parsed.general) : '',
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
    return sanitizeCookieHeader(vault[target]);
  }
  return sanitizeCookieHeader(vault.general);
}

export function inspectCookieQuality(
  platform: CookiePlatform,
  cookieStr: string
): { hasKeys: boolean; keyCount: number; warning?: string; keyPreview: string } {
  const clean = sanitizeCookieHeader(cookieStr);
  if (!clean) {
    return { hasKeys: false, keyCount: 0, keyPreview: '' };
  }
  const names = new Set<string>();
  for (const part of clean.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) names.add(part.slice(0, eq).trim());
  }
  const lowerNames = new Set(Array.from(names).map((n) => n.toLowerCase()));
  const keyPreview = Array.from(names).slice(0, 5).join(', ');

  if (platform === 'x') {
    const hasAuth = lowerNames.has('auth_token');
    const hasCt0 = lowerNames.has('ct0');
    if (!hasAuth || !hasCt0) {
      const missing = [!hasAuth ? 'auth_token' : '', !hasCt0 ? 'ct0' : ''].filter(Boolean).join(' và ');
      return {
        hasKeys: true,
        keyCount: names.size,
        keyPreview,
        warning: `Thiếu ${missing} — X bắt buộc cả auth_token lẫn ct0 (lấy bằng Cookie-Editor hoặc F12 → Application → Cookies trên x.com).`,
      };
    }
  }

  if (platform === 'pinterest') {
    if (!lowerNames.has('_pinterest_sess') && !lowerNames.has('_auth')) {
      return {
        hasKeys: true,
        keyCount: names.size,
        keyPreview,
        warning:
          'Chưa thấy _pinterest_sess (HttpOnly). Nếu bạn chạy document.cookie ở Console sẽ bị thiếu khóa này — hãy chép từ Cookie-Editor hoặc F12 → Application → Cookies.',
      };
    }
  }

  return { hasKeys: true, keyCount: names.size, keyPreview };
}

function guessPlatformFromCookieNames(pairs: Array<{ name: string; value: string }>): CookiePlatform {
  const names = new Set(pairs.map((p) => p.name.toLowerCase()));
  if (
    names.has('_pinterest_sess') ||
    names.has('_pinterest_pfob') ||
    (names.has('_auth') && names.has('csrftoken') && names.has('_pinterest_ct_rt'))
  ) {
    return 'pinterest';
  }
  if (names.has('auth_token') || names.has('ct0') || names.has('twid')) {
    return 'x';
  }
  if (names.has('ttwid') || names.has('sessionid_ss') || names.has('tt_chain_token') || names.has('mstoken')) {
    return 'tiktok';
  }
  return 'general';
}

function stripOptionalQuotes(val: string): string {
  const t = val.trim();
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")))) {
    return t.slice(1, -1);
  }
  return t;
}

function pairsToHeader(pairs: Array<{ name: string; value: string }>): string {
  const map = new Map<string, string>();
  for (const { name, value } of pairs) {
    const k = name.trim();
    const v = value.replace(/[\r\n]+/g, '').trim();
    if (!k || /[\s;=]/.test(k)) continue;
    map.set(k, v);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

export function mergeCookieHeaderStrings(existing: string, incoming: string): string {
  const map = new Map<string, string>();
  for (const source of [existing, incoming]) {
    for (const part of source.replace(/[\r\n]+/g, ' ').split(';')) {
      const trimmed = part.trim();
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        const k = trimmed.slice(0, eq).trim();
        const v = trimmed.slice(eq + 1).trim();
        if (k && !/[\s;=]/.test(k)) {
          map.set(k, v);
        }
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

function isLikelyDomainColumn(val: string): boolean {
  const v = val.trim().toLowerCase();
  if (!v || v.includes(' ')) return false;
  return v === 'localhost' || /^\.?[a-z0-9.-]+\.[a-z]{2,}$/.test(v);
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
      // fall through
    }
  }

  // 2. Tab-separated formats: distinguish Netscape cookies.txt vs Chrome DevTools Application -> Cookies table!
  const lines = trimmed.split(/\r?\n/);
  const netscapeGrouped: Record<CookiePlatform, Array<{ name: string; value: string }>> = {
    pinterest: [],
    x: [],
    tiktok: [],
    general: [],
  };
  const devtoolsGrouped: Record<CookiePlatform, Array<{ name: string; value: string }>> = {
    pinterest: [],
    x: [],
    tiktok: [],
    general: [],
  };
  let netscapeCount = 0;
  let devtoolsCount = 0;

  for (const line of lines) {
    const cleanLine = line.trim();
    if (!cleanLine) continue;
    const normalizedLine = cleanLine.startsWith('#HttpOnly_')
      ? cleanLine.slice('#HttpOnly_'.length)
      : cleanLine;
    if (normalizedLine.startsWith('#')) continue;

    const cols = normalizedLine.split('\t');
    // Strict Netscape format: domain \t TRUE/FALSE \t path \t TRUE/FALSE \t unix_ts \t name \t value
    const looksLikeNetscape =
      cols.length >= 7 &&
      /^(TRUE|FALSE)$/i.test(cols[1].trim()) &&
      /^(TRUE|FALSE)$/i.test(cols[3].trim()) &&
      /^-?\d+$/.test(cols[4].trim());

    if (looksLikeNetscape) {
      const domain = cols[0];
      const name = cols[5];
      const value = cols.slice(6).join('');
      if (name) {
        const plat = detectCookieTargetPlatform(domain);
        netscapeGrouped[plat].push({ name, value });
        netscapeCount += 1;
      }
      continue;
    }

    // Chrome DevTools Application -> Cookies table copy: Name \t Value \t Domain \t Path \t Expires ...
    if (cols.length >= 3 && isLikelyDomainColumn(cols[2])) {
      const name = cols[0].trim();
      const value = cols[1].trim();
      const domain = cols[2].trim();
      if (name && name.toLowerCase() !== 'name' && !/\s/.test(name)) {
        const plat = detectCookieTargetPlatform(domain);
        devtoolsGrouped[plat].push({ name, value });
        devtoolsCount += 1;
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

  if (devtoolsCount > 0) {
    const byPlatform: Partial<Record<CookiePlatform, string>> = {};
    (Object.keys(devtoolsGrouped) as CookiePlatform[]).forEach((plat) => {
      if (devtoolsGrouped[plat].length > 0) {
        byPlatform[plat] = pairsToHeader(devtoolsGrouped[plat]);
      }
    });
    return {
      byPlatform,
      totalCount: devtoolsCount,
      formatLabel: 'Bảng DevTools (Application → Cookies)',
    };
  }

  // 3. cURL (bash or Windows cmd ^"), fetch() JSON header, or Chrome DevTools Request Headers
  let extractedHeader = trimmed;
  let formatLabel = 'Chuỗi Cookie';

  // Windows Chrome "Copy as cURL (cmd)" uses ^" wrapping and ^% escaping
  const unescapedCmd = trimmed.replace(/\^"/g, '"').replace(/\^%/g, '%').replace(/\^\r?\n/g, ' ');
  const curlHeaderMatch =
    unescapedCmd.match(/(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i) ||
    unescapedCmd.match(/(?:-b|--cookie)\s+['"]([^'"]+)['"]/i) ||
    trimmed.match(/["']cookie["']\s*:\s*["']([^"']+)["']/i) ||
    trimmed.match(/^cookie:\s*(.+)$/im) ||
    trimmed.match(/(?:^|\r?\n)cookie\r?\n([^\r\n]+)/i);

  if (curlHeaderMatch?.[1]) {
    extractedHeader = curlHeaderMatch[1].trim();
    if (trimmed.toLowerCase().includes('curl ')) {
      formatLabel = 'Lệnh cURL DevTools';
    } else if (/["']cookie["']\s*:/.test(trimmed)) {
      formatLabel = 'Copy as fetch';
    } else {
      formatLabel = 'Header Cookie';
    }
  }

  // 4. Parse key=value; key2=value2
  const pairs: Array<{ name: string; value: string }> = [];
  for (const part of extractedHeader.split(/;|\r?\n/)) {
    const clean = part.trim();
    if (!clean || /^cookie:?$/i.test(clean) || clean.toLowerCase().startsWith('cookie:')) continue;
    const eq = clean.indexOf('=');
    if (eq > 0) {
      const name = clean.slice(0, eq).trim();
      const value = stripOptionalQuotes(clean.slice(eq + 1));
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
