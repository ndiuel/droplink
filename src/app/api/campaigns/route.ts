import { fail, ok, parseBody } from "@/lib/api";
import { requireSessionAddress } from "@/lib/auth/session";
import {
  createCampaign,
  getCreatorSummary,
  listCreatorCampaigns,
} from "@/lib/campaigns/service";
import { createCampaignSchema } from "@/lib/campaigns/validation";

export async function GET() {
  try {
    const address = await requireSessionAddress();
    const [campaigns, summary] = await Promise.all([
      listCreatorCampaigns(address),
      getCreatorSummary(address),
    ]);
    return ok({ campaigns, summary });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const address = await requireSessionAddress();
    const body = await parseBody(req, createCampaignSchema);
    const campaign = await createCampaign(address, body);
    return ok({ campaign }, 201);
  } catch (e) {
    return fail(e);
  }
}
