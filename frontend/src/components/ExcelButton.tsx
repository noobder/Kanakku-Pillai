import { FileSpreadsheet } from "lucide-react";
import { exportUrl } from "../lib/api";
import { useI18n } from "../lib/i18n";

/** Downloads customers and their entries as an Excel file (all of them, or one). */
export default function ExcelButton({ customerId, label }: { customerId?: number; label?: string }) {
  const { lang, t } = useI18n();
  return (
    <a
      href={exportUrl(lang, customerId)}
      download
      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-green-700 bg-white px-3 py-2 text-center font-bold text-green-800 active:bg-green-50"
    >
      <FileSpreadsheet className="size-5 shrink-0" />
      {label ?? (customerId === undefined ? t.downloadAll : t.downloadOne)}
    </a>
  );
}
