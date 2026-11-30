"use client";

import { useEffect, useState } from "react";
import type { GroupSummary } from "@/lib/groups.ts";
import { formatNaira } from "@/lib/money.ts";
import { useApp } from "./AppContext.tsx";

/** Supplier view: group orders forming for their products. */
export function SupplierGroups() {
  const { store } = useApp();
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);

  useEffect(() => {
    store.listSupplierGroups().then(setGroups, () => setGroups([]));
  }, [store]);

  if (!groups || groups.length === 0) return null;
  return (
    <section className="panel">
      <h2>Group orders for your products</h2>
      <p className="sub">Shops teaming up to reach your bulk price. When a group fills, each shop&apos;s payment appears under Incoming payments.</p>
      <ul className="list">
        {groups.map((g) => (
          <li key={g.id} className="item">
            <div className="row between">
              <span className="item-title">{g.item}</span>
              <span className={`badge ${g.status === "filled" ? "green" : g.status === "expired" ? "red" : ""}`}>
                {g.status === "filled" ? "Full: get ready to deliver" : g.status === "expired" ? "Didn't fill" : "Filling"}
              </span>
            </div>
            <div className="group-meter" style={{ margin: "8px 0 4px" }}><span style={{ width: `${Math.min(100, (g.pledged / g.target) * 100)}%` }} /></div>
            <div className="small muted">{g.members} shops · {g.pledged} of {g.target} at {formatNaira(g.bulkPrice)} · {g.area}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}
