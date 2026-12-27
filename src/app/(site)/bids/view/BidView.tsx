"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BidDetailView, type EndedBid } from "@/components/BidDetailView";
import { bidNoOf, bidOrdOf, findBidById, g2bBidUrl } from "@/lib/findBid";
import type { Bid } from "@/lib/types";
import { useBids } from "@/lib/useBids";

const API = process.env.NEXT_PUBLIC_CORP_API ?? "";

/**
 * /bids/view?id=공고번호-차수 : 공고 목록 파일에서 한 건을 찾아 분석 화면을 그린다.
 * 목록 파일에는 마감 전 공고만 있으므로, 없으면 중계 서버(?bidinfo=)로 나라장터에서 바로 받아 온다 (마감·취소 공고)
 */
export function BidView() {
  const id = useSearchParams().get("id") ?? "";
  const { bids, error } = useBids();
  const listed = bids ? findBidById(bids, id) : undefined;
  const live = useEndedBid(bids && !listed && id ? id : "");
  const bid = listed ?? (live && live !== "error" ? live.bid : undefined);

  useEffect(() => {
    if (bid) document.title = `${bid.title} 공고 분석 | 비드매트릭스`;
  }, [bid]);

  if (error) return <Message text="공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요." />;
  if (!bids) return <BidViewFallback />;
  if (listed) return <BidDetailView bid={listed} />;
  if (live === undefined) return <BidViewFallback />;
  // 나라장터 조회가 잠깐 실패한 것(시간 초과·일시 장애)은 '없는 공고'와 다르게 알린다
  if (live === "error") return <Message title="공고를 잠시 불러오지 못했습니다." text="나라장터 조회가 잠시 실패했습니다. 잠시 후 새로고침해 주세요." id={id} />;
  if (!live) return <Message text="마감되었거나 취소된 공고일 수 있습니다. 나라장터에서도 이 공고를 찾지 못했습니다." id={id} />;
  return <BidDetailView bid={live.bid} ended={live.ended} />;
}

/** 목록에 없는 공고를 중계 서버에서 받는다. undefined = 받는 중, null = 나라장터에 없음, "error" = 조회 실패 (잠시 뒤 다시) */
function useEndedBid(id: string): { bid: Bid; ended: EndedBid } | null | "error" | undefined {
  const [r, setR] = useState<{ id: string; v: { bid: Bid; ended: EndedBid } | null | "error" } | null>(null);
  useEffect(() => {
    if (!id) return;
    if (!API || !/^[A-Za-z0-9]{8,20}(-\d{1,3})?$/.test(id)) { setR({ id, v: null }); return; }
    let alive = true;
    const ord = /-\d+$/.test(id) ? bidOrdOf(id) : "";
    fetch(`${API}?bidinfo=${encodeURIComponent(bidNoOf(id))}${ord ? `&ord=${ord}` : ""}`)
      .then((x) => (x.ok ? x.json() : "error"))
      .then((j: { bid?: Bid; files?: EndedBid["files"]; qual?: EndedBid["qual"]; cancelled?: boolean } | "error" | null) => {
        if (!alive) return;
        if (j === "error") { setR({ id, v: "error" }); return; }
        setR({ id, v: j?.bid ? { bid: j.bid, ended: { files: j.files ?? [], qual: j.qual, cancelled: !!j.cancelled } } : null });
      })
      .catch(() => alive && setR({ id, v: "error" }));
    return () => { alive = false; };
  }, [id]);
  if (!id) return null;
  return r && r.id === id ? r.v : undefined;
}

function Message({ text, id, title = "공고를 찾을 수 없습니다." }: { text: string; id?: string; title?: string }) {
  return (
    <div className="container-x py-20 text-center">
      <p className="text-3xl font-extrabold tracking-tight">{title}</p>
      <p className="mt-3 text-ink-500">{text}</p>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <Link href="/bids" className="btn-primary">공고 검색으로</Link>
        {id && /^[A-Za-z0-9]{8,20}/.test(id) && <a href={g2bBidUrl(id)} target="_blank" rel="noreferrer" className="btn-ghost">나라장터에서 공고 보기</a>}
      </div>
    </div>
  );
}

export function BidViewFallback() {
  return (
    <div className="container-x py-10 sm:py-14">
      <div className="h-4 w-24 animate-pulse rounded bg-ink-100" />
      <div className="mt-6 h-8 w-2/3 animate-pulse rounded bg-ink-100" />
      <div className="mt-6 h-9 w-full max-w-xl animate-pulse rounded-full bg-ink-100" />
      <div className="mt-6 space-y-4">
        <div className="card h-80 animate-pulse" />
        <div className="card h-48 animate-pulse" />
      </div>
    </div>
  );
}
