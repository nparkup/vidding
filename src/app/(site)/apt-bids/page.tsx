import { EngineName } from "@/components/EngineName";
import type { Metadata } from "next";
import { AptBidsExplorer } from "@/components/AptBidsExplorer";
import { BidSourceTabs } from "@/components/BidSourceTabs";
import { SyncPill } from "@/components/SyncPill";
import { getAptBids, getBids, getNuriBids, getD2bBids } from "@/lib/store";

export const metadata: Metadata = {
  title: "공동주택 입찰공고",
  description: "전국 공동주택(아파트) 관리주체가 K-apt에 올린 청소·경비·소독·위탁관리 등 사업자 선정 입찰공고를 업종·지역·마감일로 찾습니다.",
};
export const revalidate = 600;

export default async function AptBidsPage() {
  const data = await getAptBids();
  const apt = data.items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  const nuri = (await getNuriBids()).items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  const g2bOpen = (await getBids()).filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  const d2b = (await getD2bBids()).items.filter((b) => new Date(b.closeAt).getTime() > Date.now()).length;
  return (
    <div className="container-x py-10 sm:py-14">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-4xl font-extrabold tracking-[-0.04em]"><EngineName id="finder" /> 공고 검색</h1>
        </div>
        <SyncPill ok={data.items.length > 0} label={data.items.length ? "공동주택관리정보시스템 연동" : "자료 준비 중"} at={data.builtAt} className="sm:self-auto" />
      </div>
      <BidSourceTabs active="apt" counts={{ g2b: g2bOpen, apt, nuri, d2b }} />
      <AptBidsExplorer />
    </div>
  );
}
