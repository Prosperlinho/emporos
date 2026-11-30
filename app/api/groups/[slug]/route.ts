import { NextResponse } from "next/server";
import { dbConfigured } from "@/lib/server/db.ts";
import { getGroup } from "@/lib/server/repo.ts";
import { currentUser } from "@/lib/server/session.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/groups/<slug>: a group order behind a share link. Public; never lists member shops. */
export async function GET(_request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  if (!dbConfigured || !/^[a-z0-9-]{3,60}$/.test(slug)) return NextResponse.json(null, { status: 404 });
  const group = await getGroup(await currentUser().catch(() => null), slug).catch(() => null);
  return group ? NextResponse.json(group) : NextResponse.json(null, { status: 404 });
}
