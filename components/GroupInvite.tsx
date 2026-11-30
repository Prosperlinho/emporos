"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { GroupSummary } from "@/lib/groups.ts";
import { formatNaira } from "@/lib/money.ts";
import { useApp } from "./AppContext.tsx";
import { GroupCard } from "./GroupCard.tsx";

/** The page behind a shared group link. */
export function GroupInvite({ slug }: { slug: string }) {
  const { ready, store, setMode } = useApp();
  const [group, setGroup] = useState<GroupSummary | null | undefined>(undefined);

  useEffect(() => {
    if (!ready) return;
    // Sample links open in sample mode; real links in the live app.
    if (slug.endsWith("-sample")) setMode("demo");
    store.getGroup(slug).then(setGroup, () => setGroup(null));
  }, [ready, slug, store, setMode]);

  if (group === undefined) return <p className="lx-dir-empty">Loading…</p>;
  if (group === null) {
    return (
      <>
        <h1>Group not found.</h1>
        <p className="lx-dir-empty">
          This group may have closed or the link is wrong. <Link href="/app?demo=1">Try Emporos with sample data</Link> or <Link href="/start">start your own</Link>.
        </p>
      </>
    );
  }

  const item = group.item.replace(/\s*\(.*\)$/, "");
  return (
    <>
      <span className="eyebrow">Group order · {group.area}</span>
      <h1>Buy {item.toLowerCase()} together.</h1>
      <p className="lx-doc-lead">
        Shops are pooling orders to get {formatNaira(group.bulkPrice)} per {group.unit} from {group.supplierName}, instead of {formatNaira(group.normalPrice)} alone.
        Join with how many you need. Nothing is paid until the group reaches {group.target}, and each shop&apos;s payment stays locked until its own goods arrive.
      </p>
      <GroupCard group={group} tone="light" onChange={setGroup} />
    </>
  );
}
