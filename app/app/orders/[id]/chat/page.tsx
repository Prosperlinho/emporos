"use client";

import { useParams } from "next/navigation";
import { DeliveryChatPanel } from "@/components/DeliveryChatPanel.tsx";

export default function BuyerDeliveryChatPage() {
  const { id } = useParams<{ id: string }>();
  return <DeliveryChatPanel orderId={id} participant="buyer" backHref={`/app/orders/${id}`} />;
}
