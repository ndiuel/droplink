import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getFiberAdapter } from "@/lib/fiber/adapter";

/** Operational health check: database + Fiber node connectivity. Exposes no secrets. */
export async function GET() {
  let db = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    db = true;
  } catch {
    db = false;
  }

  let fiber: { ok: boolean; version?: string; channels?: number; error?: string } = { ok: false };
  try {
    const info = await getFiberAdapter().getNodeInfo();
    fiber = { ok: true, version: info.version, channels: info.channelCount };
  } catch (e) {
    fiber = { ok: false, error: e instanceof Error ? e.message : "Fiber node unreachable" };
  }

  return NextResponse.json(
    { ok: db && fiber.ok, db, fiber },
    { status: db && fiber.ok ? 200 : 503 },
  );
}
