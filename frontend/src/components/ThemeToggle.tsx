import { Moon, Sun } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { setTheme, useTheme } from "../lib/theme";

export default function ThemeToggle({ className = "" }: { className?: string }) {
  const { t } = useI18n();
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" onClick={() => setTheme(next)} aria-label={t.theme[next]} title={t.theme[next]} className={`size-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 text-slate-700 ${className}`}>
      {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
    </button>
  );
}
