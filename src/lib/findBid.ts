import type { Bid } from "./types";

/**
 * 주소나 이용내역에 남은 공고 ID("공고번호-차수")로 지금 공고 목록에서 공고를 찾는다.
 * 정정공고가 나오면 차수가 올라 ID가 바뀌므로, 같은 ID가 없으면 같은 공고번호의 가장 최근 차수를 쓴다.
 * 공고 목록에는 마감 전 공고만 있어서, 마감·취소된 공고는 찾지 못한다(undefined).
 */
export function findBidById(bids: Bid[], id: string): Bid | undefined {
  const exact = bids.find((b) => b.id === id);
  if (exact) return exact;
  const no = bidNoOf(id);
  if (!no) return undefined;
  let best: Bid | undefined;
  for (const b of bids) if (b.bidNtceNo === no && (!best || b.id > best.id)) best = b;
  return best;
}

/** "R26BK01838374-000" → "R26BK01838374" */
export const bidNoOf = (id: string) => id.replace(/-\d+$/, "");
/** "R26BK01838374-001" → "001" (차수가 없으면 "000") */
export const bidOrdOf = (id: string) => /-(\d+)$/.exec(id)?.[1] ?? "000";

/** 나라장터 공고 원문 (마감된 공고도 열린다) */
export const g2bBidUrl = (id: string) =>
  `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${encodeURIComponent(bidNoOf(id))}&bidPbancOrd=${encodeURIComponent(bidOrdOf(id))}`;
