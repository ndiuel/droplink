import Link from "next/link";

export function BrandMark({ size = 34, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="36" height="36" rx="10" fill="#15161A" />
      <path
        d="M18 11L9.6 22.6M18 11V24.2M18 11L26.4 22.6"
        stroke="#C8F03C"
        strokeWidth="1.7"
        strokeLinecap="round"
        opacity="0.95"
      />
      <circle cx="18" cy="10.2" r="3.4" fill="#C8F03C" />
      <circle cx="9" cy="23.2" r="2.35" fill="#FFFFFF" />
      <circle cx="18" cy="24.6" r="2.35" fill="#FFFFFF" />
      <circle cx="27" cy="23.2" r="2.35" fill="#FFFFFF" />
    </svg>
  );
}

export function Logo({
  href = "/",
  size = 34,
  className,
}: {
  href?: string;
  size?: number;
  className?: string;
}) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2.5 ${className ?? ""}`} aria-label="DropLink home">
      <BrandMark size={size} />
      <span className="text-[19px] font-extrabold tracking-[-0.03em] leading-none">
        <span className="text-ink">Drop</span>
        <span className="text-brand">Link</span>
      </span>
    </Link>
  );
}

/** Subtle connected-nodes motif used as a decorative accent. */
export function DistributionMotif({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 120" fill="none" aria-hidden="true" className={className}>
      <path d="M24 60C70 60 78 24 122 24M24 60H110M24 60C70 60 78 96 122 96" stroke="currentColor" strokeWidth="1.3" strokeDasharray="3 5" opacity="0.55" />
      <path d="M122 24C156 24 168 60 200 60M110 60C150 60 160 60 200 60M122 96C156 96 168 60 200 60" stroke="currentColor" strokeWidth="1.3" opacity="0.55" />
      <circle cx="24" cy="60" r="8" fill="currentColor" />
      <circle cx="24" cy="60" r="14" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
      <circle cx="122" cy="24" r="5" fill="#15161A" />
      <circle cx="110" cy="60" r="6" fill="#C8F03C" />
      <circle cx="122" cy="96" r="5" fill="#15161A" />
      <circle cx="200" cy="60" r="8" fill="#C8F03C" />
      <circle cx="200" cy="60" r="14" stroke="#C8F03C" strokeWidth="1.2" opacity="0.35" />
    </svg>
  );
}
