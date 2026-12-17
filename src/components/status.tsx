import { Pill, type PillTone } from "./ui";
import type { ClaimView, DisplayCampaignStatus, PaymentView } from "@/lib/campaigns/service";

export function CampaignStatusPill({ status }: { status: DisplayCampaignStatus }) {
  const map: Record<DisplayCampaignStatus, { tone: PillTone; label: string }> = {
    AWAITING_FUNDING: { tone: "warning", label: "Awaiting funding" },
    ACTIVE: { tone: "success", label: "Active" },
    COMPLETED: { tone: "dark", label: "Completed" },
    EXPIRED: { tone: "neutral", label: "Expired" },
  };
  const cfg = map[status];
  return <Pill tone={cfg.tone}>{cfg.label}</Pill>;
}

export function ClaimStatusPill({ status }: { status: ClaimView["status"] }) {
  const map: Record<ClaimView["status"], { tone: PillTone; label: string }> = {
    RESERVED: { tone: "warning", label: "Reserved" },
    PAYMENT_PENDING: { tone: "warning", label: "Payment pending" },
    COMPLETED: { tone: "success", label: "Completed" },
    FAILED: { tone: "danger", label: "Failed" },
  };
  const cfg = map[status];
  return <Pill tone={cfg.tone}>{cfg.label}</Pill>;
}

export function PaymentStatusPill({ type, status }: { type: PaymentView["type"]; status: PaymentView["status"] }) {
  let tone: PillTone = "neutral";
  let label = "Pending";
  if (status === "SUCCEEDED") {
    tone = "success";
    label = type === "FUNDING_IN" ? "Funded" : "Completed";
  } else if (status === "PENDING") {
    tone = "warning";
    label = type === "FUNDING_IN" ? "Awaiting funding" : "Payment pending";
  } else if (status === "FAILED") {
    tone = "danger";
    label = "Failed";
  } else {
    tone = "neutral";
    label = "Expired";
  }
  return <Pill tone={tone}>{label}</Pill>;
}
