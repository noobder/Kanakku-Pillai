import { Loader2, MessageCircle, Sparkles, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import type { ParserName } from "../lib/api";
import { useI18n } from "../lib/i18n";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:p-5 ${className}`}>{children}</div>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-2 mt-5 text-lg font-bold">{children}</h2>;
}

export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex items-center justify-center gap-2 py-6 text-slate-600">
      <Loader2 className="size-6 animate-spin text-brand" /> {label ?? t.loading}
    </div>
  );
}

export function ErrorNote({ message }: { message?: string }) {
  if (!message) return null;
  return <p role="alert" className="my-3 rounded-xl bg-red-50 p-3 font-medium text-red-700">{message}</p>;
}

/** Shows which parser understood the command. */
export function ParserBadge({ parser }: { parser: ParserName }) {
  const { t } = useI18n();
  return parser === "llm" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-800">
      <Sparkles className="size-3.5" /> {t.parserLlm}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
      <Wrench className="size-3.5" /> {t.parserRules}
    </span>
  );
}

export function WhatsAppLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-green-700 px-4 py-3 text-lg font-bold text-white active:bg-green-800"
    >
      <MessageCircle className="size-6 shrink-0" /> {children}
    </a>
  );
}
