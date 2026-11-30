"use client";

import { useEffect, useState } from "react";
import type { GroupSummary } from "@/lib/groups.ts";
import { useApp } from "./AppContext.tsx";
import { GroupCard } from "./GroupCard.tsx";

/** Group orders the shop is in (especially ones ready to pay) and open ones nearby. */
export function GroupsNear() {
  const { store, business } = useApp();
  const [groups, setGroups] = useState<GroupSummary[]>([]);

  useEffect(() => {
    if (!business) return;
    store.listGroups().then(setGroups, () => setGroups([]));
  }, [store, business]);

  const city = (business?.location ?? "").toLowerCase();
  const near = (g: GroupSummary) => !city || city.includes(g.area.toLowerCase()) || g.area.toLowerCase().includes(city.split(",").pop()!.trim());
  const ready = groups.filter((g) => g.status === "filled" && g.mine?.status === "pledged");
  const mineOpen = groups.filter((g) => g.status === "open" && g.mine);
  const others = groups.filter((g) => g.status === "open" && !g.mine && near(g)).slice(0, 3);
  const shown = [...ready, ...mineOpen, ...others];
  if (shown.length === 0) return null;

  return (
    <section className="panel">
      <h2>{ready.length ? "Your group order is full" : "Buy together"}</h2>
      <p className="sub">
        {ready.length ? "Pay your share to lock in the bulk price." : "Shops near you are pooling orders to get wholesale prices. Join with your quantity; nothing is paid until the group fills."}
      </p>
      <div className="stack">
        {shown.map((g) => <GroupCard key={g.id} group={g} />)}
      </div>
    </section>
  );
}
