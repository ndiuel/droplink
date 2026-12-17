import { NextResponse } from "next/server";

/**
 * Lightweight liveness probe for hosting platforms (e.g. Render health checks).
 * Always returns 200 when the Node server is up; database/Fiber readiness is
 * reported separately by GET /api/health.
 */
export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ ok: true, service: "droplink" });
}
