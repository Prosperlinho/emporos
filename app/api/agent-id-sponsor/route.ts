import { handle, readJson } from "@/lib/server/http.ts";
import { getAgentIdSponsorPool, sponsorAgentIdFee } from "@/lib/server/agent-id-sponsor.ts";
import { HttpError, requireUser } from "@/lib/server/session.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => handle(async () => {
  const user = await requireUser();
  if (!user.isAdmin) throw new HttpError(403, "Only Emporos admins can view the CELO fee pool.");
  return getAgentIdSponsorPool();
});

export const POST = (request: Request) => handle(async () => {
  const user = await requireUser();
  return sponsorAgentIdFee(user, await readJson(request));
});
