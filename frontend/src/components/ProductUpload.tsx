import { Download, FileUp } from "lucide-react";
import { useState } from "react";
import { ErrorNote, Loading } from "./ui";
import { api, downloadFile, type ImportResult } from "../lib/api";
import { inr, num } from "../lib/format";
import { useI18n } from "../lib/i18n";

/** Upload the shop's product list: choose a file, check the preview, then save. */
export default function ProductUpload({ onDone, onCancel }: { onDone: (message: string) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const p = t.products;
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ImportResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function send(chosen: File, commit: boolean) {
    setBusy(true);
    setError(undefined);
    try {
      const result = await api.importItems(chosen, commit);
      if (commit) onDone(p.imported(result.add, result.update));
      else setPreview(result);
    } catch (reason) {
      setPreview(undefined);
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const ready = preview ? preview.add + preview.update : 0;

  return (
    <div className="space-y-3 rounded-2xl border-2 border-brand bg-white p-4 shadow-sm">
      <h3 className="text-lg font-bold">{p.uploadTitle}</h3>
      <p className="text-slate-600">{p.uploadHint}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void downloadFile("/items-template.xlsx").catch((e: Error) => setError(e.message))} className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-green-700 px-4 font-bold text-green-800">
          <Download className="size-5" /> {p.template}
        </button>
        <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-xl bg-brand px-4 font-bold text-white">
          <FileUp className="size-5" /> {p.choose}
          <input
            type="file"
            accept=".xlsx,.csv"
            className="sr-only"
            onChange={(e) => {
              const chosen = e.target.files?.[0];
              e.target.value = "";
              if (!chosen) return;
              setFile(chosen);
              void send(chosen, false);
            }}
          />
        </label>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-xl border-2 border-slate-300 px-4 font-bold">{t.cancel}</button>
      </div>

      <ErrorNote message={error} />
      {busy && <Loading />}
      {preview && file && (
        <div className="space-y-3">
          <p className="font-bold">{file.name}: {p.summary(preview.add, preview.update, preview.error)}</p>
          <div className="max-h-80 overflow-auto rounded-xl border border-slate-200" tabIndex={0} aria-label={p.preview}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-100">
                <tr>
                  <th className="p-2">{p.name}</th>
                  <th className="p-2">{p.price}</th>
                  <th className="p-2">{p.stock}</th>
                  <th className="p-2">{p.result}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.row} data-result={row.action} className="border-t border-slate-100">
                    <td className="p-2 font-semibold">{row.name || `#${row.row}`}</td>
                    <td className="p-2">{row.price ? inr(row.price) : "–"}</td>
                    <td className="p-2">{row.qty === null ? "–" : `${num(row.qty)} ${row.unit ? (t.units[row.unit] ?? row.unit) : ""}`}</td>
                    <td className={`p-2 font-medium ${row.action === "error" ? "text-red-700" : row.action === "add" ? "text-green-800" : "text-amber-800"}`}>
                      {row.action === "error" ? row.problem : row.action === "add" ? p.willAdd : p.willUpdate}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy || !ready} onClick={() => void send(file, true)} className="min-h-14 w-full rounded-xl bg-green-700 text-lg font-bold text-white disabled:opacity-50">
            {p.saveAll(ready)}
          </button>
        </div>
      )}
    </div>
  );
}
