import { FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { downloadFile, exportPath } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useIsAdmin } from "../lib/role";

/** Downloads customers and their entries as an Excel file (all of them, or one). */
export default function ExcelButton({ customerId, label }: { customerId?: number; label?: string }) {
  const { lang, t } = useI18n();
  const isAdmin = useIsAdmin();
  const [error, setError] = useState<string>();
  if (!isAdmin) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(undefined);
          void downloadFile(exportPath(lang, customerId)).catch((e: Error) => setError(e.message));
        }}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-green-700 bg-white px-3 py-2 text-center font-bold text-green-800 active:bg-green-50"
      >
        <FileSpreadsheet className="size-5 shrink-0" />
        {label ?? (customerId === undefined ? t.downloadAll : t.downloadOne)}
      </button>
      {error && <p role="alert" className="mt-1 font-medium text-red-700">{error}</p>}
    </>
  );
}
