import JSZip from 'jszip';
import {
  Archive,
  Check,
  Copy,
  Download,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Play,
  Square,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DetectedMediaItem } from '../types';
import { apiDownloadMediaDirect, apiFetchMediaBlob, apiSaveMedia } from '../utils/apiClient';
import { type CookieVault, resolveCookieForUrl } from '../utils/cookieStore';
import {
  buildAutoUniqueFilename,
  slugifyFilenamePart,
  triggerBrowserBlobDownload,
} from '../utils/fileDownload';
import { detectRuntimeMode } from '../utils/staticBrowserEngine';
import { BatchDownloadPanel } from './BatchDownloadPanel';

interface MediaSheetProps {
  items: DetectedMediaItem[];
  pageUrl: string;
  cookieVault: CookieVault;
  adBlockEnabled: boolean;
  initialTab?: 'page' | 'batch';
  onClose: () => void;
  onSavedMedia: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const MediaSheet: React.FC<MediaSheetProps> = ({
  items,
  pageUrl,
  cookieVault,
  adBlockEnabled,
  initialTab = 'page',
  onClose,
  onSavedMedia,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'page' | 'batch'>(initialTab);
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>('all');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [previewVideoId, setPreviewVideoId] = useState<string | null>(null);
  const [ytQuality, setYtQuality] = useState<'highest' | '1080p' | '720p' | '480p' | '360p'>('highest');
  const [isStaticMode, setIsStaticMode] = useState(false);
  const [bulkState, setBulkState] = useState<{
    active: boolean;
    mode: 'direct' | 'zip';
    done: number;
    total: number;
    failed: number;
  } | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(80);
  const bulkTokenRef = useRef(0);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setVisibleLimit(80);
  }, [items, filter]);

  useEffect(() => {
    detectRuntimeMode().then((m) => setIsStaticMode(m === 'static'));
    return () => {
      bulkTokenRef.current += 1;
    };
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'all') return items;
    if (filter === 'image') return items.filter((i) => i.type === 'image');
    return items.filter((i) => i.type === 'video' || i.type === 'stream');
  }, [items, filter]);

  const downloadableFiltered = useMemo(() => {
    return filtered.filter((item) => {
      const isYt = item.platform === 'youtube' && item.type === 'stream';
      if (isYt && isStaticMode) return false;
      return item.type !== 'stream' || isYt;
    });
  }, [filtered, isStaticMode]);

  const isYouTubeVideoItem = (item: DetectedMediaItem) =>
    item.platform === 'youtube' && item.type === 'stream';

  const handleSaveToVault = async (item: DetectedMediaItem) => {
    setSavingId(item.id);
    try {
      const saved = await apiSaveMedia({
        url: item.url,
        platform: item.platform,
        title: item.title,
        type: item.type,
        quality: ytQuality,
        referer: pageUrl,
        cookie: resolveCookieForUrl(cookieVault, pageUrl || item.url),
      });
      onNotify(`Đã lưu tệp ${saved.filename || ''} vào kho Media/${item.platform}`);
      onSavedMedia();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi lưu media vào kho.', true);
    } finally {
      setSavingId(null);
    }
  };

  const handleDirectDeviceDownload = async (item: DetectedMediaItem) => {
    setDownloadingId(item.id);
    try {
      const isYtVideo = isYouTubeVideoItem(item);
      const isDirectVideo = item.type === 'video' || isYtVideo;
      const autoName = buildAutoUniqueFilename({
        platform: item.platform,
        title: item.title,
        ext: isDirectVideo ? 'mp4' : item.format || 'jpg',
      });

      const finalName = await apiDownloadMediaDirect({
        url: item.url,
        platform: item.platform,
        title: item.title,
        type: item.type,
        format: item.format,
        quality: ytQuality,
        referer: pageUrl,
        autoName,
      });
      onNotify(`Đã tải về máy: ${finalName}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi khi tải tệp về máy.', true);
    } finally {
      setDownloadingId(null);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      onNotify('Không thể sao chép vào clipboard.', true);
    }
  };

  const handleStopBulk = () => {
    bulkTokenRef.current += 1;
    setBulkState((prev) => (prev ? { ...prev, active: false } : null));
    onNotify('Đã dừng tải toàn bộ.');
  };

  const handleBulkDownload = async (mode: 'direct' | 'zip') => {
    if (downloadableFiltered.length === 0) {
      onNotify('Không có tệp hợp lệ để tải trong bộ lọc hiện tại.', true);
      return;
    }

    const token = ++bulkTokenRef.current;
    const targets = downloadableFiltered;
    setBulkState({ active: true, mode, done: 0, total: targets.length, failed: 0 });

    const zip = mode === 'zip' ? new JSZip() : null;
    const usedNames = new Set<string>();
    let okCount = 0;
    let failCount = 0;

    for (let i = 0; i < targets.length; i += 1) {
      if (bulkTokenRef.current !== token) return;
      const item = targets[i];
      const isYtVideo = isYouTubeVideoItem(item);
      const isDirectVideo = item.type === 'video' || isYtVideo;
      const autoName = buildAutoUniqueFilename({
        platform: item.platform,
        title: item.title,
        ext: isDirectVideo ? 'mp4' : item.format || 'jpg',
      });

      try {
        const { blob, filename } = await apiFetchMediaBlob({
          url: item.url,
          platform: item.platform,
          title: item.title,
          type: item.type,
          format: item.format,
          quality: ytQuality,
          referer: pageUrl,
          autoName,
        });

        if (bulkTokenRef.current !== token) return;

        if (mode === 'direct') {
          triggerBrowserBlobDownload(blob, filename);
          await new Promise((r) => window.setTimeout(r, 380));
        } else if (zip) {
          let uniqueZipName = filename;
          if (usedNames.has(uniqueZipName)) {
            const dot = uniqueZipName.lastIndexOf('.');
            const base = dot > 0 ? uniqueZipName.slice(0, dot) : uniqueZipName;
            const ext = dot > 0 ? uniqueZipName.slice(dot) : '';
            let n = 2;
            while (usedNames.has(`${base}-${n}${ext}`)) n += 1;
            uniqueZipName = `${base}-${n}${ext}`;
          }
          usedNames.add(uniqueZipName);
          zip.file(uniqueZipName, blob);
        }
        okCount += 1;
      } catch {
        failCount += 1;
      }

      if (bulkTokenRef.current !== token) return;
      setBulkState({ active: true, mode, done: okCount + failCount, total: targets.length, failed: failCount });
    }

    if (bulkTokenRef.current !== token) return;

    if (mode === 'zip' && zip && okCount > 0) {
      try {
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const hostSlug = pageUrl
          ? slugifyFilenamePart(new URL(pageUrl).pathname.replace(/\//g, '_') || new URL(pageUrl).hostname)
          : 'channel_media';
        const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        triggerBrowserBlobDownload(zipBlob, `${hostSlug}_${stamp}.zip`);
        onNotify(`Đã nén và tải gói ZIP gồm ${okCount} tệp${failCount > 0 ? ` (${failCount} lỗi)` : ''}.`);
      } catch {
        onNotify('Không thể tạo tệp nén ZIP.', true);
      }
    } else {
      onNotify(
        failCount === 0
          ? `Đã tải xong toàn bộ ${okCount} tệp ở độ phân giải cao nhất.`
          : `Hoàn tất tải ${okCount} tệp · ${failCount} tệp lỗi.`,
        okCount === 0 && failCount > 0
      );
    }

    setBulkState(null);
  };

  return (
    <div className="notranslate flex h-full flex-col bg-white dark:bg-zinc-900" translate="no">
      <div className="flex justify-center pt-2.5 lg:hidden">
        <div className="h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
      </div>

      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {activeTab === 'batch' ? 'Tải hàng loạt từ tệp .txt' : 'Media phát hiện trên trang'}
          </h2>
          <p className="font-mono-code text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
            {activeTab === 'batch'
              ? 'Mặc định độ phân giải cao nhất · Tự đặt tên chống trùng'
              : `${items.length} tệp nhận diện được · Tự đặt tên chống trùng`}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng bảng Media"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Primary Mode Switch: Page Media vs Batch .txt */}
      <div className="border-b border-zinc-200/80 px-4 py-2.5 dark:border-zinc-800">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTab('page')}
            className={`min-h-[36px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'page'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Media trang này ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('batch')}
            className={`min-h-[36px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'batch'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            Tải hàng loạt (.txt)
          </button>
        </div>

        {activeTab === 'page' && (
          <>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
              {(
                [
                  { id: 'all', label: `Tất cả (${items.length})` },
                  { id: 'image', label: `Ảnh (${items.filter((i) => i.type === 'image').length})` },
                  { id: 'video', label: `Video (${items.filter((i) => i.type !== 'image').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`min-h-[32px] rounded-lg px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.id
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {downloadableFiltered.length > 1 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {bulkState?.active ? (
                  <>
                    <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-700 dark:text-blue-400" />
                      <span className="truncate font-mono-code tabular-nums">
                        {bulkState.mode === 'zip' ? 'Đang gom ZIP' : 'Đang tải'}: {bulkState.done}/{bulkState.total}
                        {bulkState.failed > 0 ? ` · ${bulkState.failed} lỗi` : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleStopBulk}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      <span>Dừng</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleBulkDownload('zip')}
                      className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>Gộp tải .zip ({downloadableFiltered.length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkDownload('direct')}
                      className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Tải rời từng tệp</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {activeTab === 'batch' ? (
        <BatchDownloadPanel
          cookieVault={cookieVault}
          adBlockEnabled={adBlockEnabled}
          onSavedMedia={onSavedMedia}
          onNotify={onNotify}
        />
      ) : (
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {filtered.length === 0 ? (
          <div className="py-12 text-center">
            <ImageIcon className="mx-auto h-8 w-8 text-zinc-300 dark:text-zinc-600" />
            <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Chưa có media nào trong nhóm này
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Dán link đầy đủ hoặc link thu gọn (pin.it, vt.tiktok.com, t.co, youtu.be) vào ô URL phía dưới.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-200/80 dark:divide-zinc-800">
            {filtered.slice(0, visibleLimit).map((item) => {
              const showFallback = !item.previewUrl || brokenImages[item.id];
              const isYtVideo = isYouTubeVideoItem(item);
              const isHlsStreamOnly = item.type === 'stream' && !isYtVideo;
              const isDirectVideo = item.type === 'video';

              return (
                <div key={item.id} className="py-3.5 first:pt-1">
                  <div className="flex gap-3">
                    <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800">
                      {showFallback ? (
                        <div className="flex h-full w-full flex-col items-center justify-center text-zinc-400">
                          {item.type === 'image' ? (
                            <ImageIcon className="h-6 w-6" />
                          ) : (
                            <Film className="h-6 w-6" />
                          )}
                          <span className="mt-1 font-mono-code text-[10px] uppercase">
                            {item.format}
                          </span>
                        </div>
                      ) : (
                        <img
                          src={item.previewUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onError={() =>
                            setBrokenImages((prev) => ({ ...prev, [item.id]: true }))
                          }
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                        {item.platform.toUpperCase()} · {item.format.toUpperCase()}
                        {item.note ? ` · ${item.note}` : ''}
                      </p>

                      {isYtVideo && (
                        <div className="mt-2 flex items-center gap-2">
                          <label
                            htmlFor={`yt-q-${item.id}`}
                            className="text-xs text-zinc-500 dark:text-zinc-400"
                          >
                            Chất lượng:
                          </label>
                          <select
                            id={`yt-q-${item.id}`}
                            value={ytQuality}
                            onChange={(e) =>
                              setYtQuality(
                                e.target.value as 'highest' | '1080p' | '720p' | '480p' | '360p'
                              )
                            }
                            className="min-h-[30px] rounded-lg border border-zinc-200 bg-zinc-50 px-2 text-xs font-medium text-zinc-800 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                          >
                            <option value="highest">Cao nhất (Mặc định)</option>
                            <option value="1080p">1080p Full HD</option>
                            <option value="720p">720p HD</option>
                            <option value="480p">480p</option>
                            <option value="360p">360p</option>
                          </select>
                        </div>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        {!isHlsStreamOnly && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleDirectDeviceDownload(item)}
                              disabled={downloadingId === item.id}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
                            >
                              {downloadingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              <span>
                                {downloadingId === item.id
                                  ? isYtVideo
                                    ? 'Đang ghép MP4...'
                                    : 'Đang tải...'
                                  : isYtVideo
                                    ? `Tải MP4 (${ytQuality === 'highest' ? 'Cao nhất' : ytQuality})`
                                    : 'Tải về máy'}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() => handleSaveToVault(item)}
                              disabled={savingId === item.id}
                              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              {savingId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Download className="h-3.5 w-3.5" />
                              )}
                              <span>Lưu kho</span>
                            </button>
                          </>
                        )}

                        {isDirectVideo && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewVideoId((prev) => (prev === item.id ? null : item.id))
                            }
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                          >
                            <Play className="h-3.5 w-3.5" />
                            <span>{previewVideoId === item.id ? 'Ẩn phát' : 'Phát thử'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCopy(item.url, item.id)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          {copiedId === item.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedId === item.id ? 'Đã chép' : 'URL gốc'}</span>
                        </button>

                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Mở liên kết media"
                          className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </div>
                  </div>

                  {previewVideoId === item.id && isDirectVideo && (
                    <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-black dark:border-zinc-800">
                      <video
                        controls
                        playsInline
                        preload="metadata"
                        poster={item.previewUrl || undefined}
                        src={
                          isStaticMode
                            ? item.url
                            : `/api/video-proxy?url=${encodeURIComponent(item.url)}&referer=${encodeURIComponent(pageUrl)}`
                        }
                        className="max-h-72 w-full"
                      />
                    </div>
                  )}
                </div>
              );
            })}
            {filtered.length > visibleLimit && (
              <div className="py-4">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + 100)}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 px-4 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  Hiển thị thêm (+{Math.min(100, filtered.length - visibleLimit)} / còn{' '}
                  {(filtered.length - visibleLimit).toLocaleString('vi-VN')} tệp)
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
};
