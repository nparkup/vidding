"use client";

/**
 * 국방전자조달 입찰 예측(/premium/d2b): 국방전자조달 경쟁입찰 공고를 나라장터 예측 화면(ScorePredictor)이 쓰는 모양으로 바꾼다.
 * 공고·지난 개찰은 /d2b-bids-data.json. 국방전자조달은 공고 첨부를 공공데이터로 주지 않아 원문 배점표가 없다.
 * 그래서 공고 상세의 낙찰하한율·추정가격으로 조달청 기준표를 골라 추정하고, 화면에 추정이라고 적는다.
 * 공개수의협상(가격만 겨룸)은 평가점수가 없어 고를 수 없다.
 */
import { useEffect, useState } from "react";
import type { BidQual } from "./eligibility";
import { d2bAgencyKey, d2bPredId, type D2bBid, type D2bBidsFile, type D2bKind, type D2bResult } from "./d2b";
import type { Bid, BidAttachment, BizType, ContractMethod, License, Region, ServiceCategory } from "./types";
import { REGIONS } from "./types";
import { loadSiteJson } from "./useSiteJson";
import { nearestOpenings } from "./textSim";
import { wquant } from "./rateStats";

export interface D2bPredictDocs { files: BidAttachment[]; qual: BidQual }

export interface D2bRateStat {
  /** near: 같은 구분 가운데 공고명·금액·기관이 가까운 지난 개찰(최근 가중), agency·kind: 예전 저장 결과 */
  scope: "near" | "agency" | "kind";
  n: number;
  p25: number;
  p50: number;
  p75: number;
  bidders: number;
}

export interface D2bPredictData {
  bids: Bid[];
  docs: Record<string, D2bPredictDocs>;
  raw: Record<string, D2bBid>;
  results: D2bResult[];
  from?: string;
}

const bizOf = (k: D2bKind): BizType => (k === "시설공사" ? "공사" : k === "물품" ? "물품" : "용역");

function methodOf(b: D2bBid): ContractMethod {
  if (b.kind === "공개수의") return "최저가";
  const s = `${b.contract ?? ""} ${b.award ?? ""}`;
  if (/협상/.test(s)) return "협상에 의한 계약";
  if (/2단계/.test(s)) return "2단계경쟁";
  if (/최저가/.test(s) && !b.lowerLimit) return "최저가";
  return "적격심사";
}

function regionsOf(names: string[]): Region[] {
  const out = new Set<Region>();
  for (const n of names) {
    const t = n.replace(/\s+/g, "");
    for (const r of REGIONS) if (t.startsWith(r)) out.add(r);
    if (/^충청북/.test(t)) out.add("충북");
    if (/^충청남/.test(t)) out.add("충남");
    if (/^전라북/.test(t)) out.add("전북");
    if (/^전라남/.test(t)) out.add("전남");
    if (/^경상북/.test(t)) out.add("경북");
    if (/^경상남/.test(t)) out.add("경남");
  }
  return [...out];
}

export function d2bToBid(b: D2bBid): Bid {
  const regions = regionsOf(b.regions ?? []);
  const method = methodOf(b);
  return {
    id: d2bPredId(b),
    bidNtceNo: b.no,
    bidNtceOrd: b.ord ?? "1",
    title: b.title,
    category: b.category as ServiceCategory,
    bizType: bizOf(b.kind),
    agency: b.agency,
    demandAgency: b.agency,
    region: regions.length === 1 ? regions[0] : "전국",
    regions: regions.length ? regions : undefined,
    licenses: [...new Set(b.licenses ?? [])] as License[],
    licenseRaw: b.licenses?.length ? b.licenses.join(", ") : undefined,
    cls: {},
    baseAmount: b.base ?? b.budget ?? b.estPrice ?? 0,
    contractMethod: method,
    awardRaw: b.kind === "공개수의" ? "공개수의협상" : b.award ?? (method === "적격심사" ? "적격심사제" : undefined),
    contractType: b.kind === "공개수의" ? "공개수의" : b.contract,
    lowerLimitRate: b.lowerLimit,
    jointContract: false,
    smallBizOnly: false,
    periodMonths: 0,
    postedAt: b.postedAt ?? b.closeAt,
    closeAt: b.closeAt,
    openAt: b.openAt ?? b.closeAt,
    detailUrl: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/d2b-bids/view?id=${encodeURIComponent(d2bPredId(b))}`,
    source: "g2b",
  };
}

export function d2bQual(b: D2bBid): BidQual {
  return {
    licenseLimited: b.licenses ? b.licenses.length > 0 : null,
    licenseGroups: (b.licenses ?? []).map((name) => [{ name, code: "", alt: [] }]),
    regionLimited: b.regions ? b.regions.length > 0 : null,
    regions: b.regions ?? [],
    registerBy: b.regCloseAt ? b.regCloseAt.slice(0, 16).replace("T", " ") : undefined,
    basis: { method: b.award, lwlt: b.lowerLimit, presmpt: b.estPrice, agency: b.agency },
  };
}


/**
 * 같은 구분 지난 개찰 가운데 공고명·금액·기관이 가까운 20건의 1순위 투찰률 분포. 최근 개찰일수록 무겁게(90일마다 절반).
 * 공고 상세(D2bBidDetailView)와 같은 표본·같은 가중이다. 2026-12-09 되짚어 보기는 lib/textSim.ts nearestOpenings 참고
 */
export const D2B_NEAR_N = 20;
export const D2B_HALF_LIFE = 90;
export const d2bBaseOf = (r: D2bResult) => (r.ranks[0]?.amount && r.ranks[0].rate ? r.ranks[0].amount / (r.ranks[0].rate / 100) : undefined);

export function d2bNear(results: D2bResult[], b: D2bBid): D2bResult[] {
  const ok = (r: D2bResult) => r.no !== b.no && !!r.ranks[0]?.rate && r.ranks[0].rate > 50 && r.ranks[0].rate < 120 && (r.ranks[0].amount ?? 0) > 0;
  return nearestOpenings({ title: b.title, agency: d2bAgencyKey(b.agency), base: b.base ?? b.budget ?? b.estPrice }, results.filter((r) => r.kind === b.kind && ok(r)), {
    title: (r) => r.title, agency: (r) => d2bAgencyKey(r.agency), base: d2bBaseOf,
  }, D2B_NEAR_N);
}

export function d2bRateOf(results: D2bResult[], b?: D2bBid, now = Date.now()): D2bRateStat | undefined {
  if (!b) return undefined;
  const pool = d2bNear(results, b);
  if (pool.length < 5) return undefined;
  const ws = pool.map((r) => ({ v: r.ranks[0].rate!, w: Math.pow(0.5, Math.max(0, now - Date.parse(r.openedAt)) / (D2B_HALF_LIFE * 86400e3)) }));
  const q = (p: number) => +wquant(ws, p).toFixed(3);
  const bs = pool.map((r) => r.bidders ?? 0).filter((n) => n > 0);
  return { scope: "near", n: pool.length, p25: q(0.25), p50: q(0.5), p75: q(0.75), bidders: bs.length ? Math.round(bs.reduce((a, c) => a + c, 0) / bs.length) : 0 };
}

/** 같은 기관의 지난 개찰 (최근 순) */
export function d2bPastOf(results: D2bResult[], b?: D2bBid): D2bResult[] {
  if (!b) return [];
  const key = d2bAgencyKey(b.agency);
  return results.filter((r) => d2bAgencyKey(r.agency) === key && r.no !== b.no).sort((x, y) => y.openedAt.localeCompare(x.openedAt));
}

let cache: Promise<D2bPredictData> | null = null;

export function loadD2bPredict(): Promise<D2bPredictData> {
  cache ??= loadSiteJson<D2bBidsFile>("d2b-bids-data.json")
    .then((f) => {
      const now = Date.now();
      const live = f.items.filter((b) => b.kind !== "공개수의" && new Date(b.closeAt).getTime() > now);
      const docs: Record<string, D2bPredictDocs> = {};
      const raw: Record<string, D2bBid> = {};
      for (const b of live) { const id = d2bPredId(b); raw[id] = b; docs[id] = { files: [], qual: d2bQual(b) }; }
      return { bids: live.map(d2bToBid), docs, raw, results: f.results, from: f.from };
    })
    .catch((e) => { cache = null; throw e; });
  return cache;
}

export function useD2bPredict(enabled: boolean): { data: D2bPredictData | null; error: boolean } {
  const [data, setData] = useState<D2bPredictData | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadD2bPredict().then((d) => alive && setData(d)).catch(() => alive && setError(true));
    return () => { alive = false; };
  }, [enabled]);
  return { data, error };
}
