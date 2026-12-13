import GeminiKey from "../components/GeminiKey";
import ThemeToggle from "../components/ThemeToggle";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import ExcelButton from "../components/ExcelButton";
import Team from "../components/Team";
import ShopDetails from "../components/ShopDetails";
import { Card, ErrorNote } from "../components/ui";
import { api, type User } from "../lib/api";
import { setToken } from "../lib/session";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

/** The settings screen: look, the shop's details, the Gemini key, the signed-in person, the team and the data. */
export default function WordsPage({ user, version, onChanged }: { user: User; version: number; onChanged: () => void }) {
  const { t } = useI18n();
  const health = useData(api.health, [version]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  async function reset() {
    if (!window.confirm(t.resetAsk)) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await api.reset();
      setNotice(t.resetDone);
      onChanged();
    } catch (reason) {
      setError((reason as Error).message);
    }
  }

  return (
    <div className="lg:grid lg:grid-cols-2 lg:items-start lg:gap-6">
      <div>
        <h2 className="mb-2 text-xl font-extrabold">{t.settings}</h2>
        <Card className="mb-4 flex items-center justify-between gap-2">
          <p className="text-lg font-bold">{t.theme.title}</p>
          <ThemeToggle className="flex" />
        </Card>
        <ShopDetails user={user} version={version} onSaved={onChanged} />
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
      </div>

      <div className="lg:pt-9">
        {user.role === "master" && (
          <div className="mb-4">
            <Team version={version} onChanged={onChanged} />
          </div>
        )}
        {user.role !== "employee" && (
          <Card className="mb-4">
            <p className="text-lg font-bold">{t.dataTitle}</p>
            <p className="mb-3 text-sm text-slate-600">{t.home.safeBody}</p>
            <ExcelButton />
          </Card>
        )}
        <ErrorNote message={error} />
        {notice && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 font-medium text-green-700">{notice}</p>}
        {health.data?.reset_allowed && user.role === "master" && (
          <button onClick={() => void reset()}
            className="mt-4 flex min-h-13 w-full items-center justify-center gap-2 rounded-xl border-2 border-red-600 text-lg font-bold text-red-600">
            <RotateCcw /> {t.reset}
          </button>
        )}
      </div>
    </div>
  );
}
