import { NextResponse } from "next/server";
import { parseWithLlm } from "@/lib/llm.ts";
import { transcribe, voiceConfigured } from "@/lib/voice.ts";

export const runtime = "nodejs";
export const maxDuration = 60;

// Best-effort per-IP limit (per server instance): voice calls cost more than text.
const WINDOW_MS = 10 * 60_000;
const MAX_CALLS = 12;
const hits = new Map<string, number[]>();
function allow(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_CALLS) return false;
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return true;
}

/** POST /api/voice { audio: base64 WAV } -> transcript, language, English sentence, and the parsed request. */
export async function POST(request: Request) {
  if (!voiceConfigured()) return NextResponse.json({ error: "Voice orders aren't switched on. Type your request instead." }, { status: 503 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!allow(ip)) return NextResponse.json({ error: "Too many voice notes. Wait a few minutes, or type your request." }, { status: 429 });

  const body = (await request.json().catch(() => null)) as { audio?: unknown } | null;
  const audio = typeof body?.audio === "string" ? body.audio : "";
  // ~3 MB of base64 is about 90 s of 16 kHz mono WAV; the app caps recordings at 30 s.
  if (!audio || audio.length > 3_000_000 || !/^[A-Za-z0-9+/=]+$/.test(audio)) {
    return NextResponse.json({ error: "That recording didn't come through. Try again." }, { status: 400 });
  }

  try {
    const voice = await transcribe(audio);
    if (!voice.english.trim()) return NextResponse.json({ ...voice, error: "I couldn't hear an order in that. Try again, a bit closer to the phone." }, { status: 422 });
    const parsed = await parseWithLlm(voice.english.slice(0, 600));
    return NextResponse.json({ ...voice, parsed });
  } catch (error) {
    console.warn("voice failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Couldn't understand the voice note right now. Try again, or type your request." }, { status: 502 });
  }
}
