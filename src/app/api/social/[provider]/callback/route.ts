import { NextResponse } from "next/server";
import { AppError } from "@/lib/errors";
import { getSessionAddress } from "@/lib/auth/session";
import { getAppUrl } from "@/lib/config";
import { sanitizeRedirectPath } from "@/lib/social/config";
import { handleOAuthCallback, type OAuthProvider } from "@/lib/social/oauth";
import { prisma } from "@/lib/prisma";

function withQuery(path: string, key: string, value: string): string {
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}${key}=${encodeURIComponent(value)}`;
}

export async function GET(req: Request, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params;
  const upper = provider.toUpperCase();
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  const base = getAppUrl();

  if (upper !== "DISCORD" && upper !== "X") {
    return NextResponse.redirect(`${base}/dashboard?social_error=${encodeURIComponent("Unknown social provider")}`);
  }

  try {
    const sessionAddress = await getSessionAddress();
    const { redirectTo } = await handleOAuthCallback(
      upper as OAuthProvider,
      { code, state, error },
      sessionAddress,
    );
    return NextResponse.redirect(`${base}${withQuery(redirectTo, "social", "connected")}`);
  } catch (e) {
    const message = e instanceof AppError ? e.message : "Could not connect your social account. Please try again.";
    // Redirect back to the page that started the flow when the state token is still known.
    let fallback = "/dashboard";
    if (state) {
      const row = await prisma.socialLinkToken.findUnique({ where: { token: state } }).catch(() => null);
      if (row && (upper === "DISCORD" || upper === "X") && row.provider === upper) {
        fallback = sanitizeRedirectPath(row.redirectTo, "/dashboard");
      }
    }
    return NextResponse.redirect(`${base}${withQuery(fallback, "social_error", message)}`);
  }
}
