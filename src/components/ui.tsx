"use client";

import { useState } from "react";
import { CheckIcon, CopyIcon } from "./icons";

export type PillTone = "success" | "warning" | "danger" | "info" | "neutral" | "dark";

const pillToneClasses: Record<PillTone, string> = {
  success: "bg-brand-soft text-brand-dark border-brand/15",
  warning: "bg-warning-soft text-warning border-warning/15",
  danger: "bg-danger-soft text-danger border-danger/15",
  info: "bg-info-soft text-info border-info/15",
  neutral: "bg-surface text-ink-soft border-line",
  dark: "bg-ink text-white border-ink",
};

const pillDotClasses: Record<PillTone, string> = {
  success: "bg-brand",
  warning: "bg-warning",
  danger: "bg-danger",
  info: "bg-info",
  neutral: "bg-faint",
  dark: "bg-white",
};

export function Pill({
  tone = "neutral",
  children,
  dot = true,
  className,
}: {
  tone?: PillTone;
  children: React.ReactNode;
  dot?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] font-semibold leading-none whitespace-nowrap ${pillToneClasses[tone]} ${className ?? ""}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${pillDotClasses[tone]}`} />}
      {children}
    </span>
  );
}

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  className,
  iconOnly = false,
}: {
  value: string;
  label?: string;
  copiedLabel?: string;
  className?: string;
  iconOnly?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const el = document.createElement("textarea");
        el.value = value;
        el.style.position = "fixed";
        el.style.opacity = "0";
        document.body.appendChild(el);
        el.select();
        document.execCommand("copy");
        document.body.removeChild(el);
      }
      setCopied(true);
      setFailed(false);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setFailed(true);
      setTimeout(() => setFailed(false), 2200);
    }
  }

  const text = copied ? copiedLabel : failed ? "Copy failed" : label;

  if (iconOnly) {
    return (
      <button
        type="button"
        onClick={copy}
        className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] border border-line bg-white text-ink-soft transition-colors hover:bg-surface ${className ?? ""}`}
        aria-label={text}
        title={text}
      >
        {copied ? <CheckIcon size={16} className="text-brand" /> : <CopyIcon size={16} />}
      </button>
    );
  }

  return (
    <button type="button" onClick={copy} className={`btn btn-secondary btn-sm ${className ?? ""}`} aria-live="polite">
      {copied ? <CheckIcon size={15} className="text-brand" /> : <CopyIcon size={15} />}
      <span>{text}</span>
    </button>
  );
}

/** Visual slot progress: individual dots for small drops, a segmented bar for large ones. */
export function SlotProgress({
  completed,
  pending = 0,
  max,
  size = "md",
}: {
  completed: number;
  pending?: number;
  max: number;
  size?: "sm" | "md";
}) {
  const safeMax = Math.max(1, max);
  const done = Math.min(completed, safeMax);
  const pend = Math.min(pending, safeMax - done);
  const dotSize = size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5";

  if (safeMax <= 24) {
    return (
      <div className="flex flex-wrap gap-1.5" role="img" aria-label={`${done} of ${max} slots claimed${pend ? `, ${pend} pending` : ""}`}>
        {Array.from({ length: safeMax }).map((_, i) => {
          const kind = i < done ? "done" : i < done + pend ? "pending" : "open";
          return (
            <span
              key={i}
              className={`${dotSize} rounded-full ${
                kind === "done" ? "bg-brand" : kind === "pending" ? "bg-warning/70" : "bg-surface-2 ring-1 ring-inset ring-line-strong/70"
              }`}
            />
          );
        })}
      </div>
    );
  }

  const donePct = (done / safeMax) * 100;
  const pendPct = (pend / safeMax) * 100;
  return (
    <div
      className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-2 ring-1 ring-inset ring-line-strong/60"
      role="img"
      aria-label={`${done} of ${max} slots claimed`}
    >
      <span className="h-full bg-brand" style={{ width: `${donePct}%` }} />
      <span className="h-full bg-warning/70" style={{ width: `${pendPct}%` }} />
    </div>
  );
}

export function Notice({
  tone = "neutral",
  title,
  children,
  className,
}: {
  tone?: "neutral" | "info" | "success" | "warning" | "danger";
  title?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "border-line bg-surface text-ink-soft",
    info: "border-info/15 bg-info-soft text-info",
    success: "border-brand/15 bg-brand-tint text-brand-dark",
    warning: "border-warning/20 bg-warning-soft text-warning",
    danger: "border-danger/20 bg-danger-soft text-danger",
  };
  return (
    <div className={`rounded-[14px] border px-4 py-3 text-[13.5px] leading-relaxed ${tones[tone]} ${className ?? ""}`}>
      {title && <div className="mb-0.5 font-semibold">{title}</div>}
      {children}
    </div>
  );
}
