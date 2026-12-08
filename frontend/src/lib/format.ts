const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const plain = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

export const inr = (value: number) => currency.format(value);
export const num = (value: number) => plain.format(value);
export const inrShort = (value: number) => `₹${compact.format(value)}`;
export function when(iso: string, locale: string): string {
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** "2026-11-28" -> short weekday name, or `todayWord` for today. */
export function dayLabel(date: string, locale: string, todayWord: string): string {
  const day = new Date(`${date}T00:00:00`);
  return day.toDateString() === new Date().toDateString()
    ? todayWord
    : day.toLocaleDateString(locale, { weekday: "short" });
}

export const whatsappUrl = (phone: string, message: string) =>
  `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

/** "Sun, 20 Dec": a weekday alone is unclear more than a week ahead. */
export const dateLabel = (iso: string, locale: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
