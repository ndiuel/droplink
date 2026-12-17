"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ApiError, apiFetch } from "@/lib/client/api";
import { formatCkb, formatTokenAmount, parseCkbToShannons, parseTokenAmount, shortRef } from "@/lib/money";
import { LIMITS } from "@/lib/config";
import { parseAddressList, type ScriptConfig } from "@/lib/eligibility/config";
import type { ProviderAvailability } from "@/lib/social/config";
import { ArrowRightIcon, CloseIcon, PlusIcon, ShieldIcon, SpinnerIcon } from "@/components/icons";
import { Notice } from "@/components/ui";

type TokenOption = {
  symbol: string;
  name: string;
  decimals: number;
  typeScript: ScriptConfig;
  faucetUrl: string;
  description: string;
};

type HashType = ScriptConfig["hashType"];
type ScriptDraft = { codeHash: string; hashType: HashType; args: string };

type Draft =
  | {
      key: string;
      kind: "UDT_HOLD";
      custom: boolean;
      presetSymbol: string;
      tokenSymbol: string;
      tokenName: string;
      decimals: string;
      minAmount: string;
      script: ScriptDraft;
    }
  | {
      key: string;
      kind: "NFT";
      standard: "SPORE" | "GENERIC";
      clusterId: string;
      minCount: string;
      script: ScriptDraft;
    }
  | { key: string; kind: "ALLOWLIST"; text: string }
  | { key: string; kind: "DISCORD_MEMBER"; guildId: string; roleId: string }
  | { key: string; kind: "TELEGRAM_MEMBER"; chatId: string; chatTitle: string }
  | { key: string; kind: "X_FOLLOW"; targetHandle: string }
  | { key: string; kind: "X_ACCOUNT" };

type AddKind = "UDT_HOLD" | "NFT" | "ALLOWLIST" | "DISCORD_MEMBER" | "TELEGRAM_MEMBER" | "X_ACCOUNT" | "X_FOLLOW";

type ChatOption = { chatId: string; title: string | null; chatType: string | null };

const EMPTY_SCRIPT: ScriptDraft = { codeHash: "", hashType: "type", args: "0x" };
const HASH_TYPES: HashType[] = ["type", "data", "data1", "data2"];

export function CreateCampaignForm({
  tokens,
  availability,
  telegramBotUsername,
  telegramChats,
  defaultExpiry,
}: {
  tokens: TokenOption[];
  availability: ProviderAvailability;
  telegramBotUsername: string | null;
  telegramChats: ChatOption[];
  defaultExpiry: string;
}) {
  const router = useRouter();
  const keyCounter = useRef(0);
  const nextKey = () => `req-${++keyCounter.current}`;

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [rewardCkb, setRewardCkb] = useState("25");
  const [maxClaimants, setMaxClaimants] = useState("10");
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [chats, setChats] = useState<ChatOption[]>(telegramChats);
  const [refreshingChats, setRefreshingChats] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const defaultPreset = tokens[0];

  const calc = useMemo(() => {
    let reward: bigint | null = null;
    try {
      reward = parseCkbToShannons(rewardCkb);
    } catch {
      reward = null;
    }
    const max = Number(maxClaimants);
    const maxValid = Number.isInteger(max) && max >= 1 && max <= LIMITS.maxClaimants;
    const total = reward !== null && reward > 0n && maxValid ? reward * BigInt(max) : null;
    return { reward, max, maxValid, total };
  }, [rewardCkb, maxClaimants]);

  function addDraft(kind: AddKind) {
    setError(null);
    setDrafts((prev) => {
      if (prev.some((d) => d.kind === kind)) return prev;
      const key = nextKey();
      switch (kind) {
        case "UDT_HOLD":
          return [
            ...prev,
            {
              key,
              kind,
              custom: tokens.length === 0,
              presetSymbol: defaultPreset?.symbol ?? "",
              tokenSymbol: defaultPreset?.symbol ?? "",
              tokenName: defaultPreset?.name ?? "",
              decimals: String(defaultPreset?.decimals ?? 8),
              minAmount: "1",
              script: { ...EMPTY_SCRIPT },
            },
          ];
        case "NFT":
          return [...prev, { key, kind, standard: "SPORE", clusterId: "", minCount: "1", script: { ...EMPTY_SCRIPT } }];
        case "ALLOWLIST":
          return [...prev, { key, kind, text: "" }];
        case "DISCORD_MEMBER":
          return [...prev, { key, kind, guildId: "", roleId: "" }];
        case "TELEGRAM_MEMBER":
          return [...prev, { key, kind, chatId: "", chatTitle: "" }];
        case "X_FOLLOW":
          return [...prev, { key, kind, targetHandle: "" }];
        case "X_ACCOUNT":
          return [...prev, { key, kind }];
      }
    });
  }

  function updateDraft(key: string, patch: Record<string, unknown>) {
    setDrafts((prev) => prev.map((d) => (d.key === key ? ({ ...d, ...patch } as Draft) : d)));
  }

  function removeDraft(key: string) {
    setDrafts((prev) => prev.filter((d) => d.key !== key));
  }

  function draftLabel(d: Draft): string {
    switch (d.kind) {
      case "UDT_HOLD": {
        const preset = tokens.find((t) => t.symbol === d.presetSymbol);
        const symbol = d.custom ? d.tokenSymbol.trim() || "TOKEN" : (preset?.symbol ?? "TOKEN");
        const decimals = Number(d.custom ? d.decimals : (preset?.decimals ?? 8));
        let formatted = d.minAmount.trim() || "?";
        try {
          if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 18) {
            formatted = formatTokenAmount(parseTokenAmount(d.minAmount, decimals), decimals);
          }
        } catch {
          // keep raw
        }
        return `Hold at least ${formatted} ${symbol}`;
      }
      case "NFT":
        if (d.standard === "SPORE") {
          const cluster = d.clusterId.trim();
          return `Hold at least ${d.minCount || "1"} Spore NFT${d.minCount === "1" || !d.minCount ? "" : "s"}${cluster ? ` in cluster ${shortRef(cluster, 8, 6)}` : ""}`;
        }
        return `Hold at least ${d.minCount || "1"} NFT${d.minCount === "1" || !d.minCount ? "" : "s"} from collection ${d.script.codeHash ? shortRef(d.script.codeHash, 8, 6) : "…"}`;
      case "ALLOWLIST": {
        const count = parseAddressList(d.text).length;
        return count > 0 ? `Wallet is on the allowlist (${count} address${count === 1 ? "" : "es"})` : "Wallet is on the allowlist";
      }
      case "DISCORD_MEMBER":
        return `Be a member of Discord server ${d.guildId.trim() || "…"}${d.roleId.trim() ? ` with role ${d.roleId.trim()}` : ""}`;
      case "TELEGRAM_MEMBER":
        return `Join Telegram ${d.chatTitle.trim() || d.chatId.trim() || "…"}`;
      case "X_FOLLOW":
        return `Follow @${d.targetHandle.trim().replace(/^@/, "") || "…"} on X`;
      case "X_ACCOUNT":
        return "Link an X account";
    }
  }

  function buildRequirementPayload(d: Draft): Record<string, unknown> {
    switch (d.kind) {
      case "UDT_HOLD": {
        if (!d.custom) {
          const preset = tokens.find((t) => t.symbol === d.presetSymbol);
          if (!preset) throw new Error("Choose a token or switch to a custom UDT.");
          return {
            type: "UDT_HOLD",
            tokenSymbol: preset.symbol,
            tokenName: preset.name,
            decimals: preset.decimals,
            minAmount: d.minAmount.trim(),
            typeScript: preset.typeScript,
          };
        }
        const decimals = Number(d.decimals);
        if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
          throw new Error("Token decimals must be a whole number between 0 and 18.");
        }
        return {
          type: "UDT_HOLD",
          tokenSymbol: d.tokenSymbol.trim(),
          tokenName: d.tokenName.trim(),
          decimals,
          minAmount: d.minAmount.trim(),
          typeScript: d.script,
        };
      }
      case "NFT":
        if (d.standard === "SPORE") {
          return { type: "SPORE_HOLD", clusterId: d.clusterId.trim(), minCount: Number(d.minCount) || 1 };
        }
        return { type: "NFT_HOLD", minCount: Number(d.minCount) || 1, typeScript: d.script };
      case "ALLOWLIST": {
        const addresses = parseAddressList(d.text);
        if (addresses.length === 0) throw new Error("Add at least one wallet address to the allowlist.");
        return { type: "ALLOWLIST", addresses };
      }
      case "DISCORD_MEMBER":
        return { type: "DISCORD_MEMBER", guildId: d.guildId.trim(), roleId: d.roleId.trim() };
      case "TELEGRAM_MEMBER":
        return { type: "TELEGRAM_MEMBER", chatId: d.chatId.trim(), chatTitle: d.chatTitle.trim() };
      case "X_FOLLOW":
        return { type: "X_FOLLOW", targetHandle: d.targetHandle.trim() };
      case "X_ACCOUNT":
        return { type: "X_ACCOUNT" };
    }
  }

  async function refreshChats() {
    setRefreshingChats(true);
    try {
      const res = await apiFetch<{ chats: ChatOption[] }>("/api/social/telegram/chats");
      setChats(res.chats);
    } catch {
      // keep existing list
    } finally {
      setRefreshingChats(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldError(null);

    if (title.trim().length < 3) {
      setFieldError("Title must be at least 3 characters.");
      return;
    }
    if (description.trim().length < 8) {
      setFieldError("Add a short description (at least 8 characters).");
      return;
    }
    if (calc.reward === null || calc.reward <= 0n) {
      setFieldError("Enter a valid reward amount greater than zero.");
      return;
    }
    if (!calc.maxValid) {
      setFieldError(`Maximum claimants must be a whole number between 1 and ${LIMITS.maxClaimants}.`);
      return;
    }
    if (!expiresAt) {
      setFieldError("Choose an expiration date and time.");
      return;
    }
    const expiryDate = new Date(expiresAt);
    if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() - Date.now() < LIMITS.minExpiryMs) {
      setFieldError("Expiration must be at least 5 minutes in the future.");
      return;
    }

    let requirements: Record<string, unknown>[];
    try {
      requirements = drafts.map(buildRequirementPayload);
    } catch (err) {
      setFieldError(err instanceof Error ? err.message : "Check your eligibility requirements.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ campaign: { id: string; slug: string } }>("/api/campaigns", {
        method: "POST",
        body: {
          title: title.trim(),
          description: description.trim(),
          rewardCkb: rewardCkb.trim(),
          maxClaimants: calc.max,
          expiresAt: expiryDate.toISOString(),
          requirements,
        },
      });
      router.push(`/dashboard/campaigns/${res.campaign.id}/fund`);
    } catch (err) {
      if (err instanceof ApiError) setError(err.message);
      else setError("Could not create the campaign. Please try again.");
      setSubmitting(false);
    }
  }

  const addOptions: {
    kind: AddKind;
    title: string;
    desc: string;
    available: boolean;
    unavailableText: string;
  }[] = [
    { kind: "UDT_HOLD", title: "Token balance", desc: "Hold any CKB token (UDT)", available: true, unavailableText: "" },
    { kind: "NFT", title: "NFT / Spore", desc: "Hold a Spore or collection NFT", available: true, unavailableText: "" },
    { kind: "ALLOWLIST", title: "Wallet allowlist", desc: "Only listed wallet addresses", available: true, unavailableText: "" },
    {
      kind: "DISCORD_MEMBER",
      title: "Discord member",
      desc: "Join a Discord server (optional role)",
      available: availability.discord,
      unavailableText: "Not configured",
    },
    {
      kind: "TELEGRAM_MEMBER",
      title: "Telegram member",
      desc: "Join a Telegram channel or group",
      available: availability.telegram,
      unavailableText: "Not configured",
    },
    {
      kind: "X_ACCOUNT",
      title: "X account",
      desc: "Require a linked X account",
      available: availability.x,
      unavailableText: "Not configured",
    },
    {
      kind: "X_FOLLOW",
      title: "X follow",
      desc: "Follow an X account",
      available: availability.xFollow,
      unavailableText: availability.x ? "Needs X follow API access" : "Not configured",
    },
  ];

  type TemplateId = "giveaway" | "holders" | "hackathon";
  const templates: { id: TemplateId; label: string; hint: string }[] = [
    { id: "giveaway", label: "Social giveaway", hint: `2 CKB × 10 winners · ${availability.x ? "X rule added" : "first come"}` },
    { id: "holders", label: "Holder perk", hint: `${defaultPreset?.symbol ?? "Token"} holders · 2 CKB × 10` },
    { id: "hackathon", label: "Hackathon rewards", hint: "5 CKB × 10 finishers" },
  ];

  function applyTemplate(id: TemplateId) {
    setError(null);
    setFieldError(null);
    if (id === "giveaway") {
      setTitle("X Giveaway Drop");
      setDescription(
        "Thanks for following and supporting! 10 winners get 2 CKB each via Fiber — claim while slots last.",
      );
      setRewardCkb("2");
      setMaxClaimants("10");
      const next: Draft[] = [];
      if (availability.xFollow) {
        next.push({ key: nextKey(), kind: "X_FOLLOW", targetHandle: "" });
      } else if (availability.x) {
        next.push({ key: nextKey(), kind: "X_ACCOUNT" });
      }
      setDrafts(next);
    } else if (id === "holders") {
      setTitle("Holder Perk Drop");
      setDescription(
        `A reward for holders of ${defaultPreset?.symbol ?? "an on-chain asset"} on CKB testnet. Hold at least 1 ${defaultPreset?.symbol ?? "asset"} and claim once while slots last.`,
      );
      setRewardCkb("2");
      setMaxClaimants("10");
      setDrafts(
        defaultPreset
          ? [
              {
                key: nextKey(),
                kind: "UDT_HOLD",
                custom: false,
                presetSymbol: defaultPreset.symbol,
                tokenSymbol: defaultPreset.symbol,
                tokenName: defaultPreset.name,
                decimals: String(defaultPreset.decimals),
                minAmount: "1",
                script: { ...EMPTY_SCRIPT },
              },
            ]
          : [],
      );
    } else {
      setTitle("Hackathon Finisher Reward");
      setDescription("A reward for builders who shipped a project on CKB and Fiber testnet. Claim once while slots last.");
      setRewardCkb("5");
      setMaxClaimants("10");
      setDrafts([]);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="space-y-5">
        {/* Templates */}
        <section className="card-flat p-4 sm:p-5" data-testid="campaign-templates">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[14px] font-bold text-ink">Start with a template</h2>
            <span className="text-[12px] text-muted">Editable — change anything below</span>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => applyTemplate(t.id)}
                className={`rounded-[12px] border px-3.5 py-2.5 text-left transition-colors ${
                  t.id === "giveaway"
                    ? "border-accent/40 bg-accent-tint hover:border-accent"
                    : "border-line bg-white hover:border-brand/40 hover:bg-brand-tint"
                }`}
                data-testid={`template-${t.id}`}
              >
                <span className="block text-[13.5px] font-semibold text-ink">{t.label}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-muted">{t.hint}</span>
              </button>
            ))}
          </div>
          <p className="mt-2.5 text-[12px] leading-relaxed text-muted">
            Social giveaways work out of the box as an open first-10 drop or with a wallet allowlist of winners. When your
            free X app is configured, the giveaway template can require an X follow or linked X account.
          </p>
        </section>

        {/* Basics */}
        <section className="card-flat p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[12.5px] font-bold text-white">1</span>
            <h2 className="text-[17px] font-bold">Campaign details</h2>
          </div>
          <div className="space-y-4">
            <div>
              <label htmlFor="title" className="label">
                Campaign title
              </label>
              <input
                id="title"
                name="title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={80}
                placeholder="e.g. Early Supporter Drop"
                className="field-input"
                data-testid="campaign-title"
                autoComplete="off"
              />
            </div>
            <div>
              <div className="flex items-baseline justify-between">
                <label htmlFor="description" className="label">
                  Short description
                </label>
                <span className="text-[12px] text-faint">{description.length}/280</span>
              </div>
              <textarea
                id="description"
                name="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={280}
                rows={3}
                placeholder="Tell claimants what this drop is for."
                className="field-textarea resize-y"
                data-testid="campaign-description"
              />
            </div>
          </div>
        </section>

        {/* Reward & slots */}
        <section className="card-flat p-5 sm:p-6">
          <div className="mb-5 flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[12.5px] font-bold text-white">2</span>
            <h2 className="text-[17px] font-bold">Reward &amp; slots</h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="reward" className="label">
                Reward per claimant
              </label>
              <div className="relative">
                <input
                  id="reward"
                  name="rewardCkb"
                  type="text"
                  inputMode="decimal"
                  value={rewardCkb}
                  onChange={(e) => setRewardCkb(e.target.value)}
                  placeholder="25"
                  className="field-input pr-14"
                  data-testid="campaign-reward"
                  autoComplete="off"
                />
                <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-[13px] font-semibold text-muted">
                  CKB
                </span>
              </div>
              <p className="hint mt-1.5">Paid to each claimant through Fiber. Up to 8 decimals.</p>
            </div>
            <div>
              <label htmlFor="maxClaimants" className="label">
                Maximum claimants
              </label>
              <input
                id="maxClaimants"
                name="maxClaimants"
                type="number"
                inputMode="numeric"
                min={1}
                max={LIMITS.maxClaimants}
                step={1}
                value={maxClaimants}
                onChange={(e) => setMaxClaimants(e.target.value)}
                className="field-input"
                data-testid="campaign-max-claimants"
              />
              <p className="hint mt-1.5">The first {calc.maxValid ? calc.max : "N"} valid claims are paid.</p>
            </div>
          </div>
          <div className="mt-4">
            <label htmlFor="expiresAt" className="label">
              Expiration date &amp; time
            </label>
            <input
              id="expiresAt"
              name="expiresAt"
              type="datetime-local"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              className="field-input max-w-full sm:max-w-[300px]"
              data-testid="campaign-expiry"
            />
            <p className="hint mt-1.5">No claims are accepted after this time. Must be at least 5 minutes from now.</p>
          </div>
        </section>

        {/* Eligibility requirements */}
        <section className="card-flat p-5 sm:p-6">
          <div className="mb-2 flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[12.5px] font-bold text-white">3</span>
            <h2 className="text-[17px] font-bold">Eligibility requirements</h2>
          </div>
          <p className="mb-5 text-[13.5px] leading-relaxed text-muted">
            Leave empty and anyone with a CKB wallet can claim. Add one or more conditions — claimants must satisfy all of
            them. Everything is verified automatically, with no screenshots or manual approval.
          </p>

          {drafts.length === 0 ? (
            <div className="rounded-[14px] border border-brand/20 bg-brand-tint px-4 py-3.5" data-testid="requirements-empty">
              <div className="text-[14px] font-semibold text-brand-dark">Anyone can claim</div>
              <div className="mt-0.5 text-[13px] text-brand-dark/80">One claim per wallet while slots last.</div>
            </div>
          ) : (
            <div className="space-y-3.5" data-testid="requirement-list">
              {drafts.map((d) => (
                <div key={d.key} className="rounded-[16px] border border-line bg-white p-4" data-testid={`requirement-${d.kind}`}>
                  <div className="mb-3.5 flex items-start justify-between gap-3">
                    <div>
                      <div className="text-[14.5px] font-bold text-ink">{draftLabel(d)}</div>
                      <div className="mt-0.5 text-[12px] font-medium tracking-wide text-muted uppercase">
                        {d.kind === "UDT_HOLD"
                          ? "Token balance"
                          : d.kind === "NFT"
                            ? d.standard === "SPORE"
                              ? "Spore NFT"
                              : "NFT / asset collection"
                            : d.kind === "ALLOWLIST"
                              ? "Wallet allowlist"
                              : d.kind === "DISCORD_MEMBER"
                                ? "Discord membership"
                                : d.kind === "TELEGRAM_MEMBER"
                                  ? "Telegram membership"
                                  : d.kind === "X_FOLLOW"
                                    ? "X follow"
                                    : "X account"}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeDraft(d.key)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink"
                      aria-label="Remove requirement"
                      data-testid={`remove-${d.kind}`}
                    >
                      <CloseIcon size={16} />
                    </button>
                  </div>

                  {d.kind === "UDT_HOLD" ? (
                    <div className="space-y-3.5">
                      <div>
                        <label className="label" htmlFor={`token-mode-${d.key}`}>
                          Token
                        </label>
                        <select
                          id={`token-mode-${d.key}`}
                          className="field-input"
                          value={d.custom ? "__custom__" : d.presetSymbol}
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v === "__custom__") {
                              updateDraft(d.key, { custom: true });
                            } else {
                              const preset = tokens.find((t) => t.symbol === v);
                              updateDraft(d.key, {
                                custom: false,
                                presetSymbol: v,
                                tokenSymbol: preset?.symbol ?? "",
                                tokenName: preset?.name ?? "",
                                decimals: String(preset?.decimals ?? 8),
                              });
                            }
                          }}
                          data-testid="udt-token-mode"
                        >
                          {tokens.map((t) => (
                            <option key={t.symbol} value={t.symbol}>
                              {t.symbol} — {t.name} ({t.decimals} decimals)
                            </option>
                          ))}
                          <option value="__custom__">Custom UDT (enter type script manually)…</option>
                        </select>
                        <p className="hint mt-1.5">
                          Verification works for any standard xUDT/sUDT on CKB testnet. A custom token needs its type script
                          and display decimals.
                        </p>
                      </div>

                      {d.custom ? (
                        <div className="grid gap-3.5 rounded-[12px] border border-line bg-surface/50 p-3.5 sm:grid-cols-3">
                          <div>
                            <label className="label" htmlFor={`sym-${d.key}`}>
                              Symbol
                            </label>
                            <input
                              id={`sym-${d.key}`}
                              className="field-input"
                              value={d.tokenSymbol}
                              onChange={(e) => updateDraft(d.key, { tokenSymbol: e.target.value })}
                              placeholder="e.g. RUSD"
                              maxLength={16}
                              autoComplete="off"
                              data-testid="udt-symbol"
                            />
                          </div>
                          <div>
                            <label className="label" htmlFor={`dec-${d.key}`}>
                              Decimals
                            </label>
                            <input
                              id={`dec-${d.key}`}
                              className="field-input"
                              type="number"
                              min={0}
                              max={18}
                              step={1}
                              value={d.decimals}
                              onChange={(e) => updateDraft(d.key, { decimals: e.target.value })}
                              data-testid="udt-decimals"
                            />
                          </div>
                          <div>
                            <label className="label" htmlFor={`name-${d.key}`}>
                              Name <span className="font-normal text-muted">(optional)</span>
                            </label>
                            <input
                              id={`name-${d.key}`}
                              className="field-input"
                              value={d.tokenName}
                              onChange={(e) => updateDraft(d.key, { tokenName: e.target.value })}
                              placeholder="Display name"
                              maxLength={48}
                              autoComplete="off"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <ScriptFields
                              idPrefix={`udt-${d.key}`}
                              script={d.script}
                              onChange={(patch) => updateDraft(d.key, { script: { ...d.script, ...patch } })}
                            />
                          </div>
                        </div>
                      ) : (
                        <p className="hint">
                          {tokens.find((t) => t.symbol === d.presetSymbol)?.description}{" "}
                          {tokens.find((t) => t.symbol === d.presetSymbol)?.faucetUrl ? (
                            <a
                              href={tokens.find((t) => t.symbol === d.presetSymbol)?.faucetUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="link"
                            >
                              Get test tokens
                            </a>
                          ) : null}
                        </p>
                      )}

                      <div className="sm:max-w-[260px]">
                        <label className="label" htmlFor={`min-${d.key}`}>
                          Minimum balance
                        </label>
                        <div className="relative">
                          <input
                            id={`min-${d.key}`}
                            className="field-input pr-[76px]"
                            value={d.minAmount}
                            onChange={(e) => updateDraft(d.key, { minAmount: e.target.value })}
                            inputMode="decimal"
                            autoComplete="off"
                            data-testid="udt-min-amount"
                          />
                          <span className="pointer-events-none absolute inset-y-0 right-3.5 flex max-w-[64px] items-center truncate text-[13px] font-semibold text-muted">
                            {d.custom ? d.tokenSymbol || "TOKEN" : d.presetSymbol}
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {d.kind === "NFT" ? (
                    <div className="space-y-3.5">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => updateDraft(d.key, { standard: "SPORE" })}
                          className={`rounded-[11px] border px-3 py-2.5 text-left text-[13px] font-semibold transition-colors ${
                            d.standard === "SPORE" ? "border-brand bg-brand-tint text-brand-dark" : "border-line text-ink-soft hover:bg-surface"
                          }`}
                          aria-pressed={d.standard === "SPORE"}
                        >
                          Spore collection
                          <span className="mt-0.5 block text-[11.5px] font-normal text-muted">Any Spore, or one cluster</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => updateDraft(d.key, { standard: "GENERIC" })}
                          className={`rounded-[11px] border px-3 py-2.5 text-left text-[13px] font-semibold transition-colors ${
                            d.standard === "GENERIC" ? "border-brand bg-brand-tint text-brand-dark" : "border-line text-ink-soft hover:bg-surface"
                          }`}
                          aria-pressed={d.standard === "GENERIC"}
                        >
                          Custom type script
                          <span className="mt-0.5 block text-[11.5px] font-normal text-muted">Any NFT / cell collection</span>
                        </button>
                      </div>
                      {d.standard === "SPORE" ? (
                        <div>
                          <label className="label" htmlFor={`cluster-${d.key}`}>
                            Spore cluster ID <span className="font-normal text-muted">(optional — leave empty for any Spore)</span>
                          </label>
                          <input
                            id={`cluster-${d.key}`}
                            className="field-input mono text-[13px]"
                            value={d.clusterId}
                            onChange={(e) => updateDraft(d.key, { clusterId: e.target.value })}
                            placeholder="0x… 64 hex characters"
                            autoComplete="off"
                            spellCheck={false}
                            data-testid="spore-cluster-id"
                          />
                          <p className="hint mt-1.5">
                            Checked on CKB testnet using the official Spore V2 scripts. Leave empty to accept any Spore NFT.
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-[12px] border border-line bg-surface/50 p-3.5">
                          <ScriptFields
                            idPrefix={`nft-${d.key}`}
                            script={d.script}
                            onChange={(patch) => updateDraft(d.key, { script: { ...d.script, ...patch } })}
                          />
                          <p className="hint mt-2">
                            Claimants must hold a live cell whose type script exactly matches this collection / asset.
                          </p>
                        </div>
                      )}
                      <div className="sm:max-w-[180px]">
                        <label className="label" htmlFor={`count-${d.key}`}>
                          Minimum held
                        </label>
                        <input
                          id={`count-${d.key}`}
                          type="number"
                          min={1}
                          max={100}
                          step={1}
                          className="field-input"
                          value={d.minCount}
                          onChange={(e) => updateDraft(d.key, { minCount: e.target.value })}
                          data-testid="nft-min-count"
                        />
                      </div>
                    </div>
                  ) : null}

                  {d.kind === "ALLOWLIST" ? (
                    <div>
                      <label className="label" htmlFor={`allow-${d.key}`}>
                        Allowed wallet addresses
                      </label>
                      <textarea
                        id={`allow-${d.key}`}
                        rows={5}
                        className="field-textarea mono text-[12.5px] leading-relaxed"
                        placeholder={"ckt1qzda0…\nckt1qyq…"}
                        value={d.text}
                        onChange={(e) => updateDraft(d.key, { text: e.target.value })}
                        spellCheck={false}
                        data-testid="allowlist-addresses"
                      />
                      <p className="hint mt-1.5">
                        One address per line (or comma separated). {parseAddressList(d.text).length} entered. Only a hash of
                        each address is stored; legacy and full testnet address formats are treated as the same wallet.
                      </p>
                    </div>
                  ) : null}

                  {d.kind === "DISCORD_MEMBER" ? (
                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className="label" htmlFor={`guild-${d.key}`}>
                          Discord server ID
                        </label>
                        <input
                          id={`guild-${d.key}`}
                          className="field-input mono text-[13px]"
                          value={d.guildId}
                          onChange={(e) => updateDraft(d.key, { guildId: e.target.value })}
                          placeholder="e.g. 123456789012345678"
                          inputMode="numeric"
                          autoComplete="off"
                          data-testid="discord-guild-id"
                        />
                      </div>
                      <div>
                        <label className="label" htmlFor={`role-${d.key}`}>
                          Required role ID <span className="font-normal text-muted">(optional)</span>
                        </label>
                        <input
                          id={`role-${d.key}`}
                          className="field-input mono text-[13px]"
                          value={d.roleId}
                          onChange={(e) => updateDraft(d.key, { roleId: e.target.value })}
                          placeholder="Leave empty for any member"
                          inputMode="numeric"
                          autoComplete="off"
                          data-testid="discord-role-id"
                        />
                      </div>
                      <p className="hint sm:col-span-2">
                        In Discord: Settings → Advanced → enable Developer Mode, then right-click your server (or role) → Copy
                        Server ID / Copy Role ID. Claimants sign in with Discord; membership is checked through the Discord API.
                      </p>
                    </div>
                  ) : null}

                  {d.kind === "TELEGRAM_MEMBER" ? (
                    <div className="space-y-3.5">
                      {chats.length > 0 ? (
                        <div>
                          <label className="label" htmlFor={`chatpick-${d.key}`}>
                            Detected chats where the bot is admin
                          </label>
                          <select
                            id={`chatpick-${d.key}`}
                            className="field-input"
                            value=""
                            onChange={(e) => {
                              const chat = chats.find((c) => c.chatId === e.target.value);
                              if (chat) updateDraft(d.key, { chatId: chat.chatId, chatTitle: chat.title ?? "" });
                            }}
                          >
                            <option value="">Choose a chat…</option>
                            {chats.map((c) => (
                              <option key={c.chatId} value={c.chatId}>
                                {c.title ?? c.chatId} ({c.chatId})
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                      <div>
                        <label className="label" htmlFor={`chat-${d.key}`}>
                          Telegram channel or group
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            id={`chat-${d.key}`}
                            className="field-input mono text-[13px]"
                            value={d.chatId}
                            onChange={(e) => updateDraft(d.key, { chatId: e.target.value })}
                            placeholder="@yourchannel or -1001234567890"
                            autoComplete="off"
                            spellCheck={false}
                            data-testid="telegram-chat-id"
                          />
                          <button
                            type="button"
                            className="btn btn-secondary shrink-0"
                            onClick={() => void refreshChats()}
                            disabled={refreshingChats}
                          >
                            {refreshingChats ? <SpinnerIcon size={15} /> : null}
                            Refresh chats
                          </button>
                        </div>
                        <p className="hint mt-1.5">
                          {telegramBotUsername ? (
                            <>
                              Add{" "}
                              <a href={`https://t.me/${telegramBotUsername}`} target="_blank" rel="noreferrer" className="link">
                                @{telegramBotUsername}
                              </a>{" "}
                              as an administrator in this chat so DropLink can verify membership.{" "}
                            </>
                          ) : (
                            "Add the DropLink bot as an administrator in this chat. "
                          )}
                          We validate the chat and bot permissions on save. The bot also replies to /start messages to link
                          claimant accounts.
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {d.kind === "X_FOLLOW" ? (
                    <div>
                      <label className="label" htmlFor={`xhandle-${d.key}`}>
                        X account to follow
                      </label>
                      <div className="relative sm:max-w-[300px]">
                        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-[14px] text-muted">@</span>
                        <input
                          id={`xhandle-${d.key}`}
                          className="field-input pl-8"
                          value={d.targetHandle}
                          onChange={(e) => updateDraft(d.key, { targetHandle: e.target.value })}
                          placeholder="droplink"
                          autoComplete="off"
                          spellCheck={false}
                          data-testid="x-target-handle"
                        />
                      </div>
                      <p className="hint mt-1.5">
                        Claimants connect X and DropLink checks their following list through the X API. Requires an X API app
                        with access to following lookups.
                      </p>
                    </div>
                  ) : null}

                  {d.kind === "X_ACCOUNT" ? (
                    <p className="hint">
                      Claimants must connect (link) an X account to their wallet. The X handle is stored with the wallet for
                      verification.
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          )}

          <div className="mt-5 border-t border-line pt-4">
            <div className="mb-2.5 text-[12.5px] font-semibold tracking-wide text-muted uppercase">Add a requirement</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {addOptions.map((opt) => {
                const added = drafts.some((d) => d.kind === opt.kind);
                const disabled = !opt.available || added || drafts.length >= 6;
                return (
                  <button
                    key={opt.kind}
                    type="button"
                    disabled={disabled}
                    onClick={() => addDraft(opt.kind)}
                    className={`flex items-start justify-between gap-2 rounded-[12px] border px-3.5 py-2.5 text-left transition-colors ${
                      disabled
                        ? "cursor-not-allowed border-line bg-surface/50 text-muted"
                        : "border-line bg-white text-ink hover:border-brand/40 hover:bg-brand-tint"
                    }`}
                    data-testid={`add-${opt.kind}`}
                    title={!opt.available ? opt.unavailableText : added ? "Already added" : undefined}
                  >
                    <span className="min-w-0">
                      <span className="block text-[13.5px] font-semibold">{opt.title}</span>
                      <span className="mt-0.5 block text-[12px] leading-snug text-muted">
                        {added ? "Added" : opt.available ? opt.desc : `${opt.desc} — ${opt.unavailableText}`}
                      </span>
                    </span>
                    {!disabled ? <PlusIcon size={16} className="mt-0.5 shrink-0 text-brand" /> : null}
                  </button>
                );
              })}
            </div>
            {drafts.length >= 6 ? <p className="hint mt-2">You&apos;ve reached the maximum of 6 requirements.</p> : null}
          </div>
        </section>
      </div>

      {/* Summary */}
      <aside className="lg:sticky lg:top-24">
        <div className="card p-5 sm:p-6">
          <h2 className="text-[17px] font-bold">Campaign summary</h2>
          <dl className="mt-4 space-y-3 text-[14px]">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Reward per claimant</dt>
              <dd className="font-semibold" data-testid="summary-reward">
                {calc.reward !== null && calc.reward > 0n ? formatCkb(calc.reward) : "—"}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">Maximum claimants</dt>
              <dd className="font-semibold">{calc.maxValid ? calc.max : "—"}</dd>
            </div>
            <div className="flex items-start justify-between gap-3">
              <dt className="text-muted">Expires</dt>
              <dd className="text-right font-semibold">
                {expiresAt ? new Date(expiresAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—"}
              </dd>
            </div>
          </dl>

          <div className="mt-4 border-t border-line pt-4">
            <div className="mb-2 text-[12px] font-semibold tracking-wide text-muted uppercase">Eligibility</div>
            {drafts.length === 0 ? (
              <p className="text-[13.5px] text-ink-soft">Anyone with a CKB wallet</p>
            ) : (
              <ul className="space-y-2">
                {drafts.map((d) => (
                  <li key={d.key} className="flex items-start gap-2 text-[13px] leading-snug text-ink-soft">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />
                    <span>{draftLabel(d)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="mt-5 rounded-[14px] border border-brand/20 bg-brand-tint p-4">
            <div className="text-[12.5px] font-semibold tracking-wide text-brand-dark uppercase">Total funding required</div>
            <div className="mt-1.5 text-[28px] leading-none font-extrabold tracking-[-0.03em] text-ink" data-testid="total-funding">
              {calc.total !== null ? formatCkb(calc.total) : "—"}
            </div>
            <div className="mt-1.5 text-[12.5px] text-brand-dark/80">
              {calc.total !== null ? `${calc.max} claimants × ${formatCkb(calc.reward ?? 0n)}` : "Enter a valid reward and slot count"}
            </div>
          </div>

          {fieldError ? (
            <div className="mt-4">
              <Notice tone="danger">{fieldError}</Notice>
            </div>
          ) : null}
          {error ? (
            <div className="mt-4" data-testid="create-error">
              <Notice tone="danger">{error}</Notice>
            </div>
          ) : null}

          <button type="submit" className="btn btn-primary mt-5 h-12 w-full text-[15px]" disabled={submitting} data-testid="create-campaign-submit">
            {submitting ? <SpinnerIcon size={17} /> : null}
            {submitting ? "Creating campaign…" : "Create campaign & continue"}
            {!submitting ? <ArrowRightIcon size={17} /> : null}
          </button>
          <p className="mt-3 text-center text-[12.5px] leading-relaxed text-muted">
            Next step: fund the pool with one Fiber payment. Nothing is charged until you pay the funding invoice.
          </p>
          <div className="mt-4 flex items-start gap-2 border-t border-line pt-4 text-[12.5px] leading-relaxed text-muted">
            <ShieldIcon size={15} className="mt-0.5 shrink-0" />
            <span>DropLink manages campaign funds during the campaign in this MVP. Not trustless escrow.</span>
          </div>
          <div className="mt-3 text-center">
            <Link href="/dashboard" className="text-[13px] font-semibold text-muted hover:text-ink">
              Cancel
            </Link>
          </div>
        </div>
      </aside>
    </form>
  );
}

function ScriptFields({
  idPrefix,
  script,
  onChange,
}: {
  idPrefix: string;
  script: ScriptDraft;
  onChange: (patch: Partial<ScriptDraft>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
      <div>
        <label className="label" htmlFor={`${idPrefix}-code`}>
          Code hash
        </label>
        <input
          id={`${idPrefix}-code`}
          className="field-input mono text-[12.5px]"
          value={script.codeHash}
          onChange={(e) => onChange({ codeHash: e.target.value.trim() })}
          placeholder="0x… 64 hex characters"
          autoComplete="off"
          spellCheck={false}
          data-testid={`${idPrefix}-code-hash`}
        />
      </div>
      <div>
        <label className="label" htmlFor={`${idPrefix}-hashtype`}>
          Hash type
        </label>
        <select
          id={`${idPrefix}-hashtype`}
          className="field-input"
          value={script.hashType}
          onChange={(e) => onChange({ hashType: e.target.value as HashType })}
          data-testid={`${idPrefix}-hash-type`}
        >
          {HASH_TYPES.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor={`${idPrefix}-args`}>
          Args
        </label>
        <input
          id={`${idPrefix}-args`}
          className="field-input mono text-[12.5px]"
          value={script.args}
          onChange={(e) => onChange({ args: e.target.value.trim() })}
          placeholder="0x…"
          autoComplete="off"
          spellCheck={false}
          data-testid={`${idPrefix}-args`}
        />
        <p className="hint mt-1.5">Paste the type script fields from a CKB explorer. This is verified against CKB testnet when you save.</p>
      </div>
    </div>
  );
}


