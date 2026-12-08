"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { D2bBidDetailView } from "@/components/D2bBidDetailView";
import { d2bPredId, type D2bBidsFile } from "@/lib/d2b";
import { loadSiteJson } from "@/lib/useSiteJson";
import { BidViewFallback } from "../../bids/view/BidView";

/**
 * /d2b-bids/view?id=공고키 : 국방전자조달 공고 파일에서 한 건을 찾아 상세 화면을 그린다.
 * 공고마다 정적 페이지를 만들지 않아 빌드 페이지 수·메모리가 늘지 않는다 (/nuri-bids/view 와 같은 방식).
 */
export function D2bBidView() {
  const id = useSearchParams().get("id") ?? "";
  const [data, setData] = useState<D2bBidsFile | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    loadSiteJson<D2bBidsFile>("d2b-bids-data.json").then(setData).catch(() => setError(true));
  }, []);
  // 키는 예측 공고 키(영문·숫자) 또는 예전 키(구분-공고번호-…) 둘 다 받는다
  const bid = data?.items.find((b) => d2bPredId(b) === id) ?? data?.items.find((b) => b.id === id);

  useEffect(() => {
    if (bid) document.title = `${bid.title} 국방전자조달 공고 | 비드매트릭스`;
  }, [bid]);

  if (error) return <Message text="공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요." />;
  if (!data) return <BidViewFallback />;
  if (!bid) return <Message text="마감되었거나 취소된 공고일 수 있습니다." />;
  return <D2bBidDetailView bid={bid} data={data} />;
}

function Message({ text }: { text: string }) {
  return (
    <div className="container-x py-20 text-center">
      <p className="text-3xl font-extrabold tracking-tight">공고를 찾을 수 없습니다.</p>
      <p className="mt-3 text-ink-500">{text}</p>
      <Link href="/d2b-bids" className="btn-primary mt-8">국방전자조달 공고 목록으로</Link>
    </div>
  );
}
