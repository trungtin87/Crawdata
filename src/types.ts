export type PlatformId = 'pinterest' | 'x' | 'youtube' | 'tiktok' | 'web';

export interface DetectedMediaItem {
  id: string;
  platform: PlatformId;
  type: 'image' | 'video' | 'stream';
  url: string;
  originalUrl: string;
  previewUrl: string;
  title: string;
  format: string;
  note?: string;
}

export interface BrowseResult {
  url: string;
  resolvedFrom?: string;
  platform: PlatformId;
  title: string;
  byline: string;
  siteName: string;
  excerpt: string;
  articleHtml: string;
  pageHtml: string;
  mediaItems: DetectedMediaItem[];
  isProfileOrCollection?: boolean;
  adsBlockedCount?: number;
  fetchedAt: string;
}

export interface SearchResultItem {
  title: string;
  url: string;
  displayUrl: string;
  snippet: string;
}

export interface AssetDownloadResult {
  index: number;
  originalUrl: string;
  normalizedUrl: string;
  alt: string;
  localRelPath: string | null;
  filename: string | null;
  status: 'ok' | 'failed';
  sizeBytes: number;
  error?: string;
}

export interface ClipMetadata {
  folderName: string;
  title: string;
  sourceUrl: string;
  siteName: string;
  author: string;
  clippedAt: string;
  translated: boolean;
  language: string;
  assetsDownloaded: number;
  assetsFailed: number;
  excerpt: string;
  thumbnailFile: string | null;
  thumbnailUrl?: string;
  assetLogs: AssetDownloadResult[];
}

export interface ClipDetail {
  metadata: ClipMetadata;
  markdown: string;
  files: { name: string; sizeBytes: number }[];
  assetUrlMap?: Record<string, string>;
}

export interface SavedMediaRecord {
  id: string;
  platform: string;
  filename: string;
  sizeBytes: number;
  savedAt: string;
  sourceUrl: string;
  format: string;
  downloadPath: string;
}
