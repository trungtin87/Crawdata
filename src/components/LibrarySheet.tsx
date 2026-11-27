import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Film,
  Folder,
  FolderTree,
  Image as ImageIcon,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { ClipDetail, ClipMetadata, SavedMediaRecord } from '../types';
import {
  apiDeleteClip,
  apiDeleteMedia,
  apiDownloadClipZip,
  apiGetClipDetail,
} from '../utils/apiClient';
import { downloadAuthenticatedBlob } from '../utils/fileDownload';
import { renderOfflineMarkdownToHtml } from '../utils/markdownPreview';

interface LibrarySheetProps {
  clips: ClipMetadata[];
  savedMedia: SavedMediaRecord[];
  initialSelectedFolder: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const LibrarySheet: React.FC<LibrarySheetProps> = ({
  clips,
  savedMedia,
  initialSelectedFolder,
  onClose,
  onRefresh,
  onNotify,
}) => {
  const [tab, setTab] = useState<'clips' | 'media'>('clips');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(initialSelectedFolder);
  const [clipDetail, setClipDetail] = useState<ClipDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailView, setDetailView] = useState<'preview' | 'source' | 'tree'>('preview');
  const [copiedMd, setCopiedMd] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialSelectedFolder) {
      setTab('clips');
      setSelectedFolder(initialSelectedFolder);
    }
  }, [initialSelectedFolder]);

  useEffect(() => {
    if (!selectedFolder) {
      setClipDetail(null);
      return;
    }
    let cancelled = false;
    setIsLoadingDetail(true);
    apiGetClipDetail(selectedFolder)
      .then((data) => {
        if (!cancelled) setClipDetail(data);
      })
      .catch((err) => {
        if (!cancelled) onNotify(err instanceof Error ? err.message : 'Lỗi đọc thư mục.', true);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFolder, onNotify]);

  const renderedPreviewHtml = useMemo(() => {
    if (!clipDetail) return '';
    return renderOfflineMarkdownToHtml(
      clipDetail.markdown,
      clipDetail.metadata.folderName,
      clipDetail.assetUrlMap
    );
  }, [clipDetail]);

  const handleDeleteClip = async (folderName: string) => {
    try {
      await apiDeleteClip(folderName);
      if (selectedFolder === folderName) setSelectedFolder(null);
      onNotify(`Đã xóa thư mục ${folderName}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi xóa.', true);
    }
  };

  const handleDeleteMedia = async (item: SavedMediaRecord) => {
    try {
      await apiDeleteMedia(item);
      onNotify(`Đã xóa ${item.filename}`);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi xóa media.', true);
    }
  };

  const handleDownloadZip = async (folderName: string) => {
    setDownloadingKey(`zip_${folderName}`);
    try {
      const savedName = await apiDownloadClipZip(folderName);
      onNotify(`Đã tải gói ${savedName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi tải tệp ZIP.', true);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleDownloadSavedMedia = async (item: SavedMediaRecord) => {
    setDownloadingKey(`media_${item.id}`);
    try {
      if (item.downloadPath.startsWith('blob:')) {
        const a = document.createElement('a');
        a.href = item.downloadPath;
        a.download = item.filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        window.setTimeout(() => document.body.removeChild(a), 1000);
        onNotify(`Đã tải về máy: ${item.filename}`);
        return;
      }
      const savedName = await downloadAuthenticatedBlob({
        endpointUrl: item.downloadPath,
        filename: item.filename,
        fallbackExt: item.format,
        expectedKind: 'any',
      });
      onNotify(`Đã tải về máy: ${savedName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi tải tệp về máy.', true);
    } finally {
      setDownloadingKey(null);
    }
  };

  const handleCopyMarkdown = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1500);
    } catch {
      onNotify('Không thể sao chép Markdown.', true);
    }
  };

  return (
    <div className="notranslate flex h-full flex-col bg-white dark:bg-zinc-900" translate="no">
      {/* Drag handle on mobile */}
      <div className="flex justify-center pt-2.5 lg:hidden">
        <div className="h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
      </div>

      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div className="flex min-w-0 items-center gap-2">
          {selectedFolder && tab === 'clips' && (
            <button
              type="button"
              onClick={() => setSelectedFolder(null)}
              aria-label="Quay lại danh sách"
              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-zinc-900 dark:text-zinc-100">
              {selectedFolder && tab === 'clips' ? selectedFolder : 'Thư viện ngoại tuyến'}
            </h2>
            <p className="font-mono-code text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
              {clips.length} bài viết .md · {savedMedia.length} tệp media
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng Thư viện"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Top segmented switch when not inside detail */}
      {!(selectedFolder && tab === 'clips') && (
        <div className="border-b border-zinc-200/80 px-4 py-2.5 dark:border-zinc-800">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
            <button
              type="button"
              onClick={() => setTab('clips')}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'clips'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Bài viết .md ({clips.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('media')}
              className={`min-h-[36px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === 'media'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              Kho Media ({savedMedia.length})
            </button>
          </div>
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {tab === 'clips' && selectedFolder ? (
          isLoadingDetail || !clipDetail ? (
            <div className="flex flex-col items-center justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-blue-700 dark:text-blue-400" />
              <p className="mt-2 text-xs text-zinc-500">Đang đọc index.md và assets/...</p>
            </div>
          ) : (
            <div>
              {/* Action bar for folder */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800">
                <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
                  <button
                    type="button"
                    onClick={() => setDetailView('preview')}
                    className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      detailView === 'preview'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span>Đọc</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailView('source')}
                    className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      detailView === 'source'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>index.md</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailView('tree')}
                    className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                      detailView === 'tree'
                        ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                        : 'text-zinc-600 dark:text-zinc-400'
                    }`}
                  >
                    <FolderTree className="h-3.5 w-3.5" />
                    <span>Thư mục</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleDownloadZip(clipDetail.metadata.folderName)}
                    disabled={downloadingKey === `zip_${clipDetail.metadata.folderName}`}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600"
                  >
                    {downloadingKey === `zip_${clipDetail.metadata.folderName}` ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Archive className="h-3.5 w-3.5" />
                    )}
                    <span>Tải .zip</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyMarkdown(clipDetail.markdown)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    {copiedMd ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedMd ? 'Đã chép' : 'Chép .md'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteClip(clipDetail.metadata.folderName)}
                    aria-label="Xóa thư mục bài viết"
                    className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-zinc-200 text-red-600 hover:bg-red-50 dark:border-zinc-700 dark:text-red-400 dark:hover:bg-red-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {clipDetail.metadata.assetsFailed > 0 && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Có {clipDetail.metadata.assetsFailed} ảnh bị chặn hotlink hoặc lỗi mạng khi tải. Bài viết vẫn hoàn tất index.md đầy đủ; xem chi tiết trong tab Thư mục.
                  </span>
                </div>
              )}

              {detailView === 'preview' && (
                <div
                  className="clip-prose mt-4 pb-8 text-zinc-800 dark:text-zinc-200"
                  dangerouslySetInnerHTML={{ __html: renderedPreviewHtml }}
                />
              )}

              {detailView === 'source' && (
                <pre className="mt-4 overflow-x-auto rounded-xl border border-zinc-200 bg-zinc-950 p-4 font-mono-code text-xs leading-relaxed text-zinc-100 dark:border-zinc-800">
                  {clipDetail.markdown}
                </pre>
              )}

              {detailView === 'tree' && (
                <div className="mt-4 space-y-4">
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 font-mono-code text-xs dark:border-zinc-800 dark:bg-zinc-950">
                    <div className="flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100">
                      <Folder className="h-4 w-4 text-blue-600" />
                      <span>WebClips/{clipDetail.metadata.folderName}/</span>
                    </div>
                    <div className="mt-2 space-y-1.5 pl-5 text-zinc-700 dark:text-zinc-300">
                      <div>├── index.md</div>
                      <div>├── assets/ ({clipDetail.files.length} tệp)</div>
                      {clipDetail.files.map((f) => (
                        <div key={f.name} className="flex items-center justify-between pl-5 text-zinc-500 dark:text-zinc-400">
                          <span>└── {f.name}</span>
                          <span className="tabular-nums">{formatBytes(f.sizeBytes)}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {clipDetail.metadata.assetLogs.length > 0 && (
                    <div>
                      <h3 className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                        Nhật ký tải ảnh cục bộ ({clipDetail.metadata.assetLogs.length})
                      </h3>
                      <div className="mt-2 divide-y divide-zinc-200 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                        {clipDetail.metadata.assetLogs.map((log) => (
                          <div key={log.index} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-mono-code text-zinc-800 dark:text-zinc-200">
                                {log.localRelPath || log.originalUrl}
                              </p>
                              {log.error && (
                                <p className="mt-0.5 text-[11px] text-red-600 dark:text-red-400">
                                  Lỗi: {log.error}
                                </p>
                              )}
                            </div>
                            <span
                              className={`shrink-0 font-medium ${
                                log.status === 'ok'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {log.status === 'ok' ? formatBytes(log.sizeBytes) : 'Lỗi tải'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        ) : tab === 'clips' ? (
          clips.length === 0 ? (
            <div className="py-12 text-center">
              <Folder className="mx-auto h-8 w-8 text-zinc-300 dark:text-zinc-600" />
              <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
                Chưa có bài viết .md nào được lưu
              </p>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                Mở một bài viết bất kỳ và bấm nút Lưu .md ở thanh đáy để tạo thư mục độc lập.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
              {clips.map((clip) => (
                <div key={clip.folderName} className="flex items-start gap-3 py-3.5 first:pt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedFolder(clip.folderName)}
                    className="flex min-w-0 flex-1 items-start gap-3 text-left"
                  >
                    <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800">
                      {clip.thumbnailFile ? (
                        <img
                          src={
                            clip.thumbnailUrl ||
                            `/api/clips/${encodeURIComponent(clip.folderName)}/assets/${encodeURIComponent(clip.thumbnailFile)}`
                          }
                          alt={clip.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-zinc-400">
                          <Folder className="h-6 w-6" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {clip.title}
                      </p>
                      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                        {clip.siteName} · {clip.clippedAt.slice(0, 10)} · {clip.assetsDownloaded} ảnh
                        {clip.translated ? ` · Đã dịch (${clip.language})` : ''}
                        {clip.assetsFailed > 0 ? ` · ${clip.assetsFailed} ảnh lỗi` : ''}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteClip(clip.folderName)}
                    aria-label={`Xóa ${clip.title}`}
                    className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )
        ) : savedMedia.length === 0 ? (
          <div className="py-12 text-center">
            <ImageIcon className="mx-auto h-8 w-8 text-zinc-300 dark:text-zinc-600" />
            <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Kho Media cục bộ đang trống
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Vào mục Media khi đang duyệt Pinterest, X hoặc web để tải ảnh gốc về kho.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
            {savedMedia.map((item) => {
              const isImage = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'].includes(item.format);
              return (
                <div key={item.id} className="flex items-center gap-3 py-3 first:pt-1">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800">
                    {isImage ? (
                      <img
                        src={item.downloadPath}
                        alt={item.filename}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-400">
                        <Film className="h-5 w-5" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono-code text-xs font-medium text-zinc-900 dark:text-zinc-100">
                      {item.platform}/{item.filename}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                      {item.format.toUpperCase()} · {formatBytes(item.sizeBytes)} · {item.savedAt.slice(0, 10)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDownloadSavedMedia(item)}
                      disabled={downloadingKey === `media_${item.id}`}
                      aria-label={`Tải xuống ${item.filename}`}
                      className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-blue-700 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                    >
                      {downloadingKey === `media_${item.id}` ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMedia(item)}
                      aria-label={`Xóa ${item.filename}`}
                      className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
