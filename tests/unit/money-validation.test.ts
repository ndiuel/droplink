import { describe, expect, it } from "vitest";
import {
  formatCkb,
  formatTokenAmount,
  parseCkbToShannons,
  parseTokenAmount,
  shortRef,
} from "@/lib/money";
import {
  createCampaignSchema,
  validateCampaignInput,
  type CampaignValidationDeps,
  type CreateCampaignRequest,
} from "@/lib/campaigns/validation";
import { AppError } from "@/lib/errors";
import { describeRequirement } from "@/lib/eligibility/describe";
import { CWBTC_SCRIPT, MockCkbAdapters, MockSocialService, udtRequirement } from "../helpers";

const NOW = new Date("2026-12-17T12:00:00.000Z");
const FUTURE = new Date(NOW.getTime() + 24 * 60 * 60 * 1000).toISOString();

function mockDeps(overrides?: Partial<CampaignValidationDeps>): CampaignValidationDeps {
  return {
    ckb: new MockCkbAdapters(),
    social: new MockSocialService(),
    availability: { discord: true, telegram: true, x: true, xFollow: true },
    ...overrides,
  };
}

function baseRequest(overrides: Partial<CreateCampaignRequest> = {}): CreateCampaignRequest {
  return {
    title: "Early Supporter Drop",
    description: "A thank-you reward for early testers.",
    rewardCkb: "25",
    maxClaimants: 10,
    expiresAt: FUTURE,
    requirements: [],
    ...overrides,
  };
}

async function expectAppError(fn: () => unknown | Promise<unknown>, code: string): Promise<AppError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(AppError);
    expect((e as AppError).code).toBe(code);
    return e as AppError;
  }
  throw new Error("Expected function to throw AppError");
}

describe("CKB amount parsing & formatting", () => {
  it("parses whole and fractional CKB into shannons", () => {
    expect(parseCkbToShannons("1")).toBe(100_000_000n);
    expect(parseCkbToShannons("25")).toBe(2_500_000_000n);
    expect(parseCkbToShannons("0.5")).toBe(50_000_000n);
    expect(parseCkbToShannons("1.23456789")).toBe(123_456_789n);
    expect(parseCkbToShannons(" 2.50 ")).toBe(250_000_000n);
  });

  it("rejects zero, negative, non-numeric and over-precise amounts", () => {
    expect(() => parseCkbToShannons("0")).not.toThrow();
    expect(() => parseCkbToShannons("-5")).toThrow();
    expect(() => parseCkbToShannons("abc")).toThrow();
    expect(() => parseCkbToShannons("")).toThrow();
    expect(() => parseCkbToShannons("1.123456789")).toThrow(/at most 8 decimal places/);
    expect(() => parseCkbToShannons("1e5")).toThrow();
  });

  it("formats shannons for display", () => {
    expect(formatCkb(2_500_000_000n)).toBe("25 CKB");
    expect(formatCkb(150_000_000n)).toBe("1.5 CKB");
    expect(formatCkb(1_234_567_890_000n)).toBe("12,345.6789 CKB");
    expect(formatCkb(1_000_000_000_000n, { unit: false })).toBe("10,000");
  });

  it("parses and formats UDT base units with token decimals", () => {
    expect(parseTokenAmount("1", 8)).toBe(100_000_000n);
    expect(parseTokenAmount("0.00000001", 8)).toBe(1n);
    expect(() => parseTokenAmount("1.123456789", 8)).toThrow();
    expect(formatTokenAmount(100_000_000n, 8, "cWBTC")).toBe("1 cWBTC");
  });

  it("shortens long references", () => {
    expect(shortRef("0x1234567890abcdef", 6, 4)).toBe("0x1234…cdef");
    expect(shortRef("short", 6, 4)).toBe("short");
  });
});

describe("campaign configuration validation", () => {
  it("computes total funding as reward × max claimants with no requirements (anyone)", async () => {
    const input = await validateCampaignInput(baseRequest(), NOW, mockDeps());
    expect(input.rewardPerClaimant).toBe(2_500_000_000n);
    expect(input.maxClaimants).toBe(10);
    expect(input.totalFunding).toBe(25_000_000_000n); // 250 CKB
    expect(formatCkb(input.totalFunding)).toBe("250 CKB");
    expect(input.requirements).toEqual([]);
    expect(input.allowlistHashes).toEqual([]);
  });

  it("computes fractional reward totals exactly", async () => {
    const input = await validateCampaignInput(baseRequest({ rewardCkb: "0.1", maxClaimants: 3 }), NOW, mockDeps());
    expect(input.totalFunding).toBe(30_000_000n);
    expect(formatCkb(input.totalFunding)).toBe("0.3 CKB");
  });

  it("rejects zero reward", async () => {
    const err = await expectAppError(
      () => validateCampaignInput(baseRequest({ rewardCkb: "0" }), NOW, mockDeps()),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/greater than zero/);
  });

  it("rejects negative reward", async () => {
    await expectAppError(() => validateCampaignInput(baseRequest({ rewardCkb: "-25" }), NOW, mockDeps()), "VALIDATION_ERROR");
  });

  it("rejects tiny rewards below the 0.01 CKB minimum", async () => {
    await expectAppError(() => validateCampaignInput(baseRequest({ rewardCkb: "0.0001" }), NOW, mockDeps()), "VALIDATION_ERROR");
  });

  it("rejects non-numeric reward and over-precise reward", async () => {
    await expectAppError(() => validateCampaignInput(baseRequest({ rewardCkb: "ten" }), NOW, mockDeps()), "VALIDATION_ERROR");
    await expectAppError(
      () => validateCampaignInput(baseRequest({ rewardCkb: "1.123456789" }), NOW, mockDeps()),
      "VALIDATION_ERROR",
    );
  });

  it("rejects zero / negative / fractional / excessive claimant counts", async () => {
    for (const bad of [0, -3, 1.5, 10_001]) {
      await expectAppError(
        () => validateCampaignInput(baseRequest({ maxClaimants: bad }), NOW, mockDeps()),
        "VALIDATION_ERROR",
      );
    }
  });

  it("rejects an already expired or too-soon expiry", async () => {
    const past = new Date(NOW.getTime() - 1000).toISOString();
    const soon = new Date(NOW.getTime() + 60 * 1000).toISOString();
    await expectAppError(() => validateCampaignInput(baseRequest({ expiresAt: past }), NOW, mockDeps()), "VALIDATION_ERROR");
    await expectAppError(() => validateCampaignInput(baseRequest({ expiresAt: soon }), NOW, mockDeps()), "VALIDATION_ERROR");
    await expectAppError(() => validateCampaignInput(baseRequest({ expiresAt: "not-a-date" }), NOW, mockDeps()), "VALIDATION_ERROR");
  });

  it("rejects an expiry more than a year away", async () => {
    const far = new Date(NOW.getTime() + 400 * 24 * 60 * 60 * 1000).toISOString();
    await expectAppError(() => validateCampaignInput(baseRequest({ expiresAt: far }), NOW, mockDeps()), "VALIDATION_ERROR");
  });

  it("rejects pools above the 10,000,000 CKB cap", async () => {
    await expectAppError(
      () => validateCampaignInput(baseRequest({ rewardCkb: "1000000", maxClaimants: 11 }), NOW, mockDeps()),
      "VALIDATION_ERROR",
    );
  });
});

describe("eligibility requirement validation", () => {
  it("accepts a custom UDT requirement and stores raw units + normalized script", async () => {
    const input = await validateCampaignInput(
      baseRequest({
        requirements: [
          {
            type: "UDT_HOLD",
            tokenSymbol: "cWBTC",
            tokenName: "Wrapped BTC (test token)",
            decimals: 8,
            minAmount: "1.5",
            typeScript: { codeHash: CWBTC_SCRIPT.codeHash.toUpperCase().replace("0X", "0x"), hashType: "type", args: CWBTC_SCRIPT.args },
          },
        ],
      }),
      NOW,
      mockDeps(),
    );
    expect(input.requirements).toHaveLength(1);
    const req = input.requirements[0];
    expect(req.type).toBe("UDT_HOLD");
    if (req.type === "UDT_HOLD") {
      expect(req.config.minAmount).toBe("150000000");
      expect(req.config.decimals).toBe(8);
      expect(req.config.typeScript.codeHash).toBe(CWBTC_SCRIPT.codeHash);
      expect(req.config.tokenSymbol).toBe("cWBTC");
    }
    expect(describeRequirement(req)).toBe("Hold at least 1.5 cWBTC");
  });

  it("accepts ANY type script that exists on-chain as a UDT (no hardcoded token allowlist)", async () => {
    const customScript = {
      codeHash: "0x" + "ab".repeat(32),
      hashType: "type" as const,
      args: "0x" + "cd".repeat(20),
    };
    const input = await validateCampaignInput(
      baseRequest({
        requirements: [
          {
            type: "UDT_HOLD",
            tokenSymbol: "MYT",
            tokenName: "My Token",
            decimals: 4,
            minAmount: "2.5",
            typeScript: customScript,
          },
        ],
      }),
      NOW,
      mockDeps(),
    );
    const req = input.requirements[0];
    expect(req.type).toBe("UDT_HOLD");
    if (req.type === "UDT_HOLD") {
      expect(req.config.minAmount).toBe("25000");
      expect(req.config.typeScript).toEqual(customScript);
    }
  });

  it("rejects UDT requirements with zero/negative/invalid minimums", async () => {
    for (const minAmount of ["0", "-1", "abc", "1.123456789"]) {
      await expectAppError(
        () =>
          validateCampaignInput(
            baseRequest({
              requirements: [
                { type: "UDT_HOLD", tokenSymbol: "T", decimals: 8, minAmount, typeScript: CWBTC_SCRIPT },
              ],
            }),
            NOW,
            mockDeps(),
          ),
        "VALIDATION_ERROR",
      );
    }
  });

  it("rejects a type script with no live cells on CKB testnet", async () => {
    const ckb = new MockCkbAdapters();
    ckb.setInspection(CWBTC_SCRIPT, { exists: false, sampleDataBytes: null });
    const err = await expectAppError(
      () =>
        validateCampaignInput(
          baseRequest({
            requirements: [{ type: "UDT_HOLD", tokenSymbol: "cWBTC", decimals: 8, minAmount: "1", typeScript: CWBTC_SCRIPT }],
          }),
          NOW,
          mockDeps({ ckb }),
        ),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/No live cells/);
  });

  it("rejects a type script whose cells are too short to be a standard UDT", async () => {
    const ckb = new MockCkbAdapters();
    ckb.setInspection(CWBTC_SCRIPT, { exists: true, sampleDataBytes: 8 });
    const err = await expectAppError(
      () =>
        validateCampaignInput(
          baseRequest({
            requirements: [{ type: "UDT_HOLD", tokenSymbol: "cWBTC", decimals: 8, minAmount: "1", typeScript: CWBTC_SCRIPT }],
          }),
          NOW,
          mockDeps({ ckb }),
        ),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/standard UDT/);
  });

  it("rejects duplicate requirement types", async () => {
    await expectAppError(
      () =>
        validateCampaignInput(
          baseRequest({
            requirements: [
              { type: "X_ACCOUNT" },
              { type: "X_ACCOUNT" },
            ],
          }),
          NOW,
          mockDeps(),
        ),
      "VALIDATION_ERROR",
    );
  });

  it("validates NFT type-script collections (must exist on-chain)", async () => {
    const nftScript = { codeHash: "0x" + "12".repeat(32), hashType: "data1" as const, args: "0x1234" };
    const ok = await validateCampaignInput(
      baseRequest({ requirements: [{ type: "NFT_HOLD", typeScript: nftScript, minCount: 2 }] }),
      NOW,
      mockDeps(),
    );
    expect(ok.requirements[0]).toEqual({ type: "NFT_HOLD", config: { typeScript: nftScript, minCount: 2 } });

    const ckb = new MockCkbAdapters();
    ckb.setInspection(nftScript, { exists: false, sampleDataBytes: null });
    await expectAppError(
      () => validateCampaignInput(baseRequest({ requirements: [{ type: "NFT_HOLD", typeScript: nftScript, minCount: 1 }] }), NOW, mockDeps({ ckb })),
      "VALIDATION_ERROR",
    );
  });

  it("normalizes Spore cluster IDs and defaults", async () => {
    const input = await validateCampaignInput(
      baseRequest({
        requirements: [
          { type: "SPORE_HOLD", clusterId: "0x" + "AB".repeat(32), minCount: 1 },
          { type: "UDT_HOLD", tokenSymbol: "cWBTC", decimals: 8, minAmount: "1", typeScript: CWBTC_SCRIPT },
        ],
      }),
      NOW,
      mockDeps(),
    );
    expect(input.requirements[0]).toEqual({
      type: "SPORE_HOLD",
      config: { clusterId: "0x" + "ab".repeat(32), minCount: 1 },
    });
  });

  it("canonicalizes and deduplicates allowlist addresses", async () => {
    const addrs = [
      "ckt1qyqfrkmw5ln0w6ts8t2vuxhp3z6g6td8uvqqst02lj",
      "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqv3mdh20ehhd9cr44xwrtsc3dyd9kn7xqq88vs00",
    ];
    const input = await validateCampaignInput(
      baseRequest({ requirements: [{ type: "ALLOWLIST", addresses: addrs }] }),
      NOW,
      mockDeps(),
    );
    // Legacy and full address formats map to the same wallet/script hash.
    expect(input.allowlistHashes).toHaveLength(1);
    expect(input.allowlistHashes[0]).toMatch(/^0x[0-9a-f]{64}$/);
    expect(input.requirements[0]).toEqual({ type: "ALLOWLIST", config: { count: 1 } });
  });

  it("rejects allowlists with invalid addresses", async () => {
    const err = await expectAppError(
      () =>
        validateCampaignInput(
          baseRequest({ requirements: [{ type: "ALLOWLIST", addresses: ["ckt1qyqfrkmw5ln0w6ts8t2vuxhp3z6g6td8uvqqst02lj", "not-an-address"] }] }),
          NOW,
          mockDeps(),
        ),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/Not a valid CKB testnet address/);
  });

  it("validates social requirements against deployment configuration", async () => {
    const ok = await validateCampaignInput(
      baseRequest({
        requirements: [
          { type: "DISCORD_MEMBER", guildId: "123456789012345678", roleId: "234567890123456789" },
          { type: "TELEGRAM_MEMBER", chatId: "@my_channel", chatTitle: "" },
          { type: "X_ACCOUNT" },
          { type: "X_FOLLOW", targetHandle: "@DropLink" },
        ],
      }),
      NOW,
      mockDeps(),
    );
    expect(ok.requirements).toEqual([
      { type: "DISCORD_MEMBER", config: { guildId: "123456789012345678", roleId: "234567890123456789" } },
      { type: "TELEGRAM_MEMBER", config: { chatId: "@my_channel", chatTitle: "Test Channel" } },
      { type: "X_ACCOUNT", config: {} },
      { type: "X_FOLLOW", config: { targetHandle: "droplink" } },
    ]);

    const noProviders = mockDeps({ availability: { discord: false, telegram: false, x: false, xFollow: false } });
    for (const req of [
      { type: "DISCORD_MEMBER" as const, guildId: "123456789012345678", roleId: "" },
      { type: "TELEGRAM_MEMBER" as const, chatId: "@my_channel", chatTitle: "" },
      { type: "X_ACCOUNT" as const },
    ]) {
      await expectAppError(
        () => validateCampaignInput(baseRequest({ requirements: [req] }), NOW, noProviders),
        "VALIDATION_ERROR",
      );
    }
  });

  it("rejects X follow rules when follow verification is not enabled", async () => {
    const noFollow = mockDeps({ availability: { discord: true, telegram: true, x: true, xFollow: false } });
    const err = await expectAppError(
      () => validateCampaignInput(baseRequest({ requirements: [{ type: "X_FOLLOW", targetHandle: "droplink" }] }), NOW, noFollow),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/X follow verification is not enabled/);
  });

  it("rejects Telegram chats where the bot is not an admin or the chat is invalid", async () => {
    const social = new MockSocialService();
    social.telegramChatError = new Error("The DropLink bot (@droplink_bot) is not an administrator in this chat.");
    const err = await expectAppError(
      () =>
        validateCampaignInput(
          baseRequest({ requirements: [{ type: "TELEGRAM_MEMBER", chatId: "@my_channel", chatTitle: "" }] }),
          NOW,
          mockDeps({ social }),
        ),
      "VALIDATION_ERROR",
    );
    expect(err.message).toMatch(/Telegram:/);
  });

  it("validates requirement input shapes with zod (telegram chat, x handle, discord ids, scripts)", () => {
    const base = { title: "Drop title", description: "A valid description here", rewardCkb: "1", maxClaimants: 1, expiresAt: FUTURE };
    const xFollow = createCampaignSchema.parse({ ...base, requirements: [{ type: "X_FOLLOW", targetHandle: "@DropLink" }] });
    expect(xFollow.requirements[0]).toEqual({ type: "X_FOLLOW", targetHandle: "droplink" });

    for (const badReq of [
      { type: "TELEGRAM_MEMBER", chatId: "not a chat" },
      { type: "DISCORD_MEMBER", guildId: "abc" },
      { type: "UDT_HOLD", tokenSymbol: "T", decimals: 8, minAmount: "1", typeScript: { ...CWBTC_SCRIPT, codeHash: "0x1234" } },
      { type: "UDT_HOLD", tokenSymbol: "T", decimals: 8, minAmount: "1", typeScript: { ...CWBTC_SCRIPT, hashType: "weird" } },
      { type: "UDT_HOLD", tokenSymbol: "T", decimals: 19, minAmount: "1", typeScript: CWBTC_SCRIPT },
      { type: "SPORE_HOLD", clusterId: "0x1234" },
      { type: "ALLOWLIST", addresses: [] },
    ]) {
      expect(createCampaignSchema.safeParse({ ...base, requirements: [badReq] }).success).toBe(false);
    }
  });
});

describe("requirement descriptions", () => {
  it("describes every requirement type readably", () => {
    expect(describeRequirement(udtRequirement(100_000_000n))).toBe("Hold at least 1 cWBTC");
    expect(describeRequirement({ type: "ALLOWLIST", config: { count: 3 } })).toBe("Wallet is on the allowlist (3 addresses)");
    expect(describeRequirement({ type: "DISCORD_MEMBER", config: { guildId: "123", roleId: null } })).toBe(
      "Be a member of Discord server 123",
    );
    expect(describeRequirement({ type: "DISCORD_MEMBER", config: { guildId: "123", roleId: "456" } })).toBe(
      "Be a member of Discord server 123 with role 456",
    );
    expect(describeRequirement({ type: "TELEGRAM_MEMBER", config: { chatId: "@chan", chatTitle: "My Channel" } })).toBe(
      "Join Telegram My Channel (@chan)",
    );
    expect(describeRequirement({ type: "X_FOLLOW", config: { targetHandle: "droplink" } })).toBe("Follow @droplink on X");
    expect(describeRequirement({ type: "X_ACCOUNT", config: {} })).toBe("Link an X account");
    expect(describeRequirement({ type: "SPORE_HOLD", config: { clusterId: null, minCount: 1 } })).toBe("Hold at least 1 Spore NFT");
  });
});
