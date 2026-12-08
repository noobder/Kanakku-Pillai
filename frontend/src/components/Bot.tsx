/** Kanakku, the little accountant: a robot clerk with a rupee ledger. */
export default function Bot({ state, className = "" }: { state: "idle" | "listening" | "speaking"; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={`bot bot-${state} ${className}`}>
      <g className="bot-waves" stroke="#101418" strokeWidth="2.5" strokeLinecap="round" fill="none">
        <path d="M24 5q-4 4 0 8" />
        <path d="M40 5q4 4 0 8" />
      </g>
      <path d="M32 15V8" stroke="#101418" strokeWidth="3" strokeLinecap="round" />
      <circle cx="32" cy="7" r="3.5" fill="#101418" />
      <rect x="7" y="25" width="6" height="13" rx="3" fill="#101418" />
      <rect x="51" y="25" width="6" height="13" rx="3" fill="#101418" />
      <rect x="11" y="15" width="42" height="33" rx="13" fill="#101418" />
      <g className="bot-eyes" fill="#fbbf24">
        <ellipse cx="23.5" cy="29" rx="4" ry="5" />
        <ellipse cx="40.5" cy="29" rx="4" ry="5" />
      </g>
      <rect className="bot-mouth" x="25" y="38" width="14" height="3.5" rx="1.75" fill="#fde68a" />
      <path d="M17 52q15-5 15 3q0-8 15-3v9q-15-4-15 2q0-6-15-2z" fill="#f4f1ea" />
      <path d="M38 54h6M38 57h6M38 54q6 0 3 3l4 4" stroke="#b45309" strokeWidth="1.5" fill="none" strokeLinecap="round" />
    </svg>
  );
}
