/** Specula's mark (app/icon.svg without its square): blocks on a base line, in the text colour it sits in. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="24 20 80 88" className={className} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="7" aria-hidden>
      <rect x="32" y="28" width="26" height="22" rx="5" />
      <rect x="70" y="28" width="26" height="34" rx="5" />
      <rect x="32" y="62" width="26" height="24" rx="5" />
      <rect x="70" y="74" width="26" height="12" rx="4" />
      <path d="M28 100h72" opacity="0.6" />
    </svg>
  )
}
