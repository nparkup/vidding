/**
 * 출처별 예측 성적표 (국방전자조달·누리장터·공동주택). 나라장터 성적표(src/lib/scorecard.ts)와 같은 방식:
 * 지난 8주(개찰·마감일 기준, 지난 일요일까지) 결과를 하나씩 '지금 공고'로 놓고, 그 주 월요일보다 2주 앞선 자료만으로
 * 사이트와 같은 함수로 예측한 값을 실제 결과와 비교한다. 고르지 않고 기간 안 결과 전체를 센다.
 *
 * - 국방전자조달: 1순위 투찰률 = d2bRateOf(공고명·금액·기관이 가까운 지난 개찰 20건, 90일 반감 가중) 가운데 값,
 *   참가 예상 기업 = 같은 사업 개찰(기관 전체 기록, lib/sameProject.ts)이 있으면 그것, 없으면 같은 기관 최근 개찰 + 비슷한 공고 개찰 1~5위(rankCandidates).
 *   투찰률·같은 기관 최근 개찰은 화면 파일처럼 기관·구분마다 최근 40건만 쓴다. 같은 사업 잇기 전 방식도 likely.prev 로 함께 센다
 * - 누리장터: 1순위 투찰률 = 같은 업무·낙찰방법 개찰 1순위 투찰률 가운데 값(rateStats), 참가 예상 기업은 국방과 같은 방식
 * - 공동주택: 예상 낙찰금액 = 같은 단지·분야 직전 계약 × 계약기간 배율 × 분야 기준 비율(forecastAptPrice).
 *   비교용으로 '직전 금액 그대로'도 함께 센다. 떨어진 업체 금액이 없어 투찰률은 없다.
 *
 * 계산: 빌드 때 scripts/fetch-bids.ts → data/src-scorecard.json → /accuracy 화면.
 */
import { d2bBaseOf, d2bNear, d2bPastOf, d2bRateOf } from "./d2bPredict";
import { sameProjectOf } from "./sameProject";
import { nuriPastOf } from "./nuriPredict";
import { rankCandidates } from "./rivalPredict";
import { similarTitled } from "./textSim";
import { normCorpName } from "./awards/corps";
import { buildAptPriceModel, contractMonths, forecastAptPrice, pickAptPrior } from "./aptPrice";
import { isSideDeal } from "./apt";
import { d2bAgencyKey, type D2bBid, type D2bResult } from "./d2b";
import type { NuriBid, NuriRateStat, NuriResult } from "./nuri";
import type { AptPriceRecord } from "./aptPrice";

export type SrcKey = "d2b" | "nuri" | "apt";

export interface SrcKindRow {
  /** "전체", 국방은 물품·용역·시설공사, 누리장터는 "용역 적격심사" 같은 업무 + 낙찰방법, 공동주택은 분야 */
  key: string;
  /** 기간 안 결과 수 (비교할 수 없는 것 제외) */
  n: number;
  /** 예측을 낼 수 있었던 건수 (지난 자료가 모자라면 예측이 없다) */
  pred: number;
  /** 예상 금액 vs 실제 (국방·누리장터는 1순위 금액, 공동주택은 낙찰금액): 상대 오차(%) 가운데 값, ±1·3·5·10% 안 건수 */
  amount: { n: number; med: number; in: [number, number, number, number] };
  /** 예상 1순위 투찰률 vs 실제 (%p): 가운데 값, 0.5·1%p 안 건수 (국방·누리장터) */
  rate?: { n: number; med: number; in: [number, number] };
  /** 예상 범위 안에 든 건수 (국방·누리장터 1순위 투찰률 25~75% 범위, 공동주택 예상 구간) */
  band?: { n: number; in: number };
  /** 공동주택 비교용: 직전 계약금액 그대로라고 봤을 때 ±3%·±10% 안, 오차 가운데 값 */
  naive?: { n: number; in3: number; in10: number; med: number };
  /**
   * 공동주택 참고: 실제 낙찰금액이 직전 계약(기간 맞춤)의 0.75~1.33배였던 공고, 곧 일의 범위가 직전과 비슷했던 공고만 본 ±3% 안 건수.
   * 범위가 바뀐 공고(단지 추가·기간 변경)가 오차를 얼마나 키우는지 보려는 값이다
   */
  same?: { n: number; in3: number };
  /** 예상 참가 업체 수가 실제의 ±30% 안 (국방·누리장터), 상대 오차 가운데 값 */
  bidders?: { n: number; in: number; med: number };
  /** 참가 예상 기업(최대 12곳)에 실제 1순위 업체가 있었던 건수 (국방·누리장터) */
  likely?: { n: number; in: number; /** 같은 사업 잇기 전 방식(같은 기관 최근 개찰)으로 셌을 때 (2026-12-18 비교용) */ prev?: number };
}

export interface SrcWeekRow { from: string; n: number; in3: number; med: number }

export interface SrcExample {
  title: string;
  agency: string;
  date: string;
  kind: string;
  /** 예상·실제 금액 (원) */
  pred: number;
  actual: number;
  /** 국방·누리장터: 예상·실제 1순위 투찰률 (%) */
  predRate?: number;
  rate?: number;
  /** 공동주택: 직전 계약금액 */
  prior?: number;
}

export interface SrcScore {
  src: SrcKey;
  kinds: SrcKindRow[];
  weeks: SrcWeekRow[];
  examples: SrcExample[];
}

export interface SrcScorecard {
  v: 1;
  builtAt: string;
  /** 되짚어 본 기간 (개찰·마감일 기준, 끝 포함) */
  window: { from: string; to: string };
  /** 예측에 쓴 자료의 끝: 그 주 월요일보다 이만큼 앞선 결과까지만 쓴다 */
  cutoffDays: number;
  d2b?: SrcScore;
  nuri?: SrcScore;
  apt?: SrcScore;
}

export const SRC_CUTOFF_DAYS = 14;
export const SRC_WINDOW_WEEKS = 8;
/** 화면 파일(src/lib/nara/d2b.ts PER_AGENCY)처럼 기관·구분마다 최근 이만큼만 지난 개찰로 쓴다 */
const D2B_PER_AGENCY = 40;
const EXAMPLES = 8;

/* ---------- 날짜 ---------- */

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const mondayOf = (day: string) => shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
/** 한국 날짜 기준 이번 주 월요일 앞의 8주 */
export function srcWindow(now = new Date()): { from: string; to: string } {
  const thisMonday = mondayOf(isoDay(new Date(now.getTime() + 9 * 3600e3)));
  return { from: shiftDay(thisMonday, -7 * SRC_WINDOW_WEEKS), to: shiftDay(thisMonday, -1) };
}
/** 개찰 시각(ISO, +09:00 등) → 한국 날짜 */
const kstDay = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? isoDay(new Date(t + 9 * 3600e3)) : iso.slice(0, 10); };

/* ---------- 집계 ---------- */

const r2 = (n: number) => Math.round(n * 100) / 100;
const median = (v: number[]) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); const i = (s.length - 1) / 2; return r2((s[Math.floor(i)] + s[Math.ceil(i)]) / 2); };

interface Acc { n: number; pred: number; amt: number[]; rate: number[]; band: number; bandN: number; naive: number[]; bid: number[]; bidIn: number; likely: number; likelyPrev: number; likelyN: number; sameN: number; same3: number }
const newAcc = (): Acc => ({ n: 0, pred: 0, amt: [], rate: [], band: 0, bandN: 0, naive: [], bid: [], bidIn: 0, likely: 0, likelyPrev: 0, likelyN: 0, sameN: 0, same3: 0 });

class Tally {
  accs = new Map<string, Acc>();
  weeks = new Map<string, number[]>();
  covered: SrcExample[] = [];
  at(keys: string[]) { return keys.map((k) => this.accs.get(k) ?? this.accs.set(k, newAcc()).get(k)!); }
  week(day: string, err: number) { const w = mondayOf(day); (this.weeks.get(w) ?? this.weeks.set(w, []).get(w)!).push(err); }
  done(src: SrcKey, order: string[], opts: { rate: boolean; naive: boolean; people: boolean }): SrcScore {
    const keys = ["전체", ...order.filter((k) => k !== "전체" && this.accs.has(k)), ...[...this.accs.keys()].filter((k) => k !== "전체" && !order.includes(k)).sort((a, b) => this.accs.get(b)!.n - this.accs.get(a)!.n)];
    const kinds: SrcKindRow[] = keys.filter((k) => this.accs.has(k)).map((key) => {
      const x = this.accs.get(key)!;
      const within = (v: number[], lim: number) => v.filter((e) => e <= lim + 1e-9).length;
      const row: SrcKindRow = { key, n: x.n, pred: x.pred, amount: { n: x.amt.length, med: median(x.amt), in: [within(x.amt, 1), within(x.amt, 3), within(x.amt, 5), within(x.amt, 10)] } };
      if (opts.rate) row.rate = { n: x.rate.length, med: median(x.rate), in: [within(x.rate, 0.5), within(x.rate, 1)] };
      if (x.bandN) row.band = { n: x.bandN, in: x.band };
      if (opts.naive) {
        row.naive = { n: x.naive.length, in3: within(x.naive, 3), in10: within(x.naive, 10), med: median(x.naive) };
        row.same = { n: x.sameN, in3: x.same3 };
      }
      if (opts.people) {
        row.bidders = { n: x.bid.length, in: x.bidIn, med: median(x.bid) };
        row.likely = { n: x.likelyN, in: x.likely, prev: x.likelyPrev };
      }
      return row;
    });
    const weeks = [...this.weeks].sort((a, b) => a[0].localeCompare(b[0])).map(([from, v]) => ({ from, n: v.length, in3: v.filter((e) => e <= 3).length, med: median(v) }));
    // 예: 최근 순으로 일정 간격 (좋은 예만 고르지 않게)
    const c = [...this.covered].sort((a, b) => b.date.localeCompare(a.date));
    const step = Math.max(1, Math.floor(c.length / EXAMPLES));
    return { src, kinds, weeks, examples: c.filter((_, i) => i % step === 0).slice(0, EXAMPLES) };
  }
}

/** 개찰 결과에서 실제 1순위(무효·하한 미만 표시가 없는 첫 순위) */
function topOf<R extends { rank: number; name: string; amount?: number; rate?: number; note?: string }>(ranks: R[], lo = 50, hi = 120): R | undefined {
  const t = ranks.find((x) => !/미만|부적격|무효|포기|취소/.test(x.note ?? ""));
  return t && t.rate && t.rate > lo && t.rate < hi && (t.amount ?? 0) > 0 ? t : undefined;
}

const sameCorp = (a: string, b: string) => (normCorpName(a) || a.replace(/\s/g, "")) === (normCorpName(b) || b.replace(/\s/g, ""));

/** 지난 개찰(최근 순)을 기간의 주마다 잘라 쓴다: 그 주 월요일 − 2주 앞 개찰만 */
function poolsByWeek<T extends { openedAt: string }>(sortedDesc: T[], window: { from: string; to: string }, cap?: (rows: T[]) => T[]) {
  const m = new Map<string, T[]>();
  return (day: string) => {
    const w = mondayOf(day);
    let p = m.get(w);
    if (!p) {
      const cut = shiftDay(w, -SRC_CUTOFF_DAYS);
      p = sortedDesc.filter((r) => kstDay(r.openedAt) < cut);
      if (cap) p = cap(p);
      m.set(w, p);
    }
    return p;
  };
}

/* ---------- 국방전자조달 ---------- */

export function d2bScorecard(results: D2bResult[], window: { from: string; to: string }): SrcScore {
  const sorted = [...results].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  const capped = (rows: D2bResult[]) => { const c = new Map<string, number>(); return rows.filter((r) => { const k = `${r.agency}|${r.kind}`; const v = (c.get(k) ?? 0) + 1; c.set(k, v); return v <= D2B_PER_AGENCY; }); };
  const poolOf = poolsByWeek(sorted, window, capped);
  // 같은 사업 찾기는 화면처럼 기관 전체 기록(/src-analysis 기관 파일)에서 한다: 주마다 자른 지난 개찰을 기관별로
  const fullOf = poolsByWeek(sorted, window);
  const byAgency = new Map<string, Map<string, D2bResult[]>>();
  const agencyRowsOf = (day: string) => {
    const w = mondayOf(day);
    let m = byAgency.get(w);
    if (!m) { m = new Map(); for (const x of fullOf(day)) { const k = d2bAgencyKey(x.agency); (m.get(k) ?? m.set(k, []).get(k)!).push(x); } byAgency.set(w, m); }
    return m;
  };
  const t = new Tally();
  for (const r of sorted) {
    const day = kstDay(r.openedAt);
    if (day > window.to) continue;
    if (day < window.from) break;
    if (r.kind === "공개수의") continue;
    const top = topOf(r.ranks);
    if (!top) continue;
    const accs = t.at(["전체", r.kind]);
    for (const a of accs) a.n++;
    const pool = poolOf(day);
    const base = top.amount! / (top.rate! / 100);
    const b = { no: r.no, title: r.title, agency: r.agency, kind: r.kind, base } as unknown as D2bBid;
    const now = Date.parse(`${shiftDay(mondayOf(day), -SRC_CUTOFF_DAYS)}T00:00:00+09:00`);
    const st = d2bRateOf(pool, b, now);
    if (st) {
      const amtErr = Math.abs(st.p50 / top.rate! - 1) * 100;
      const rateErr = Math.abs(st.p50 - top.rate!);
      const inBand = top.rate! >= st.p25 - 1e-9 && top.rate! <= st.p75 + 1e-9;
      for (const a of accs) { a.pred++; a.amt.push(amtErr); a.rate.push(rateErr); a.bandN++; if (inBand) a.band++; }
      t.week(day, amtErr);
      if (st.bidders > 0 && (r.bidders ?? 0) > 0) {
        const e = Math.abs(st.bidders - r.bidders!) / r.bidders! * 100;
        for (const a of accs) { a.bid.push(e); if (e <= 30) a.bidIn++; }
      }
      t.covered.push({ title: r.title, agency: r.agency, date: day, kind: r.kind, pred: Math.round(base * st.p50 / 100), actual: top.amount!, predRate: st.p50, rate: top.rate });
    }
    // 참가 예상 기업: 사이트(ScorePredictor)와 같게 기관 전체 기록에서 같은 사업 개찰이 있으면 그것, 없으면 같은 기관 최근 개찰
    const near = d2bNear(pool, b);
    const prevCands = rankCandidates(d2bPastOf(pool, b).slice(0, 30), near, { same: "", near: "" });
    const same = sameProjectOf({ title: r.title, base }, agencyRowsOf(day).get(d2bAgencyKey(r.agency)) ?? [], { no: (x) => x.no, title: (x) => x.title, opened: (x) => x.openedAt, base: d2bBaseOf }).filter((x) => x.no !== r.no);
    const cands = same.length ? rankCandidates(same.slice(0, 30), near, { same: "", near: "" }) : prevCands;
    if (cands.length) {
      const hit = cands.some((c) => sameCorp(c.name, top.name)), hitPrev = prevCands.some((c) => sameCorp(c.name, top.name));
      for (const a of accs) { a.likelyN++; if (hit) a.likely++; if (hitPrev) a.likelyPrev++; }
    }
  }
  return t.done("d2b", ["물품", "용역", "시설공사"], { rate: true, naive: false, people: true });
}

/* ---------- 누리장터 ---------- */

/** 누리장터 1순위 투찰률 통계 (src/lib/nara/nuri.ts rateStats 와 같은 계산; 서버 모듈을 브라우저 묶음에 넣지 않으려고 받는다) */
export function nuriScorecard(results: NuriResult[], window: { from: string; to: string }, rateStats: (rows: NuriResult[]) => NuriRateStat[]): SrcScore {
  const sorted = [...results].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  const poolOf = poolsByWeek(sorted, window);
  const statsOf = new Map<NuriResult[], NuriRateStat[]>();
  const t = new Tally();
  for (const r of sorted) {
    const day = kstDay(r.openedAt);
    if (day > window.to) continue;
    if (day < window.from) break;
    const top = topOf(r.ranks, 30, 130);
    if (!top || !r.biz) continue;
    const kind = `${r.biz} ${r.award ?? "낙찰방법 모름"}`;
    const accs = t.at(["전체", kind]);
    for (const a of accs) a.n++;
    const pool = poolOf(day);
    let stats = statsOf.get(pool);
    if (!stats) { stats = rateStats(pool); statsOf.set(pool, stats); }
    const st = stats.find((s) => s.biz === r.biz && s.award === r.award);
    if (st) {
      const amtErr = Math.abs(st.p50 / top.rate! - 1) * 100;
      const inBand = top.rate! >= st.p25 - 1e-9 && top.rate! <= st.p75 + 1e-9;
      for (const a of accs) { a.pred++; a.amt.push(amtErr); a.rate.push(Math.abs(st.p50 - top.rate!)); a.bandN++; if (inBand) a.band++; }
      t.week(day, amtErr);
      if (st.bidders > 0 && r.bidders > 0) {
        const e = Math.abs(st.bidders - r.bidders) / r.bidders * 100;
        for (const a of accs) { a.bid.push(e); if (e <= 30) a.bidIn++; }
      }
      const base = top.amount! / (top.rate! / 100);
      t.covered.push({ title: r.title, agency: r.agency, date: day, kind, pred: Math.round(base * st.p50 / 100), actual: top.amount!, predRate: st.p50, rate: top.rate });
    }
    const b = { no: r.no, ord: r.ord, agency: r.agency } as NuriBid;
    const others = pool.filter((x) => !(x.no === r.no && x.ord === r.ord));
    const agency = nuriPastOf(pool, b);
    const near = similarTitled(r.title, others, (x) => x.title, 20);
    const prevCands = rankCandidates(agency.slice(0, 30), near, { same: "", near: "" });
    // 사이트와 같게 같은 사업 개찰을 같은 기관 개찰 앞에
    const same = sameProjectOf({ title: r.title, base: top.amount! / (top.rate! / 100) }, agency, { no: (x) => x.no, title: (x) => x.title, opened: (x) => x.openedAt, base: (x) => x.base });
    const sameNos = new Set(same.map((x) => x.no));
    const cands = same.length ? rankCandidates([...same, ...agency.filter((x) => !sameNos.has(x.no))].slice(0, 30), near, { same: "", near: "" }) : prevCands;
    if (cands.length) {
      const hit = cands.some((c) => sameCorp(c.name, top.name)), hitPrev = prevCands.some((c) => sameCorp(c.name, top.name));
      for (const a of accs) { a.likelyN++; if (hit) a.likely++; if (hitPrev) a.likelyPrev++; }
    }
  }
  return t.done("nuri", [], { rate: true, naive: false, people: true });
}

/* ---------- 공동주택 ---------- */

/** 공동주택 입찰가격 예측을 하는 분야 (AptPredictor PRICEABLE 과 같음) */
const APT_PRICEABLE = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"];

export function aptScorecard(records: AptPriceRecord[], window: { from: string; to: string }): SrcScore {
  // 기준 비율은 기간 시작 2주 앞까지의 계약으로만 만든다 (기간 안 결과를 미리 보지 않게)
  const cut = shiftDay(window.from, -SRC_CUTOFF_DAYS);
  const model = buildAptPriceModel(records.filter((r) => (r.prior.closedAt ?? "9999") < cut), shiftDay(cut, -365));
  const sideKey = (r: AptPriceRecord) => `${r.key}|${isSideDeal(r.prior.title) ? 1 : 0}`;
  const byKey = new Map<string, AptPriceRecord[]>();
  const seen = new Set<string>();
  for (const r of records) {
    if (!r.prior.closedAt || !(r.prior.amount > 0)) continue;
    const id = `${r.prior.via}|${r.no}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const k = sideKey(r);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(r);
  }
  const t = new Tally();
  // 여러 단지를 묶은 공고(LH '○○ 외 N개 단지')는 단지마다 같은 공고명·마감일·금액으로 나온다: 공고 하나로 한 번만 센다
  const counted = new Set<string>();
  for (const list of byKey.values()) {
    list.sort((a, b) => a.prior.closedAt!.localeCompare(b.prior.closedAt!));
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const day = r.prior.closedAt!;
      if (r.prior.via !== "낙찰" || day < window.from || day > window.to) continue;
      const cat = r.key.split("|")[1];
      const once = `${r.prior.title}|${day}|${r.prior.amount}`;
      if (!APT_PRICEABLE.includes(cat) || counted.has(once)) continue;
      counted.add(once);
      const accs = t.at(["전체", cat]);
      for (const a of accs) a.n++;
      // 사이트(attachPriors)와 같은 직전 계약: 같은 단지·분야, 같은 공고번호 제외, 마감일보다 앞선 계약 중 공고명 기준으로 고른다 (pickAptPrior)
      const before: AptPriceRecord[] = [];
      for (let j = i - 1; j >= 0; j--) if (list[j].no !== r.no && list[j].prior.closedAt! < day) before.push(list[j]);
      const prior = pickAptPrior(before, r.prior.title);
      if (!prior) continue;
      const mp = contractMonths(prior.prior.start, prior.prior.end), mc = contractMonths(r.prior.start, r.prior.end);
      const scale = mp && mc ? mc / mp : 1;
      const f = forecastAptPrice(model, cat, r.award, prior.prior, scale, day);
      if (!f) continue;
      const actual = r.prior.amount;
      const err = Math.abs(f.mid / actual - 1) * 100;
      const naive = Math.abs(prior.prior.amount * scale / actual - 1) * 100;
      const inBand = actual >= f.low - 1 && actual <= f.high + 1;
      const same = actual / (prior.prior.amount * scale) >= 0.75 && actual / (prior.prior.amount * scale) <= 1.33;
      for (const a of accs) { a.pred++; a.amt.push(err); a.naive.push(naive); a.bandN++; if (inBand) a.band++; if (same) { a.sameN++; if (err <= 3) a.same3++; } }
      t.week(day, err);
      t.covered.push({ title: r.prior.title, agency: r.apt ?? "", date: day, kind: cat, pred: Math.round(f.mid), actual, prior: prior.prior.amount });
    }
  }
  return t.done("apt", APT_PRICEABLE, { rate: false, naive: true, people: false });
}

/** 성적표 한 줄 요약 (빌드 로그용) */
export function srcScoreLog(name: string, s?: SrcScore): string {
  const a = s?.kinds.find((k) => k.key === "전체");
  if (!a) return `${name} 성적표: 결과 없음`;
  const p = (x: number, n: number) => (n ? `${((x / n) * 100).toFixed(1)}%` : "-");
  return `${name} 성적표: 결과 ${a.n.toLocaleString()}건 중 예측 ${a.pred.toLocaleString()}건, 금액 ±3% ${p(a.amount.in[1], a.amount.n)}·±10% ${p(a.amount.in[3], a.amount.n)} (오차 가운데 ${a.amount.med}%)`
    + (a.rate ? `, 투찰률 1%p 안 ${p(a.rate.in[1], a.rate.n)}` : "")
    + (a.band ? `, 범위 안 ${p(a.band.in, a.band.n)}` : "")
    + (a.naive ? `, 직전 금액 그대로 ±3% ${p(a.naive.in3, a.naive.n)}·±10% ${p(a.naive.in10, a.naive.n)}` : "")
    + (a.same ? `, 직전과 규모 비슷한 ${a.same.n}건 ±3% ${p(a.same.in3, a.same.n)}` : "")
    + (a.likely ? `, 1순위 업체가 참가 예상 기업에 ${p(a.likely.in, a.likely.n)}${a.likely.prev !== undefined ? ` (같은 사업 잇기 전 ${p(a.likely.prev, a.likely.n)})` : ""}` : "")
    + ` | ${s!.kinds.filter((k) => k.key !== "전체").map((k) => `${k.key} ${k.amount.n}건 ±3% ${p(k.amount.in[1], k.amount.n)}`).join(", ")}`;
}
