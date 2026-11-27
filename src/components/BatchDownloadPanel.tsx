import {
  AlertCircle,
  Archive,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileText,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  apiBrowsePage,
  apiFetchMediaBlob,
  apiSaveMedia,
} from '../utils/apiClient';
import {
  type BatchQueueItem,
  buildBatchZipBlob,
  formatBytesCompact,
  parseBatchUrlsFromText,
  pickHighestResMediaItems,
} from '../utils/batchDownloader';
import { type CookieVault, resolveCookieForUrl } from '../utils/cookieStore';
import {
  buildAutoUniqueFilename,
  triggerBrowserBlobDownload,
} from '../utils/fileDownload';
import { detectRuntimeMode } from '../utils/staticBrowserEngine';

interface BatchDownloadPanelProps {
  cookieVault: CookieVault;
  adBlockEnabled: boolean;
  onSavedMedia: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export const BatchDownloadPanel: React.FC<BatchDownloadPanelProps> = ({
  cookieVault,
  adBlockEnabled,
  onSavedMedia,
  onNotify,
}) => {
  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [isRunning, setIsRunning] = useState(false);
  const [isBuildingZip, setIsBuildingZip] = useState(false);
  const [saveToVaultAlso, setSaveToVaultAlso] = useState(false);
  const [extractScope, setExtractScope] = useState<'primary' | 'all'>('primary');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [isStaticMode, setIsStaticMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const runTokenRef = useRef(0);
  const saveToVaultRef = useRef(saveToVaultAlso);
  const extractScopeRef = useRef(extractScope);
  const cookieVaultRef = useRef(cookieVault);
  const adBlockRef = useRef(adBlockEnabled);

  useEffect(() => {
    saveToVaultRef.current = saveToVaultAlso;
  }, [saveToVaultAlso]);

  useEffect(() => {
    extractScopeRef.current = extractScope;
  }, [extractScope]);

  useEffect(() => {
    cookieVaultRef.current = cookieVault;
  }, [cookieVault]);

  useEffect(() => {
    adBlockRef.current = adBlockEnabled;
  }, [adBlockEnabled]);

  useEffect(() => {
    detectRuntimeMode().then((m) => setIsStaticMode(m === 'static'));
    return () => {
      // Cancel active queue loop if panel unmounts
      runTokenRef.current += 1;
    };
  }, []);

  const stats = useMemo(() => {
    const total = queue.length;
    const completed = queue.filter((q) => q.status === 'completed').length;
    const errors = queue.filter((q) => q.status === 'error').length;
    const active = queue.filter((q) => q.status === 'resolving' || q.status === 'downloading').length;
    const readyFiles = queue.reduce((sum, q) => sum + q.downloadedFiles.length, 0);
    const totalBytes = queue.reduce(
      (sum, q) => sum + q.downloadedFiles.reduce((s, f) => s + f.sizeBytes, 0),
      0
    );
    return { total, completed, errors, active, readyFiles, totalBytes };
  }, [queue]);

  const updateItem = (id: string, patch: Partial<BatchQueueItem>) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const processSingleItem = async (
    item: BatchQueueItem,
    token: number,
    staticMode: boolean
  ): Promise<boolean> => {
    if (runTokenRef.current !== token) return false;

    updateItem(item.id, {
      status: 'resolving',
      error: undefined,
      resolutionNote: 'Đang phân giải độ phân giải cao nhất...',
    });

    try {
      const matchedCookie = resolveCookieForUrl(cookieVaultRef.current, item.url);
      const page = await apiBrowsePage({
        queryOrUrl: item.url,
        cookie: matchedCookie,
        adBlockEnabled: adBlockRef.current,
      });

      if (runTokenRef.current !== token) return false;

      const selectedMedia = pickHighestResMediaItems(
        page,
        extractScopeRef.current,
        staticMode
      );

      if (selectedMedia.length === 0) {
        throw new Error(
          staticMode && page.platform === 'youtube'
            ? 'YouTube MP4 cần chế độ máy chủ Node + FFmpeg.'
            : 'Không tìm thấy ảnh hoặc video tải được trên liên kết này.'
        );
      }

      updateItem(item.id, {
        status: 'downloading',
        platform: page.platform.toUpperCase(),
        title: page.title || item.url,
        resolutionNote: `Độ phân giải cao nhất · ${selectedMedia.length} tệp`,
      });

      const fetchedFiles: BatchQueueItem['downloadedFiles'] = [];

      for (let i = 0; i < selectedMedia.length; i += 1) {
        if (runTokenRef.current !== token) return false;
        const media = selectedMedia[i];
        const isYtVideo = media.platform === 'youtube' && media.type === 'stream';
        const isDirectVideo = media.type === 'video' || isYtVideo;

        const autoName = buildAutoUniqueFilename({
          platform: media.platform,
          title: media.title || page.title || `batch_${item.index}`,
          ext: isDirectVideo ? 'mp4' : media.format || 'jpg',
        });

        const { blob, filename } = await apiFetchMediaBlob({
          url: media.url,
          platform: media.platform,
          title: media.title,
          type: media.type,
          format: media.format,
          quality: 'highest',
          referer: page.url,
          autoName,
        });

        if (runTokenRef.current !== token) return false;

        triggerBrowserBlobDownload(blob, filename);

        if (saveToVaultRef.current) {
          try {
            await apiSaveMedia({
              url: media.url,
              platform: media.platform,
              title: media.title,
              type: media.type,
              quality: 'highest',
              referer: page.url,
              cookie: resolveCookieForUrl(cookieVaultRef.current, page.url),
            });
            onSavedMedia();
          } catch {
            // Do not fail device download if vault copy fails
          }
        }

        fetchedFiles.push({
          filename,
          sizeBytes: blob.size,
          blob,
        });

        if (i < selectedMedia.length - 1) {
          await new Promise((r) => window.setTimeout(r, 450));
        }
      }

      const sumBytes = fetchedFiles.reduce((s, f) => s + f.sizeBytes, 0);
      updateItem(item.id, {
        status: 'completed',
        downloadedFiles: fetchedFiles,
        resolutionNote: `${fetchedFiles.length} tệp · ${formatBytesCompact(sumBytes)} · Cao nhất`,
      });
      return true;
    } catch (err) {
      updateItem(item.id, {
        status: 'error',
        error: err instanceof Error ? err.message : 'Lỗi không xác định khi tải.',
        resolutionNote: undefined,
      });
      return false;
    }
  };

  const runQueue = async (itemsToProcess: BatchQueueItem[], targetStatuses: Array<'queued' | 'error'>) => {
    const token = ++runTokenRef.current;
    const staticMode = (await detectRuntimeMode()) === 'static';
    setIsStaticMode(staticMode);
    setIsRunning(true);

    let okCount = 0;
    let errCount = 0;

    for (const item of itemsToProcess) {
      if (runTokenRef.current !== token) break;
      if (!targetStatuses.includes(item.status as 'queued' | 'error')) continue;

      const ok = await processSingleItem(item, token, staticMode);
      if (ok) okCount += 1;
      else errCount += 1;

      if (runTokenRef.current !== token) break;
      // Gentle spacing between browser download prompts
      await new Promise((r) => window.setTimeout(r, 450));
    }

    if (runTokenRef.current === token) {
      setIsRunning(false);
      if (okCount > 0 || errCount > 0) {
        onNotify(
          errCount === 0
            ? `Đã tải xong ${okCount} link ở độ phân giải cao nhất.`
            : `Hoàn tất hàng đợi: ${okCount} thành công · ${errCount} lỗi.`,
          errCount > 0 && okCount === 0
        );
      }
    }
  };

  const startBatchFromRawText = (rawText: string, label: string) => {
    const { urls, truncatedCount } = parseBatchUrlsFromText(rawText, 100);
    if (urls.length === 0) {
      onNotify('Không tìm thấy liên kết hợp lệ (http/https) trong nội dung.', true);
      return;
    }

    const newItems: BatchQueueItem[] = urls.map((url, idx) => ({
      id: `batch_${Date.now()}_${idx}`,
      index: idx + 1,
      url,
      status: 'queued',
      downloadedFiles: [],
    }));

    setSourceLabel(label);
    setQueue(newItems);
    setShowPasteBox(false);

    if (truncatedCount > 0) {
      onNotify(`Đã nạp ${urls.length} link đầu tiên (bỏ qua ${truncatedCount} link vượt giới hạn 100).`);
    } else {
      onNotify(`Đã đọc ${urls.length} link từ ${label}. Đang tự động tải ở độ phân giải cao nhất...`);
    }

    void runQueue(newItems, ['queued']);
  };

  const handleTxtFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const content = await file.text();
      startBatchFromRawText(content, file.name);
    } catch {
      onNotify('Không thể đọc tệp .txt này.', true);
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handlePause = () => {
    runTokenRef.current += 1;
    setIsRunning(false);
    setQueue((prev) =>
      prev.map((q) =>
        q.status === 'resolving' || q.status === 'downloading'
          ? { ...q, status: 'queued', resolutionNote: 'Đã tạm dừng' }
          : q
      )
    );
    onNotify('Đã tạm dừng tải hàng loạt.');
  };

  const handleResume = () => {
    if (isRunning) return;
    void runQueue(queue, ['queued']);
  };

  const handleRetryErrors = () => {
    if (isRunning) return;
    void runQueue(queue, ['error']);
  };

  const handleDownloadSampleTxt = () => {
    const sample = [
      '# Danh sách link tải hàng loạt LocalClip Browser (mỗi dòng 1 link)',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://www.tiktok.com/@tiktok/video/7106594312292453675',
      'https://images.pexels.com/photos/417074/pexels-photo-417074.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&dpr=2',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/plain;charset=utf-8' });
    triggerBrowserBlobDownload(blob, 'localclip_batch_sample.txt');
  };

  const handleDownloadAllAsZip = async () => {
    if (stats.readyFiles === 0) return;
    setIsBuildingZip(true);
    try {
      const { blob, fileCount } = await buildBatchZipBlob(queue);
      if (fileCount === 0) {
        onNotify('Chưa có tệp nào hoàn tất để nén .zip.', true);
        return;
      }
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      triggerBrowserBlobDownload(blob, `localclip_batch_${stamp}.zip`);
      onNotify(`Đã xuất gói ZIP gồm ${fileCount} tệp độ phân giải cao nhất.`);
    } catch {
      onNotify('Không thể tạo tệp nén ZIP.', true);
    } finally {
      setIsBuildingZip(false);
    }
  };

  const handleClearQueue = () => {
    runTokenRef.current += 1;
    setIsRunning(false);
    setQueue([]);
    setSourceLabel('');
  };

  const progressPct =
    stats.total > 0 ? Math.round(((stats.completed + stats.errors) / stats.total) * 100) : 0;

  return (
    <div className="notranslate flex flex-1 flex-col overflow-hidden" translate="no">
      <div className="flex-1 overflow-y-auto px-4 py-3.5">
        {/* Upload .txt Drop / Tap Zone */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".txt,text/plain"
          onChange={(e) => handleTxtFilePicked(e.target.files?.[0])}
          className="sr-only"
          id="batch-txt-upload-input"
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            const file = e.dataTransfer.files?.[0];
            void handleTxtFilePicked(file);
          }}
          className={`rounded-2xl border border-dashed p-4 transition-colors ${
            isDragOver
              ? 'border-blue-600 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
              : 'border-zinc-300 bg-zinc-50/80 dark:border-zinc-700 dark:bg-zinc-800/50'
          }`}
        >
          <div className="flex flex-col items-center text-center">
            <Upload className="h-6 w-6 text-blue-700 dark:text-blue-400" />
            <p className="mt-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Tải lên tệp .txt chứa danh sách link
            </p>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Mỗi dòng 1 link (YouTube, TikTok, Pinterest, X, ảnh/video). Tự động tải ngay ở độ phân giải cao nhất.
            </p>

            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <FileText className="h-4 w-4" />
                <span>Chọn tệp .txt &amp; Tự động tải</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                <span>{showPasteBox ? 'Ẩn ô dán link' : 'Dán link trực tiếp'}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleDownloadSampleTxt}
              className="mt-2 text-xs font-medium text-zinc-500 underline underline-offset-2 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
            >
              Tải tệp .txt mẫu
            </button>
          </div>
        </div>

        {/* Optional Paste Box */}
        {showPasteBox && (
          <div className="mt-3 rounded-2xl border border-zinc-200 bg-white p-3 dark:border-zinc-800 dark:bg-zinc-900">
            <label
              htmlFor="batch-paste-textarea"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              Dán nhiều liên kết (mỗi dòng 1 link)
            </label>
            <textarea
              id="batch-paste-textarea"
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder={'https://youtu.be/...\nhttps://vt.tiktok.com/...\nhttps://pin.it/...'}
              className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 p-2.5 font-mono-code text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => startBatchFromRawText(pasteText, 'Danh sách dán thủ công')}
                disabled={!pasteText.trim()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Tải tất cả ở độ phân giải cao nhất</span>
              </button>
            </div>
          </div>
        )}

        {/* Default Highest-Res Options */}
        <div className="mt-3 space-y-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-zinc-700 dark:text-zinc-300">
              Chất lượng mặc định
            </span>
            <span className="font-medium text-emerald-700 dark:text-emerald-400">
              Cao nhất (4K/1080p · HD · Gốc)
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-zinc-600 dark:text-zinc-400">Phạm vi mỗi link</span>
            <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
              <button
                type="button"
                onClick={() => setExtractScope('primary')}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  extractScope === 'primary'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Media chính
              </button>
              <button
                type="button"
                onClick={() => setExtractScope('all')}
                className={`min-h-[30px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  extractScope === 'all'
                    ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                Tất cả media
              </button>
            </div>
          </div>

          <label className="flex min-h-[36px] cursor-pointer items-center justify-between gap-2 text-xs text-zinc-700 dark:text-zinc-300">
            <span>Lưu thêm bản sao vào Kho Media cục bộ</span>
            <input
              type="checkbox"
              checked={saveToVaultAlso}
              onChange={(e) => setSaveToVaultAlso(e.target.checked)}
              className="h-4 w-4 accent-blue-700"
            />
          </label>

          {isStaticMode && (
            <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-400">
              Chế độ GitHub Pages tĩnh: TikTok, Pinterest, X và link ảnh/video trực tiếp tải bình thường; video YouTube MP4 ghép luồng cần chạy máy chủ cục bộ.
            </p>
          )}
        </div>

        {/* Queue Progress & Controls */}
        {queue.length > 0 && (
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {sourceLabel || 'Hàng đợi tải hàng loạt'}
                </p>
                <p className="mt-0.5 font-mono-code text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                  {stats.completed}/{stats.total} xong · {stats.errors} lỗi
                  {stats.totalBytes > 0 ? ` · ${formatBytesCompact(stats.totalBytes)}` : ''}
                </p>
              </div>
              <span className="font-mono-code text-xs font-semibold text-zinc-700 tabular-nums dark:text-zinc-300">
                {progressPct}%
              </span>
            </div>

            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
              <div
                className="h-full bg-blue-700 transition-[width] duration-200 dark:bg-blue-500"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {isRunning ? (
                <button
                  type="button"
                  onClick={handlePause}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>Dừng tải</span>
                </button>
              ) : (
                queue.some((q) => q.status === 'queued') && (
                  <button
                    type="button"
                    onClick={handleResume}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Tiếp tục tải</span>
                  </button>
                )
              )}

              {stats.errors > 0 && !isRunning && (
                <button
                  type="button"
                  onClick={handleRetryErrors}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Thử lại lỗi ({stats.errors})</span>
                </button>
              )}

              {stats.readyFiles > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadAllAsZip}
                  disabled={isBuildingZip}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                >
                  {isBuildingZip ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Archive className="h-3.5 w-3.5" />
                  )}
                  <span>Tải gói .zip ({stats.readyFiles})</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleClearQueue}
                aria-label="Xóa danh sách"
                className="ml-auto inline-flex min-h-[38px] items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 whitespace-nowrap shrink-0 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Xóa</span>
              </button>
            </div>

            {/* Per-link Queue Rows */}
            <div className="mt-3 divide-y divide-zinc-200/80 border-t border-zinc-200/80 dark:divide-zinc-800 dark:border-zinc-800">
              {queue.map((item) => {
                const isActive = item.status === 'resolving' || item.status === 'downloading';
                return (
                  <div key={item.id} className="py-3">
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 font-mono-code text-xs text-zinc-400 tabular-nums shrink-0">
                        {String(item.index).padStart(2, '0')}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          {item.title || item.url}
                        </p>
                        {item.title && (
                          <p className="mt-0.5 truncate font-mono-code text-[11px] text-zinc-400 dark:text-zinc-500">
                            {item.url}
                          </p>
                        )}
                        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                          {item.platform ? `${item.platform} · ` : ''}
                          {item.status === 'queued' && 'Đang chờ trong hàng đợi'}
                          {item.status === 'resolving' && (item.resolutionNote || 'Đang phân giải...')}
                          {item.status === 'downloading' && (item.resolutionNote || 'Đang tải về máy...')}
                          {item.status === 'completed' && (item.resolutionNote || 'Đã tải xong')}
                          {item.status === 'error' && (
                            <span className="text-red-600 dark:text-red-400">
                              {item.error || 'Tải thất bại'}
                            </span>
                          )}
                        </p>

                        {item.status === 'completed' && item.downloadedFiles.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {item.downloadedFiles.map((file, fIdx) => (
                              <button
                                key={`${item.id}_f_${fIdx}`}
                                type="button"
                                onClick={() => triggerBrowserBlobDownload(file.blob, file.filename)}
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-zinc-200 px-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                              >
                                <Download className="h-3 w-3" />
                                <span className="max-w-[180px] truncate">{file.filename}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="shrink-0 pt-0.5">
                        {isActive && (
                          <Loader2 className="h-4 w-4 animate-spin text-blue-700 dark:text-blue-400" />
                        )}
                        {item.status === 'completed' && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        )}
                        {item.status === 'error' && (
                          <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
