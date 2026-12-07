import { EngineName } from "@/components/EngineName";
import type { Metadata } from "next";
import { BidSourceTabs } from "@/components/BidSourceTabs";
import { D2bBidsExplorer } from "@/components/D2bBidsExplorer";
import { dateTime } from "@/lib/format";
import { getAptBids, getBids, getD2bBids, getNuriBids } from "@/lib/store";

export const metadata: Metadata = {
  title: "국방전자조달 공고",
  description: "방위사업청 국방전자조달시스템(D2B)에 올라온 각 군·국방 기관의 물품·용역·시설공사 입찰공고를 업무·기관·마감일로 찾고, 같은 기관의 지난 개찰 결과와 계약을 함께 봅니다.",
};
export const revalidate = 600;

export default async function D2bBidsPage() {
  const data = await getD2bBids();
  const now = Date.now();
  const open = data.items.filter((b) => new Date(b.closeAt).getTime() > now).length;
  const g2b = (await getBids()).filter((b) => new Date(b.closeAt).getTime() > now).length;
  const apt = (await getAptBids()).items.length;
  const nuri = (await getNuriBids()).items.filter((b) => new Date(b.closeAt).getTime() > now).length;
  return (
    <div className="container-x py-10 sm:py-14">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-4xl font-extrabold tracking-[-0.04em]"><EngineName id="finder" /> 공고 검색</h1>
        </div>
        <p className="inline-flex items-center gap-2 self-start rounded-full border border-ink-100 bg-white px-3 py-1.5 text-xs text-ink-500 sm:self-auto">
          <span className={`h-2 w-2 rounded-full ${data.items.length ? "bg-mint" : "bg-amber"}`} />
          {data.items.length ? "방위사업청 국방전자조달 연동" : "자료 준비 중"} · 갱신 {dateTime(data.builtAt)}
        </p>
      </div>
      <BidSourceTabs active="d2b" counts={{ g2b, apt, nuri, d2b: open }} />
      <D2bBidsExplorer />
    </div>
  );
}
