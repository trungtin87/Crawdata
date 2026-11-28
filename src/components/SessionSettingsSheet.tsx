import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Cookie,
  FileUp,
  HelpCircle,
  Languages,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type CookiePlatform,
  type CookieVault,
  countCookiePairs,
  inspectCookieQuality,
  mergeCookieHeaderStrings,
  parseUniversalCookieInput,
  sanitizeCookieHeader,
} from '../utils/cookieStore';
import { detectRuntimeMode } from '../utils/staticBrowserEngine';

interface SessionSettingsSheetProps {
  cookieVault: CookieVault;
  onCookieVaultChange: (next: CookieVault) => void;
  targetLang: string;
  onTargetLangChange: (lang: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  adBlockEnabled: boolean;
  onToggleAdBlock: () => void;
  onClose: () => void;
  onNotify?: (msg: string, isError?: boolean) => void;
}

const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt (vi)' },
  { code: 'en', label: 'English (en)' },
  { code: 'ja', label: '日本語 (ja)' },
  { code: 'ko', label: '한국어 (ko)' },
  { code: 'zh-CN', label: '中文 (zh-CN)' },
  { code: 'fr', label: 'Français (fr)' },
];

const COOKIE_PLATFORMS: Array<{
  id: CookiePlatform;
  label: string;
  placeholder: string;
}> = [
  {
    id: 'pinterest',
    label: 'Pinterest',
    placeholder: 'Dán Cookie Pinterest (từ Cookie-Editor, cURL hoặc _pinterest_sess=...; csrftoken=...)',
  },
  {
    id: 'x',
    label: 'X',
    placeholder: 'Dán Cookie X (auth_token=...; ct0=... hoặc JSON từ Cookie-Editor)',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    placeholder: 'Dán Cookie TikTok (sessionid=...; ttwid=... hoặc JSON/cookies.txt)',
  },
  {
    id: 'general',
    label: 'Chung',
    placeholder: 'Cookie dự phòng cho các trang web khác',
  },
];

const PLATFORM_NAMES: Record<CookiePlatform, string> = {
  pinterest: 'Pinterest',
  x: 'X (Twitter)',
  tiktok: 'TikTok',
  general: 'Chung',
};

export const SessionSettingsSheet: React.FC<SessionSettingsSheetProps> = ({
  cookieVault,
  onCookieVaultChange,
  targetLang,
  onTargetLangChange,
  darkMode,
  onToggleDarkMode,
  adBlockEnabled,
  onToggleAdBlock,
  onClose,
  onNotify,
}) => {
  const [selectedPlatform, setSelectedPlatform] = useState<CookiePlatform>('pinterest');
  const [importFeedback, setImportFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [isStaticMode, setIsStaticMode] = useState<boolean | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    detectRuntimeMode().then((m) => setIsStaticMode(m === 'static'));
  }, []);

  const applyUniversalImport = (rawText: string, fallbackPlatform: CookiePlatform) => {
    const parsed = parseUniversalCookieInput(rawText, fallbackPlatform);
    if (parsed.totalCount === 0) {
      const msg =
        'Không nhận diện được định dạng Cookie. Hỗ trợ JSON (Cookie-Editor), cookies.txt, lệnh cURL hoặc chuỗi key=value.';
      setImportFeedback({ text: msg, isError: true });
      onNotify?.(msg, true);
      return false;
    }

    const nextVault: CookieVault = { ...cookieVault };
    const updatedNames: string[] = [];
    let firstUpdatedPlatform: CookiePlatform | null = null;

    (Object.keys(parsed.byPlatform) as CookiePlatform[]).forEach((plat) => {
      const incoming = parsed.byPlatform[plat];
      if (!incoming) return;
      nextVault[plat] = nextVault[plat]
        ? mergeCookieHeaderStrings(nextVault[plat], incoming)
        : incoming;
      updatedNames.push(`${PLATFORM_NAMES[plat]} (${countCookiePairs(incoming)})`);
      if (!firstUpdatedPlatform) firstUpdatedPlatform = plat;
    });

    onCookieVaultChange(nextVault);
    if (firstUpdatedPlatform) {
      setSelectedPlatform(firstUpdatedPlatform);
    }

    const msg = `Đã tự nhận diện (${parsed.formatLabel}) & lưu: ${updatedNames.join(', ')}.`;
    setImportFeedback({ text: msg });
    onNotify?.(msg);
    return true;
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        setImportFeedback({
          text: 'Trình duyệt chưa cấp quyền đọc Clipboard. Hãy chạm giữ vào ô bên dưới và chọn Dán.',
          isError: true,
        });
        return;
      }
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setImportFeedback({ text: 'Clipboard đang trống.', isError: true });
        return;
      }
      applyUniversalImport(clipText, selectedPlatform);
    } catch {
      setImportFeedback({
        text: 'Không thể tự đọc Clipboard (hãy chạm giữ vào ô bên dưới rồi Dán trực tiếp — app vẫn tự tách định dạng).',
        isError: true,
      });
    }
  };

  const handleCookieFilePicked = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      applyUniversalImport(text, selectedPlatform);
    } catch {
      setImportFeedback({ text: 'Không thể đọc tệp Cookie đã chọn.', isError: true });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const activeValue = cookieVault[selectedPlatform];
  const activeCount = countCookiePairs(activeValue);
  const cookieDiag = useMemo(
    () => inspectCookieQuality(selectedPlatform, activeValue),
    [selectedPlatform, activeValue]
  );

  return (
    <div className="notranslate flex h-full flex-col bg-white dark:bg-zinc-900" translate="no">
      <div className="flex justify-center pt-2.5 lg:hidden">
        <div className="h-1.5 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
      </div>

      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <div>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            Phiên cục bộ & Cài đặt
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Lưu trữ local-first trên thiết bị
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng Cài đặt"
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-4 py-4">
        {/* AdBlocker Toggle */}
        <section>
          <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            Chặn quảng cáo & trình theo dõi
          </label>
          <button
            type="button"
            onClick={onToggleAdBlock}
            className="mt-2 flex min-h-[46px] w-full items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm font-medium text-zinc-900 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-800/70"
          >
            <span className="flex items-center gap-2.5">
              <ShieldCheck
                className={`h-4 w-4 ${adBlockEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-400'}`}
              />
              <span>{adBlockEnabled ? 'Đang bật chặn quảng cáo' : 'Đã tắt chặn quảng cáo'}</span>
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {adBlockEnabled ? 'Bật' : 'Tắt'}
            </span>
          </button>
        </section>

        {/* Theme */}
        <section>
          <label className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            Giao diện hiển thị
          </label>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="mt-2 flex min-h-[46px] w-full items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-sm font-medium text-zinc-900 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-800/70"
          >
            <span className="flex items-center gap-2.5">
              {darkMode ? <Moon className="h-4 w-4 text-blue-400" /> : <Sun className="h-4 w-4 text-amber-500" />}
              <span>{darkMode ? 'Chế độ tối (Dark)' : 'Chế độ sáng (Light)'}</span>
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">Chạm để đổi</span>
          </button>
        </section>

        {/* Translation Target Language */}
        <section>
          <label
            htmlFor="target-lang-select"
            className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
          >
            <Languages className="h-3.5 w-3.5" />
            <span>Ngôn ngữ đích khi dịch toàn trang</span>
          </label>
          <select
            id="target-lang-select"
            value={targetLang}
            onChange={(e) => onTargetLangChange(e.target.value)}
            className="mt-2 min-h-[44px] w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-sm text-zinc-900 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </section>

        {/* Smart Cookie Manager */}
        <section>
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="session-cookie-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
            >
              <Cookie className="h-3.5 w-3.5" />
              <span>Kho Cookie tự khớp theo nền tảng</span>
            </label>
            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0 dark:text-blue-400"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>{showGuide ? 'Ẩn hướng dẫn' : 'Cách lấy nhanh'}</span>
            </button>
          </div>

          <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Nhập <strong>1 lần</strong> — tự lưu trong trình duyệt &amp; tự gắn đúng Cookie khi bạn mở link Pinterest, X hoặc TikTok.
          </p>

          {isStaticMode === true ? (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold">Đang chạy bản GitHub Pages tĩnh (không có máy chủ)</p>
                <p className="mt-0.5">
                  Dù cùng mở trên Chrome máy tính, quy chuẩn bảo mật CORS không cho trang tĩnh gửi kèm Cookie sang Pinterest/X/TikTok. Để Cookie hoạt động thật và tải siêu nhanh bằng IP máy tính, hãy chạy <code className="font-mono-code">npm start</code> trên máy hoặc mở bản có máy chủ.
                </p>
              </div>
            </div>
          ) : isStaticMode === false ? (
            <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/25 dark:text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>Chế độ máy chủ đang bật · Cookie được gửi kèm trang web &amp; tab Web gốc.</span>
            </div>
          ) : null}

          {showGuide && (
            <div className="mt-2.5 space-y-2 rounded-xl border border-blue-200/80 bg-blue-50/70 p-3 text-xs leading-relaxed text-zinc-700 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-zinc-300">
              <p>
                <strong>Vì sao cùng Chrome nhưng vẫn phải chép Cookie sang?</strong> Chrome cách ly hoàn toàn Cookie giữa các tên miền khác nhau (Same-Origin Policy) và ẩn khóa <code className="font-mono-code">HttpOnly</code> (<code className="font-mono-code">_pinterest_sess</code>, <code className="font-mono-code">auth_token</code>) khỏi JavaScript.
              </p>
              <p>
                <strong>Cách chèn chuẩn nhất trên Chrome máy tính (chỉ làm 1 lần):</strong>
              </p>
              <ul className="list-disc space-y-1 pl-4">
                <li>
                  <strong>Cách 1 (Khuyên dùng):</strong> Cài extension <em>Cookie-Editor</em> trên Chrome → mở trang X / Pinterest → bấm <strong>Export → JSON</strong> → quay lại đây bấm <strong>Dán &amp; tự nhận diện</strong>.
                </li>
                <li>
                  <strong>Cách 2 (Không cần cài thêm):</strong> Ở tab X / Pinterest, bấm <code className="font-mono-code">F12</code> → <strong>Application → Cookies</strong> → chọn tất cả dòng (<code className="font-mono-code">Ctrl+A</code> → <code className="font-mono-code">Ctrl+C</code>), <em>hoặc</em> sang tab <strong>Network</strong> → chuột phải 1 yêu cầu → <strong>Copy as cURL (bash/cmd)</strong> / <strong>Copy as fetch</strong> → bấm <strong>Dán &amp; tự nhận diện</strong>.
                </li>
                <li>
                  <strong>Lưu ý chống bot Cloudflare:</strong> Nếu trang web dùng Cloudflare kiểm tra IP + trình duyệt (<code className="font-mono-code">cf_clearance</code>), hãy chạy <code className="font-mono-code">npm start</code> trực tiếp trên máy tính để dùng chung IP với Chrome của bạn.
                </li>
              </ul>
            </div>
          )}

          {/* 1-Tap Import Buttons */}
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.json,.cookies,text/plain,application/json"
            onChange={(e) => void handleCookieFilePicked(e.target.files?.[0])}
            className="sr-only"
            id="cookie-file-upload"
          />
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handlePasteFromClipboard()}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0 dark:bg-blue-600 dark:hover:bg-blue-500"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Dán &amp; tự nhận diện</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 text-xs font-medium text-zinc-800 transition-colors hover:bg-zinc-100 whitespace-nowrap shrink-0 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>Nhập file .txt / .json</span>
            </button>
          </div>

          {importFeedback && (
            <div
              className={`mt-2 flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-snug ${
                importFeedback.isError
                  ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
              }`}
            >
              {!importFeedback.isError && <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>{importFeedback.text}</span>
            </div>
          )}

          {/* Platform Slot Tabs */}
          <div className="mt-3 grid grid-cols-4 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800">
            {COOKIE_PLATFORMS.map((plat) => {
              const count = countCookiePairs(cookieVault[plat.id]);
              const isSelected = selectedPlatform === plat.id;
              return (
                <button
                  key={plat.id}
                  type="button"
                  onClick={() => setSelectedPlatform(plat.id)}
                  className={`min-h-[34px] rounded-lg px-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    isSelected
                      ? 'bg-white text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100'
                      : 'text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                  }`}
                >
                  {plat.label}
                  {count > 0 ? ` (${count})` : ''}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span className="truncate tabular-nums">
              {activeCount > 0
                ? `Đang lưu ${activeCount} mục (${cookieDiag.keyPreview}${cookieDiag.keyCount > 5 ? ', ...' : ''})`
                : `Chưa có Cookie ${PLATFORM_NAMES[selectedPlatform]}`}
            </span>
            {activeValue && (
              <button
                type="button"
                onClick={() => {
                  onCookieVaultChange({ ...cookieVault, [selectedPlatform]: '' });
                  setImportFeedback(null);
                }}
                className="shrink-0 font-medium text-red-600 hover:underline dark:text-red-400"
              >
                Xóa mục này
              </button>
            )}
          </div>

          {cookieDiag.warning && (
            <div className="mt-1.5 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-snug text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{cookieDiag.warning}</span>
            </div>
          )}

          <textarea
            id="session-cookie-input"
            rows={3}
            value={activeValue}
            onChange={(e) => {
              const raw = e.target.value;
              const looksStructured =
                raw.trim().startsWith('[') ||
                raw.trim().startsWith('{') ||
                raw.includes('\t') ||
                /^\s*curl\s+/i.test(raw) ||
                /["']cookie["']\s*:/i.test(raw) ||
                /^cookie:\s*/im.test(raw);
              if (looksStructured) {
                if (applyUniversalImport(raw, selectedPlatform)) return;
              }
              onCookieVaultChange({
                ...cookieVault,
                [selectedPlatform]: sanitizeCookieHeader(raw),
              });
            }}
            placeholder={COOKIE_PLATFORMS.find((p) => p.id === selectedPlatform)?.placeholder}
            className="mt-1.5 w-full rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono-code text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
          />
        </section>

        {/* Android Architecture Summary */}
        <section className="border-t border-zinc-200 pt-4 dark:border-zinc-800">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
            <Smartphone className="h-3.5 w-3.5" />
            <span>Kiến trúc Android-First (Kotlin + Jetpack Compose)</span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Ứng dụng web này thực thi trực tiếp quy trình lõi: Readability.js lọc nội dung chính, Google Translate dịch DOM trực quan, Turndown.js chuyển Markdown, tải ảnh vào assets/ chịu lỗi và đóng gói thư mục chuẩn Obsidian.
          </p>
          <pre className="mt-2.5 overflow-x-auto rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono-code text-[11px] leading-relaxed text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
{`WebClips/<YYYY-MM-DD>_<slug>/
├── index.md     (YAML frontmatter + Markdown)
└── assets/
    ├── img_01.jpg
    └── img_02.png`}
          </pre>
        </section>
      </div>
    </div>
  );
};
