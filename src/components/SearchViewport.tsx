import { ArrowLeft, ArrowRight, ExternalLink, Globe, Home, Loader2, Search } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { SearchResultItem } from '../types';

interface SearchViewportProps {
  query: string;
  siteFilter: string;
  results: SearchResultItem[];
  isSearching: boolean;
  error: string | null;
  searchMode: 'clean' | 'google-frame';
  onSearchModeChange: (mode: 'clean' | 'google-frame') => void;
  visitedUrls: string[];
  canGoBack: boolean;
  canGoForward: boolean;
  onGoBack: () => void;
  onGoForward: () => void;
  onSearch: (query: string, site: string) => void;
  onOpenUrl: (url: string) => void;
  onBackHome: () => void;
}

const SITE_FILTERS = [
  { id: '', label: 'Tất cả Web' },
  { id: 'youtube.com', label: 'YouTube' },
  { id: 'tiktok.com', label: 'TikTok' },
  { id: 'pinterest.com', label: 'Pinterest' },
  { id: 'x.com', label: 'X' },
];

export const SearchViewport: React.FC<SearchViewportProps> = ({
  query,
  siteFilter,
  results,
  isSearching,
  error,
  searchMode,
  onSearchModeChange,
  visitedUrls,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onSearch,
  onOpenUrl,
  onBackHome,
}) => {
  const [localInput, setLocalInput] = useState(query);

  useEffect(() => {
    setLocalInput(query);
  }, [query]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (localInput.trim()) {
      onSearch(localInput.trim(), siteFilter);
    }
  };

  const fullGoogleQuery = siteFilter ? `site:${siteFilter} ${query}` : query;
  const googleEmbedUrl = `https://www.google.com/search?igu=1&hl=vi&q=${encodeURIComponent(fullGoogleQuery)}`;

  return (
    <div className="notranslate mx-auto max-w-3xl px-4 pt-3 pb-10 sm:px-6" translate="no">
      {/* Header bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 pb-3 dark:border-zinc-800">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onGoBack}
            disabled={!canGoBack}
            aria-label="Quay lại"
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onGoForward}
            disabled={!canGoForward}
            aria-label="Tiến tới trang đã mở"
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-30 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-zinc-600 hover:bg-zinc-200/60 whitespace-nowrap shrink-0 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            <Home className="h-3.5 w-3.5" />
            <span>Trang chủ</span>
          </button>
        </div>

        <div className="flex items-center rounded-lg bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
          <button
            type="button"
            onClick={() => onSearchModeChange('clean')}
            className={`min-h-[32px] rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              searchMode === 'clean'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                : 'text-zinc-600 dark:text-zinc-400'
            }`}
          >
            Kết quả sạch (1 chạm)
          </button>
          <button
            type="button"
            onClick={() => onSearchModeChange('google-frame')}
            className={`min-h-[32px] rounded-md px-2.5 text-xs font-medium whitespace-nowrap shrink-0 ${
              searchMode === 'google-frame'
                ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                : 'text-zinc-600 dark:text-zinc-400'
            }`}
          >
            Google Web
          </button>
        </div>
      </div>

      {/* Inline search input */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="flex min-h-[44px] flex-1 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 focus-within:border-blue-600 dark:border-zinc-800 dark:bg-zinc-900">
          <Search className="h-4 w-4 shrink-0 text-zinc-400" />
          <input
            type="text"
            value={localInput}
            onChange={(e) => setLocalInput(e.target.value)}
            placeholder="Tìm bài viết, video YouTube, TikTok, Pinterest..."
            className="w-full bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100"
          />
        </div>
        <button
          type="submit"
          disabled={isSearching || !localInput.trim()}
          className="min-h-[44px] shrink-0 rounded-xl bg-blue-700 px-4 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45 dark:bg-blue-600"
        >
          Tìm kiếm
        </button>
      </form>

      {/* Platform quick filters */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {SITE_FILTERS.map((sf) => (
          <button
            key={sf.id || 'all'}
            type="button"
            onClick={() => onSearch(localInput.trim() || query, sf.id)}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              siteFilter === sf.id
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
            }`}
          >
            {sf.label}
          </button>
        ))}
      </div>

      {searchMode === 'google-frame' ? (
        <div className="mt-4 overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between border-b border-zinc-200 px-3.5 py-2 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
            <span>Google Search trực tiếp · Sao chép link và dán vào ô URL bên dưới để tải media</span>
            <a
              href={googleEmbedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-blue-700 dark:text-blue-400"
            >
              <span>Mở ngoài</span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <iframe
            title="Google Search"
            src={googleEmbedUrl}
            className="h-[68vh] w-full bg-white"
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
          />
        </div>
      ) : isSearching ? (
        <div className="flex flex-col items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-blue-700 dark:text-blue-400" />
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">
            Đang tìm kiếm kết quả sạch (không quảng cáo)...
          </p>
        </div>
      ) : error ? (
        <div className="mt-5 rounded-2xl border border-red-200 bg-white p-5 text-sm text-red-700 dark:border-red-900/60 dark:bg-zinc-900 dark:text-red-400">
          {error}
        </div>
      ) : results.length === 0 ? (
        <div className="py-14 text-center">
          <Globe className="mx-auto h-8 w-8 text-zinc-300 dark:text-zinc-600" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            Không có kết quả nào cho "{query}"
          </p>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            Bạn có thể đổi từ khóa hoặc chuyển sang tab Google Web ở góc trên.
          </p>
        </div>
      ) : (
        <div className="mt-4 divide-y divide-zinc-200/80 rounded-2xl border border-zinc-200/90 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
          {results.map((item, idx) => {
            const isVisited = visitedUrls.includes(item.url);
            return (
              <button
                key={`${item.url}_${idx}`}
                type="button"
                onClick={() => onOpenUrl(item.url)}
                className="flex w-full flex-col px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="truncate font-mono-code text-[11px] text-emerald-700 dark:text-emerald-400">
                    {item.displayUrl}
                  </span>
                  {isVisited && (
                    <span className="shrink-0 text-[11px] font-medium text-zinc-400 dark:text-zinc-500">
                      · Đã xem
                    </span>
                  )}
                </div>
                <span
                  className={`mt-0.5 text-sm font-semibold ${
                    isVisited
                      ? 'text-violet-800 dark:text-violet-400'
                      : 'text-blue-700 dark:text-blue-400'
                  }`}
                >
                  {item.title}
                </span>
                {item.snippet && (
                  <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {item.snippet}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

