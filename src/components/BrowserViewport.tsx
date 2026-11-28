import DOMPurify from 'dompurify';
import {
  AppWindow,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Images,
  Languages,
  Loader2,
  Search,
  ShieldCheck,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { BrowseResult, ClipMetadata, PlatformId } from '../types';
import { detectRuntimeMode } from '../utils/staticBrowserEngine';

interface BrowserViewportProps {
  page: BrowseResult | null;
  isLoading: boolean;
  error: string | null;
  adBlockEnabled: boolean;
  activeCookie?: string;
  viewMode: 'web' | 'live' | 'reader';
  onViewModeChange: (mode: 'web' | 'live' | 'reader') => void;
  isTranslated: boolean;
  translationEngine: 'none' | 'google-widget' | 'dom-fallback';
  displayTitle: string;
  displayHtml: string;
  targetLang: string;
  onToggleTranslate: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  returnToSearchQuery: string | null;
  onReturnToSearch: () => void;
  onNavigate: (url: string) => void;
  onSearch: (query: string, site?: string) => void;
  onOpenBatchDownload?: () => void;
  onOpenPageMedia?: () => void;
  recentClips: ClipMetadata[];
  onOpenClipInLibrary: (folderName: string) => void;
  articleCanvasRef: React.RefObject<HTMLDivElement | null>;
  articleTitleRef: React.RefObject<HTMLHeadingElement | null>;
  canvasRenderKey: string;
}

const PLATFORM_LABELS: Record<PlatformId, string> = {
  pinterest: 'Pinterest',
  x: 'X (Twitter)',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  web: 'Web',
};

const QUICK_LAUNCH_URLS = [
  {
    label: 'Kênh X (@4KAestheticHQ)',
    sub: 'Quét toàn bộ ảnh/video đã đăng của tài khoản X & tải ?name=orig',
    url: 'https://x.com/4KAestheticHQ',
    platform: 'X',
  },
  {
    label: 'Link rút gọn YouTube (youtu.be)',
    sub: 'Phân giải youtu.be · Tải trực tiếp video MP4 & ảnh bìa HD',
    url: 'https://youtu.be/dQw4w9WgXcQ',
    platform: 'YouTube',
  },
  {
    label: 'TikTok Video Demo',
    sub: 'Phân giải vt.tiktok.com / tiktok.com · Bắt video MP4 không watermark',
    url: 'https://www.tiktok.com/@tiktok/video/7106594312292453675',
    platform: 'TikTok',
  },
  {
    label: 'Bách khoa toàn thư (Wikipedia)',
    sub: 'Thử nghiệm Dịch toàn trang & Lưu thư mục ảnh ./assets/',
    url: 'https://en.wikipedia.org/wiki/Markdown',
    platform: 'Web',
  },
];

export const BrowserViewport: React.FC<BrowserViewportProps> = ({
  page,
  isLoading,
  error,
  adBlockEnabled,
  activeCookie = '',
  viewMode,
  onViewModeChange,
  isTranslated,
  translationEngine,
  displayTitle,
  displayHtml,
  targetLang,
  onToggleTranslate,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  returnToSearchQuery,
  onReturnToSearch,
  onNavigate,
  onSearch,
  onOpenBatchDownload,
  onOpenPageMedia,
  recentClips,
  onOpenClipInLibrary,
  articleCanvasRef,
  articleTitleRef,
  canvasRenderKey,
}) => {
  const [homeQuery, setHomeQuery] = useState('');
  const [isStaticMode, setIsStaticMode] = useState(false);
  const [proxySession, setProxySession] = useState<{
    cookieKey: string;
    sid: string;
    ready: boolean;
  }>({ cookieKey: '', sid: '', ready: true });

  useEffect(() => {
    detectRuntimeMode().then((m) => setIsStaticMode(m === 'static'));
  }, []);

  useEffect(() => {
    if (viewMode !== 'live' || isStaticMode || !page?.url) return;
    const trimmedCookie = activeCookie.trim();
    if (!trimmedCookie) {
      setProxySession({ cookieKey: '', sid: '', ready: true });
      return;
    }

    let cancelled = false;
    setProxySession((prev) =>
      prev.cookieKey === trimmedCookie && prev.sid
        ? prev
        : { cookieKey: trimmedCookie, sid: '', ready: false }
    );

    fetch('/api/web-proxy/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cookie: trimmedCookie }),
    })
      .then((r) => (r.ok ? r.json() : { sid: '' }))
      .then((data: { sid?: string }) => {
        if (!cancelled) {
          setProxySession({
            cookieKey: trimmedCookie,
            sid: data.sid || '',
            ready: true,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setProxySession({ cookieKey: trimmedCookie, sid: '', ready: true });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [viewMode, isStaticMode, page?.url, activeCookie]);

  const sanitizedHtml = useMemo(() => {
    if (!displayHtml) return '';
    return DOMPurify.sanitize(displayHtml, {
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
      FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover'],
      ADD_TAGS: ['video', 'source'],
      ADD_ATTR: [
        'controls',
        'playsinline',
        'preload',
        'poster',
        'src',
        'type',
        'data-clip-link',
        'data-original-src',
        'loading',
        'referrerpolicy',
        'target',
        'rel',
      ],
    });
  }, [displayHtml]);

  const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const anchor = target?.closest('a');
    if (anchor) {
      const clipHref = anchor.getAttribute('data-clip-link') || anchor.getAttribute('href');
      if (clipHref && (clipHref.startsWith('http://') || clipHref.startsWith('https://'))) {
        e.preventDefault();
        onNavigate(clipHref);
      }
    }
  };

  if (isLoading) {
    return (
      <div className="notranslate flex min-h-[65vh] flex-col items-center justify-center px-6 py-16 text-center" translate="no">
        <Loader2 className="h-8 w-8 animate-spin text-blue-700 dark:text-blue-400" />
        <p className="mt-4 text-sm font-medium text-zinc-900 dark:text-zinc-100">
          Đang phân giải liên kết, chặn quảng cáo & quét media...
        </p>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          Tự động mở rộng link thu gọn (pin.it, vt.tiktok.com, t.co, youtu.be) và lọc nội dung
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="notranslate mx-auto max-w-xl px-4 py-14" translate="no">
        <div className="rounded-2xl border border-red-200 bg-white p-6 dark:border-red-900/60 dark:bg-zinc-900">
          <p className="text-sm font-semibold text-red-700 dark:text-red-400">
            Không thể mở trang web
          </p>
          <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
            {error}
          </p>
          <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
            Mẹo: Bạn có thể quay lại chọn liên kết khác, dán link thu gọn trực tiếp (pin.it, vt.tiktok.com, t.co, youtu.be) hoặc thêm Cookie phiên trong mục Cài đặt nếu nội dung yêu cầu đăng nhập.
          </p>

          {(canGoBack || returnToSearchQuery) && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {returnToSearchQuery && (
                <button
                  type="button"
                  onClick={onReturnToSearch}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-blue-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Quay lại kết quả tìm kiếm</span>
                </button>
              )}
              {canGoBack && !returnToSearchQuery && (
                <button
                  type="button"
                  onClick={onGoBack}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-xs font-semibold text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Quay lại trang trước</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!page) {
    return (
      <div className="notranslate mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12" translate="no">
        <div className="border-b border-zinc-200 pb-6 dark:border-zinc-800">
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 text-balance sm:text-3xl dark:text-zinc-50">
            LocalClip Browser
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
            Tìm kiếm Google trực tiếp, chặn quảng cáo tự động, bắt ảnh gốc và video đa nền tảng (YouTube MP4, TikTok, Pinterest, X), dịch toàn trang sang Tiếng Việt và đóng gói thư mục Markdown độc lập.
          </p>

          {/* Direct Built-in Google/Web Search Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (homeQuery.trim()) onSearch(homeQuery.trim(), '');
            }}
            className="mt-5 flex items-center gap-2"
          >
            <div className="flex min-h-[48px] flex-1 items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white px-4 focus-within:border-blue-600 dark:border-zinc-800 dark:bg-zinc-900">
              <Search className="h-4 w-4 shrink-0 text-zinc-400" />
              <input
                type="text"
                value={homeQuery}
                onChange={(e) => setHomeQuery(e.target.value)}
                placeholder="Tìm kiếm Google / YouTube / TikTok / Pinterest trực tiếp..."
                className="w-full bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100"
              />
            </div>
            <button
              type="submit"
              disabled={!homeQuery.trim()}
              className="min-h-[48px] shrink-0 rounded-2xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              Tìm kiếm
            </button>
          </form>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {[
              { site: 'youtube.com', label: 'Tìm trên YouTube' },
              { site: 'tiktok.com', label: 'Tìm trên TikTok' },
              { site: 'pinterest.com', label: 'Tìm trên Pinterest' },
              { site: 'x.com', label: 'Tìm trên X' },
            ].map((item) => (
              <button
                key={item.site}
                type="button"
                onClick={() => onSearch(homeQuery.trim() || 'trending', item.site)}
                className="min-h-[34px] rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {item.label}
              </button>
            ))}
            {onOpenBatchDownload && (
              <button
                type="button"
                onClick={onOpenBatchDownload}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100/70 whitespace-nowrap shrink-0 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Tải hàng loạt (.txt)</span>
              </button>
            )}
          </div>
        </div>

        <section className="mt-7">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Thử nhanh với liên kết thực tế
          </h2>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            {QUICK_LAUNCH_URLS.map((item) => (
              <button
                key={item.url}
                type="button"
                onClick={() => onNavigate(item.url)}
                className="group flex min-h-[68px] flex-col justify-between rounded-2xl border border-zinc-200/90 bg-white p-4 text-left transition-colors hover:border-blue-600/50 hover:bg-blue-50/30 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-blue-500/50 dark:hover:bg-zinc-800/70"
              >
                <div className="flex w-full items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-900 group-hover:text-blue-700 dark:text-zinc-100 dark:group-hover:text-blue-400">
                    {item.label}
                  </span>
                  <span className="shrink-0 text-xs font-medium text-zinc-400 dark:text-zinc-500">
                    {item.platform}
                  </span>
                </div>
                <span className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {item.sub}
                </span>
              </button>
            ))}
          </div>
        </section>

        {recentClips.length > 0 && (
          <section className="mt-8">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Thư mục bài viết đã lưu gần đây
              </h2>
              <span className="font-mono-code text-xs text-zinc-500 tabular-nums dark:text-zinc-400">
                {recentClips.length} thư mục
              </span>
            </div>
            <div className="mt-3 divide-y divide-zinc-200/80 rounded-2xl border border-zinc-200/90 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
              {recentClips.slice(0, 4).map((clip) => (
                <button
                  key={clip.folderName}
                  type="button"
                  onClick={() => onOpenClipInLibrary(clip.folderName)}
                  className="flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {clip.title}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-zinc-500 dark:text-zinc-400">
                      {clip.siteName} · {clip.clippedAt.slice(0, 10)} · {clip.assetsDownloaded} ảnh
                      {clip.translated ? ` · Đã dịch (${clip.language})` : ''}
                    </p>
                  </div>
                  <FolderOpen className="h-4 w-4 shrink-0 text-zinc-400" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 pt-3 pb-10 sm:px-6">
      {/* Compact page toolbar (excluded from Google Translate) */}
      <div
        className="notranslate mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800"
        translate="no"
      >
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={onGoBack}
            disabled={!canGoBack}
            aria-label="Quay lại"
            title="Quay lại"
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onGoForward}
            disabled={!canGoForward}
            aria-label="Tiến tới"
            title="Tiến tới"
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          {returnToSearchQuery && (
            <button
              type="button"
              onClick={onReturnToSearch}
              title={`Quay lại kết quả tìm kiếm "${returnToSearchQuery}"`}
              className="ml-0.5 inline-flex min-h-[34px] max-w-[165px] items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-900 dark:text-blue-400 dark:hover:bg-zinc-800"
            >
              <Search className="h-3 w-3 shrink-0" />
              <span className="truncate">Kết quả tìm kiếm</span>
            </button>
          )}
          <div className="ml-1 hidden items-center gap-1.5 text-xs text-zinc-500 sm:flex dark:text-zinc-400">
            <span className="font-medium text-zinc-800 dark:text-zinc-200">
              {PLATFORM_LABELS[page.platform]}
            </span>
            <span aria-hidden="true">·</span>
            <span className="max-w-[140px] truncate lg:max-w-[220px]">
              {page.siteName}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
            <button
              type="button"
              onClick={() => onViewModeChange('web')}
              className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'web'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Trình duyệt</span>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('live')}
              className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'live'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <AppWindow className="h-3.5 w-3.5" />
              <span>Web gốc</span>
            </button>
            <button
              type="button"
              onClick={() => onViewModeChange('reader')}
              className={`flex min-h-[32px] items-center gap-1 rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'reader'
                  ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span>Trình đọc</span>
            </button>
          </div>

          <a
            href={page.url}
            target="_blank"
            rel="noopener noreferrer"
            title="Mở URL gốc trong tab ngoài"
            aria-label="Mở URL gốc"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      </div>

      {/* Short link resolution info */}
      {page.resolvedFrom && (
        <div
          className="notranslate mb-4 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400"
          translate="no"
        >
          Đã phân giải link thu gọn: <span className="font-mono-code text-zinc-800 dark:text-zinc-200">{page.resolvedFrom}</span> → <span className="font-mono-code text-blue-700 dark:text-blue-400">{page.url}</span>
        </div>
      )}

      {/* Channel / Profile Media Bulk Banner */}
      {page.isProfileOrCollection && page.mediaItems.length > 0 && onOpenPageMedia && (
        <div
          className="notranslate mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/70 px-3.5 py-2.5 text-xs text-zinc-800 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-zinc-200"
          translate="no"
        >
          <div className="min-w-0 flex-1">
            <div>
              <span className="font-semibold">Kênh / Tài khoản đã quét được </span>
              <span className="font-mono-code font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                {page.mediaItems.filter((i) => i.type === 'image').length} ảnh
              </span>
              <span> · </span>
              <span className="font-mono-code font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                {page.mediaItems.filter((i) => i.type !== 'image').length} video
              </span>
            </div>
            {page.excerpt && (
              <p className="mt-0.5 line-clamp-2 text-[11px] text-zinc-600 dark:text-zinc-400">
                {page.excerpt}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenPageMedia}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Images className="h-3.5 w-3.5" />
            <span>Tải tất cả media ({page.mediaItems.length})</span>
          </button>
        </div>
      )}

      {/* Normal browsing prompt -> Click Translate to open Reader + Save .md */}
      {viewMode !== 'reader' && !isTranslated && !page.isProfileOrCollection && (
        <div
          className="notranslate mb-3 flex items-center justify-between gap-2 rounded-xl border border-zinc-200/90 bg-white px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
          translate="no"
        >
          <span className="min-w-0 truncate">
            Khi ưng trang này, bấm <strong>Dịch</strong> để mở Trình đọc &amp; lưu .md
          </span>
          <button
            type="button"
            onClick={onToggleTranslate}
            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-blue-700 px-2.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            <Languages className="h-3.5 w-3.5" />
            <span>Dịch &amp; Mở Trình đọc</span>
          </button>
        </div>
      )}

      {/* Translation status bar */}
      {isTranslated && (
        <div
          className="notranslate mb-5 flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200"
          translate="no"
        >
          <div className="flex items-center gap-2">
            <Languages className="h-4 w-4 shrink-0" />
            <span>
              {translationEngine === 'google-widget'
                ? `Google Translate đang dịch trong Trình đọc (${targetLang}).`
                : `Đã dịch bài viết trong Trình đọc (${targetLang}).`}{' '}
              Bấm <strong>Lưu .md</strong> sẽ xuất bản đã dịch.
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleTranslate}
            className="shrink-0 font-semibold underline underline-offset-2 whitespace-nowrap"
          >
            Xem bản gốc
          </button>
        </div>
      )}

      {viewMode === 'live' ? (
        <div className="notranslate overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900" translate="no">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-200 px-3.5 py-2 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <span className="truncate">
              Khung web gốc {adBlockEnabled ? '· Đã bật chặn quảng cáo' : ''}
              {activeCookie.trim()
                ? isStaticMode
                  ? ' · Bản tĩnh không gắn được Cookie'
                  : ' · Đang gắn Cookie phiên'
                : ''}
            </span>
            <a
              href={page.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 font-medium text-blue-700 whitespace-nowrap dark:text-blue-400"
            >
              <span>Mở ngoài</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          {isStaticMode ? (
            <iframe
              title={page.title}
              srcDoc={`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:system-ui,sans-serif;line-height:1.6;padding:16px;margin:0 auto;max-width:860px;color:#18181b}img,video{max-width:100%;height:auto;border-radius:8px}a{color:#1d4ed8}</style></head><body><h1>${page.title.replace(/</g, '&lt;')}</h1>${sanitizedHtml}</body></html>`}
              className="h-[72vh] w-full bg-white"
              sandbox="allow-same-origin allow-popups"
            />
          ) : activeCookie.trim() && (!proxySession.ready || proxySession.cookieKey !== activeCookie.trim()) ? (
            <div className="flex h-[72vh] items-center justify-center bg-white text-xs text-zinc-500">
              <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-700" />
              <span>Đang nạp Cookie phiên vào khung Web gốc...</span>
            </div>
          ) : (
            <iframe
              title={page.title}
              src={`/api/web-proxy?url=${encodeURIComponent(page.url)}&adblock=${adBlockEnabled ? '1' : '0'}${
                proxySession.sid ? `&sid=${encodeURIComponent(proxySession.sid)}` : ''
              }`}
              className="h-[72vh] w-full bg-white"
              sandbox="allow-same-origin allow-forms allow-popups"
            />
          )}
        </div>
      ) : (
        /* Translatable Article / Web Area */
        <div key={canvasRenderKey} translate="yes">
          <header className="mb-6 border-b border-zinc-200/80 pb-5 dark:border-zinc-800">
            <h1
              ref={articleTitleRef}
              id="clip-article-title"
              className="text-2xl font-bold leading-snug tracking-tight text-zinc-900 text-balance sm:text-[1.875rem] dark:text-zinc-50"
            >
              {displayTitle}
            </h1>
            <div
              className="notranslate mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400"
              translate="no"
            >
              <span>{page.siteName}</span>
              {page.byline && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{page.byline}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="truncate max-w-[260px]">{page.url}</span>
              {(page.adsBlockedCount || 0) > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>Đã chặn {page.adsBlockedCount} quảng cáo</span>
                  </span>
                </>
              )}
            </div>
          </header>

          <div
            ref={articleCanvasRef}
            id="clip-article-canvas"
            onClick={handleContentClick}
            className={
              viewMode === 'reader'
                ? 'clip-prose text-zinc-800 dark:text-zinc-200'
                : 'web-prose text-zinc-800 dark:text-zinc-200'
            }
            dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
          />
        </div>
      )}
    </div>
  );
};
