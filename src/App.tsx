import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BottomControlBar } from './components/BottomControlBar';
import { BrowserViewport } from './components/BrowserViewport';
import { LibrarySheet } from './components/LibrarySheet';
import { MediaSheet } from './components/MediaSheet';
import { SearchViewport } from './components/SearchViewport';
import { SessionSettingsSheet } from './components/SessionSettingsSheet';
import type { BrowseResult, ClipMetadata, SavedMediaRecord, SearchResultItem } from './types';
import {
  apiBrowsePage,
  apiListClips,
  apiListMedia,
  apiSaveClip,
  apiSearchWeb,
} from './utils/apiClient';
import {
  type CookieVault,
  hasAnyCookie,
  loadCookieVault,
  resolveCookieForUrl,
  saveCookieVault,
} from './utils/cookieStore';
import { translateHtmlDocument } from './utils/domTranslator';
import {
  clearGoogleTranslateCookie,
  extractCleanHtmlFromLiveCanvas,
  triggerGoogleTranslateOnDom,
} from './utils/googleTranslate';

interface ToastMessage {
  id: number;
  text: string;
  isError?: boolean;
  folderName?: string;
}

type HistoryEntry =
  | {
      id: string;
      kind: 'search';
      query: string;
      site: string;
      results: SearchResultItem[];
      searchMode: 'clean' | 'google-frame';
      scrollY: number;
    }
  | {
      id: string;
      kind: 'page';
      url: string;
      pageData?: BrowseResult;
    };

function looksLikeUrl(input: string): boolean {
  const t = input.trim();
  if (/^https?:\/\//i.test(t)) return true;
  if (!t.includes(' ') && /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(t)) return true;
  return false;
}

export default function App() {
  const [urlInput, setUrlInput] = useState('');
  const [navHistory, setNavHistory] = useState<{
    entries: HistoryEntry[];
    index: number;
  }>({
    entries: [],
    index: -1,
  });

  const [page, setPage] = useState<BrowseResult | null>(null);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);

  // Built-in Web / Google Search State
  const [searchState, setSearchState] = useState<{
    active: boolean;
    query: string;
    site: string;
    results: SearchResultItem[];
    isSearching: boolean;
    error: string | null;
    searchMode: 'clean' | 'google-frame';
  }>({
    active: false,
    query: '',
    site: '',
    results: [],
    isSearching: false,
    error: null,
    searchMode: 'clean',
  });
  const [visitedUrls, setVisitedUrls] = useState<string[]>([]);

  const [viewMode, setViewMode] = useState<'web' | 'live' | 'reader'>('web');
  const [targetLang, setTargetLang] = useState('vi');
  const [isTranslated, setIsTranslated] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translationEngine, setTranslationEngine] = useState<'none' | 'google-widget' | 'dom-fallback'>('none');
  const [canvasResetNonce, setCanvasResetNonce] = useState(0);
  const [translatedCache, setTranslatedCache] = useState<{
    lang: string;
    title: string;
    articleHtml: string;
    pageHtml: string;
  } | null>(null);

  const articleCanvasRef = useRef<HTMLDivElement | null>(null);
  const articleTitleRef = useRef<HTMLHeadingElement | null>(null);

  const [isClipping, setIsClipping] = useState(false);
  const [activeSheet, setActiveSheet] = useState<'none' | 'media' | 'library' | 'session'>('none');
  const [mediaSheetTab, setMediaSheetTab] = useState<'page' | 'batch'>('page');
  const [selectedLibraryFolder, setSelectedLibraryFolder] = useState<string | null>(null);

  const [clips, setClips] = useState<ClipMetadata[]>([]);
  const [savedMedia, setSavedMedia] = useState<SavedMediaRecord[]>([]);

  const [cookieVault, setCookieVault] = useState<CookieVault>(() => loadCookieVault());
  const [adBlockEnabled, setAdBlockEnabled] = useState(true);
  const [darkMode, setDarkMode] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const handleCookieVaultChange = useCallback((next: CookieVault) => {
    setCookieVault(next);
    saveCookieVault(next);
  }, []);

  const notify = useCallback((text: string, isError = false, folderName?: string) => {
    const id = Date.now();
    setToast({ id, text, isError, folderName });
    setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 4500);
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const [clipList, mediaList] = await Promise.all([apiListClips(), apiListMedia()]);
      setClips(clipList);
      setSavedMedia(mediaList);
    } catch {
      // silent background refresh failure
    }
  }, []);

  useEffect(() => {
    refreshLibrary();
  }, [refreshLibrary]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  const resetTranslationState = useCallback(() => {
    clearGoogleTranslateCookie();
    setIsTranslated(false);
    setTranslationEngine('none');
    setTranslatedCache(null);
    setCanvasResetNonce((n) => n + 1);
  }, []);

  const restoreHistoryEntry = useCallback(
    (entry: HistoryEntry) => {
      resetTranslationState();
      if (entry.kind === 'search') {
        setPage(null);
        setPageError(null);
        setIsLoadingPage(false);
        setUrlInput(entry.query);
        setSearchState({
          active: true,
          query: entry.query,
          site: entry.site,
          results: entry.results,
          isSearching: false,
          error: null,
          searchMode: entry.searchMode,
        });
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: entry.scrollY || 0, behavior: 'auto' });
        });
        return true;
      }

      setSearchState((prev) => ({ ...prev, active: false }));
      if (entry.pageData) {
        setViewMode('web');
        setPage(entry.pageData);
        setPageError(null);
        setIsLoadingPage(false);
        setUrlInput(entry.pageData.url);
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: 0, behavior: 'auto' });
        });
        return true;
      }

      return false;
    },
    [resetTranslationState]
  );

  const performSearch = useCallback(
    async (query: string, site = '') => {
      const cleanQ = query.trim();
      if (!cleanQ) return;

      const entryId = `search_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const currentMode = searchState.searchMode;

      setPage(null);
      setPageError(null);
      setUrlInput(cleanQ);
      setSearchState((prev) => ({
        active: true,
        query: cleanQ,
        site,
        results: [],
        isSearching: true,
        error: null,
        searchMode: prev.searchMode,
      }));

      setNavHistory((prev) => {
        const sliced = prev.entries.slice(0, prev.index + 1);
        const current = sliced[sliced.length - 1];
        const nextEntry: HistoryEntry = {
          id: entryId,
          kind: 'search',
          query: cleanQ,
          site,
          results: [],
          searchMode: currentMode,
          scrollY: 0,
        };
        // Replace top entry if refining same query & site while in search
        if (current && current.kind === 'search' && current.query === cleanQ && current.site === site) {
          const replaced = [...sliced.slice(0, -1), nextEntry];
          return { entries: replaced, index: replaced.length - 1 };
        }
        const nextEntries = [...sliced, nextEntry].slice(-25);
        return { entries: nextEntries, index: nextEntries.length - 1 };
      });

      try {
        const fetchedResults = await apiSearchWeb(cleanQ, site);
        setSearchState((prev) => ({
          ...prev,
          isSearching: false,
          results: fetchedResults,
        }));
        setNavHistory((prev) => ({
          ...prev,
          entries: prev.entries.map((entry) =>
            entry.id === entryId && entry.kind === 'search'
              ? { ...entry, results: fetchedResults }
              : entry
          ),
        }));
      } catch (err) {
        setSearchState((prev) => ({
          ...prev,
          isSearching: false,
          error: err instanceof Error ? err.message : 'Lỗi kết nối tìm kiếm.',
        }));
      }
    },
    [searchState.searchMode]
  );

  const loadPage = useCallback(
    async (queryOrUrl: string, pushHistory = true) => {
      const trimmed = queryOrUrl.trim();
      if (!trimmed) return;

      // Route keyword queries to built-in Web / Google Search
      if (!looksLikeUrl(trimmed)) {
        await performSearch(trimmed, '');
        return;
      }

      // Preserve current SearchViewport scroll position before navigating into link
      const leavingScrollY = searchState.active ? window.scrollY : 0;
      if (searchState.active) {
        setNavHistory((prev) => ({
          ...prev,
          entries: prev.entries.map((entry, idx) =>
            idx === prev.index && entry.kind === 'search'
              ? { ...entry, scrollY: leavingScrollY }
              : entry
          ),
        }));
      }

      setVisitedUrls((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
      setSearchState((prev) => ({ ...prev, active: false }));
      setViewMode('web');
      setIsLoadingPage(true);
      setPageError(null);
      resetTranslationState();
      setUrlInput(trimmed);

      try {
        const matchedCookie = resolveCookieForUrl(cookieVault, trimmed);
        const data = await apiBrowsePage({ queryOrUrl: trimmed, cookie: matchedCookie, adBlockEnabled });

        setPage(data);
        setUrlInput(data.url);
        setVisitedUrls((prev) => (prev.includes(data.url) ? prev : [...prev, data.url]));

        if (pushHistory) {
          setNavHistory((prev) => {
            const sliced = prev.entries.slice(0, prev.index + 1);
            const entry: HistoryEntry = {
              id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              kind: 'page',
              url: data.url,
              pageData: data,
            };
            const nextEntries = [...sliced, entry].slice(-25);
            return { entries: nextEntries, index: nextEntries.length - 1 };
          });
        } else {
          setNavHistory((prev) => ({
            ...prev,
            entries: prev.entries.map((entry, idx) =>
              idx === prev.index && entry.kind === 'page'
                ? { ...entry, url: data.url, pageData: data }
                : entry
            ),
          }));
        }
      } catch (err) {
        setPage(null);
        setPageError(err instanceof Error ? err.message : 'Lỗi kết nối khi mở trang.');
        if (pushHistory) {
          setNavHistory((prev) => {
            const sliced = prev.entries.slice(0, prev.index + 1);
            const entry: HistoryEntry = {
              id: `page_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              kind: 'page',
              url: trimmed,
            };
            const nextEntries = [...sliced, entry].slice(-25);
            return { entries: nextEntries, index: nextEntries.length - 1 };
          });
        }
      } finally {
        setIsLoadingPage(false);
      }
    },
    [cookieVault, adBlockEnabled, performSearch, resetTranslationState, searchState.active]
  );

  const handleGoBack = useCallback(() => {
    if (navHistory.index <= 0) return;
    const prevIdx = navHistory.index - 1;
    const target = navHistory.entries[prevIdx];
    setNavHistory((prev) => ({ ...prev, index: prevIdx }));
    if (!restoreHistoryEntry(target) && target.kind === 'page') {
      loadPage(target.url, false);
    }
  }, [navHistory, restoreHistoryEntry, loadPage]);

  const handleGoForward = useCallback(() => {
    if (navHistory.index < 0 || navHistory.index >= navHistory.entries.length - 1) return;
    const nextIdx = navHistory.index + 1;
    const target = navHistory.entries[nextIdx];
    setNavHistory((prev) => ({ ...prev, index: nextIdx }));
    if (!restoreHistoryEntry(target) && target.kind === 'page') {
      loadPage(target.url, false);
    }
  }, [navHistory, restoreHistoryEntry, loadPage]);

  const precedingSearchIndex = (() => {
    if (searchState.active) return -1;
    for (let i = navHistory.index - 1; i >= 0; i--) {
      if (navHistory.entries[i]?.kind === 'search') {
        return i;
      }
    }
    return -1;
  })();

  const returnToSearchQuery =
    precedingSearchIndex >= 0 && navHistory.entries[precedingSearchIndex]?.kind === 'search'
      ? navHistory.entries[precedingSearchIndex].query
      : null;

  const handleReturnToSearch = useCallback(() => {
    if (precedingSearchIndex < 0) return;
    const target = navHistory.entries[precedingSearchIndex];
    if (!target || target.kind !== 'search') return;
    setNavHistory((prev) => ({ ...prev, index: precedingSearchIndex }));
    restoreHistoryEntry(target);
  }, [precedingSearchIndex, navHistory.entries, restoreHistoryEntry]);

  const handleSearchModeChange = useCallback((mode: 'clean' | 'google-frame') => {
    setSearchState((prev) => ({ ...prev, searchMode: mode }));
    setNavHistory((prev) => ({
      ...prev,
      entries: prev.entries.map((entry, idx) =>
        idx === prev.index && entry.kind === 'search' ? { ...entry, searchMode: mode } : entry
      ),
    }));
  }, []);

  const handleToggleTranslate = async () => {
    if (!page) return;

    if (isTranslated) {
      clearGoogleTranslateCookie();
      setIsTranslated(false);
      setTranslationEngine('none');
      setCanvasResetNonce((n) => n + 1);
      return;
    }

    const switchingToReader = viewMode !== 'reader';
    if (switchingToReader) {
      setViewMode('reader');
      setCanvasResetNonce((n) => n + 1);
    }

    if (translatedCache && translatedCache.lang === targetLang) {
      setIsTranslated(true);
      setTranslationEngine('dom-fallback');
      return;
    }

    setIsTranslating(true);
    try {
      if (switchingToReader) {
        // Wait for React to commit the clean Reader DOM before Google Translate scans it
        await new Promise((resolve) => window.setTimeout(resolve, 90));
        await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      }

      let widgetOk = false;
      try {
        widgetOk = await triggerGoogleTranslateOnDom(targetLang, articleCanvasRef.current);
      } catch {
        widgetOk = false;
      }

      if (widgetOk) {
        setIsTranslated(true);
        setTranslationEngine('google-widget');
        notify(
          switchingToReader
            ? `Đã mở Trình đọc & dịch sang (${targetLang}). Bấm Lưu .md để xuất bản.`
            : `Google Translate đã dịch Trình đọc sang (${targetLang}).`
        );
        return;
      }

      clearGoogleTranslateCookie();
      const activeSourceHtml = page.articleHtml || page.pageHtml;
      const { translatedHtml, translatedTitle } = await translateHtmlDocument(
        activeSourceHtml,
        page.title,
        targetLang
      );

      setTranslatedCache({
        lang: targetLang,
        title: translatedTitle,
        articleHtml: translatedHtml,
        pageHtml: page.pageHtml,
      });
      setIsTranslated(true);
      setTranslationEngine('dom-fallback');
      notify(
        switchingToReader
          ? `Đã mở Trình đọc & dịch sang (${targetLang}). Bấm Lưu .md để xuất bản.`
          : `Đã dịch Trình đọc sang (${targetLang}).`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Dịch trang thất bại.', true);
    } finally {
      setIsTranslating(false);
    }
  };

  const handleTargetLangChange = (nextLang: string) => {
    setTargetLang(nextLang);
    setTranslatedCache(null);
    if (isTranslated) {
      clearGoogleTranslateCookie();
      setIsTranslated(false);
      setTranslationEngine('none');
      setCanvasResetNonce((n) => n + 1);
    }
  };

  const handleViewModeChange = (mode: 'web' | 'live' | 'reader') => {
    if (isTranslated && translationEngine === 'google-widget') {
      clearGoogleTranslateCookie();
      setIsTranslated(false);
      setTranslationEngine('none');
      setCanvasResetNonce((n) => n + 1);
    }
    setViewMode(mode);
  };

  const currentDisplayTitle =
    page && isTranslated && translationEngine === 'dom-fallback' && translatedCache
      ? translatedCache.title
      : page?.title || '';

  const currentDisplayHtml = (() => {
    if (!page) return '';
    if (isTranslated && translationEngine === 'dom-fallback' && translatedCache) {
      return viewMode === 'reader' ? translatedCache.articleHtml : translatedCache.pageHtml;
    }
    return viewMode === 'reader' ? page.articleHtml : page.pageHtml;
  })();

  const handleSaveMarkdown = async () => {
    if (!page) return;
    setIsClipping(true);
    try {
      const liveTitle =
        isTranslated && translationEngine === 'google-widget' && articleTitleRef.current?.innerText
          ? articleTitleRef.current.innerText.trim()
          : currentDisplayTitle || page.title;

      const fallbackHtml = viewMode === 'live' ? page.articleHtml || page.pageHtml : currentDisplayHtml || page.articleHtml;
      const liveHtml =
        isTranslated && translationEngine === 'google-widget'
          ? extractCleanHtmlFromLiveCanvas(articleCanvasRef.current, fallbackHtml)
          : fallbackHtml;

      const data = await apiSaveClip({
        url: page.url,
        title: liveTitle,
        byline: page.byline,
        siteName: page.siteName,
        html: liveHtml,
        translated: isTranslated,
        targetLang,
        cookie: resolveCookieForUrl(cookieVault, page.url),
      });
      await refreshLibrary();
      const failNote =
        data.metadata.assetsFailed > 0
          ? ` (${data.metadata.assetsFailed} ảnh lỗi)`
          : '';
      notify(
        `Đã đóng gói ${data.metadata.folderName} · ${data.metadata.assetsDownloaded} ảnh${failNote}`,
        false,
        data.metadata.folderName
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi khi lưu bài viết.', true);
    } finally {
      setIsClipping(false);
    }
  };

  const handleToggleSheet = (sheet: 'media' | 'library' | 'session') => {
    if (sheet === 'media') {
      setMediaSheetTab('page');
    }
    setActiveSheet((prev) => (prev === sheet ? 'none' : sheet));
    if (sheet === 'library') {
      setSelectedLibraryFolder(null);
    }
  };

  const handleOpenBatchDownload = () => {
    setMediaSheetTab('batch');
    setActiveSheet('media');
  };

  const handleOpenClipInLibrary = (folderName: string) => {
    setSelectedLibraryFolder(folderName);
    setActiveSheet('library');
  };

  const goHome = () => {
    clearGoogleTranslateCookie();
    setPage(null);
    setPageError(null);
    setSearchState((prev) => ({ ...prev, active: false }));
    setNavHistory({ entries: [], index: -1 });
    setUrlInput('');
    setIsTranslated(false);
    setTranslationEngine('none');
    setTranslatedCache(null);
    setCanvasResetNonce((n) => n + 1);
  };

  const canGoBack = navHistory.index > 0;
  const canGoForward = navHistory.index >= 0 && navHistory.index < navHistory.entries.length - 1;
  const previousEntryIsSearch =
    canGoBack && navHistory.entries[navHistory.index - 1]?.kind === 'search';

  const canvasRenderKey = `${page?.fetchedAt || 'home'}_${viewMode}_${canvasResetNonce}`;

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100 lg:flex">
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        {/* Desktop 3-Zone Top Bar */}
        <header
          translate="no"
          className="notranslate hidden items-center justify-between gap-8 border-b border-zinc-200 bg-white px-6 py-3 dark:border-zinc-800 dark:bg-zinc-900 lg:flex"
        >
          <button
            type="button"
            onClick={goHome}
            className="text-base font-bold tracking-tight text-zinc-900 hover:text-blue-700 whitespace-nowrap shrink-0 dark:text-zinc-100 dark:hover:text-blue-400"
          >
            LocalClip Browser
          </button>

          <nav aria-label="Điều hướng chính" className="flex items-center gap-6 text-sm font-medium text-zinc-600 dark:text-zinc-400">
            <button
              type="button"
              onClick={goHome}
              className="hover:text-zinc-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-zinc-100"
            >
              Trang chủ
            </button>
            <button
              type="button"
              onClick={() => handleToggleSheet('media')}
              className={`hover:text-zinc-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-zinc-100 ${
                activeSheet === 'media' ? 'text-blue-700 dark:text-blue-400' : ''
              }`}
            >
              Media ({page?.mediaItems.length || 0})
            </button>
            <button
              type="button"
              onClick={() => handleToggleSheet('library')}
              className={`hover:text-zinc-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-zinc-100 ${
                activeSheet === 'library' ? 'text-blue-700 dark:text-blue-400' : ''
              }`}
            >
              Thư viện ({clips.length})
            </button>
            <button
              type="button"
              onClick={() => handleToggleSheet('session')}
              className={`hover:text-zinc-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 dark:hover:text-zinc-100 ${
                activeSheet === 'session' ? 'text-blue-700 dark:text-blue-400' : ''
              }`}
            >
              Cài đặt
            </button>
          </nav>

          <div className="shrink-0">
            {page ? (
              <button
                type="button"
                onClick={handleSaveMarkdown}
                disabled={isClipping}
                className="rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
              >
                {isClipping ? 'Đang đóng gói...' : 'Lưu thư mục .md'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleToggleSheet('library')}
                className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-zinc-800 whitespace-nowrap shrink-0 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
              >
                Mở thư viện
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 pb-32 lg:pb-6">
          {searchState.active ? (
            <SearchViewport
              query={searchState.query}
              siteFilter={searchState.site}
              results={searchState.results}
              isSearching={searchState.isSearching}
              error={searchState.error}
              searchMode={searchState.searchMode}
              onSearchModeChange={handleSearchModeChange}
              visitedUrls={visitedUrls}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              onGoBack={handleGoBack}
              onGoForward={handleGoForward}
              onSearch={performSearch}
              onOpenUrl={(u) => loadPage(u, true)}
              onBackHome={goHome}
            />
          ) : (
            <BrowserViewport
              page={page}
              isLoading={isLoadingPage}
              error={pageError}
              adBlockEnabled={adBlockEnabled}
              activeCookie={page ? resolveCookieForUrl(cookieVault, page.url) : ''}
              viewMode={viewMode}
              onViewModeChange={handleViewModeChange}
              isTranslated={isTranslated}
              translationEngine={translationEngine}
              displayTitle={currentDisplayTitle}
              displayHtml={currentDisplayHtml}
              targetLang={targetLang}
              onToggleTranslate={handleToggleTranslate}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              onGoBack={handleGoBack}
              onGoForward={handleGoForward}
              returnToSearchQuery={returnToSearchQuery}
              onReturnToSearch={handleReturnToSearch}
              onNavigate={(u) => loadPage(u, true)}
              onSearch={(q, site) => performSearch(q, site || '')}
              onOpenBatchDownload={handleOpenBatchDownload}
              onOpenPageMedia={() => {
                setMediaSheetTab('page');
                setActiveSheet('media');
              }}
              recentClips={clips}
              onOpenClipInLibrary={handleOpenClipInLibrary}
              articleCanvasRef={articleCanvasRef}
              articleTitleRef={articleTitleRef}
              canvasRenderKey={canvasRenderKey}
            />
          )}
        </main>

        <BottomControlBar
          urlInput={urlInput}
          onUrlInputChange={setUrlInput}
          onNavigate={(q) => loadPage(q, true)}
          isLoadingPage={isLoadingPage || searchState.isSearching}
          hasActivePage={Boolean(page)}
          isTranslated={isTranslated}
          isTranslating={isTranslating}
          targetLang={targetLang}
          onToggleTranslate={handleToggleTranslate}
          isClipping={isClipping}
          onSaveMarkdown={handleSaveMarkdown}
          mediaCount={page?.mediaItems.length || 0}
          activeSheet={activeSheet}
          onToggleSheet={handleToggleSheet}
          savedCount={clips.length}
          hasCookie={hasAnyCookie(cookieVault)}
          canGoBack={canGoBack}
          onGoBack={handleGoBack}
          backLabel={previousEntryIsSearch ? 'Quay lại kết quả tìm kiếm' : 'Quay lại'}
          onPasteError={(msg) => notify(msg, true)}
        />
      </div>

      {/* Desktop Right Contextual Rail */}
      {activeSheet !== 'none' && (
        <aside
          translate="no"
          className="notranslate hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[420px] xl:w-[460px] lg:shrink-0 lg:flex-col lg:border-l lg:border-zinc-200 dark:lg:border-zinc-800"
        >
          {activeSheet === 'media' && (
            <MediaSheet
              items={page?.mediaItems || []}
              pageUrl={page?.url || ''}
              cookieVault={cookieVault}
              adBlockEnabled={adBlockEnabled}
              initialTab={mediaSheetTab}
              onClose={() => setActiveSheet('none')}
              onSavedMedia={refreshLibrary}
              onNotify={(m, err) => notify(m, err)}
            />
          )}
          {activeSheet === 'library' && (
            <LibrarySheet
              clips={clips}
              savedMedia={savedMedia}
              initialSelectedFolder={selectedLibraryFolder}
              onClose={() => setActiveSheet('none')}
              onRefresh={refreshLibrary}
              onNotify={(m, err) => notify(m, err)}
            />
          )}
          {activeSheet === 'session' && (
            <SessionSettingsSheet
              cookieVault={cookieVault}
              onCookieVaultChange={handleCookieVaultChange}
              targetLang={targetLang}
              onTargetLangChange={handleTargetLangChange}
              darkMode={darkMode}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              adBlockEnabled={adBlockEnabled}
              onToggleAdBlock={() => setAdBlockEnabled((a) => !a)}
              onClose={() => setActiveSheet('none')}
              onNotify={(m, err) => notify(m, err)}
            />
          )}
        </aside>
      )}

      {/* Mobile Bottom Sheet Overlay */}
      <AnimatePresence>
        {activeSheet !== 'none' && (
          <div className="notranslate fixed inset-0 z-50 lg:hidden" translate="no">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setActiveSheet('none')}
              className="absolute inset-0 bg-black/50 backdrop-blur-xs"
            />
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="absolute inset-x-0 bottom-0 top-12 overflow-hidden rounded-t-3xl shadow-2xl"
            >
              {activeSheet === 'media' && (
                <MediaSheet
                  items={page?.mediaItems || []}
                  pageUrl={page?.url || ''}
                  cookieVault={cookieVault}
                  adBlockEnabled={adBlockEnabled}
                  initialTab={mediaSheetTab}
                  onClose={() => setActiveSheet('none')}
                  onSavedMedia={refreshLibrary}
                  onNotify={(m, err) => notify(m, err)}
                />
              )}
              {activeSheet === 'library' && (
                <LibrarySheet
                  clips={clips}
                  savedMedia={savedMedia}
                  initialSelectedFolder={selectedLibraryFolder}
                  onClose={() => setActiveSheet('none')}
                  onRefresh={refreshLibrary}
                  onNotify={(m, err) => notify(m, err)}
                />
              )}
              {activeSheet === 'session' && (
                <SessionSettingsSheet
                  cookieVault={cookieVault}
                  onCookieVaultChange={handleCookieVaultChange}
                  targetLang={targetLang}
                  onTargetLangChange={handleTargetLangChange}
                  darkMode={darkMode}
                  onToggleDarkMode={() => setDarkMode((d) => !d)}
                  adBlockEnabled={adBlockEnabled}
                  onToggleAdBlock={() => setAdBlockEnabled((a) => !a)}
                  onClose={() => setActiveSheet('none')}
                  onNotify={(m, err) => notify(m, err)}
                />
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Non-intrusive Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18 }}
            translate="no"
            className="notranslate fixed bottom-28 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 lg:bottom-28"
          >
            <div
              className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium shadow-lg ${
                toast.isError
                  ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200'
                  : 'border-zinc-200 bg-zinc-900 text-white dark:border-zinc-700 dark:bg-zinc-100 dark:text-zinc-900'
              }`}
            >
              <span className="leading-snug">{toast.text}</span>
              {toast.folderName && (
                <button
                  type="button"
                  onClick={() => handleOpenClipInLibrary(toast.folderName!)}
                  className="shrink-0 font-semibold text-blue-300 underline underline-offset-2 whitespace-nowrap dark:text-blue-700"
                >
                  Xem thư mục
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
