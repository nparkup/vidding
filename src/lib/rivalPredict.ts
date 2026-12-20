/**
 * 참가 예상 기업이 이 공고에 입찰한다면 받을 예상 평가점수와 투찰금액.
 * 점수는 우리 회사 예측과 같은 계산(evalscore.predict)에 그 업체의 공개 자료를 넣어 낸다:
 *   기업 정보(국세청·나라장터·금융위원회)의 업력·종업원 수·자기자본비율, 나라장터 낙찰 이력의 유사 실적.
 * 공개 자료로 알 수 없는 값(신용평가등급·기술인력·제안 수준 등)은 표준 값으로 두고 화면에 그렇게 적는다.
 * 투찰금액은 그 업체가 과거에 쓴 투찰률(같은 사업 → 같은 낙찰방법 낙찰 이력 → 같은 종류 공고 낙찰자)로 낸다.
 */
import { DEFAULT_COMPANY, predict, proposalLabel, yearsSince, type CompanyInput, type EvalSheet, type ItemKind } from "./evalscore";
import type { CorpLookup } from "./corpLookup";
import { judgeSimilarity, type NtceClass } from "./perfLookup";
import { methodCode, type AwardAnalysis, type Forecast, type LikelyBidder } from "./awards/analysis";
import { normCorpName, type CorpHit } from "./awards/corps";
import type { AwardWin } from "./awards/read";
import type { Bid } from "./types";

/** 경쟁사 제안 수준 판단(상·중·하) → 예상 준비 수준(%): 비슷한 공고를 낙찰받아 온 업체는 통과선(85%) 위로 본다 */
const RIVAL_LEVEL_PCT = { 상: 95, 중: 88, 하: 80 } as const;

/** 예측할 업체 한 곳 */
export interface RivalCandidate {
  name: string;
  bizno?: string;
  /** 참가 예상 근거 한 줄 (예: 같은 사업 낙찰 2회) */
  why?: string;
  /** 이 출처의 과거 개찰에서 이 업체가 쓴 투찰률 (같은 사업·같은 기관, 최근순) */
  pastRates?: { rate: number; floor?: number; date?: string }[];
  /** 이 업체가 개찰 1~5위에 든 공고명 (누리장터·국방전자조달, 참가 예상 기업 확인의 근거) */
  ranked?: string[];
  /** 참가 예상 기업 확인에서 이 업체의 개찰 기록으로 판단한 예상 투찰률(%)·제안 수준·근거. 있으면 이 값을 쓴다 */
  judged?: { rate?: number; level?: "상" | "중" | "하"; basis?: string };
  /** 참가 예상 기업 목록 기업명 옆에 보이는 업종(등록 업종 또는 실적 핵심어) */
  kind?: string;
}

/** 업체 한 곳을 조회한 자료 */
export interface RivalData {
  bizno?: string;
  corp?: CorpLookup | null;
  wins?: AwardWin[];
}

export interface RivalBidEstimate {
  name: string;
  bizno?: string;
  why?: string;
  /** 기업명 옆 업종 표시: 참가 예상 기업 목록과 같은 값, 없으면 나라장터 대표 등록 업종 */
  kind?: string;
  /** 예상 투찰률(%)과 근거. 낼 수 없으면 없음 */
  rate?: number;
  rateBasis?: string;
  /** 업체가 직접 쓴 투찰률로 낸 값이면 "own", 업체의 개찰 기록으로 판단한 값이면 "judged", 같은 종류 공고 값으로 대신했으면 "group" */
  rateFrom?: "own" | "judged" | "group";
  amount?: number;
  /** 예상 평가점수. 기업 자료를 찾지 못하면 없음 */
  score?: { total: number; max: number; passed?: boolean; pending: number; tech?: number; techMax?: number };
  /** 조회로 확인한 값 */
  facts: string[];
  /** 공개 자료로 알 수 없어 표준 값으로 둔 항목 */
  assumed: string[];
  /** 최근 5년 나라장터 낙찰 건수 */
  wins?: number;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const validRate = (r: number) => r > 50 && r <= 110;

/** 이름 검색 결과에서 같은 상호 한 곳을 고른다. 같은 이름이 여러 곳이면 낙찰이 가장 많은 곳 (matchCorps 정렬 순서) */
export function pickCorpHit(name: string, hits: CorpHit[]): CorpHit | undefined {
  const q = normCorpName(name);
  return hits.find((h) => normCorpName(h.name) === q);
}

/** 예상 투찰률: 그 업체가 같은 사업에서 쓴 값 → 같은 낙찰방법 낙찰 이력 → 같은 종류 공고 값 */
export function rivalRate(c: RivalCandidate, wins: AwardWin[] | undefined, ctx: { method: string; bizType?: string; floor?: number; fallback?: { value: number; basis: string } }): Pick<RivalBidEstimate, "rate" | "rateBasis" | "rateFrom"> {
  const m = methodCode(ctx.method);
  const floor = ctx.floor && ctx.floor > 0 ? ctx.floor : undefined;
  const clampRate = (r: number) => r3(Math.min(100, Math.max(floor ?? 50, r)));
  // 하한율이 있는 방식은 '하한율보다 얼마나 위에 썼는지'를 이번 하한율에 더한다 (하한율이 공고마다 달라서)
  const useGap = m === "Q" && !!floor;
  // 참가 예상 기업 확인에서 이 업체의 개찰 기록으로 판단한 값이 있으면 그 값이 최종이다
  if (c.judged?.rate && validRate(c.judged.rate)) return { rate: clampRate(c.judged.rate), rateBasis: c.judged.basis || "이 업체의 비슷한 공고 개찰 기록으로 판단", rateFrom: "judged" };
  const past = (c.pastRates ?? []).filter((p) => validRate(p.rate));
  if (past.length) {
    const gaps = past.filter((p) => p.floor && p.floor > 0).map((p) => p.rate - p.floor!);
    const v = useGap && gaps.length ? floor! + median(gaps.slice(0, 5)) : median(past.slice(0, 5).map((p) => p.rate));
    return { rate: clampRate(v), rateBasis: `이 업체가 같은 사업·같은 기관 개찰에서 쓴 투찰률 ${past.length}건`, rateFrom: "own" };
  }
  const same = (wins ?? []).filter((w) => methodCode(w.method) === m && validRate(w.rate) && (!ctx.bizType || !w.biz || w.biz === ctx.bizType));
  if (same.length >= 3) {
    const recent = [...same].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30);
    const gaps = recent.filter((w) => w.lwlt > 0).map((w) => w.rate - w.lwlt);
    const v = useGap && gaps.length >= 3 ? floor! + median(gaps) : median(recent.map((w) => w.rate));
    return { rate: clampRate(v), rateBasis: `이 업체의 같은 낙찰방법 낙찰 ${recent.length}건의 투찰률`, rateFrom: "own" };
  }
  if (ctx.fallback && validRate(ctx.fallback.value)) return { rate: clampRate(ctx.fallback.value), rateBasis: `업체 이력이 적어 ${ctx.fallback.basis}`, rateFrom: "group" };
  return {};
}

const bidCls = (bid: Bid): NtceClass | undefined => {
  const lic = (bid.licenseRaw ?? "").split(/\s*,\s*/)[0]?.replace(/\/\d+$/, "").trim() || undefined;
  if (!bid.cls && !lic) return undefined;
  return { bidNtceNo: bid.bidNtceNo, clsfcNo: bid.cls?.no, clsfcNm: bid.cls?.nm, midNm: bid.cls?.mid, lrgNm: bid.cls?.lrg, mainWork: bid.cls?.work, lic };
};

/** 나라장터 낙찰 이력에서 이 공고와 같은 종류의 실적 합 (우리 회사 유사 실적과 같은 판정) */
export function rivalPerf(bid: Bid, wins: AwardWin[], from: string): { amount: number; count: number; wins: { amount: number; date: string }[] } {
  const t = { title: bid.title, cls: bidCls(bid) };
  const seen = new Set<string>();
  let amount = 0, count = 0;
  const list: { amount: number; date: string }[] = [];
  for (const w of wins) {
    if (w.date < from || w.bidNtceNo === bid.bidNtceNo || seen.has(w.bidNtceNo)) continue;
    if (!judgeSimilarity(t, { title: w.title, cls: w.cls }).level) continue;
    seen.add(w.bidNtceNo);
    amount += w.amount;
    count++;
    list.push({ amount: w.amount, date: w.date });
  }
  return { amount, count, wins: list };
}

const ASSUMED: Partial<Record<ItemKind, (c: CompanyInput) => string>> = {
  credit: (c) => `신용평가등급 ${c.creditGrade}`,
  staff: (c) => `기술인력 ${c.techStaff}명`,
  capability: (c) => `사업수행능력 평가 ${c.pqScore}점`,
  techGrade: (c) => `기술등급 ${c.techGrade}`,
  qualitative: (c) => `제안 수준 ${proposalLabel(c.proposal)}`,
  bonus: () => "신뢰도 가감점 없음",
};

/**
 * 업체 한 곳의 예상 점수·투찰금액.
 * lowest: 협상 가격점수의 기준이 되는 가장 낮은 투찰률 (모든 예상 업체와 우리 회사 가운데)
 */
export function estimateRivalBid(c: RivalCandidate, d: RivalData, ctx: {
  sheet: EvalSheet; bid: Bid; perfFrom: string; floor?: number; lowest?: number;
  /** 투찰금액 = priceBase × 투찰률 */
  priceBase: number;
  fallback?: { value: number; basis: string };
}): RivalBidEstimate {
  const { sheet, bid } = ctx;
  const out: RivalBidEstimate = { name: c.name, bizno: d.bizno ?? c.bizno, why: c.why, facts: [], assumed: [] };
  Object.assign(out, rivalRate(c, d.wins, { method: bid.contractMethod, bizType: bid.bizType, floor: ctx.floor, fallback: ctx.fallback }));
  if (out.rate && ctx.priceBase > 0) out.amount = Math.floor((ctx.priceBase * out.rate) / 100);
  if (d.wins) out.wins = new Set(d.wins.map((w) => w.bidNtceNo)).size;
  const corp = d.corp;
  const rep = corp?.nara?.industries?.find((x) => x.representative && !/기타자유업종/.test(x.name))?.name;
  if (c.kind || rep) out.kind = c.kind || rep;
  if (!corp) return out;

  const co: CompanyInput = { ...DEFAULT_COMPANY, corpName: corp.corpName ?? c.name, bizno: corp.bizno, trustItems: [] };
  const kinds = new Set(sheet.items.filter((i) => i.max > 0 || i.kind === "bonus").map((i) => i.kind));
  const opened = corp.nara?.openedAt ?? corp.fsc?.establishedAt ?? corp.openedAt;
  if (opened) { co.years = yearsSince(opened); out.facts.push(`업력 ${co.years}년`); }
  else if (kinds.has("years")) out.assumed.push(`업력 ${co.years}년`);
  if (corp.employees !== undefined) { co.employees = corp.employees; out.facts.push(`종업원 ${corp.employees.toLocaleString("ko-KR")}명`); }
  const fin = corp.finance.find((f) => f.equity !== undefined && f.assets);
  if (fin?.assets) { co.equityRatio = Math.round(((fin.equity ?? 0) / fin.assets) * 1000) / 10; out.facts.push(`자기자본비율 ${co.equityRatio}% (${fin.year})`); }
  else if (kinds.has("finance")) out.assumed.push("자기자본비율 자료 없음");
  if (corp.fsc?.smallBusiness) co.smallFirm = true;
  if (d.wins) {
    const p = rivalPerf(bid, d.wins, ctx.perfFrom);
    co.pastPerformance = p.amount;
    co.perfSource = p.count ? `나라장터 낙찰 ${p.count}건 추정` : undefined;
    co.perfWins = p.wins;
    co.perfAsOf = bid.postedAt?.slice(0, 10);
    if (kinds.has("performance")) out.facts.push(p.count ? `나라장터 유사 실적 ${p.count}건` : "나라장터 유사 실적 없음");
  } else if (kinds.has("performance")) out.assumed.push("유사 실적 없음");
  for (const k of ["credit", "staff", "capability", "techGrade", "qualitative", "bonus"] as ItemKind[]) {
    if (!kinds.has(k)) continue;
    // 소기업 만점 규칙이 있는 신용 항목은 금융위원회 자료의 중소기업 구분을 쓴다
    if (k === "credit" && co.smallFirm && sheet.items.some((i) => i.smallFirmFull)) { out.facts.push("중소기업 (금융위원회 기업기본정보)"); continue; }
    if (k === "qualitative" && c.judged?.level) { co.proposal = RIVAL_LEVEL_PCT[c.judged.level]; out.facts.push(`제안 수준 ${proposalLabel(co.proposal)} (비슷한 공고 낙찰 기록 기준)`); continue; }
    out.assumed.push(ASSUMED[k]!(co));
  }
  if (out.rate) co.bidRate = out.rate;
  co.rivalRate = Math.min(ctx.lowest ?? co.bidRate, co.bidRate);
  const p = predict(sheet, bid, co);
  const isNego = sheet.method === "협상에 의한 계약" || sheet.method === "종합심사";
  out.score = { total: p.total, max: p.max, passed: p.passed, pending: p.pending, ...(isNego ? { tech: p.techScore, techMax: p.techMax } : {}) };
  return out;
}

/* ---------- 출처별 참가 예상 기업 목록 ---------- */

/** 나라장터: 낙찰 결과로 본 예측의 참가 예상 기업 (업무별·품목별이면 차례로 섞는다) + 같은 사업 개찰에서 쓴 투찰률 */
export function naraCandidates(fc: Forecast, a: AwardAnalysis | null | undefined, text: (b: LikelyBidder) => string): RivalCandidate[] {
  const groups: { label?: string; likely: LikelyBidder[] }[] = fc.likelyParts?.length
    ? fc.likelyParts.map((p) => ({ label: p.name, likely: p.likely }))
    : fc.likely?.length ? [{ likely: fc.likely }]
      : (fc.likelyLots ?? []).map((p) => ({ label: p.name, likely: p.likely }));
  const out = new Map<string, RivalCandidate>();
  const depth = Math.max(0, ...groups.map((g) => g.likely.length));
  for (let i = 0; i < depth; i++) for (const g of groups) {
    const b = g.likely[i];
    if (!b) continue;
    const key = normCorpName(b.name) || b.name;
    if (out.has(key)) continue;
    const pastRates: NonNullable<RivalCandidate["pastRates"]> = [];
    for (const h of a?.history ?? []) {
      const cell = h.top.find(([name]) => normCorpName(name) === key);
      const rate = cell?.[1] || (normCorpName(h.winner) === key ? h.rate : 0);
      if (rate > 0) pastRates.push({ rate, floor: h.lwlt || undefined, date: h.date });
    }
    const judged = a?.likelyEst?.[b.name];
    out.set(key, { name: b.name, why: [g.label, text(b)].filter(Boolean).join(" · "), pastRates, ...(b.kind ? { kind: b.kind } : {}), ...(judged ? { judged } : {}) });
  }
  return [...out.values()];
}

/** 개찰 순위 목록(국방전자조달·누리장터)에서 자주 나온 업체: 같은 기관 개찰을 먼저, 그다음 비슷한 공고 개찰 */
export function rankCandidates(
  same: { openedAt: string; title?: string; ranks: { rank: number; name: string; bizno?: string; rate?: number }[] }[],
  near: { openedAt: string; title?: string; ranks: { rank: number; name: string; bizno?: string; rate?: number }[] }[],
  labels: { same: string; near: string },
  n = 12,
): RivalCandidate[] {
  const m = new Map<string, { name: string; bizno?: string; same: number; near: number; wins: number; last: string; rates: { rate: number; date: string }[]; titles: string[] }>();
  const seen = new Set<unknown>();
  const add = (rows: typeof same, key: "same" | "near") => {
    for (const r of rows) {
      if (seen.has(r)) continue;
      seen.add(r);
      for (const x of r.ranks.slice(0, 5)) {
        const name = x.name?.trim();
        if (!name) continue;
        const nk = normCorpName(name) || name;
        const v = m.get(nk) ?? { name, same: 0, near: 0, wins: 0, last: "", rates: [], titles: [] };
        if (r.title && v.titles.length < 4 && !v.titles.includes(r.title)) v.titles.push(r.title);
        v[key]++;
        if (x.rank === 1) v.wins++;
        if (!v.bizno && x.bizno) v.bizno = x.bizno.replace(/\D/g, "");
        const day = r.openedAt.slice(0, 10);
        if (day > v.last) v.last = day;
        if (x.rate && x.rate > 0) v.rates.push({ rate: x.rate, date: day });
        m.set(nk, v);
      }
    }
  };
  add(same, "same");
  add(near, "near");
  return [...m.values()]
    .filter((v) => v.same > 0 || v.near >= 2 || v.wins > 0)
    .sort((a, b) => b.same * 3 + b.near + b.wins - (a.same * 3 + a.near + a.wins) || b.last.localeCompare(a.last))
    .slice(0, n)
    .map((v) => ({
      name: v.name, bizno: v.bizno,
      why: [v.same ? `${labels.same} ${v.same}회` : "", v.near ? `${labels.near} ${v.near}회` : "", v.wins ? `1순위 ${v.wins}회` : ""].filter(Boolean).join(" · "),
      pastRates: v.rates.sort((a, b) => b.date.localeCompare(a.date)),
      ...(v.titles.length ? { ranked: v.titles } : {}),
    }));
}
