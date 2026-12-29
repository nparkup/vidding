import { EngineName } from "@/components/EngineName";
import type { Metadata } from "next";
import { Suspense } from "react";
import { BidsExplorer, BidsExplorerFallback } from "@/components/BidsExplorer";
import { BidSourceTabs } from "@/components/BidSourceTabs";
import { SyncPill } from "@/components/SyncPill";
import { getAptBids, getBids, getNuriBids, getSyncInfo, getD2bBids } from "@/lib/store";

export const metadata: Metadata = { title: "나라장터 공고" };
export const revalidate = 600;

export default async function BidsPage() {
  const bids = await getBids();
  const sync = getSyncInfo();
  const apt = await getAptBids();
  const nuri = (await getNuriBids()).items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  const open = bids.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  const d2b = (await getD2bBids()).items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  return (
    <div className="container-x py-10 sm:py-14">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-4xl font-extrabold tracking-[-0.04em]"><EngineName id="finder" /> 공고 검색</h1>
        </div>
        <SyncPill ok={sync.source === "g2b"} label={sync.source === "g2b" ? "조달청 나라장터 연동" : "데모 데이터"} at={sync.syncedAt} className="sm:self-auto" />
      </div>
      <BidSourceTabs active="g2b" counts={{ g2b: open, apt: apt.items.length, nuri, d2b }} />
      <Suspense fallback={<BidsExplorerFallback />}>
        <BidsExplorer />
      </Suspense>
    </div>
  );
}
