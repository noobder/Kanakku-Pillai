import { BookOpenText, ChartColumn, House, Mic, Package, RefreshCw, Settings, Truck, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import UpiSimulator from "./components/UpiSimulator";
import { apiBaseUrl, onConnectionChange } from "./lib/api";
import { I18nContext, LANGUAGE_STORE, LANGUAGES, storedLanguage, STRINGS, type Lang } from "./lib/i18n";
import { onNotice, stopSpeaking, type Notice } from "./lib/voice";
import HisaabPage from "./pages/HisaabPage";
import HomePage from "./pages/HomePage";
import OrderPage from "./pages/OrderPage";
import StockPage from "./pages/StockPage";
import UdhaarPage from "./pages/UdhaarPage";
import VoicePage from "./pages/VoicePage";
import WordsPage from "./pages/WordsPage";

export const APP_NAME = "Kanakku Pillai";

const TABS = [
  { id: "home", icon: House },
  { id: "bolo", icon: Mic },
  { id: "udhaar", icon: BookOpenText },
  { id: "stock", icon: Package },
  { id: "order", icon: Truck },
  { id: "hisaab", icon: ChartColumn },
] as const;

/** "shabd" is the settings screen, opened from the header. */
export type TabId = (typeof TABS)[number]["id"] | "shabd";

export default function App() {
  const [tab, setTab] = useState<TabId>("home");
  const [online, setOnline] = useState(true);
  // Bumping this makes every visible page reload its data.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  const [lang, setLang] = useState<Lang>(storedLanguage);
  const t = STRINGS[lang];
  function changeLanguage(next: Lang) {
    localStorage.setItem(LANGUAGE_STORE, next); // read by the API and speech helpers
    stopSpeaking();
    setLang(next);
    refresh(); // server text (WhatsApp links) depends on the language
  }
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const [notice, setNotice] = useState<Notice>();
  useEffect(() => onNotice(setNotice), []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Subscribed during render so the very first page requests are already covered.
  useState(() => onConnectionChange(setOnline));
  useEffect(() => {
    window.scrollTo(0, 0); // braces matter: newer Chrome returns a Promise here
  }, [tab]);

  return (
    <I18nContext.Provider value={{ lang, t }}>
      <div className="min-h-screen pb-36 lg:pb-10 lg:pl-60">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-md items-center gap-2 px-3 py-2.5 md:max-w-3xl lg:max-w-[1400px] lg:px-8">
            <button onClick={() => setTab("home")} aria-label={t.tabs.home} className="shrink-0 lg:hidden">
              <img src="/logo.svg" alt="" className="size-11 rounded-xl shadow-sm" />
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-extrabold leading-tight tracking-tight text-slate-900 md:text-xl">{APP_NAME}</h1>
              <p className="text-[0.7rem] leading-tight text-slate-600">{t.tagline}</p>
            </div>
            <select
              value={lang}
              onChange={(e) => changeLanguage(e.target.value as Lang)}
              aria-label={t.language}
              className="min-h-11 shrink-0 rounded-xl border border-slate-300 bg-white px-1 text-sm font-semibold"
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              data-tab="shabd"
              onClick={() => setTab("shabd")}
              aria-label={t.settings}
              aria-current={tab === "shabd" ? "page" : undefined}
              className={`flex size-11 shrink-0 items-center justify-center rounded-xl border ${tab === "shabd" ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 text-slate-700"}`}
            >
              <Settings className="size-5" />
            </button>
          </div>
        </header>

        {!online && (
          <div role="alert" className="mx-auto mt-3 max-w-md rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-red-800 md:max-w-3xl lg:max-w-[1336px]">
            <p className="flex items-center gap-2 text-lg font-bold">
              <WifiOff /> {t.offlineTitle}
            </p>
            <p className="text-sm">
              {t.offlineBody(apiBaseUrl)} <code className="font-bold">docker compose up -d</code>
            </p>
            <button onClick={refresh} className="mt-2 flex min-h-11 items-center gap-2 rounded-xl bg-red-600 px-4 font-bold text-white">
              <RefreshCw className="size-5" /> {t.retry}
            </button>
          </div>
        )}

        <main className="mx-auto max-w-md px-4 py-4 md:max-w-3xl lg:max-w-[1400px] lg:px-8 lg:py-6">
          {tab === "home" && <HomePage version={version} onOpen={setTab} />}
          {tab === "bolo" && <VoicePage key={lang} version={version} onChanged={refresh} />}
          {tab === "udhaar" && <UdhaarPage version={version} onChanged={refresh} />}
          {tab === "stock" && <StockPage version={version} />}
          {tab === "order" && <OrderPage version={version} onChanged={refresh} />}
          {tab === "hisaab" && <HisaabPage version={version} />}
          {tab === "shabd" && <WordsPage version={version} onChanged={refresh} />}
        </main>

        {tab !== "home" && tab !== "shabd" && <UpiSimulator onChanged={refresh} />}

        {notice && (
          <div
            data-testid="voice-notice"
            aria-live="polite"
            className="pointer-events-none fixed inset-x-3 bottom-36 z-30 mx-auto lg:left-60 max-w-md rounded-xl bg-slate-900 p-3 text-center text-sm font-semibold text-white shadow-lg"
          >
            {t.voice.noTamilVoice}
          </div>
        )}

        {/* One menu: a bottom bar on phones, a sidebar on wide screens. */}
        <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:inset-y-0 lg:right-auto lg:w-60 lg:border-t-0 lg:bg-slate-900">
          <div className="hidden items-center gap-3 px-5 py-6 lg:flex">
            <img src="/logo.svg" alt="" className="size-12 rounded-xl" />
            <p className="text-lg font-extrabold leading-tight text-white">{APP_NAME}</p>
          </div>
          <div className="mx-auto grid max-w-md grid-cols-6 md:max-w-3xl lg:flex lg:max-w-none lg:flex-col lg:gap-1 lg:px-3">
            {TABS.map(({ id, icon: Icon }) => (
              <button
                key={id}
                data-tab={id}
                onClick={() => setTab(id)}
                aria-current={tab === id ? "page" : undefined}
                className={`flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 overflow-hidden text-[0.65rem] font-semibold lg:min-h-12 lg:flex-row lg:justify-start lg:gap-3 lg:rounded-xl lg:px-3 lg:text-base ${
                  tab === id ? "text-brand-dark lg:bg-brand lg:text-white" : "text-slate-600 lg:text-slate-300 lg:hover:bg-white/10"
                }`}
              >
                <span className={`flex h-7 w-11 items-center justify-center rounded-full lg:h-6 lg:w-6 lg:bg-transparent ${tab === id ? "bg-brand-soft" : ""}`}>
                  <Icon className="size-5" />
                </span>
                {t.tabs[id]}
              </button>
            ))}
          </div>
        </nav>
      </div>
    </I18nContext.Provider>
  );
}
