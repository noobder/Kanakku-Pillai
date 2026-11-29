import { KeyRound, Sparkles } from "lucide-react";
import { useState, useSyncExternalStore, type FormEvent } from "react";
import { api } from "../lib/api";
import { geminiKey, onGeminiKeyChange, setGeminiKey } from "../lib/gemini";
import { useI18n } from "../lib/i18n";

/** Add, test or remove the Gemini key that gives the app its understanding of free speech. */
export default function GeminiKey() {
  const { t } = useI18n();
  const saved = useSyncExternalStore(onGeminiKeyChange, geminiKey);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(event: FormEvent) {
    event.preventDefault();
    const value = key.trim();
    if (!value) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.checkGemini(value);
      if (!result.ok) return setError(t.geminiProblem(result.error ?? "unavailable"));
      setGeminiKey(value);
      setKey("");
      setOpen(false);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div data-testid="gemini" className="mt-3 rounded-2xl border border-violet-200 bg-violet-50 p-3">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-semibold text-violet-900"
      >
        <span className="flex items-center gap-2">
          {saved ? <Sparkles className="size-5 shrink-0" /> : <KeyRound className="size-5 shrink-0" />}
          {saved ? t.geminiOn : t.geminiAdd}
        </span>
        <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <form onSubmit={save} className="mt-2 space-y-2">
          <input
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder={t.geminiPlaceholder}
            aria-label={t.geminiPlaceholder}
            autoComplete="off"
            spellCheck={false}
            className="min-h-12 w-full rounded-xl border border-violet-300 bg-white px-3"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !key.trim()} className="min-h-11 flex-1 rounded-xl bg-violet-700 font-bold text-white disabled:opacity-50">
              {busy ? t.geminiTesting : t.geminiSave}
            </button>
            {saved && (
              <button type="button" onClick={() => setGeminiKey("")} className="min-h-11 rounded-xl border-2 border-violet-700 px-4 font-bold text-violet-800">
                {t.geminiRemove}
              </button>
            )}
          </div>
          {error && <p role="alert" className="font-medium text-red-700">{error}</p>}
          <p className="text-xs text-slate-700">{t.geminiPrivacy}</p>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="inline-block py-1 text-sm font-semibold text-violet-800 underline">
            {t.geminiGetKey}
          </a>
        </form>
      )}
    </div>
  );
}
