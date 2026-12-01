"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { DeliveryChat, DeliveryMessage, DeliveryParticipant } from "@/lib/types.ts";
import { useApp } from "@/components/AppContext.tsx";
import { errorText } from "@/components/ui.tsx";

const CHAT_CLOSED = "Chat is only available while delivery is in progress.";

export function DeliveryChatPanel({
  orderId,
  participant,
  backHref,
}: {
  orderId: string;
  participant: DeliveryParticipant;
  backHref: string;
}) {
  const { store } = useApp();
  const [chat, setChat] = useState<DeliveryChat | null | undefined>(undefined);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  const tail = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try {
      const current = await store.getDeliveryChat(orderId);
      setChat(current);
      setError("");
      setClosed(false);
    } catch (e) {
      const text = errorText(e);
      setError(text);
      if (text.includes(CHAT_CLOSED)) setClosed(true);
    }
  }, [orderId, store]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    tail.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat?.messages.length]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = body.trim();
    if (!message || busy || closed) return;
    setBusy(true);
    setError("");
    try {
      const sent = await store.sendDeliveryMessage(orderId, message, participant);
      setChat((current) => current && ({
        ...current,
        messages: current.messages.some((item) => item.id === sent.id)
          ? current.messages
          : [...current.messages, sent],
      }));
      setBody("");
    } catch (e) {
      const text = errorText(e);
      setError(text);
      if (text.includes(CHAT_CLOSED)) setClosed(true);
    } finally {
      setBusy(false);
    }
  }

  const title = chat
    ? `Chat with ${participant === "buyer" ? chat.supplierName : chat.buyerName}`
    : "Delivery chat";

  return (
    <>
      <section className="page-head">
        <Link href={backHref} className="small">← Back</Link>
        <h1 style={{ marginTop: 8 }}>{title}</h1>
        {chat && <p>{chat.quantity} × {chat.item} · delivery to {chat.deliveryArea}</p>}
      </section>

      {error && <div className="notice error" role="status">{error}</div>}
      {chat === undefined ? (
        closed ? (
          <div className="notice" style={{ marginTop: 14 }}>This chat is unavailable because delivery is no longer in progress.</div>
        ) : (
          <p className="muted" style={{ marginTop: 18 }}>Loading conversation…</p>
        )
      ) : chat === null ? (
        <div className="notice error" style={{ marginTop: 14 }}>Order not found or you don&apos;t have access to this conversation.</div>
      ) : (
        <section className="panel chat-panel" aria-label="Delivery conversation">
          <div className="row between">
            <div>
              <strong>{chat.buyerName}</strong>
              <span className="muted"> ↔ </span>
              <strong>{chat.supplierName}</strong>
            </div>
            <span className={`badge ${closed ? "amber" : "green"}`}>{closed ? "Chat closed" : "Delivery in progress"}</span>
          </div>

          <div className="chat-thread" aria-live="polite" aria-relevant="additions text" aria-label="Messages">
            {chat.messages.length === 0 && (
              <p className="small muted chat-empty">No messages yet. Send a note to coordinate this delivery.</p>
            )}
            {chat.messages.map((message: DeliveryMessage) => {
              const mine = message.senderRole === participant;
              return (
                <article key={message.id} className={`chat-message${mine ? " mine" : ""}`}>
                  <div className="chat-message-meta">
                    <strong>{mine ? "You" : message.senderName}</strong>
                    <time dateTime={message.createdAt}>
                      {new Date(message.createdAt).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </time>
                  </div>
                  <p>{message.body}</p>
                </article>
              );
            })}
            <div ref={tail} />
          </div>

          {closed ? (
            <p className="small muted" style={{ marginBottom: 0 }}>This conversation is read-only because the order is no longer in delivery.</p>
          ) : (
            <form className="chat-compose" onSubmit={(event) => void send(event)}>
              <label className="field">
                <span>Message</span>
                <textarea
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder="Ask about delivery timing or share an update…"
                  maxLength={2000}
                  rows={3}
                  required
                />
              </label>
              <div className="row between">
                <span className="small muted">Messages refresh automatically.</span>
                <button className="btn primary" type="submit" disabled={busy || !body.trim()}>
                  {busy ? "Sending…" : "Send message"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
    </>
  );
}
