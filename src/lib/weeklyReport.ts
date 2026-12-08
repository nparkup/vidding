/**
 * 주간 분석보고서에 들어가는 나라장터 밖 자료와 낙찰 분석을 한 번에 줄여 만든다.
 * 보고서 화면(WeeklyReportView)은 이 결과만 받아 그리므로, 큰 원자료(공고 전체·낙찰 분석 전체)는 서버(빌드)에만 머문다.
 * 모든 값은 사이트의 같은 화면이 쓰는 함수로 계산한다: 1차 선별 rank, 직전 낙찰 priorOf, 예측 forecast, 사정율 assessStats·bidAmount.
 */
import type { AptBid } from "./apt";
import type { D2bBid } from "./d2b";
import type { NuriBid } from "./nuri";
import type { Bid, ClientProfile } from "./types";
import type { NoticeChange } from "./noticeChanges";
import { changeLabel, changeSource, changeSummary } from "./noticeChanges";
import type { Scorecard } from "./scorecard";
import { rank, type MatchResult } from "./analysis";
import { forecast, priorOf, type AwardAnalysis } from "./awards/analysis";
import { assessStats, bidAmount, usesAssess } from "./awards/assess";
import { aptBidHref, bidHref, d2bBidHref, nuriBidHref } from "./links";
import { maskSchool } from "./sampleMask";

export type ReportSourceKey = "g2b" | "apt" | "nuri" | "d2b";

export interface ReportSource {
  key: ReportSourceKey;
  label: string;
  /** 마감 전 공고 */
  open: number;
  /** 지난 7일 새로 게시된 공고 */
  fresh: number;
  href: string;
}

/** 나라장터 밖(누리장터·국방전자조달·공동주택)에서 업종이 같은 마감 전 공고 */
export interface OtherMatch {
  src: string;
  title: string;
  agency: string;
  amount?: number;
  closeAt: string;
  href: string;
}

/** 집중 공고 정밀 분석: 낙찰 10년치에서 찾은 값 */
export interface LeadDeep {
  bidId: string;
  /** 꼭 볼 공고 목록에서의 순위 (1부터) */
  rankNo: number;
  prior?: { title: string; date: string; winner: string; amount: number; rate: number; bidders: number };
  /** 예상 예정가격: 공고 금액 × 예상 사정율 */
  pre?: { ratio: number; amount: number; basis: string };
  bidders?: { q: [number, number, number]; basis: string };
  winRate?: { value: number; amount: number; basis: string };
  /** 사정율 분석: 낙찰이 많이 몰린 구간과 그 가운데 값으로 계산한 투찰금액 */
  assess?: { n: number; from: string; to: string; range: [number, number]; baseline: number; lwlt?: number; windows: { lo: number; hi: number; n: number; share: number; amount?: number }[] };
  likely?: string[];
}

export interface CalRow {
  /** 한국 날짜 YYYY-MM-DD */
  day: string;
  at: string;
  kind: "입찰 마감" | "개찰" | "현장설명";
  src: string;
  title: string;
  href: string;
}

export interface ChangeRow {
  source: string;
  label: string;
  title: string;
  agency: string;
  summary: string;
  at: string;
  href?: string;
}

export interface ScoreLite {
  from: string;
  to: string;
  n: number;
  /** 예상 낙찰금액 상대 오차 중앙값(%) */
  med: number;
  /** ±3% 안 비율(%) */
  in3: number;
  /** 낙찰률 1%p 안 비율(%) */
  rate1: number;
  /** 사정율 1순위 구간 적중(%)과 아무 구간 하나를 골랐을 때(%) */
  assessTop1?: number;
  assessBase?: number;
}

export interface WeeklyExtras {
  sources: ReportSource[];
  others: OtherMatch[];
  deep?: LeadDeep;
  calendar: CalRow[];
  changes: { total: number; bySource: [string, number][]; mine: ChangeRow[] };
  score?: ScoreLite;
}

const DAY = 86400e3;
/** ISO → 한국 날짜 YYYY-MM-DD */
export const kstDay = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);
const pct1 = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

/** 꼭 볼 공고 수 */
export const TOP_N = 5;
/** 입찰 달력에 올리는 참가 가능 공고 수 (점수 순) */
const CAL_TOP = 15;

/** 참가 가능 공고 (보고서 화면과 같은 순서) */
export const eligibleOf = (bids: Bid[], client: ClientProfile, now: Date): MatchResult[] => rank(bids, client, now).filter((r) => r.eligible);

export function buildWeeklyExtras(input: {
  client: ClientProfile;
  bids: Bid[];
  now: Date;
  analyses?: Record<string, AwardAnalysis>;
  apt?: AptBid[];
  nuri?: NuriBid[];
  d2b?: D2bBid[];
  changes?: NoticeChange[];
  scorecard?: Scorecard;
}): WeeklyExtras {
  const { client, bids, now } = input;
  const t = now.getTime();
  const isOpen = (iso?: string) => !!iso && Date.parse(iso) > t;
  const isFresh = (iso?: string) => !!iso && Date.parse(iso) > t - 7 * DAY && Date.parse(iso) <= t;
  const apt = input.apt ?? [], nuri = input.nuri ?? [], d2b = input.d2b ?? [];

  const sources: ReportSource[] = [
    { key: "g2b", label: "나라장터", open: bids.filter((b) => isOpen(b.closeAt)).length, fresh: bids.filter((b) => isFresh(b.postedAt)).length, href: "/bids" },
    { key: "apt", label: "공동주택 K-apt", open: apt.filter((b) => isOpen(b.closeAt)).length, fresh: apt.filter((b) => isFresh(`${b.postedAt}T09:00:00+09:00`)).length, href: "/apt-bids" },
    { key: "nuri", label: "누리장터", open: nuri.filter((b) => isOpen(b.closeAt)).length, fresh: nuri.filter((b) => isFresh(b.postedAt)).length, href: "/nuri-bids" },
    { key: "d2b", label: "국방전자조달", open: d2b.filter((b) => isOpen(b.closeAt)).length, fresh: d2b.filter((b) => isFresh(b.postedAt)).length, href: "/d2b-bids" },
  ];

  // 나라장터 밖은 면허 자료가 출처마다 달라, 관심 업종이 같은 마감 전 공고를 마감 순으로 보여 준다
  const cats = new Set<string>(client.categories);
  const others: OtherMatch[] = cats.size
    ? [
        ...nuri.filter((b) => isOpen(b.closeAt) && cats.has(b.category)).map((b) => ({ src: "누리장터", title: b.title, agency: b.agency, amount: b.budget || b.refAmount || undefined, closeAt: b.closeAt, href: nuriBidHref(b.no) })),
        ...d2b.filter((b) => isOpen(b.closeAt) && cats.has(b.category)).map((b) => ({ src: "국방전자조달", title: b.title, agency: b.agency, amount: b.base || b.budget || undefined, closeAt: b.closeAt, href: d2bBidHref(b.id) })),
        ...apt.filter((b) => isOpen(b.closeAt) && cats.has(b.category)).map((b) => ({ src: "공동주택", title: b.title, agency: b.apt, closeAt: b.closeAt, href: aptBidHref(b.no) })),
      ]
        .sort((a, b) => a.closeAt.localeCompare(b.closeAt))
        .slice(0, 6)
        .map((o) => ({ ...o, title: maskSchool(o.title), agency: maskSchool(o.agency) }))
    : [];

  const ok = eligibleOf(bids, client, now);
  const top = ok.slice(0, TOP_N);

  // 집중 공고: 꼭 볼 공고 가운데 낙찰 자료(직전 낙찰·사정율)가 있는 첫 공고. 가격 경쟁 공고를 먼저 본다
  const an = input.analyses ?? {};
  const hasData = (r: MatchResult) => { const a = an[r.bid.id]; return !!a && (!!priorOf(a) || !!a.assess); };
  const priced = top.findIndex((r) => hasData(r) && usesAssess(r.bid.contractMethod));
  const anyData = top.findIndex(hasData);
  const idx = priced >= 0 ? priced : anyData >= 0 ? anyData : 0;
  const lead = top[idx];
  let deep: LeadDeep | undefined;
  if (lead) {
    const b = lead.bid;
    const a = an[b.id];
    const fc = forecast(a, b);
    const p = priorOf(a);
    const base = b.baseAmount;
    deep = { bidId: b.id, rankNo: idx + 1 };
    if (p) deep.prior = { title: maskSchool(p.title), date: p.date, winner: p.winner, amount: p.amount, rate: p.rate, bidders: p.bidders };
    if (fc.pre && base > 0) deep.pre = { ratio: fc.pre.value, amount: Math.round((base * fc.pre.value) / 100), basis: fc.pre.basis };
    if (fc.bidders) deep.bidders = fc.bidders;
    if (fc.winRate && base > 0) deep.winRate = { value: fc.winRate.value, amount: Math.round((base * (fc.pre?.value ?? 100) / 100) * fc.winRate.value / 100), basis: fc.winRate.basis };
    if (fc.likely?.length) deep.likely = fc.likely.slice(0, 5).map((x) => x.name);
    if (usesAssess(b.contractMethod)) {
      const st = assessStats(a?.assess, undefined, b.postedAt.slice(0, 10));
      if (st) {
        const lw = b.lowerLimitRate;
        deep.assess = {
          n: st.n, from: st.from, to: st.to, range: st.range, baseline: st.baseline, lwlt: lw,
          windows: st.windows.map((w) => ({ ...w, amount: lw && base > 0 ? bidAmount(base, (w.lo + w.hi) / 2, lw).amount : undefined })),
        };
      }
    }
  }

  // 입찰 달력: 참가 가능 공고와 다른 출처 같은 업종 공고의 오늘부터 14일 일정
  const today = kstDay(now.toISOString());
  const until = kstDay(new Date(t + 13 * DAY).toISOString());
  const cal: CalRow[] = [];
  const push = (kind: CalRow["kind"], at: string | undefined, src: string, title: string, href: string) => {
    if (!at) return;
    const day = kstDay(at);
    if (day < today || day > until) return;
    cal.push({ day, at, kind, src, title, href });
  };
  // 참가 가능 공고 전체는 너무 많아, 점수가 높은 공고만 달력에 올린다
  for (const r of ok.slice(0, CAL_TOP)) {
    push("현장설명", r.bid.briefingAt, "나라장터", r.bid.title, bidHref(r.bid.id));
    push("입찰 마감", r.bid.closeAt, "나라장터", r.bid.title, bidHref(r.bid.id));
    push("개찰", r.bid.openAt, "나라장터", r.bid.title, bidHref(r.bid.id));
  }
  for (const o of others) push("입찰 마감", o.closeAt, o.src, o.title, o.href);
  cal.sort((a, b) => a.at.localeCompare(b.at));
  const calendar = cal.slice(0, 24).map((c) => ({ ...c, title: maskSchool(c.title) }));

  // 정정·취소: 지난 7일. 내 공고는 참가 가능 공고 번호이거나 관심 업종인 것
  const recent = (input.changes ?? []).filter((c) => Date.parse(c.at) > t - 7 * DAY);
  const okNos = new Set(ok.map((r) => r.bid.bidNtceNo));
  const bySrc = new Map<string, number>();
  for (const c of recent) bySrc.set(changeSource(c), (bySrc.get(changeSource(c)) ?? 0) + 1);
  // 참가 가능 공고의 정정·취소를 먼저, 같은 공고명은 한 번만
  const seenTitle = new Set<string>();
  const mine = recent
    .filter((c) => okNos.has(c.no) || (c.category && cats.has(c.category)))
    .sort((a, b) => Number(okNos.has(b.no)) - Number(okNos.has(a.no)) || b.at.localeCompare(a.at))
    .filter((c) => (seenTitle.has(c.title) ? false : (seenTitle.add(c.title), true)))
    .slice(0, 6)
    .map((c) => ({
      source: changeSource(c), label: changeLabel(c), title: maskSchool(c.title), agency: maskSchool(c.demandAgency || c.agency), summary: changeSummary(c), at: c.at,
      href: c.href ?? (c.bidId ? bidHref(c.bidId) : undefined),
    }));

  // 예측 성적표 요약
  let score: ScoreLite | undefined;
  const sc = input.scorecard;
  const all = sc?.kinds.find((k) => k.key === "전체");
  if (sc && all && all.amount.n > 0) {
    score = {
      from: sc.window.from, to: sc.window.to, n: all.n, med: all.amount.med,
      in3: pct1(all.amount.in[1], all.amount.n),
      rate1: pct1(all.rate.in[1], all.rate.n),
      ...(sc.assess.n > 0 ? { assessTop1: pct1(sc.assess.top1, sc.assess.n), assessBase: pct1(sc.assess.base, sc.assess.n) } : {}),
    };
  }

  return { sources, others, deep, calendar, changes: { total: recent.length, bySource: [...bySrc].sort((a, b) => b[1] - a[1]), mine }, score };
}
