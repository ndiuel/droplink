import { z } from "zod";
import { fail, ok, parseBody } from "@/lib/api";
import { createSignInNonce } from "@/lib/auth/signin";

const schema = z.object({ address: z.string().min(1).max(200) });

export async function POST(req: Request) {
  try {
    const body = await parseBody(req, schema);
    const result = await createSignInNonce(body.address);
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
