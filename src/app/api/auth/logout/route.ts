import { NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/auth/session";

export async function POST() {
  const res = NextResponse.json({ data: { ok: true } });
  clearSessionCookie(res);
  return res;
}
