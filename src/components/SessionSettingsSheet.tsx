import { Cookie, Languages, Moon, ShieldCheck, Smartphone, Sun, X } from 'lucide-react';
import React from 'react';

interface SessionSettingsSheetProps {
  cookie: string;
  onCookieChange: (val: string) => void;
  targetLang: string;
  onTargetLangChange: (lang: string) => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  adBlockEnabled: boolean;
  onToggleAdBlock: () => void;
  onClose: () => void;
}

const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt (vi)' },
  { code: 'en', label: 'English (en)' },
  { code: 'ja', label: '日本語 (ja)' },
  { code: 'ko', label: '한국어 (ko)' },
  { code: 'zh-CN', label: '中文 (zh-CN)' },
  { code: 'fr', label: 'Français (fr)' },
];

export const SessionSettingsSheet: React.FC<SessionSettingsSheetProps> = ({
  cookie,
  onCookieChange,
  targetLang,
  onTargetLangChange,
  darkMode,
  onToggleDarkMode,
  adBlockEnabled,
  onToggleAdBlock,
  onClose,
}) => {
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

        {/* Cookie Manager */}
        <section>
          <div className="flex items-center justify-between">
            <label
              htmlFor="session-cookie-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200"
            >
              <Cookie className="h-3.5 w-3.5" />
              <span>Cookie phiên cục bộ (CookieManager)</span>
            </label>
            {cookie && (
              <button
                type="button"
                onClick={() => onCookieChange('')}
                className="text-xs font-medium text-red-600 hover:underline dark:text-red-400"
              >
                Xóa cookie
              </button>
            )}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            Dùng khi tải bài đăng X, video TikTok hoặc ảnh gốc cần phiên đăng nhập. Chỉ giữ cục bộ trong phiên trình duyệt hiện tại.
          </p>
          <textarea
            id="session-cookie-input"
            rows={3}
            value={cookie}
            onChange={(e) => onCookieChange(e.target.value)}
            placeholder="Ví dụ: auth_token=...; ct0=..."
            className="mt-2 w-full rounded-xl border border-zinc-200 bg-zinc-50 p-3 font-mono-code text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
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
