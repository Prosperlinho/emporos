import { NextResponse } from "next/server";
import { bestPriceSeries } from "@/lib/prices.ts";
import { dbConfigured } from "@/lib/server/db.ts";
import { priceHistoryFor } from "@/lib/server/repo.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/prices?item=rice: the daily best price for an item over the last 30 days (public). */
export async function GET(request: Request) {
  const item = (new URL(request.url).searchParams.get("item") ?? "").trim().slice(0, 120);
  if (!item) return NextResponse.json({ error: "Add ?item=" }, { status: 400 });
  if (!dbConfigured) return NextResponse.json(null);
  try {
    const { history } = await priceHistoryFor(item);
    return NextResponse.json(bestPriceSeries(item.replace(/\s*\(.*\)$/, ""), history), { headers: { "cache-control": "public, max-age=120" } });
  } catch {
    return NextResponse.json({ error: "Could not load prices." }, { status: 502 });
  }
}
