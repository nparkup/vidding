"use client";

import { useEffect, useMemo, useState } from "react";
import { BidsExplorer, BidsExplorerFallback } from "./BidsExplorer";
import type { NuriBidsFile } from "@/lib/nuri";
import { nuriListBid } from "@/lib/nuriPredict";
import { nuriBidHref } from "@/lib/links";
import { loadSiteJson } from "@/lib/useSiteJson";

/**
 * 누리장터 민간 입찰공고 검색: 나라장터 입찰 공고 검색(BidsExplorer)과 같은 화면 (사용자 요청 2026-12-08).
 * 누리장터 공고를 나라장터 공고 모양(Bid)으로 바꿔 넘기고, 카드를 누르면 누리장터 공고 상세로 간다.
 */
export function NuriBidsExplorer() {
  const [data, setData] = useState<NuriBidsFile | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    loadSiteJson<NuriBidsFile>("nuri-bids-data.json").then(setData).catch(() => setError(true));
  }, []);
  const bids = useMemo(() => (data ? data.items.map(nuriListBid) : null), [data]);
  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">누리장터 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!bids) return <BidsExplorerFallback />;
  return (
    <>
      <BidsExplorer bids={bids} hrefOf={(b) => nuriBidHref(b.bidNtceNo)} />
      <p className="mt-6 text-xs leading-relaxed text-ink-300">
        누리장터는 나라장터 수요기관이 아닌 민간(기업·재건축조합·사회복지법인·종교단체 등)이 조달청 전자조달 시스템으로 입찰하는 곳입니다.
        누리장터 이용자 등록이 따로 필요할 수 있습니다.<br />투찰 전 반드시 공고문 원문을 확인하세요.
      </p>
    </>
  );
}
