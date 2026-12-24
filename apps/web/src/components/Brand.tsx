/** A lamp sitting in a cup: the U of UniSocial, holding a light. */
export function Mark({ className = "h-9 w-9" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <circle cx="20" cy="14" r="13" fill="#ffb545" opacity=".22" />
      <circle cx="20" cy="14" r="6.5" fill="#ffc66e" />
      <path d="M6 13v7a14 14 0 0 0 28 0v-7" fill="none" stroke="#f2fffb" strokeWidth="5.5" strokeLinecap="round" />
    </svg>
  );
}
export const Wordmark = ({ className = "text-xl" }: { className?: string }) => (
  <span className={`display inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}><Mark className="h-[1.6em] w-[1.6em]" />UniSocial</span>
);
