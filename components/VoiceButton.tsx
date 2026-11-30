"use client";

import { useEffect, useRef, useState } from "react";
import type { ParsedRequest } from "@/lib/types.ts";

export interface VoiceOutcome {
  transcript: string;
  language: string;
  english: string;
  parsed: ParsedRequest;
}

const MAX_SECONDS = 30;

/** Tap to talk, tap to stop. Works in Pidgin, Yoruba, Hausa, Igbo and English. */
export function VoiceButton({ onResult, onError, disabled }: { onResult: (r: VoiceOutcome) => void; onError: (message: string) => void; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "recording" | "working">("idle");
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    setSupported(typeof window !== "undefined" && "MediaRecorder" in window && Boolean(navigator.mediaDevices?.getUserMedia));
    return () => {
      if (timer.current) clearInterval(timer.current);
      recorder.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const rec = new MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.current.push(e.data); };
      rec.onstop = () => void finish(rec.mimeType);
      rec.start();
      recorder.current = rec;
      setSeconds(0);
      setState("recording");
      timer.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS) stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      onError("Allow microphone access to send a voice note, or type your request.");
    }
  }

  function stop() {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    const rec = recorder.current;
    if (rec && rec.state !== "inactive") rec.stop();
    rec?.stream.getTracks().forEach((t) => t.stop());
  }

  async function finish(mimeType: string) {
    setState("working");
    try {
      const raw = new Blob(chunks.current, { type: mimeType || "audio/webm" });
      if (raw.size < 2000) throw new Error("That was too short. Hold on a moment longer.");
      const { toWav16k, blobToBase64 } = await import("@/lib/wav.ts");
      const audio = await blobToBase64(await toWav16k(raw));
      const response = await fetch("/api/voice", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ audio }) });
      const data = (await response.json().catch(() => ({}))) as Partial<VoiceOutcome> & { error?: string };
      if (!response.ok || !data.parsed) throw new Error(data.error ?? "Couldn't understand the voice note. Try again, or type it.");
      onResult(data as VoiceOutcome);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setState("idle");
    }
  }

  if (!supported) return null;

  return state === "recording" ? (
    <button type="button" className="btn voice recording" onClick={stop}>
      <span className="voice-dot" aria-hidden="true" /> Listening… 0:{String(seconds).padStart(2, "0")} · Tap to send
    </button>
  ) : (
    <button type="button" className="btn voice" disabled={disabled || state === "working"} onClick={() => void start()}>
      {state === "working" ? "Understanding your voice note…" : "🎙 Speak your order"}
    </button>
  );
}
