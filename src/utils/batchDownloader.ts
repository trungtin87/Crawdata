import JSZip from 'jszip';
import type { BrowseResult, DetectedMediaItem } from '../types';

export type BatchItemStatus =
  | 'queued'
  | 'resolving'
  | 'downloading'
  | 'completed'
  | 'error'
  | 'skipped';

export interface BatchQueueItem {
  id: string;
  index: number;
  url: string;
  status: BatchItemStatus;
  platform?: string;
  title?: string;
  resolutionNote?: string;
  downloadedFiles: Array<{
    filename: string;
    sizeBytes: number;
    blob: Blob;
  }>;
  error?: string;
}

export function parseBatchUrlsFromText(rawText: string, maxUrls = 100): {
  urls: string[];
  truncatedCount: number;
} {
  const seen = new Set<string>();
  const urls: string[] = [];

  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    // Remove inline comments only if preceded by whitespace
    const withoutComment = trimmed.replace(/\s+#.*$/, '').trim();
    const explicitMatches = withoutComment.match(/https?:\/\/[^\s"'<>]+/gi);

    if (explicitMatches && explicitMatches.length > 0) {
      for (const m of explicitMatches) {
        const cleaned = m.replace(/[),.;]+$/, '');
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          urls.push(cleaned);
        }
      }
      continue;
    }

    // Fallback: bare domain/path on a single line (e.g. youtu.be/abc or vt.tiktok.com/xyz)
    const token = withoutComment.split(/[\s,;]+/)[0]?.replace(/[),.;]+$/, '') || '';
    if (token && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/\S*)?$/.test(token)) {
      const normalized = `https://${token}`;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    }
  }

  if (urls.length > maxUrls) {
    return {
      urls: urls.slice(0, maxUrls),
      truncatedCount: urls.length - maxUrls,
    };
  }

  return { urls, truncatedCount: 0 };
}

export function pickHighestResMediaItems(
  page: BrowseResult,
  mode: 'primary' | 'all' = 'primary',
  isStaticMode = false
): DetectedMediaItem[] {
  const items = page.mediaItems || [];
  if (items.length === 0) return [];

  // In static mode (no Node + FFmpeg server), skip stream items unless fallback exists
  const downloadable = items.filter((item) => {
    if (item.platform === 'youtube' && item.type === 'stream') {
      return !isStaticMode;
    }
    return item.type !== 'stream';
  });

  if (downloadable.length === 0) return [];
  if (mode === 'all') return downloadable;

  const videos = downloadable.filter((i) => i.type === 'video' || (i.platform === 'youtube' && i.type === 'stream'));
  const images = downloadable.filter((i) => i.type === 'image');

  if (page.isProfileOrCollection) {
    if (page.platform === 'youtube') {
      const ytStreams = videos.filter((v) => v.platform === 'youtube' && v.type === 'stream');
      return ytStreams.length > 0 ? ytStreams : images;
    }
    if (page.platform === 'tiktok') {
      return videos.length > 0 ? videos : images;
    }
    // X and Pinterest profiles/boards: download all posted photos and videos
    return downloadable;
  }

  if (page.platform === 'youtube') {
    const ytStream = videos.find((v) => v.platform === 'youtube' && v.type === 'stream');
    if (ytStream) return [ytStream];
    return images.slice(0, 1);
  }

  if (page.platform === 'tiktok') {
    if (videos.length > 0) return [videos[0]];
    const slideshow = images.filter((i) => i.id.startsWith('tiktok_img_'));
    if (slideshow.length > 0) return slideshow;
    return images.slice(0, 1);
  }

  if (page.platform === 'x') {
    // Keep all videos and original-quality photos of the tweet, skip generic avatars if mixed
    const tweetMedia = downloadable.filter(
      (i) => i.id.startsWith('x_video_') || i.id.startsWith('x_photo_') || i.type === 'video'
    );
    if (tweetMedia.length > 0) return tweetMedia;
    return images.slice(0, 1);
  }

  if (page.platform === 'pinterest') {
    if (videos.length > 0) return [videos[0]];
    const mainPin = images.find((i) => i.id === 'pin_main_image' || i.id === 'static_direct_img');
    return mainPin ? [mainPin] : images.slice(0, 1);
  }

  // Generic web URL or direct file
  if (videos.length > 0) return [videos[0]];
  return images.slice(0, 1);
}

export async function buildBatchZipBlob(
  items: BatchQueueItem[]
): Promise<{ blob: Blob; fileCount: number }> {
  const zip = new JSZip();
  const usedNames = new Set<string>();
  let fileCount = 0;

  for (const item of items) {
    for (const file of item.downloadedFiles) {
      let name = file.filename;
      if (usedNames.has(name)) {
        const dotIdx = name.lastIndexOf('.');
        const base = dotIdx > 0 ? name.slice(0, dotIdx) : name;
        const ext = dotIdx > 0 ? name.slice(dotIdx) : '';
        let n = 2;
        while (usedNames.has(`${base}-${n}${ext}`)) n += 1;
        name = `${base}-${n}${ext}`;
      }
      usedNames.add(name);
      zip.file(name, file.blob);
      fileCount += 1;
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  return { blob, fileCount };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
