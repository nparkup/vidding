import { EngineName } from "@/components/EngineName";
import type { Metadata } from "next";
import { Suspense } from "react";
import { BidsExplorer, BidsExplorerFallback } from "@/components/BidsExplorer";
import { BidSourceTabs } from "@/components/BidSourceTabs";
import { SyncPill } from "@/components/SyncPill";
import { getAptBids, getBids, getNuriBids, getSyncInfo, getD2bBids } from "@/lib/store";

export const metadata: Metadata = {
  title: "나라장터 공고",
  description: "조달청 나라장터에 올라온 관공서·공공기관의 용역·공사·물품 입찰공고를 업종·지역·마감일로 찾고, 공고마다 평가 기준과 제출 서류를 함께 봅니다.",
};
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
      <BidSourceTabs active="g2b" counts={{ g2b: open, apt: apt.items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length, nuri, d2b }} />
      <Suspense fallback={<BidsExplorerFallback />}>
        <BidsExplorer />
      </Suspense>
      {/* 목록 아래 출처 안내: 공동주택·누리장터·국방전자조달 목록과 같은 자리 */}
      <p className="mt-6 text-xs leading-relaxed text-ink-300">나라장터는 조달청이 관공서·공공기관의 용역·공사·물품을 조달하는 국가종합전자조달시스템입니다. 입찰하려면 나라장터 조달업체 등록과 공동인증서가 필요합니다.<br />투찰 전 반드시 나라장터 원문 공고를 확인하세요.</p>
    </div>
  );
}
