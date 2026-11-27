import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookmarkCheck,
  ClipboardPaste,
  FileDown,
  FolderArchive,
  Image as ImageIcon,
  Languages,
  Loader2,
  RotateCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiSearchSuggest } from '../utils/apiClient';

interface BottomControlBarProps {
  urlInput: string;
  onUrlInputChange: (val: string) => void;
  onNavigate: (queryOrUrl: string) => void;
  isLoadingPage: boolean;
  hasActivePage: boolean;
  isTranslated: boolean;
  isTranslating: boolean;
  targetLang: string;
  onToggleTranslate: () => void;
  isClipping: boolean;
  onSaveMarkdown: () => void;
  mediaCount: number;
  activeSheet: 'none' | 'media' | 'library' | 'session';
  onToggleSheet: (sheet: 'media' | 'library' | 'session') => void;
  savedCount: number;
  hasCookie: boolean;
  canGoBack?: boolean;
  onGoBack?: () => void;
  backLabel?: string;
  onPasteError: (msg: string) => void;
}

export const BottomControlBar: React.FC<BottomControlBarProps> = ({
  urlInput,
  onUrlInputChange,
  onNavigate,
  isLoadingPage,
  hasActivePage,
  isTranslated,
  isTranslating,
  targetLang,
  onToggleTranslate,
  isClipping,
  onSaveMarkdown,
  mediaCount,
  activeSheet,
  onToggleSheet,
  savedCount,
  hasCookie,
  canGoBack = false,
  onGoBack,
  backLabel = 'Quay lại',
  onPasteError,
}) => {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    const q = urlInput.trim();
    if (!isFocused || q.length < 2 || /^https?:\/\//i.test(q) || (!q.includes(' ') && q.includes('.'))) {
      setSuggestions([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const list = await apiSearchSuggest(q);
        setSuggestions(list);
      } catch {
        setSuggestions([]);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [urlInput, isFocused]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (urlInput.trim()) {
      setSuggestions([]);
      setIsFocused(false);
      onNavigate(urlInput.trim());
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        onUrlInputChange(text.trim());
        setSuggestions([]);
        onNavigate(text.trim());
      } else {
        onPasteError('Clipboard hiện đang trống.');
      }
    } catch {
      onPasteError('Trình duyệt không cấp quyền đọc clipboard. Hãy dán trực tiếp vào ô URL.');
    }
  };

  return (
    <nav
      aria-label="Thanh điều hướng đáy"
      translate="no"
      className="notranslate fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200/90 bg-white/95 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900/95 lg:sticky lg:bottom-0"
    >
      <div className="relative mx-auto max-w-5xl px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {/* Google Suggest Autocomplete Popover */}
        {isFocused && suggestions.length > 0 && (
          <div className="absolute right-3 bottom-full left-3 mb-1.5 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
            {suggestions.map((sug) => (
              <button
                key={sug}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onUrlInputChange(sug);
                  setSuggestions([]);
                  setIsFocused(false);
                  onNavigate(sug);
                }}
                className="flex min-h-[42px] w-full items-center gap-2.5 border-b border-zinc-100 px-3.5 text-left text-sm text-zinc-800 last:border-b-0 hover:bg-zinc-50 dark:border-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span className="truncate">{sug}</span>
              </button>
            ))}
          </div>
        )}

        {/* Row 1: Thumb-zone URL / Search Omnibox */}
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
          {canGoBack && onGoBack && (
            <button
              type="button"
              onClick={onGoBack}
              title={backLabel}
              aria-label={backLabel}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="relative flex min-h-[44px] flex-1 items-center rounded-xl border border-zinc-200 bg-zinc-50 px-3 focus-within:border-blue-600 focus-within:bg-white dark:border-zinc-700/80 dark:bg-zinc-950 dark:focus-within:border-blue-500 dark:focus-within:bg-zinc-900">
            <input
              type="text"
              value={urlInput}
              onFocus={() => setIsFocused(true)}
              onBlur={() => window.setTimeout(() => setIsFocused(false), 150)}
              onChange={(e) => onUrlInputChange(e.target.value)}
              placeholder="Tìm Google hoặc nhập URL (YouTube, TikTok, X, Pinterest)..."
              aria-label="Nhập URL hoặc từ khóa tìm kiếm"
              className="w-full bg-transparent text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
            {urlInput && (
              <button
                type="button"
                onClick={() => {
                  onUrlInputChange('');
                  setSuggestions([]);
                }}
                aria-label="Xóa ô nhập"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handlePaste}
            title="Dán nhanh từ clipboard và mở"
            aria-label="Dán từ clipboard"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 transition-colors hover:bg-zinc-100 active:scale-[0.97] dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <ClipboardPaste className="h-4 w-4" />
          </button>

          <button
            type="submit"
            disabled={isLoadingPage || !urlInput.trim()}
            aria-label="Mở trang hoặc tìm kiếm"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-blue-700 px-3 text-sm font-semibold text-white transition-colors hover:bg-blue-800 active:scale-[0.97] disabled:opacity-45 dark:bg-blue-600 dark:hover:bg-blue-500"
          >
            {isLoadingPage ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : hasActivePage && urlInput.trim().startsWith('http') ? (
              <RotateCw className="h-4 w-4" />
            ) : (
              <ArrowRight className="h-4 w-4" />
            )}
          </button>
        </form>

        {/* Row 2: One-Handed Primary Actions */}
        <div className="mt-1.5 grid grid-cols-5 gap-1">
          <button
            type="button"
            onClick={onToggleTranslate}
            disabled={!hasActivePage || isTranslating}
            className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              isTranslated
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
            }`}
          >
            {isTranslating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Languages className="h-4 w-4" />
            )}
            <span className="mt-0.5 leading-none">
              {isTranslated ? `Đã dịch (${targetLang})` : 'Dịch'}
            </span>
          </button>

          <button
            type="button"
            onClick={onSaveMarkdown}
            disabled={!hasActivePage || isClipping}
            className="flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-50 active:scale-[0.97] whitespace-nowrap shrink-0 disabled:opacity-40 dark:text-blue-400 dark:hover:bg-blue-950/50"
          >
            {isClipping ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileDown className="h-4 w-4" />
            )}
            <span className="mt-0.5 leading-none">{isClipping ? 'Đang lưu' : 'Lưu .md'}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSheet('media')}
            className={`relative flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSheet === 'media'
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
            }`}
          >
            <div className="relative flex items-center justify-center">
              <ImageIcon className="h-4 w-4" />
              {mediaCount > 0 && (
                <span
                  className={`ml-1 font-mono-code text-[10px] font-semibold tabular-nums ${
                    activeSheet === 'media'
                      ? 'text-blue-300 dark:text-blue-700'
                      : 'text-blue-700 dark:text-blue-400'
                  }`}
                >
                  {mediaCount}
                </span>
              )}
            </div>
            <span className="mt-0.5 leading-none">Media</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSheet('library')}
            className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSheet === 'library'
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
            }`}
          >
            <div className="relative flex items-center justify-center">
              {savedCount > 0 ? <BookmarkCheck className="h-4 w-4" /> : <FolderArchive className="h-4 w-4" />}
              {savedCount > 0 && (
                <span
                  className={`ml-1 font-mono-code text-[10px] font-semibold tabular-nums ${
                    activeSheet === 'library'
                      ? 'text-emerald-300 dark:text-emerald-700'
                      : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {savedCount}
                </span>
              )}
            </div>
            <span className="mt-0.5 leading-none">Thư viện</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleSheet('session')}
            className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeSheet === 'session'
                ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                : 'text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/80'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="mt-0.5 leading-none">{hasCookie ? 'Phiên · CK' : 'Cài đặt'}</span>
          </button>
        </div>
      </div>
    </nav>
  );
};
