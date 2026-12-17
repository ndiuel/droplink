import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, parseBody } from "@/lib/api";
import { SUPPORTED_SIGN_TYPES, verifySignIn } from "@/lib/auth/signin";
import { setSessionCookie } from "@/lib/auth/session";

const schema = z.object({
  address: z.string().min(1).max(200),
  nonce: z.string().min(8).max(128),
  signature: z.object({
    signature: z.string().min(1).max(4096),
    identity: z.string().min(1).max(4096),
    signType: z.enum(SUPPORTED_SIGN_TYPES),
  }),
});

export async function POST(req: Request) {
  try {
    const body = await parseBody(req, schema);
    const { address } = await verifySignIn(body);
    const res = NextResponse.json({ data: { address } });
    setSessionCookie(res, address);
    return res;
  } catch (e) {
    return fail(e);
  }
}
