import { NextResponse } from "next/server";
import { fail } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import { createOAuthConnectUrl, type OAuthProvider } from "@/lib/social/oauth";

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  try {
    const address = await requireSessionAddress();
    const { provider } = await ctx.params;
    const { searchParams } = new URL(req.url);
    const redirect = searchParams.get("redirect");
    const upper = provider.toUpperCase();
    if (upper !== "DISCORD" && upper !== "X") {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Unknown social provider. Use discord or x." } },
        { status: 404 },
      );
    }
    const url = await createOAuthConnectUrl(upper as OAuthProvider, address, redirect);
    return NextResponse.redirect(url);
  } catch (e) {
    return fail(e);
  }
}
