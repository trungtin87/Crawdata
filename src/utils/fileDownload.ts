export function slugifyFilenamePart(input: string): string {
  const normalized = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);

  return normalized || 'media';
}

export function buildAutoUniqueFilename(params: {
  platform: string;
  title: string;
  ext: string;
}): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const timePart = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);

  const safePlatform = slugifyFilenamePart(params.platform || 'web').slice(0, 14);
  const safeTitle = slugifyFilenamePart(params.title || 'clip');
  const cleanExt = params.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';

  return `${safePlatform}_${safeTitle}_${datePart}_${timePart}_${rand}.${cleanExt}`;
}

function extFromContentType(ct: string, fallbackExt: string): string {
  const lower = ct.toLowerCase();
  if (lower.includes('video/mp4')) return 'mp4';
  if (lower.includes('video/webm')) return 'webm';
  if (lower.includes('video/quicktime')) return 'mov';
  if (lower.includes('image/jpeg') || lower.includes('image/jpg')) return 'jpg';
  if (lower.includes('image/png')) return 'png';
  if (lower.includes('image/webp')) return 'webp';
  if (lower.includes('image/gif')) return 'gif';
  if (lower.includes('image/avif')) return 'avif';
  if (lower.includes('application/zip')) return 'zip';
  return fallbackExt;
}

export async function fetchAuthenticatedBlob(params: {
  endpointUrl: string;
  filename: string;
  fallbackExt: string;
}): Promise<{ blob: Blob; filename: string }> {
  const resp = await fetch(params.endpointUrl, {
    credentials: 'include',
  });

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();

  if (!resp.ok) {
    let errText = `Tải tệp thất bại (HTTP ${resp.status}).`;
    if (contentType.includes('application/json')) {
      try {
        const json = (await resp.json()) as { error?: string };
        if (json.error) errText = json.error;
      } catch {
        // ignore
      }
    }
    throw new Error(errText);
  }

  // Prevent saving an auth/error HTML page disguised as a media or zip file
  if (contentType.includes('text/html')) {
    throw new Error('Phiên tải tệp trả về trang HTML thay vì dữ liệu nhị phân. Hãy thử tải lại trang hoặc dùng nút Lưu kho.');
  }

  const blob = await resp.blob();
  if (blob.size === 0) {
    throw new Error('Tệp tải về bị rỗng (0 byte).');
  }

  const realExt = extFromContentType(contentType || blob.type, params.fallbackExt);
  const dotIdx = params.filename.lastIndexOf('.');
  const baseName = dotIdx > 0 ? params.filename.slice(0, dotIdx) : params.filename;
  const finalFilename = `${baseName}.${realExt}`;

  return { blob, filename: finalFilename };
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 15000);
}

export async function downloadAuthenticatedBlob(params: {
  endpointUrl: string;
  filename: string;
  fallbackExt: string;
  expectedKind: 'image' | 'video' | 'zip' | 'any';
}): Promise<string> {
  const { blob, filename } = await fetchAuthenticatedBlob({
    endpointUrl: params.endpointUrl,
    filename: params.filename,
    fallbackExt: params.fallbackExt,
  });
  triggerBrowserBlobDownload(blob, filename);
  return filename;
}
