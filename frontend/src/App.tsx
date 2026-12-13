import { BookOpenText, ChartColumn, House, PanelLeftClose, PanelLeftOpen, Presentation, LayoutDashboard, MessageSquareText, Package, QrCode, RefreshCw, Settings, Truck, WifiOff } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import ThemeToggle from "./components/ThemeToggle";
import UpiSimulator from "./components/UpiSimulator";
import { ErrorNote, Loading } from "./components/ui";
import { api, apiBaseUrl, onConnectionChange, type View } from "./lib/api";
import { onTokenChange, token } from "./lib/session";
import { EMPLOYEE_PAGES, RoleContext } from "./lib/role";
import NotesPage from "./pages/NotesPage";
import OnlinePage from "./pages/OnlinePage";
import { useData } from "./lib/useData";
import AuthPage from "./pages/AuthPage";
import DashboardPage from "./pages/DashboardPage";
import BoardPage from "./pages/BoardPage";
import { setCurrentScreen } from "./lib/screens";
import { I18nContext, LANGUAGE_STORE, LANGUAGES, storedLanguage, STRINGS, type Lang } from "./lib/i18n";
import { setBotName, setNameForms } from "./lib/names";
import { useGeminiProblem } from "./lib/geminiStatus";
import HisaabPage from "./pages/HisaabPage";
import OrderPage from "./pages/OrderPage";
import StockPage from "./pages/StockPage";
import UdhaarPage from "./pages/UdhaarPage";
import VoicePage from "./pages/VoicePage";
import WordsPage from "./pages/WordsPage";


const TABS = [
  { id: "home", icon: House },
  { id: "dashboard", icon: LayoutDashboard },
  { id: "udhaar", icon: BookOpenText },
  { id: "stock", icon: Package },
  { id: "online", icon: QrCode },
  { id: "order", icon: Truck },
  { id: "hisaab", icon: ChartColumn },
  { id: "board", icon: Presentation },
] as const;

/** "shabd" is the settings screen, opened from the header. */
export type TabId = (typeof TABS)[number]["id"] | "shabd" | "notes" | "bolo"; // "bolo" is the assistant, which lives on "home"

export default function App() {
  const [tab, setTab] = useState<TabId>("home");
  const [intent, setIntent] = useState<"add-product" | "upload" | "add-customer" | "talk">();
  // The assistant stays mounted behind other pages, so a conversation carries on while pages change.
  const [talkRequest, setTalkRequest] = useState(0);
  // What the owner last asked to see, shown big on the planning board.
  const [display, setShown] = useState<View>();
  const setDisplay = useCallback((view?: View) => {
    setCurrentScreen(view); // so "pin this" knows what is on the screen
    setShown(view);
  }, []);
  const show = useCallback((view: View) => {
    setDisplay(view);
    setTab("board");
  }, [setDisplay]);
  const open = useCallback((next: TabId, what?: "add-product" | "upload" | "add-customer" | "talk") => {
    if (what === "talk") setTalkRequest((n) => n + 1);
    setIntent(what);
    setTab(next === "bolo" ? "home" : next);
  }, []);
  const signedIn = Boolean(useSyncExternalStore(onTokenChange, token));
  // The side menu can be folded to icons only; remembered on this computer.
  const [slim, setSlim] = useState(() => localStorage.getItem("kp-menu") === "slim");
  useEffect(() => {
    document.documentElement.style.setProperty("--menu-w", slim ? "5rem" : "15rem");
    localStorage.setItem("kp-menu", slim ? "slim" : "wide");
    window.dispatchEvent(new Event("kp-menu")); // the assistant keeps clear of the menu
  }, [slim]);
  const [online, setOnline] = useState(true);
  // Bumping this makes every visible page reload its data.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const me = useData(() => (signedIn ? api.me() : Promise.resolve(undefined)), [signedIn, version]);
  const user = signedIn ? me.data : undefined;
  // Red count on the Products tab: sold out or running low.
  const stock = useData(() => (signedIn ? api.items() : Promise.resolve([])), [signedIn, version]);
  const running = stock.data?.filter((item) => item.low_stock).length ?? 0;
  const employee = user?.role === "employee";
  const tabs = employee ? TABS.filter(({ id }) => EMPLOYEE_PAGES.includes(id)) : TABS;
  const notes = useData(() => (signedIn ? api.notes() : Promise.resolve([])), [signedIn, version]);
  // Red count on Online: orders customers placed that nobody has accepted yet. Checked every 15 seconds.
  const [ordersTick, setOrdersTick] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    const timer = window.setInterval(() => setOrdersTick((n) => n + 1), 5_000);
    return () => window.clearInterval(timer);
  }, [signedIn]);
  const onlineOrders = useData(() => (signedIn ? api.onlineOrders() : Promise.resolve([])), [signedIn, version, ordersTick]);
  const newOrders = onlineOrders.data?.filter((o) => o.status === "new").length ?? 0;
  const unread = employee ? 0 : (notes.data?.filter((note) => !note.done).length ?? 0);
  // An employee has no dashboard.
  useEffect(() => {
    if (employee && !EMPLOYEE_PAGES.includes(tab)) setTab("home");
  }, [employee, tab]);
  // Pick up what others did on another screen.
  useEffect(() => {
    if (!signedIn || tab !== "dashboard") return;
    const timer = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(timer);
  }, [signedIn, tab, refresh]);
  useEffect(() => {
    if (!signedIn) setTab("home");
  }, [signedIn]);

  const geminiProblem = useGeminiProblem();

  const [lang, setLang] = useState<Lang>(storedLanguage);
  const t = STRINGS[lang];
  // Customers' and products' names in this language's script; asked again while the server is still writing them.
  const [, setNamesShown] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    let stop = false, tries = 0, timer = 0;
    const load = () => api.names(lang).then((found) => {
      if (stop) return;
      setNameForms(found.forms);
      setNamesShown((n) => n + 1);
      if (found.pending && tries++ < 5) timer = window.setTimeout(load, 3000);
    }, () => {});
    load();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [signedIn, lang, version]);
  // The assistant's name, as the owner set it in Settings.
  const shopInfo = useData(() => (signedIn ? api.shop() : Promise.resolve(undefined)), [signedIn, version]);
  setBotName(shopInfo.data?.bot_name);
  function changeLanguage(next: Lang) {
    localStorage.setItem(LANGUAGE_STORE, next); // read by the API and speech helpers
    setLang(next);
    refresh(); // server text (SMS and WhatsApp links) depends on the language
  }
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = STRINGS[lang].appName;
  }, [lang]);

  // Subscribed during render so the very first page requests are already covered.
  useState(() => onConnectionChange(setOnline));
  useEffect(() => {
    window.scrollTo(0, 0); // braces matter: newer Chrome returns a Promise here
  }, [tab]);

  return (
    <I18nContext.Provider value={{ lang, t }}>
    <RoleContext.Provider value={user?.role ?? "master"}>
      <div className={`min-h-screen ${!user ? "pb-10 lg:pb-0" : tab === "home" || tab === "board" ? "pb-44 lg:relative lg:flex lg:h-dvh lg:min-h-0 lg:flex-col lg:overflow-hidden lg:pb-0 lg:pl-[var(--menu-w)]" : "pb-44 lg:pb-28 lg:pl-[var(--menu-w)]"} lg:transition-[padding] lg:duration-300`}>
        <header className={`sticky top-0 z-20 border-b border-slate-200 bg-white/80 backdrop-blur-xl ${signedIn ? "" : "lg:absolute lg:right-0 lg:border-0 lg:bg-transparent lg:backdrop-blur-none"}`}>
          <div className="mx-auto flex max-w-md items-center gap-2 px-3 py-2.5 md:max-w-3xl lg:max-w-[1800px] lg:px-8">
            <button onClick={() => open("home")} aria-label={t.tabs.home} className="shrink-0 lg:hidden">
              <img src="/logo.svg" alt="" className="size-11 rounded-xl shadow-sm" />
            </button>
            <div className={`min-w-0 flex-1 ${signedIn ? "" : "lg:sr-only"}`}>
              <h1 className="text-base font-extrabold leading-tight tracking-tight text-slate-900 md:text-xl">{t.appName}</h1>
              <p className="hidden text-[0.7rem] leading-tight text-slate-600 sm:block">{t.tagline}</p>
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
            <ThemeToggle className="hidden sm:flex" />
            {user && <button
              data-tab="notes"
              onClick={() => open("notes")}
              aria-current={tab === "notes" ? "page" : undefined}
              className={`relative flex size-11 shrink-0 items-center justify-center rounded-xl border ${tab === "notes" ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 text-slate-700"}`}
            >
              <MessageSquareText className="size-5" />
              <span className="sr-only">{t.notes.title}</span>
              {unread > 0 && <span data-testid="note-badge" className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-[0.65rem] font-bold leading-5 text-white">{unread}</span>}
            </button>}
            {user && <button
              data-tab="shabd"
              onClick={() => open("shabd")}
              aria-label={t.settings}
              aria-current={tab === "shabd" ? "page" : undefined}
              className={`flex size-11 shrink-0 items-center justify-center rounded-xl border ${tab === "shabd" ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-300 text-slate-700"}`}
            >
              <Settings className="size-5" />
            </button>}
          </div>
        </header>

        {user && geminiProblem && (
          <div role="alert" data-testid="gemini-status" className="mx-auto mt-3 max-w-md rounded-2xl border-2 border-red-300 bg-red-50 p-3 font-semibold text-red-800 md:max-w-3xl lg:max-w-[1736px]">
            {t.geminiProblem(geminiProblem)}
          </div>
        )}

        {!online && (
          <div role="alert" className="mx-auto mt-3 max-w-md rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-red-800 md:max-w-3xl lg:max-w-[1736px]">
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

        <main className={`mx-auto w-full max-w-md px-4 py-4 md:max-w-3xl lg:max-w-[1800px] lg:px-8 ${user && (tab === "home" || tab === "board") ? "lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:py-4" : "lg:py-6"} ${signedIn ? "" : "lg:!max-w-none lg:!p-0"}`}>
          {!signedIn && <AuthPage />}
          {signedIn && !user && (me.error ? <ErrorNote message={me.error} /> : <Loading />)}
          {user && (
            <>
              <VoicePage key={lang} version={version} onChanged={refresh} onOpen={open} talkRequest={talkRequest} visible={tab === "home"} onWake={() => setTab("home")} onShow={show} />
              {tab !== "home" && (
                <div key={tab} className={`page ${tab === "board" ? "lg:min-h-0 lg:flex-1" : ""}`}>
                  {tab === "dashboard" && !employee && <DashboardPage user={user} version={version} onOpen={open} onChanged={refresh} />}
                  {tab === "udhaar" && <UdhaarPage version={version} onChanged={refresh} adding={intent === "add-customer"} />}
                  {tab === "stock" && <StockPage key={intent ?? ""} version={version} onChanged={refresh} open={intent === "add-product" || intent === "upload" ? intent : undefined} />}
                  {tab === "order" && <OrderPage version={version} onChanged={refresh} />}
                  {tab === "online" && <OnlinePage version={version} onChanged={refresh} isMaster={user.role === "master"} />}
                  {tab === "hisaab" && <HisaabPage version={version} />}
                  {tab === "board" && !employee && <BoardPage version={version} display={display} onDisplay={setDisplay} onTalk={() => setTalkRequest((n) => n + 1)} />}
                  {tab === "notes" && <NotesPage version={version} onChanged={refresh} />}
                  {tab === "shabd" && <WordsPage user={user} version={version} onChanged={refresh} />}
                </div>
              )}
            </>
          )}
        </main>

        {user && !employee && tab !== "home" && tab !== "dashboard" && tab !== "shabd" && tab !== "stock" && tab !== "order" && tab !== "board" && tab !== "online" && <UpiSimulator onChanged={refresh} />}

        {user && (
        /* One menu: a bottom bar on phones, a sidebar on wide screens. */
        <nav className="menu fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:inset-y-0 lg:right-auto lg:w-[var(--menu-w)] lg:border-t-0 lg:border-r lg:bg-white lg:transition-[width] lg:duration-300">
          <div className={`hidden items-center gap-3 py-6 lg:flex ${slim ? "flex-col px-2" : "px-5"}`}>
            <img src="/logo.svg" alt="" className="size-12 shrink-0 rounded-xl" />
            {!slim && <p className="min-w-0 flex-1 text-lg font-extrabold leading-tight text-[#fff]">{t.appName}</p>}
            <button type="button" onClick={() => setSlim(!slim)} aria-expanded={!slim} aria-label={slim ? t.menuOpen : t.menuClose} title={slim ? t.menuOpen : t.menuClose}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-[#c7d2fe] transition hover:bg-white/10 hover:text-white">
              {slim ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
            </button>
          </div>
          <div className={`mx-auto grid max-w-md ${employee ? "grid-cols-4" : "grid-cols-7"} md:max-w-3xl lg:flex lg:max-w-none lg:flex-col lg:gap-1 lg:px-3`}>
            {tabs.map(({ id, icon: Icon }) => (
              <button
                key={id}
                data-tab={id}
                onClick={() => open(id)}
                title={slim ? t.tabs[id] : undefined}
                aria-current={tab === id ? "page" : undefined}
                className={`relative ${id === "board" ? "hidden lg:flex" : "flex"} min-h-16 min-w-0 flex-col items-center justify-center gap-1 overflow-hidden text-[0.65rem] font-semibold lg:min-h-12 lg:flex-row lg:gap-3 lg:rounded-xl lg:px-3 lg:text-base ${slim ? "lg:justify-center" : "lg:justify-start"} ${
                  tab === id ? "text-brand-dark lg:bg-brand lg:text-white" : "text-slate-600 lg:text-slate-600 lg:hover:bg-slate-100"
                }`}
              >
                <span className={`flex h-7 w-11 items-center justify-center rounded-full lg:h-6 lg:w-6 lg:bg-transparent ${tab === id ? "bg-brand-soft" : ""}`}>
                  <Icon className="size-5" />
                </span>
                <span className={`${slim ? "lg:sr-only" : ""} ${employee ? "" : "max-[359px]:sr-only"}`}>{t.tabs[id]}</span>
                {id === "online" && newOrders > 0 && (
                  <span data-testid="online-badge" aria-label={t.online.newCount(newOrders)} className={`absolute right-1 top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-[0.65rem] font-bold leading-5 text-white ${slim ? "" : "lg:static lg:ml-auto lg:text-xs"}`}>
                    {newOrders}
                  </span>
                )}
                {id === "stock" && running > 0 && (
                  <span data-testid="stock-badge" aria-label={t.dash.running} className={`absolute right-1 top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-[0.65rem] font-bold leading-5 text-white ${slim ? "" : "lg:static lg:ml-auto lg:text-xs"}`}>
                    {running}
                  </span>
                )}
              </button>
            ))}
          </div>
        </nav>
        )}
      </div>
    </RoleContext.Provider>
    </I18nContext.Provider>
  );
}
