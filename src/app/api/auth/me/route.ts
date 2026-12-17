import { ok, fail } from "@/lib/api";
import { getSessionAddress } from "@/lib/auth/session";

export async function GET() {
  try {
    const address = await getSessionAddress();
    return ok({ address });
  } catch (e) {
    return fail(e);
  }
}
