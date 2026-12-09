"use client";

/**
 * 입찰 분석 출처 선택(공동주택·국방전자조달·누리장터) 화면 쪽 읽기.
 * 나라장터 화면 컴포넌트가 읽는 파일 이름을 받아, 같은 모양의 출처 자료(/src-analysis/{src}-*.json, src/lib/nara/srcNara.ts)로 돌려준다.
 * 발주처 요약(AgencySummary)·업종·기간 자료(AgencyCutFile)는 수요기관 줄로 브라우저에서 만든다 (나라장터와 같은 계산).
 */
import { useEffect, useMemo, useState } from "react";
import { loadSiteJson } from "./useSiteJson";
import { agencySummary, type AgencySummary } from "./awards/agency";
import { agencyCut, type AgencyCutFile } from "./awards/agencyCut";
import type { AgencyRecentFile } from "./awards/agencyRecent";
import type { IndustryPeriodFile, IndustrySummary } from "./awards/industry";
import type { AwardWin } from "./awards/read";
import { saShard, SRC_LABEL, type SaAgencyPack, type SaCorpRow, type SaFindRow, type Src } from "./srcAnalysis";
import type { Bid } from "./types";
import type { D2bBidsFile } from "./d2b";
import type { NuriBidsFile } from "./nuri";
import type { AptBidsFile } from "./apt";
import { d2bToBid } from "./d2bPredict";
import { nuriListBid } from "./nuriPredict";
import { aptToBid } from "./aptBid";
import { aptBidHref, bidHref, d2bBidHref, nuriBidHref } from "./links";
import { D2B_HOME } from "./d2b";

export type OtherSrc = Exclude<Src, "g2b">;
export const isOther = (src: Src | undefined): src is OtherSrc => !!src && src !== "g2b";
export const srcLabel = (src: Src | undefined) => SRC_LABEL[src ?? "g2b"];

/** 원문 사이트 첫 화면 (공고 하나로 가는 주소가 없는 출처) */
export const NURI_SITE = "https://nuri.g2b.go.kr";
export const srcHome: Record<OtherSrc, string> = { apt: "https://www.k-apt.go.kr", d2b: D2B_HOME, nuri: NURI_SITE };

/** 출처 파일 하나 (없으면 null) */
export function srcJson<T>(src: OtherSrc, name: string): Promise<T | null> {
  return loadSiteJson<T | null>(`src-analysis/${src}-${name}.json`).catch(() => null);
}

const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

/** 수요기관 한 곳의 자료 */
export async function srcAgency(src: OtherSrc, id: string): Promise<SaAgencyPack | null> {
  const shard = await srcJson<Record<string, SaAgencyPack>>(src, `ag${saShard(id)}`);
  return shard?.[id] ?? null;
}

const sumCache = new Map<string, AgencySummary | null>();
/** 발주처 요약 (나라장터 /agency-data/{id}.json 과 같은 모양) */
export async function srcAgencySummary(src: OtherSrc, id: string): Promise<AgencySummary | null> {
  const k = `${src}:${id}`;
  if (!sumCache.has(k)) {
    const p = await srcAgency(src, id);
    const s = p?.rows.length ? agencySummary(p.name, p.rows, today()) ?? null : null;
    sumCache.set(k, s && p ? { ...s, ...(p.fail ? { fail: p.fail } : {}) } : null);
  }
  return sumCache.get(k)!;
}

/** 발주처 낙찰 목록 (나라장터 /agency-recent/{id}.json 모양, 출처 자료 전체 기간) */
export async function srcAgencyRecent(src: OtherSrc, id: string): Promise<AgencyRecentFile | null> {
  const p = await srcAgency(src, id);
  if (!p) return null;
  const rows = [...p.rows].sort((a, b) => b[2].localeCompare(a[2]));
  return { v: 1, from: rows.at(-1)?.[2] ?? today(), n: rows.length, rows };
}

/** 발주처 업종·기간 자료 (나라장터 /agency-cut/{id}.json 모양) */
export async function srcAgencyCut(src: OtherSrc, id: string): Promise<AgencyCutFile | null> {
  const p = await srcAgency(src, id);
  return p?.rows.length ? agencyCut(p.rows) : null;
}

/** 업종별 분석 요약·기간 자료 */
export async function srcIndustry(src: OtherSrc, id: string): Promise<{ summary: IndustrySummary; periods: IndustryPeriodFile } | null> {
  return srcJson(src, `ind${id}`);
}

/** 업체 찾기 목록 */
export const srcCorps = (src: OtherSrc) => srcJson<SaCorpRow[]>(src, "corps");
/** 업체 한 곳의 낙찰 (나라장터 경쟁사 조회 응답의 wins 와 같은 모양) */
export async function srcCorpWins(src: OtherSrc, id: string): Promise<AwardWin[]> {
  const shard = await srcJson<Record<string, AwardWin[]>>(src, `corp${saShard(id)}`);
  return shard?.[id] ?? [];
}

/** 낙찰 공고 찾기: 연도 목록과 한 해 줄 */
export const srcFindMeta = (src: OtherSrc) => srcJson<{ years: [number, number][] }>(src, "find");
export const srcFindYear = (src: OtherSrc, y: number) => srcJson<SaFindRow[]>(src, `find${y}`).then((x) => x ?? []);

/** 출처의 지금 공고 (나라장터 공고 모양)와 상세 주소 */
export function useSrcBids(src: Src | undefined): { bids: Bid[] | null; hrefOf: (b: Bid) => string } {
  const [bids, setBids] = useState<Bid[] | null>(null);
  useEffect(() => {
    if (!isOther(src)) return;
    let alive = true;
    const set = (b: Bid[]) => alive && setBids(b);
    if (src === "d2b") loadSiteJson<D2bBidsFile>("d2b-bids-data.json").then((d) => set(d.items.map(d2bToBid))).catch(() => set([]));
    if (src === "nuri") loadSiteJson<NuriBidsFile>("nuri-bids-data.json").then((d) => set(d.items.map(nuriListBid))).catch(() => set([]));
    if (src === "apt") loadSiteJson<AptBidsFile>("apt-bids-data.json").then((d) => set(d.items.map(aptToBid))).catch(() => set([]));
    return () => { alive = false; };
  }, [src]);
  const hrefOf = useMemo(() => (b: Bid) => (src === "d2b" ? d2bBidHref(b.id) : src === "nuri" ? nuriBidHref(b.bidNtceNo) : src === "apt" ? aptBidHref(b.bidNtceNo) : bidHref(b.id)), [src]);
  return { bids, hrefOf };
}
