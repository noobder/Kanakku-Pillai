import GeminiKey from "../components/GeminiKey";
import ThemeToggle from "../components/ThemeToggle";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import ExcelButton from "../components/ExcelButton";
import Team from "../components/Team";
import ShopDetails from "../components/ShopDetails";
import { Card, ErrorNote, Loading, SectionTitle } from "../components/ui";
import { api, type ShopWord, type User } from "../lib/api";
import { setToken } from "../lib/session";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

const FIELD = "min-h-13 w-full rounded-xl border border-slate-300 bg-white px-3 text-lg outline-none focus:border-brand";

export default function WordsPage({ user, version, onChanged }: { user: User; version: number; onChanged: () => void }) {
  const { t } = useI18n();
  const words = useData(api.shopWords, [version]);
  const health = useData(api.health, [version]);
  const customers = useData(api.customers, [version]);
  const items = useData(api.items, [version]);
  const [word, setWord] = useState("");
  const [type, setType] = useState<ShopWord["target_type"]>("customer");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const options = (type === "customer" ? customers.data : items.data) ?? [];

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(undefined);
    setNotice(undefined);
    try {
      await action();
      setNotice(done);
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!word.trim() || !target) return setError(t.wordNeeded);
    void run(async () => {
      await api.addShopWord({ word: word.trim(), target_type: type, target_id: Number(target) });
      setWord("");
      setTarget("");
    }, t.wordSaved);
  }

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      <div>
      <h2 className="mb-2 text-xl font-extrabold">{t.settings}</h2>
      <Card className="mb-4 flex items-center justify-between gap-2">
        <p className="text-lg font-bold">{t.theme.title}</p>
        <ThemeToggle className="flex" />
      </Card>
      <ShopDetails user={user} version={version} />
      <div className="mb-4"><GeminiKey /></div>
      <Card className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-lg font-bold">{user.name}</p>
          <p className="text-sm text-slate-600">{user.role === "master" ? t.dash.master : user.role === "employee" ? t.dash.employee : t.dash.admin} · @{user.username}</p>
        </div>
        <button onClick={() => void api.logout().finally(() => setToken(""))} className="min-h-11 rounded-xl border-2 border-slate-400 px-4 font-bold text-slate-700">
          {t.auth.signOut}
        </button>
      </Card>
      {user.role === "master" && (
        <div className="mb-4">
          <Team version={version} onChanged={onChanged} />
        </div>
      )}
      {user.role !== "employee" && (
      <>
      <Card className="mb-6">
        <p className="text-lg font-bold">{t.dataTitle}</p>
        <p className="mb-3 text-sm text-slate-600">{t.home.safeBody}</p>
        <ExcelButton />
      </Card>

      <h2 className="text-lg font-bold">{t.wordsTitle}</h2>
      <p className="mb-3 text-slate-600">{t.wordsIntro}</p>

      <Card>
        <form onSubmit={save} className="space-y-3">
          <input value={word} onChange={(e) => setWord(e.target.value)} placeholder={t.wordPlaceholder} aria-label={t.word} className={FIELD} />
          <div className="grid grid-cols-2 gap-2">
            {(["customer", "item"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={type === option}
                onClick={() => {
                  setType(option);
                  setTarget("");
                }}
                className={`min-h-11 rounded-xl border-2 font-bold ${type === option ? "border-brand bg-brand-soft text-brand-dark" : "border-slate-200 text-slate-600"}`}
              >
                {option === "customer" ? t.customer : t.item}
              </button>
            ))}
          </div>
          <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t.meaning} className={FIELD}>
            <option value="">{t.chooseMeaning}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
          <button type="submit" className="min-h-13 w-full rounded-xl bg-brand-dark text-lg font-bold text-white">{t.save}</button>
        </form>
      </Card>
      </>
      )}
      <ErrorNote message={error ?? words.error} />
      {notice && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 font-medium text-green-700">{notice}</p>}

      </div>

      <div hidden={user.role === "employee"}>
      <SectionTitle>{t.savedWords}</SectionTitle>
      {!words.data && !words.error && <Loading />}
      <ul className="space-y-2">
        {words.data?.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 p-3">
            <p>
              <b>“{w.word}”</b> → {w.target_name}
              <span className="ml-2 text-sm text-slate-600">({w.target_type === "customer" ? t.customer : t.item})</span>
            </p>
            <button onClick={() => void run(() => api.deleteShopWord(w.id))} aria-label={t.remove(w.word)} className="flex size-11 shrink-0 items-center justify-center rounded-xl text-red-600 active:bg-red-50">
              <Trash2 />
            </button>
          </li>
        ))}
      </ul>

      {health.data?.reset_allowed && user.role === "master" && (
      <button
        onClick={() => {
          if (window.confirm(t.resetAsk)) void run(api.reset, t.resetDone);
        }}
        className="mt-8 flex min-h-13 w-full items-center justify-center gap-2 rounded-xl border-2 border-red-600 text-lg font-bold text-red-600"
      >
        <RotateCcw /> {t.reset}
      </button>
      )}
      </div>
    </div>
  );
}
