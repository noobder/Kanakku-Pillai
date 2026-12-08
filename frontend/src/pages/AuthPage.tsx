import { Check, HardHat, Lock, Mic, ShieldCheck, Package, Store, User as UserIcon, UserRound } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import Bot from "../components/Bot";
import { ErrorNote, Loading } from "../components/ui";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { setToken } from "../lib/session";
import { useData } from "../lib/useData";

const FIELD = "min-h-13 w-full rounded-xl border border-slate-300 bg-white px-4 text-lg outline-none focus:border-brand";

function Field({ icon: Icon, children }: { icon: typeof Lock; children: ReactNode }) {
  return (
    <div className="relative">
      <Icon className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-slate-500" />
      {children}
    </div>
  );
}

export default function AuthPage() {
  const { t } = useI18n();
  const a = t.auth;
  const { data: status, error: statusError } = useData(api.authStatus, []);
  const [creating, setCreating] = useState(false);
  const [worker, setWorker] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sample, setSample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  if (!status) return statusError ? <ErrorNote message={statusError} /> : <Loading />;
  const setup = status.needs_setup;
  const signingUp = setup || creating;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      if (signingUp) {
        const result = await api.register({ name, username, password, sample_data: setup && sample, as_worker: worker });
        if (result.token) return setToken(result.token);
        setNotice(a.requestSent);
        setCreating(false);
        setPassword("");
      } else {
        setToken((await api.login({ username, password })).token);
      }
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page lg:grid lg:min-h-dvh lg:grid-cols-[1.2fr_1fr]">
      <section className="ink flex flex-col justify-center gap-5 rounded-3xl p-6 lg:rounded-none lg:px-[4.5vw] lg:py-8">
        <div className="flex items-center gap-4">
          <span className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-[#fbbf24] lg:size-20">
            <Bot state="idle" className="size-14 lg:size-16" />
          </span>
          <p className="text-2xl font-extrabold">Kanakku Pillai</p>
        </div>
        <div>
          <h2 className="text-3xl font-extrabold leading-tight tracking-tight lg:text-4xl xl:text-5xl">{t.home.title}</h2>
          <p className="mt-3 max-w-2xl leading-relaxed text-[#c7d2fe] lg:text-lg">{t.home.about}</p>
        </div>
        <ul className="grid gap-3 font-semibold sm:grid-cols-3">
          {[Mic, Package, ShieldCheck].map((Icon, i) => (
            <li key={i} className="flex items-center gap-3 rounded-2xl border border-[#ffffff1f] bg-[#ffffff0d] p-3 sm:flex-col sm:items-start lg:p-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#fbbf2426] text-[#fcd34d]"><Icon className="size-5" /></span>
              <span className="text-sm leading-snug">{a.points[i]}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-4 flex flex-col justify-center rounded-3xl bg-white p-5 lg:mt-0 lg:rounded-none lg:px-[4vw] lg:py-8">
        <div className="mx-auto w-full max-w-md">
        {!setup && (
          <div className="mb-6 grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
            {[false, true].map((option) => {
              const Icon = option ? HardHat : Store;
              return (
                <button key={String(option)} type="button" aria-pressed={worker === option} onClick={() => { setWorker(option); setError(undefined); }} className={`flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 font-bold ${worker === option ? "bg-white text-brand-dark shadow-sm" : "text-slate-600"}`}>
                  <Icon className="size-5 shrink-0" /> {option ? t.staff.worker : t.staff.owner}
                </button>
              );
            })}
          </div>
        )}
        <h2 className="text-2xl font-extrabold">{setup ? a.setupTitle : creating ? (worker ? t.staff.askTitle : a.requestTitle) : worker ? t.staff.signInTitle : a.signInTitle}</h2>
        <p className="mb-4 mt-1 text-slate-600">{setup ? a.setupHint : creating ? a.requestHint : worker ? t.staff.signInHint : a.signInHint}</p>

        <form onSubmit={submit} className="space-y-3">
          {signingUp && (
            <Field icon={UserRound}><input value={name} onChange={(e) => setName(e.target.value)} placeholder={a.name} aria-label={a.name} autoComplete="name" required maxLength={60} className={`${FIELD} pl-12`} /></Field>
          )}
          <Field icon={UserIcon}><input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={a.username} aria-label={a.username} autoComplete="username" autoCapitalize="none" required minLength={3} maxLength={60} className={`${FIELD} pl-12`} /></Field>
          <Field icon={Lock}><input value={password} onChange={(e) => setPassword(e.target.value)} placeholder={a.password} aria-label={a.password} type="password" autoComplete={signingUp ? "new-password" : "current-password"} required minLength={6} maxLength={100} className={`${FIELD} pl-12`} /></Field>

          {setup && status.shop_empty && (
            <fieldset className="grid gap-2">
              <legend className="mb-1 font-bold">{a.startWith}</legend>
              {[false, true].map((option) => (
                <label key={String(option)} className={`flex cursor-pointer items-start gap-3 rounded-xl border-2 p-3 ${sample === option ? "border-brand bg-brand-soft" : "border-slate-200"}`}>
                  <input type="radio" name="data" checked={sample === option} onChange={() => setSample(option)} className="mt-1 size-5 accent-brand" />
                  <span>
                    <b className="block">{option ? a.sample : a.empty}</b>
                    <span className="text-sm text-slate-600">{option ? a.sampleHint : a.emptyHint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}

          <ErrorNote message={error} />
          {notice && (
            <p role="status" className="flex gap-2 rounded-xl bg-green-50 p-3 font-medium text-green-800">
              <Check className="mt-0.5 size-5 shrink-0" /> {notice}
            </p>
          )}
          <button type="submit" disabled={busy} className="min-h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:opacity-60">
            {setup ? a.createMaster : creating ? a.sendRequest : a.signIn}
          </button>
        </form>

        {!setup && (
          <button type="button" onClick={() => { setCreating(!creating); setError(undefined); }} className="mt-3 min-h-11 w-full font-semibold text-brand-dark underline">
            {creating ? a.backToSignIn : worker ? t.staff.askAccess : a.askAccess}
          </button>
        )}
        </div>
      </section>
    </div>
  );
}
