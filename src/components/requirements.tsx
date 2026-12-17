import { CheckIcon } from "./icons";
import { describeRequirement } from "@/lib/eligibility/describe";
import type { StoredRequirement } from "@/lib/eligibility/config";

/** Read-only list of campaign eligibility requirements. */
export function RequirementList({
  requirements,
  emptyText = "Anyone with a CKB wallet can claim — no extra requirements.",
}: {
  requirements: StoredRequirement[];
  emptyText?: string;
}) {
  if (requirements.length === 0) {
    return <p className="text-[13.5px] leading-relaxed text-ink-soft">{emptyText}</p>;
  }
  return (
    <ul className="space-y-2">
      {requirements.map((req, i) => (
        <li key={`${req.type}-${i}`} className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-ink-soft">
          <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">
            <CheckIcon size={11} />
          </span>
          <span>{describeRequirement(req)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Compact one-line summary for tables and cards. */
export function summarizeRequirements(requirements: StoredRequirement[]): string {
  if (requirements.length === 0) return "Anyone with a CKB wallet";
  const first = describeRequirement(requirements[0]);
  if (requirements.length === 1) return first;
  return `${first} +${requirements.length - 1} more`;
}

/** Small badges for a list of requirements. */
export function RequirementBadges({ requirements }: { requirements: StoredRequirement[] }) {
  if (requirements.length === 0) {
    return (
      <span className="inline-flex items-center rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] font-semibold text-ink-soft">
        Anyone
      </span>
    );
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {requirements.map((req, i) => (
        <span
          key={`${req.type}-${i}`}
          className="inline-flex max-w-full items-center truncate rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink-soft"
          title={describeRequirement(req)}
        >
          <span className="truncate">{describeRequirement(req)}</span>
        </span>
      ))}
    </div>
  );
}
