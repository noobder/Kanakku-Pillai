import { Check, Pin, SendHorizontal } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Card, ErrorNote, Loading } from "../components/ui";
import { api } from "../lib/api";
import { when } from "../lib/format";
import { languageInfo, useI18n } from "../lib/i18n";
import { useIsAdmin } from "../lib/role";
import { useData } from "../lib/useData";

export default function NotesPage({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { lang, t } = useI18n();
  const n = t.notes;
  const isAdmin = useIsAdmin();
  const { data, error } = useData(api.notes, [version]);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const [sent, setSent] = useState(false);
  const [pinned, setPinned] = useState<number[]>([]);
  async function run(action: () => Promise<unknown>, after?: () => void) {
    setProblem(undefined);
    try {
      await action();
      after?.();
      onChanged();
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  function send(event: FormEvent) {
    event.preventDefault();
    if (!text.trim()) return setProblem(n.whatNote);
    void run(() => api.addNote(text), () => {
      setText("");
      setSent(true);
    });
  }

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h2 className="text-2xl font-extrabold">{n.title}</h2>
      <Card>
        <form onSubmit={send} className="space-y-3">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={500} placeholder={n.write} aria-label={n.write} className="w-full rounded-xl border border-slate-300 p-3 text-lg outline-none focus:border-brand" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-brand px-4 font-bold text-white">
              <SendHorizontal className="size-5" /> {n.send}
            </button>
          </div>
        </form>
        {sent && <p role="status" className="mt-3 rounded-xl bg-green-50 p-3 font-medium text-green-800">{n.sent}</p>}
      </Card>
      <ErrorNote message={problem ?? error} />
      {!data && !error && <Loading />}
      {data?.length === 0 && <p className="text-slate-600">{n.none}</p>}
      <ul className="space-y-2">
        {data?.map((note) => (
          <li key={note.id}>
            <Card className={note.done ? "" : "!border-brand"}>
              <p className="whitespace-pre-line break-words text-lg">{note.text}</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-slate-600">{note.author} · {when(note.created_at, languageInfo(lang).locale)}</p>
                <div className="flex flex-wrap items-center gap-2">
                {isAdmin && (
                  <button onClick={() => void run(() => api.addPin({ kind: "note", ref: String(note.id) }), () => setPinned((all) => [...all, note.id]))} disabled={pinned.includes(note.id)}
                    className="flex min-h-11 items-center gap-1 rounded-xl border-2 border-brand px-3 font-bold text-brand-dark disabled:border-slate-300 disabled:text-slate-500">
                    {pinned.includes(note.id) ? <Check className="size-5" /> : <Pin className="size-5" />} {pinned.includes(note.id) ? t.board.pinned : n.pin}
                  </button>
                )}
                {note.done ? (
                  <span className="text-sm font-semibold text-green-700">{n.done}</span>
                ) : (
                  isAdmin && (
                    <button onClick={() => void run(() => api.finishNote(note.id))} className="flex min-h-11 items-center gap-1 rounded-xl border-2 border-slate-300 px-3 font-bold">
                      <Check className="size-5" /> {n.seen}
                    </button>
                  )
                )}
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
