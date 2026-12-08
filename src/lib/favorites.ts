/** 공고 → 즐겨찾기 항목. 서버 컴포넌트(BidRow 등)에서도 부르므로 "use client" 파일에 두지 않는다 */
import type { FavInput } from "./mybox";
import { aptBidHref, bidHref, d2bBidHref, nuriBidHref } from "./links";
import type { Bid } from "./types";
import type { AptBid } from "./apt";
import type { NuriBid } from "./nuri";
import { d2bPredId, type D2bBid } from "./d2b";

export function favOfBid(b: Pick<Bid, "id" | "bidNtceNo" | "title" | "demandAgency" | "agency" | "closeAt" | "openAt">): FavInput {
  return { src: "nara", no: b.bidNtceNo, id: b.id, href: bidHref(b.id), title: b.title, agency: b.demandAgency || b.agency, closeAt: b.closeAt, openAt: b.openAt };
}

export function favOfApt(b: Pick<AptBid, "no" | "title" | "apt" | "closeAt">): FavInput {
  return { src: "apt", no: `apt:${b.no}`, id: b.no, href: aptBidHref(b.no), title: b.title, agency: b.apt, closeAt: b.closeAt };
}

export function favOfNuri(b: Pick<NuriBid, "no" | "ord" | "title" | "agency" | "closeAt" | "openAt">): FavInput {
  return { src: "nuri", no: `nuri:${b.no}`, id: `${b.no}-${b.ord}`, href: nuriBidHref(b.no), title: b.title, agency: b.agency, closeAt: b.closeAt, openAt: b.openAt };
}

export function favOfD2b(b: D2bBid): FavInput {
  const id = d2bPredId(b);
  return { src: "d2b", no: `d2b:${id}`, id, href: d2bBidHref(id), title: b.title, agency: b.agency, closeAt: b.closeAt, openAt: b.openAt };
}
