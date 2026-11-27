import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const WEBCLIPS_DIR = path.resolve(STORAGE_ROOT, 'WebClips');
export const MEDIA_DIR = path.resolve(STORAGE_ROOT, 'Media');

const SAFE_SEGMENT_RE = /^[a-zA-Z0-9._-]+$/;

export function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  const ipv4Mapped = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(ipv4Mapped)) {
    const parts = ipv4Mapped.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL không hợp lệ.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Chỉ hỗ trợ giao thức HTTP và HTTPS.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL không được chứa thông tin xác thực nhúng.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Không được phép truy cập địa chỉ nội bộ.');
  }

  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    throw new Error('Không được phép truy cập dải IP nội bộ.');
  }

  try {
    const lookups = await dns.lookup(host, { all: true });
    for (const entry of lookups) {
      if (isPrivateOrLoopbackIp(entry.address)) {
        throw new Error('Tên miền phân giải về địa chỉ IP nội bộ không được phép.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('nội bộ')) {
      throw err;
    }
    // Let fetch handle transient DNS failures or surface a clear network message
  }

  return parsed;
}

export function resolveSafeSubpath(baseDir: string, ...segments: string[]): string {
  for (const seg of segments) {
    if (!seg || !SAFE_SEGMENT_RE.test(seg) || seg === '.' || seg === '..') {
      throw new Error('Tên thư mục hoặc tệp tin không hợp lệ.');
    }
  }
  const resolved = path.resolve(baseDir, ...segments);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Truy cập đường dẫn ngoài vùng lưu trữ bị từ chối.');
  }
  return resolved;
}

export function unwrapProxiedImageUrl(src: string, baseUrl: string): string {
  try {
    if (src.startsWith('/api/image-proxy')) {
      const fake = new URL(src, 'http://local.invalid');
      const inner = fake.searchParams.get('url');
      if (inner) return inner;
    }
    return new URL(src, baseUrl).href;
  } catch {
    return src;
  }
}
