"use client";

import { useEffect, useMemo, useState } from "react";
import { BidsExplorer, BidsExplorerFallback } from "./BidsExplorer";
import type { D2bBidsFile } from "@/lib/d2b";
import { d2bToBid } from "@/lib/d2bPredict";
import { d2bBidHref } from "@/lib/links";
import { loadSiteJson } from "@/lib/useSiteJson";

/**
 * 국방전자조달 입찰공고 검색: 나라장터 입찰 공고 검색(BidsExplorer)과 같은 화면 (사용자 요청 2026-12-08).
 * 국방전자조달 공고를 나라장터 공고 모양(Bid)으로 바꿔 넘기고, 카드를 누르면 국방전자조달 공고 상세로 간다.
 */
export function D2bBidsExplorer() {
  const [data, setData] = useState<D2bBidsFile | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    loadSiteJson<D2bBidsFile>("d2b-bids-data.json").then(setData).catch(() => setError(true));
  }, []);
  const bids = useMemo(() => (data ? data.items.map(d2bToBid) : null), [data]);
  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">국방전자조달 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!bids) return <BidsExplorerFallback />;
  return (
    <>
      <BidsExplorer bids={bids} hrefOf={(b) => d2bBidHref(b.id)} />
      <p className="mt-6 text-xs leading-relaxed text-ink-300">국방전자조달시스템(D2B)은 방위사업청과 각 군 조달부대가 군수품·시설공사를 조달하는 곳입니다. 입찰하려면 국방전자조달 업체 등록과 공동인증서가 따로 필요합니다.<br />투찰 전 반드시 국방전자조달 원문 공고를 확인하세요.</p>
    </>
  );
}
