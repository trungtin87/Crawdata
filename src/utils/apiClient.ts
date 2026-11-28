import type {
  BrowseResult,
  ClipDetail,
  ClipMetadata,
  SavedMediaRecord,
  SearchResultItem,
} from '../types';
import {
  downloadAuthenticatedBlob,
  fetchAuthenticatedBlob,
  triggerBrowserBlobDownload,
} from './fileDownload';
import {
  detectRuntimeMode,
  staticBrowseUrl,
  staticBuildClipZipBlob,
  staticDeleteClip,
  staticDeleteMedia,
  staticGetClipDetail,
  staticListClips,
  staticListMedia,
  staticSaveArticleClip,
  staticSaveMedia,
  staticSearchWeb,
} from './staticBrowserEngine';

export async function apiBrowsePage(params: {
  queryOrUrl: string;
  cookie: string;
  adBlockEnabled: boolean;
}): Promise<BrowseResult> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticBrowseUrl(params.queryOrUrl, params.adBlockEnabled, Boolean(params.cookie?.trim()));
  }
  const resp = await fetch('/api/browse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await resp.json()) as BrowseResult & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Không thể tải trang web.');
  }
  return data;
}

export async function apiSearchWeb(query: string, site = ''): Promise<SearchResultItem[]> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticSearchWeb(query, site);
  }
  const resp = await fetch('/api/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, site }),
  });
  const data = (await resp.json()) as { results?: SearchResultItem[]; error?: string };
  if (!resp.ok) {
    throw new Error(data.error || 'Không thể thực hiện tìm kiếm.');
  }
  return data.results || [];
}

export async function apiSearchSuggest(q: string): Promise<string[]> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return [];
  }
  try {
    const resp = await fetch(`/api/search/suggest?q=${encodeURIComponent(q)}`);
    if (!resp.ok) return [];
    const data = (await resp.json()) as { suggestions?: string[] };
    return data.suggestions || [];
  } catch {
    return [];
  }
}

export async function apiSaveClip(input: {
  url: string;
  title: string;
  byline?: string;
  siteName?: string;
  html: string;
  translated: boolean;
  targetLang: string;
  cookie?: string;
}): Promise<{ metadata: ClipMetadata; markdown: string }> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticSaveArticleClip(input);
  }
  const resp = await fetch('/api/clip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await resp.json()) as { metadata?: ClipMetadata; markdown?: string; error?: string };
  if (!resp.ok || !data.metadata) {
    throw new Error(data.error || 'Không thể lưu bài viết sang Markdown.');
  }
  return { metadata: data.metadata, markdown: data.markdown || '' };
}

export async function apiListClips(): Promise<ClipMetadata[]> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticListClips();
  }
  const resp = await fetch('/api/clips');
  if (!resp.ok) return [];
  const data = (await resp.json()) as { clips?: ClipMetadata[] };
  return data.clips || [];
}

export async function apiGetClipDetail(folderName: string): Promise<ClipDetail> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticGetClipDetail(folderName);
  }
  const resp = await fetch(`/api/clips/${encodeURIComponent(folderName)}`);
  if (!resp.ok) {
    throw new Error('Không thể tải chi tiết thư mục.');
  }
  return (await resp.json()) as ClipDetail;
}

export async function apiDeleteClip(folderName: string): Promise<void> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    await staticDeleteClip(folderName);
    return;
  }
  const resp = await fetch(`/api/clips/${encodeURIComponent(folderName)}`, {
    method: 'DELETE',
  });
  if (!resp.ok) {
    throw new Error('Không thể xóa thư mục.');
  }
}

export async function apiDownloadClipZip(folderName: string): Promise<string> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    const blob = await staticBuildClipZipBlob(folderName);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${folderName}.zip`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    window.setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return `${folderName}.zip`;
  }
  return downloadAuthenticatedBlob({
    endpointUrl: `/api/clips/${encodeURIComponent(folderName)}/zip`,
    filename: `${folderName}.zip`,
    fallbackExt: 'zip',
    expectedKind: 'zip',
  });
}

export async function apiListMedia(): Promise<SavedMediaRecord[]> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticListMedia();
  }
  const resp = await fetch('/api/media');
  if (!resp.ok) return [];
  const data = (await resp.json()) as { media?: SavedMediaRecord[] };
  return data.media || [];
}

export async function apiSaveMedia(input: {
  url: string;
  platform: string;
  title: string;
  type: string;
  quality?: string;
  referer?: string;
  cookie?: string;
}): Promise<SavedMediaRecord> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    return staticSaveMedia({
      url: input.url,
      platform: input.platform,
      title: input.title,
    });
  }
  const resp = await fetch('/api/media/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = (await resp.json()) as { media?: SavedMediaRecord; error?: string };
  if (!resp.ok || !data.media) {
    throw new Error(data.error || 'Không thể tải media vào kho.');
  }
  return data.media;
}

export async function apiDeleteMedia(item: SavedMediaRecord): Promise<void> {
  const mode = await detectRuntimeMode();
  if (mode === 'static') {
    await staticDeleteMedia(item.id);
    return;
  }
  const resp = await fetch(
    `/api/media/file/${encodeURIComponent(item.platform)}/${encodeURIComponent(item.filename)}`,
    { method: 'DELETE' }
  );
  if (!resp.ok) {
    throw new Error('Không thể xóa tệp media.');
  }
}

export async function apiFetchMediaBlob(params: {
  url: string;
  platform: string;
  title: string;
  type: string;
  format: string;
  quality?: string;
  referer?: string;
  autoName: string;
}): Promise<{ blob: Blob; filename: string }> {
  const mode = await detectRuntimeMode();
  const isYtVideo = params.platform === 'youtube' && params.type === 'stream';
  const isDirectVideo = params.type === 'video' || isYtVideo;

  if (mode === 'static') {
    if (isYtVideo) {
      throw new Error(
        'Tải MP4 YouTube ghép luồng cần máy chủ Node + FFmpeg. Ở GitHub Pages tĩnh, hãy chạy npm start trên máy hoặc mở link YouTube.'
      );
    }
    let blob: Blob | null = null;
    for (const candidate of [
      params.url,
      `https://api.allorigins.win/raw?url=${encodeURIComponent(params.url)}`,
    ]) {
      try {
        const resp = await fetch(candidate, { signal: AbortSignal.timeout(7500) });
        if (!resp.ok) continue;
        const b = await resp.blob();
        if (b.size > 0 && !b.type.includes('text/html')) {
          blob = b;
          break;
        }
      } catch {
        // try next
      }
    }
    if (!blob) {
      throw new Error('Nguồn media chặn CORS trên trình duyệt tĩnh. Bạn có thể bấm URL gốc để mở trực tiếp.');
    }
    return { blob, filename: params.autoName };
  }

  let endpointUrl = '';
  if (isYtVideo) {
    endpointUrl = `/api/youtube/download?url=${encodeURIComponent(params.url)}&quality=${encodeURIComponent(params.quality || 'highest')}`;
  } else if (params.type === 'video') {
    endpointUrl = `/api/video-proxy?url=${encodeURIComponent(params.url)}&referer=${encodeURIComponent(params.referer || '')}&download=${encodeURIComponent(params.autoName.replace(/\.[^.]+$/, ''))}`;
  } else {
    endpointUrl = `/api/image-proxy?url=${encodeURIComponent(params.url)}&referer=${encodeURIComponent(params.referer || '')}&download=${encodeURIComponent(params.autoName.replace(/\.[^.]+$/, ''))}`;
  }

  return fetchAuthenticatedBlob({
    endpointUrl,
    filename: params.autoName,
    fallbackExt: isDirectVideo ? 'mp4' : params.format || 'jpg',
  });
}

export async function apiDownloadMediaDirect(params: {
  url: string;
  platform: string;
  title: string;
  type: string;
  format: string;
  quality?: string;
  referer?: string;
  autoName: string;
}): Promise<string> {
  const { blob, filename } = await apiFetchMediaBlob(params);
  triggerBrowserBlobDownload(blob, filename);
  return filename;
}
