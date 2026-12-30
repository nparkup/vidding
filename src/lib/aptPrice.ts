/**
 * 아파트(공동주택) 입찰가격 예측. 브라우저와 빌드에서 함께 쓴다 (서버 전용 모듈을 쓰지 않는다).
 *
 * K-apt 입찰결과에는 예정가격·기초금액이 없어 나라장터처럼 투찰률로 예측할 수 없다.
 * 대신 같은 단지·같은 분야의 직전 계약(낙찰 또는 수의계약)과 그다음 낙찰을 짝지어,
 * 금액이 얼마나 달라졌는지(다음 낙찰 ÷ 직전 계약)를 분야·낙찰방법별로 모은다.
 * 낙찰은 계약기간이 빈 건이 대부분(2024~2026 약 9.2만 건 중 735건만 기간 있음)이라 총액끼리 비교한다.
 *
 * 2026-11-20 실측: 청소·경비 짝의 약 65%는 직전과 규모가 비슷하고(±25~33%), 약 25%는 거의 두 배
 * (1년 → 2년 계약 등), 나머지는 절반·범위 변경이다. 규모가 다른 짝까지 섞으면 가운데값·구간이 흐려지므로
 * "계약 규모(기간·범위)가 직전과 같을 때"의 비율을 따로 만들고, 규모가 바뀐 비율은 함께 알린다.
 * 빌드 때 지난해까지의 짝으로 비율을 만들고 올해 낙찰에 맞춰 본 적중률을 함께 낸다.
 */
import { aptNoticeMonths, isSideDeal, type AptPrior } from "./apt";

/** 규모가 직전과 같다고 보는 비율 범위 */
export const SAME_SCALE: [number, number] = [0.75, 1.33];

export interface AptPriceStat {
  /** 규모가 같은 짝 수 */
  n: number;
  /** 다음 낙찰 ÷ 직전 계약 가운데값 (규모가 같은 짝) */
  median: number;
  /**
   * 예상에 쓰는 기준 비율. 지난 짝에서 실제 낙찰이 ±3%·±10% 안에 가장 많이 든 값이다.
   * 직전 금액 그대로(1)가 가장 잘 맞는 분야는 1이 된다. 예전 자료에는 없을 수 있다.
   */
  center?: number;
  /**
   * 업종마다 고른 방식 (예전 자료에는 없다): 가장 많이 맞던 변화율(최빈)·변화율 가운데값·최빈과 1의 가운데(반)·
   * 직전 금액 그대로·최저임금 인상률(직전 계약 해 → 이번 계약 해 최저임금 비율 × mw)
   */
  method?: "최빈" | "가운데값" | "반" | "직전 그대로" | "최저임금";
  /** method 가 최저임금일 때 곱하는 업종 보정 (과거 짝의 실제 비율 ÷ 최저임금 비율 가운데값) */
  mw?: number;
  /** 10%·90% 지점 (예상 구간) */
  low: number;
  high: number;
  /** 전체 짝 수와 그중 규모가 같은 짝·약 두 배·약 절반 비율 */
  all: number;
  same: number;
  double: number;
  half: number;
}

export interface AptPriceCheck {
  /** 맞춰 본 낙찰 건수 (규모가 같은 짝) */
  n: number;
  /** 실제 낙찰금액이 예상 구간 안에 든 비율 */
  inRange: number;
  /** 예상 금액과 5% 안 / 10% 안 */
  within5: number;
  /** 예상 금액과 3% 안 (나라장터 성적표와 같은 기준), 직전 금액 그대로일 때 3% 안 */
  within3?: number;
  naive3?: number;
  within10: number;
  /** 비교용: 직전 계약금액 그대로라고 봤을 때 5% 안 / 10% 안 */
  naive5: number;
  naive10: number;
  /** 오차율 가운데값 (0.02 = 2%) */
  medianError: number;
}

export interface AptPriceModel {
  /** 비율을 만든 짝 수 (전체) */
  pairs: number;
  all: AptPriceStat;
  byCat: Record<string, AptPriceStat>;
  /** `${분야}|${낙찰방법}` */
  byCatAward: Record<string, AptPriceStat>;
  /**
   * 검증: cutoff 이전 짝으로 만든 비율로 cutoff 이후 낙찰(공고 때 알던 계약기간으로 맞춘 규모가 같은 짝)을 맞춰 본 결과.
   * every = 규모를 가리지 않은 모든 짝, changed = 계약기간이 바뀐 걸 공고 때 알 수 있던 짝, periods = 계약기간을 안 비율
   */
  check: {
    cutoff: string; all: AptPriceCheck; byCat: Record<string, AptPriceCheck>;
    every?: AptPriceCheck; changed?: AptPriceCheck;
    periods?: { pairs: number; priorKnown: number; nowKnown: number; changed: number };
  };
}

/** 계약기간 개월 수 (2026-01-01 ~ 2026-12-31 → 12). 이상하면 undefined */
export function contractMonths(start?: string, end?: string): number | undefined {
  if (!start || !end) return undefined;
  const a = Date.parse(`${start}T00:00:00Z`), b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return undefined;
  const m = Math.round((b - a + 86_400_000) / (30.437 * 86_400_000));
  return m >= 1 && m <= 60 ? m : undefined;
}

/** 표본이 이만큼은 있어야 그 묶음 비율을 쓴다 */
export const MIN_PAIRS = 40;

export interface AptPriceForecast {
  /** 예상 낙찰금액 */
  mid: number;
  low: number;
  high: number;
  /** 직전 계약 대비 규모 배율 (1 = 같음, 2 = 1년 → 2년 등) */
  scale: number;
  /** 적용한 변화율 (예상 = 직전 × scale × rate). 최저임금 방식이면 공고마다 다르다 */
  rate: number;
  /** 예상 구간 변화율 (10%·90%, 최저임금 방식은 그해 인상률만큼 옮긴 값) */
  band: [number, number];
  stat: AptPriceStat;
  /** 어느 묶음 비율을 썼는지 (예: "청소·적격심사", "청소", "전체 분야") */
  basis: string;
  check?: AptPriceCheck;
  checkBasis: string;
}

function pick(model: AptPriceModel, category: string, award?: string): [AptPriceStat, string] {
  const ca = award ? model.byCatAward[`${category}|${award}`] : undefined;
  const c = model.byCat[category];
  return ca && ca.n >= MIN_PAIRS ? [ca, `${category}·${award}`] : c && c.n >= MIN_PAIRS ? [c, category] : [model.all, "전체 분야"];
}

/**
 * 직전 계약금액으로 예상 낙찰금액을 낸다. scale 은 직전 대비 이번 계약 규모 배율이다
 * (기본 1 = 기간·범위가 직전과 같음. 1년 → 2년이면 2).
 */
export function forecastAptPrice(model: AptPriceModel, category: string, award: string | undefined, prior: Pick<AptPrior, "amount" | "closedAt">, scale = 1, closeAt?: string): AptPriceForecast | undefined {
  if (!(prior.amount > 0) || !(scale > 0)) return undefined;
  const [stat, basis] = pick(model, category, award);
  const total = prior.amount * scale;
  const cc = model.check.byCat[category];
  const rate = rateOf(stat, prior.closedAt, closeAt);
  const sh = bandShift(stat, rate);
  return {
    mid: total * rate,
    rate,
    band: [r4(stat.low * sh), r4(stat.high * sh)],
    low: total * stat.low * sh,
    high: total * stat.high * sh,
    scale,
    stat,
    basis,
    check: cc && cc.n >= 20 ? cc : model.check.all,
    checkBasis: cc && cc.n >= 20 ? category : "전체 분야",
  };
}

/* ---------- 계약기간 ---------- */

/**
 * 공고명에 적힌 계약기간(개월): "2년 계약", "(24개월)", "계약기간 2026.01.01~2027.12.31".
 * 연도 범위("2025~2026년도")는 1년인지 2년인지 알 수 없어 쓰지 않는다.
 */
export function aptTitleMonths(t?: string): number | undefined {
  if (!t) return undefined;
  const n = aptNoticeMonths(t);
  if (n) return n;
  const mo = t.match(/(?<![\d.])(\d{1,2})\s*개월/);
  if (mo && +mo[1] >= 1 && +mo[1] <= 60) return +mo[1];
  const y = t.match(/(?<![\d.])([1-5])\s*년(?!\s*\d|\s*도|\s*차|\s*이상|\s*이내)/);
  if (y) return +y[1] * 12;
  return undefined;
}

/** 표준 계약기간: 간격이 이 값 가까이면 이 값으로 본다 (입찰 마감일은 계약 시작보다 몇 주씩 들쭉날쭉하다) */
const TERMS: [number, number][] = [[12, 2.5], [24, 3], [36, 3.5], [6, 1.2], [18, 2]];

/**
 * 같은 단지·같은 업종의 앞 계약 입찰(또는 계약일)에서 다음 입찰까지의 간격으로 본 앞 계약의 기간(개월).
 * 계약이 끝날 때마다 새로 뽑으므로 간격이 곧 계약기간이다. 4개월 미만·40개월 넘게 벌어지면 알 수 없음.
 */
export function gapMonths(from?: string, to?: string): number | undefined {
  if (!from || !to) return undefined;
  const g = (Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / (30.437 * 86_400_000);
  if (!Number.isFinite(g) || g < 4 || g > 40) return undefined;
  for (const [m, tol] of TERMS) if (Math.abs(g - m) <= tol) return m;
  return Math.round(g);
}

/** 계약 한 건의 기간(개월): 공지의 계약 시작·끝 → 공고명 순 */
export function ownMonths(p: Pick<AptPrior, "start" | "end" | "title">): number | undefined {
  return contractMonths(p.start, p.end) ?? aptTitleMonths(p.title);
}

/** 기간을 어디서 알았는지 */
export type MonthsFrom = "계약기간" | "공고명" | "공고 내용" | "공고문 첨부" | "입찰 간격" | "직접 입력" | "직전과 같다고 봄";

/**
 * 직전 계약과 이번 공고의 계약기간. 직전은 공지의 기간 → 공고명 → 직전 입찰에서 이번 입찰까지 간격(12·24·36개월에 딱 맞을 때),
 * 이번은 공고 내용·공고명 → 모르면 직전과 같다고 본다.
 */
export function aptPeriods(prior: Pick<AptPrior, "start" | "end" | "title" | "closedAt"> | undefined, bid: { title: string; content?: string; closeAt: string }): {
  prior?: number; priorFrom?: MonthsFrom; now?: number; nowFrom?: MonthsFrom;
} {
  let p: number | undefined, pf: MonthsFrom | undefined;
  if (prior) {
    const c = contractMonths(prior.start, prior.end);
    const t = c ? undefined : aptTitleMonths(prior.title);
    // 간격은 12·24·36개월에 딱 맞을 때만 쓴다 (되짚어 보기에서 들쭉날쭉한 간격은 오히려 덜 맞았다)
    const g = c || t ? undefined : strictGap(prior.closedAt, bid.closeAt);
    p = c ?? t ?? g;
    pf = c ? "계약기간" : t ? "공고명" : g ? "입찰 간격" : undefined;
  }
  const nc = aptNoticeMonths(bid.content);
  const nt = nc ? undefined : aptTitleMonths(bid.title);
  const n = nc ?? nt;
  return { prior: p, priorFrom: pf, now: n ?? p, nowFrom: n ? (nc ? "공고 내용" : "공고명") : p ? "직전과 같다고 봄" : undefined };
}

/* ---------- 빌드: 짝 만들기·비율·검증 ---------- */

export interface AptPriceRecord {
  no: string;
  /** `${단지코드}|${분야}` */
  key: string;
  /** 낙찰방법 (적격심사·최저낙찰 등, 낙찰 건만) */
  award?: string;
  /** 단지명·지역 (낙찰 건만, 비슷한 낙찰 찾기에 쓴다) */
  apt?: string;
  area?: string;
  prior: AptPrior;
}

/**
 * (직전 계약 → 다음 낙찰) 짝 하나.
 * raw = 다음 낙찰 ÷ 직전 계약 (총액끼리).
 * ma = 직전 계약기간 (공지 기간·공고명·두 입찰 간격), mbKnown = 다음 낙찰 공고 때 알 수 있던 기간 (공지 기간·공고명),
 * mbFit = 비율을 만들 때 쓰는 다음 계약기간 (mbKnown, 없으면 그다음 입찰까지 간격).
 * r = 기간을 맞춘 비율 (월 금액끼리), 기간을 모르면 raw.
 */
export interface AptPair { key: string; cat: string; award?: string; at: string; prevAt?: string; raw: number; ma?: number; mbKnown?: number; mbFit?: number; r: number }

const quant = (sorted: number[], q: number) => {
  if (!sorted.length) return 1;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};
const sameScale = (r: number) => r >= SAME_SCALE[0] && r <= SAME_SCALE[1];
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** 정렬된 배열에서 lo 이상 hi 이하 개수 */
function countIn(s: number[], lo: number, hi: number): number {
  const lb = (x: number, strict: boolean) => {
    let a = 0, b = s.length;
    while (a < b) { const m = (a + b) >> 1; if (strict ? s[m] <= x : s[m] < x) a = m + 1; else b = m; }
    return a;
  };
  return lb(hi, true) - lb(lo, false);
}

/**
 * 예상 낙찰금액 = 직전 × c 일 때 실제가 ±3%·±10% 안에 드는 짝이 가장 많은 c.
 * |c ÷ r − 1| ≤ e ⇔ r ∈ [c ÷ (1 + e), c ÷ (1 − e)]. 후보는 짝 비율들과 1(직전 금액 그대로).
 */
function bestCenter(s: number[]): number {
  if (!s.length) return 1;
  const score = (c: number) => countIn(s, c / 1.03, c / 0.97) + countIn(s, c / 1.1, c / 0.9);
  let best = 1, bestScore = score(1);
  for (let i = 0; i < s.length; i++) {
    if (i && s[i] === s[i - 1]) continue;
    const v = score(s[i]);
    if (v > bestScore) { best = s[i]; bestScore = v; }
  }
  return best;
}

export const centerOf = (st: AptPriceStat) => st.center ?? st.median;

/**
 * 최저임금(시급, 원). 청소·경비처럼 인건비가 대부분인 계약은 다음 낙찰금액이 최저임금 인상률을 따라간다.
 * 해마다 7~8월에 다음 해 금액이 정해지면 한 줄 더한다 (2027년 10,700원: 2026-07 최저임금위원회 의결).
 */
export const MIN_WAGE: Record<number, number> = { 2016: 6030, 2017: 6470, 2018: 7530, 2019: 8350, 2020: 8590, 2021: 8720, 2022: 9160, 2023: 9620, 2024: 9860, 2025: 10030, 2026: 10320, 2027: 10700 };
const MW_LAG = 60 * 86_400_000;
/** 최저임금 인상률을 따르는 업종 */
const LABOR = new Set(["청소", "경비"]);
const mwOf = (d: string) => {
  const y = new Date(Date.parse(d.slice(0, 10)) + MW_LAG).getUTCFullYear();
  const ys = Object.keys(MIN_WAGE).map(Number);
  return MIN_WAGE[Math.min(Math.max(y, Math.min(...ys)), Math.max(...ys))];
};
/** 직전 입찰 → 이번 입찰 사이 최저임금 비율 (입찰 두 달 뒤 계약이 시작된다고 보고 그 해 최저임금을 쓴다) */
export function minWageRatio(from?: string, to?: string): number {
  if (!from || !to) return 1;
  const a = mwOf(from), b = mwOf(to);
  return a && b ? b / a : 1;
}
/** 최저임금 방식은 구간(10~90%)도 그해 인상률만큼 옮긴다 */
export const bandShift = (st: AptPriceStat, rate: number) => (st.method === "최저임금" && st.median > 0 ? rate / st.median : 1);
/** 묶음 방식대로 이번 공고에 적용할 변화율 */
export function rateOf(st: AptPriceStat, from?: string, to?: string): number {
  if (st.method === "최저임금") return r4(minWageRatio(from, to ?? new Date().toISOString()) * (st.mw ?? 1));
  return centerOf(st);
}

function stat(ratios: number[]): AptPriceStat {
  const s = ratios.filter(sameScale).sort((a, b) => a - b);
  const n = ratios.length || 1;
  const center = r4(bestCenter(s));
  return {
    n: s.length, median: r4(quant(s, 0.5)), center, method: center === 1 ? "직전 그대로" : "최빈", low: r4(quant(s, 0.1)), high: r4(quant(s, 0.9)),
    all: ratios.length,
    same: r3(s.length / n),
    double: r3(ratios.filter((r) => r >= 1.7 && r <= 2.4).length / n),
    half: r3(ratios.filter((r) => r >= 0.4 && r <= 0.6).length / n),
  };
}

const DAY = 86_400_000;
const apart = (a: AptPriceRecord, b: AptPriceRecord) => Date.parse(b.prior.closedAt!) - Date.parse(a.prior.closedAt!) >= 120 * DAY;

/** 공고명 비교용: 연도·숫자·흔한 낱말·괄호·공백을 뺀다 ("OO아파트 2025년 청소용역 입찰공고" → "OO아파트청소용역") */
export function aptTitleKey(t: string): string {
  return t.replace(/\d+\s*(?:년\s*도?|개월|차|월|일)?/g, "")
    .replace(/재\s*공\s*고|수정|정정|입찰|공고|선정|업체|사업자|모집|안내|계약|위탁|용역|[\s()[\]·,.\-_'"~∼]/g, "");
}
function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}
/** 두 공고명이 얼마나 비슷한지 (0~1, 바이그램 다이스 계수, 한쪽이 다른 쪽을 품으면 1) */
/** 업무 이름 맞추기 (미화=청소 등): 직전 계약 고를 때 공고명이 겹치는지 볼 때 쓴다 */
export const aptSameJob = (t: string) => t.replace(/미화/g, "청소").replace(/보안/g, "경비").replace(/방역/g, "소독").replace(/엘리베이터/g, "승강기");

/**
 * 같은 단지·업종 계약 목록(최근 것 먼저)에서 이 공고의 직전 계약을 고른다 (사이트 attachPriors 와 성적표가 같이 쓴다):
 * 공고명이 비슷한(0.3 이상) 가장 최근 계약 → 없으면 공고명이 한 낱말이라도 겹치거나 '변경' 계약 → 없으면 고르지 않는다
 * (주택관리 공고에 '외부회계감사' 같은 다른 일 계약을 직전으로 쓰지 않게, 2026-12-19)
 */
export function pickAptPrior<T extends { prior: { title: string } }>(newestFirst: T[], title: string): T | undefined {
  return newestFirst.find((x) => aptTitleSim(x.prior.title, title) >= 0.3)
    ?? newestFirst.find((x) => aptTitleSim(aptSameJob(x.prior.title), aptSameJob(title)) > 0 || /변경/.test(x.prior.title));
}

export function aptTitleSim(a: string, b: string): number {
  const x0 = aptTitleKey(a), y0 = aptTitleKey(b);
  if (!x0 || !y0) return 0.5;
  if (x0 === y0 || x0.includes(y0) || y0.includes(x0)) return 1;
  const x = bigrams(x0), y = bigrams(y0);
  let hit = 0, n = 0;
  for (const [g, c] of x) { hit += Math.min(c, y.get(g) ?? 0); n += c; }
  for (const c of y.values()) n += c;
  return n ? (2 * hit) / n : 0;
}

export interface AptPairOpts {
  /** 계약기간 맞추기: none = 안 맞춤(예전), own = 공지 기간·공고명으로 둘 다 알 때만, strict = 거기에 12·24·36개월에 딱 맞는 입찰 간격, gap = 모든 입찰 간격 */
  period?: "none" | "own" | "strict" | "gap";
  /** 직전 계약을 공고명이 이만큼 비슷한 것 중 가장 최근으로 고른다 (0 = 가장 최근 계약, 기본 0.3: 되짚어 보기에서 위탁관리·소독이 조금 나아짐) */
  sim?: number;
  /** 비슷한 게 없으면 가장 최근 계약을 쓴다 (기본 켬) */
  fallback?: boolean;
}

/** 12·24·36개월에 가까운 입찰 간격만 계약기간으로 본다 (±1.5개월) */
export function strictGap(from?: string, to?: string): number | undefined {
  const g = gapMonths(from, to);
  if (!g || !from || !to) return undefined;
  const raw = (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / (30.437 * 86_400_000);
  return [12, 24, 36].includes(g) && Math.abs(raw - g) <= 1.5 ? g : undefined;
}

/** 같은 단지·분야에서 시간순으로 이어진 (직전 계약 → 다음 낙찰) 짝 */
export function aptPairs(records: AptPriceRecord[], opt: AptPairOpts = {}): AptPair[] {
  const { period = "own", sim = 0.3, fallback = true } = opt;
  const byKey = new Map<string, AptPriceRecord[]>();
  const seen = new Set<string>();
  for (const r of records) {
    const id = `${r.prior.via}|${r.no}`;
    if (seen.has(id) || !r.prior.closedAt || !(r.prior.amount > 0)) continue;
    seen.add(id);
    // 광고물·재활용품 수거 같은 잡수입 계약은 관리·용역 계약과 따로 본다
    const k = `${r.key}|${isSideDeal(r.prior.title) ? 1 : 0}`;
    const list = byKey.get(k) ?? [];
    list.push(r);
    byKey.set(k, list);
  }
  const out: AptPair[] = [];
  const gapOf = period === "gap" ? gapMonths : period === "strict" ? strictGap : () => undefined;
  const monthsOf = (p: AptPrior) => (period === "none" ? contractMonths(p.start, p.end) : ownMonths(p));
  for (const [k, list] of byKey) {
    const key = k.slice(0, k.lastIndexOf("|"));
    const cat = key.split("|")[1];
    list.sort((a, b) => (a.prior.closedAt ?? "").localeCompare(b.prior.closedAt ?? ""));
    for (let i = 1; i < list.length; i++) {
      const b = list[i];
      if (b.prior.via !== "낙찰") continue;
      // 재공고·분할 발주처럼 넉 달 안에 다시 나온 건은 같은 계약의 반복으로 보고 넘긴다
      const before = list.slice(0, i).filter((a) => apart(a, b));
      if (!before.length) continue;
      let a: AptPriceRecord | undefined = before[before.length - 1];
      if (sim > 0) {
        const hit = [...before].reverse().find((x) => aptTitleSim(x.prior.title, b.prior.title) >= sim);
        a = hit ?? (fallback ? a : undefined);
        if (!a) continue;
      }
      // 앞 계약이 바로 앞 입찰이 아니면 그 사이 간격은 기간으로 쓰지 않는다
      const adjacent = a === list[i - 1] || before[before.length - 1] === a;
      const raw = b.prior.amount / a.prior.amount;
      const ma = monthsOf(a.prior) ?? (adjacent ? gapOf(a.prior.closedAt, b.prior.closedAt) : undefined);
      const mbKnown = monthsOf(b.prior);
      const next = list.slice(i + 1).find((c) => apart(b, c));
      const mbFit = mbKnown ?? (next ? gapOf(b.prior.closedAt, next.prior.closedAt) : undefined);
      out.push({ key, cat, award: b.award, at: b.prior.closedAt!, prevAt: a.prior.closedAt, raw, ma, mbKnown, mbFit, r: ma && mbFit ? raw * (ma / mbFit) : raw });
    }
  }
  return out;
}

/** 다음 낙찰 공고 때 알 수 있는 기간 배율 (이번 ÷ 직전, 이번 기간을 모르면 1) */
export const knownScale = (p: AptPair) => (p.ma && p.mbKnown ? p.mbKnown / p.ma : 1);

export function aptFit(pairs: AptPair[]): Omit<AptPriceModel, "check"> {
  const group = (f: (p: AptPair) => string | undefined) => {
    const m = new Map<string, number[]>();
    for (const p of pairs) { const k = f(p); if (!k) continue; const l = m.get(k) ?? []; l.push(p.r); m.set(k, l); }
    return Object.fromEntries([...m].map(([k, v]) => [k, stat(v)]));
  };
  return { pairs: pairs.length, all: stat(pairs.map((p) => p.r)), byCat: group((p) => p.cat), byCatAward: group((p) => (p.award ? `${p.cat}|${p.award}` : undefined)) };
}

const NO_CHECK = { cutoff: "", all: {} as AptPriceCheck, byCat: {} };

/** 짝 하나의 예측 오차 (예상 = 직전 × 기간 배율 × 기준 비율) */
export function errOf(model: Omit<AptPriceModel, "check">, t: AptPair) {
  const [st] = pick({ ...model, check: NO_CHECK }, t.cat, t.award);
  const k = knownScale(t);
  return { st, k, err: Math.abs((k * rateOf(st, t.prevAt, t.at)) / t.raw - 1), naive: Math.abs(1 / t.raw - 1) };
}

function checkOf(model: Omit<AptPriceModel, "check">, tests: AptPair[]): AptPriceCheck {
  let inRange = 0, w3 = 0, w5 = 0, w10 = 0, n3 = 0, n5 = 0, n10 = 0;
  const errs: number[] = [];
  for (const t of tests) {
    const { st, k, err, naive } = errOf(model, t);
    errs.push(err);
    const sh = bandShift(st, rateOf(st, t.prevAt, t.at));
    if (t.raw >= k * st.low * sh && t.raw <= k * st.high * sh) inRange++;
    if (err <= 0.03) w3++;
    if (naive <= 0.03) n3++;
    if (err <= 0.05) w5++;
    if (err <= 0.1) w10++;
    if (naive <= 0.05) n5++;
    if (naive <= 0.1) n10++;
  }
  const n = tests.length || 1;
  return { n: tests.length, inRange: r3(inRange / n), within3: r3(w3 / n), naive3: r3(n3 / n), within5: r3(w5 / n), within10: r3(w10 / n), naive5: r3(n5 / n), naive10: r3(n10 / n), medianError: r3(quant(errs.sort((a, b) => a - b), 0.5)) };
}

const hitScore = (c: number, ratios: number[]) => {
  let v = 0;
  for (const r of ratios) { const e = Math.abs(c / r - 1); if (e <= 0.03) v++; if (e <= 0.1) v++; }
  return v;
};

/**
 * 업종(묶음)마다 더 잘 맞는 방식을 고른다. 청소·경비는 최저임금 인상률. 마지막 1년(splitAt 이후) 짝을 남겨 두고 그 앞 짝으로 만든 값 중
 * ① 가장 많이 맞던 변화율(최빈) ② 변화율 가운데값 ③ 직전 금액 그대로(1) 가운데 남겨 둔 짝을 가장 많이 맞힌 방식을 쓴다.
 * (가장 많이 맞던 값이 해가 바뀌면 덜 맞는 업종이 있다: 정화조·소독·전기안전 등)
 */
function fitChecked(pairs: AptPair[], splitAt: string): Omit<AptPriceModel, "check"> {
  const model = aptFit(pairs);
  const pre = aptFit(pairs.filter((p) => p.at < splitAt));
  const hold = pairs.filter((p) => p.at >= splitAt);
  const target = (p: AptPair) => p.raw / knownScale(p);
  const choose = (cat: string, st: AptPriceStat, preSt: AptPriceStat | undefined, h: AptPair[], k0?: string) => {
    // 청소·경비는 용역비 대부분이 인건비라 다음 낙찰이 그해 최저임금 인상률을 따라간다 (2026년 낙찰로 되짚어 보니
    // 경비 5% 안 56% → 78%, 청소 75%). 해마다 인상률이 달라 지난 변화율보다 낫다
    if (LABOR.has(cat)) { st.method = "최저임금"; st.mw = 1; st.center = undefined; return; }
    // 맞춰 볼 짝이 모자라면 업종에서 고른 방식을 따르고, 업종도 없으면 직전 금액 그대로
    if (!preSt || h.length < 20) {
      const m = (k0 ? model.byCat[cat]?.method : undefined) ?? "직전 그대로";
      const own = st.center ?? st.median;
      st.method = m;
      st.center = m === "최빈" ? own : m === "가운데값" ? st.median : m === "반" ? r4((1 + own) / 2) : 1;
      return;
    }
    // [방식, 남겨 둔 짝에 쓸 값(앞 짝으로 만든 값), 최종 값(모든 짝으로 만든 값)]
    const cands: [NonNullable<AptPriceStat["method"]>, number, number][] = [
      ["직전 그대로", 1, 1],
      ["최빈", centerOf(preSt), st.center ?? st.median],
      ["가운데값", preSt.median, st.median],
      ["반", (1 + centerOf(preSt)) / 2, r4((1 + (st.center ?? st.median)) / 2)],
    ];
    // 남겨 둔 짝을 실제 낙찰금액 5% 안으로 가장 많이 맞힌 방식 (같으면 앞쪽: 직전 그대로가 먼저)
    // 다른 방식은 직전 그대로보다 5%p 넘게 더 맞힐 때만 쓴다 (작은 업종은 한 해 잘 맞던 값이 다음 해에 덜 맞았다: 소독·정화조·전기안전)
    const score = (c: number) => h.reduce((n, p) => n + (Math.abs(c / target(p) - 1) <= 0.05 ? 1 : 0), 0);
    const base = score(1);
    let best = cands[0], bestScore = base + 0.05 * h.length;
    for (const c of cands.slice(1)) {
      const v = score(c[1]);
      if (v > bestScore) { best = c; bestScore = v; }
    }
    st.method = best[0];
    st.center = best[2];
  };
  for (const [k, st] of Object.entries(model.byCat)) choose(k, st, pre.byCat[k], hold.filter((p) => p.cat === k));
  for (const [k, st] of Object.entries(model.byCatAward)) choose(k.split("|")[0], st, pre.byCatAward[k], hold.filter((p) => `${p.cat}|${p.award}` === k), k);
  choose("", model.all, pre.all, hold);
  return model;
}

/** cutoff 이전 짝만으로 만든 비율 (검증용) */
export function aptEarlyModel(pairs: AptPair[], cutoff: string) {
  return fitChecked(pairs.filter((p) => p.at < cutoff), yearBefore(cutoff));
}

const yearBefore = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;

/** 검증에 쓰는 짝: 공고 때 알 수 있던 기간으로 맞춘 비율이 직전과 비슷한 규모 (과업 범위가 바뀐 짝은 뺀다) */
const testable = (p: AptPair) => sameScale(p.raw / knownScale(p));

/**
 * 낙찰·수의계약 기록으로 비율을 만들고, cutoff(YYYY-MM-DD) 이후 낙찰로 맞춰 본다.
 * 검증은 cutoff 이전 짝만으로 만든 비율을 쓰고, 이번 계약기간은 그 공고 때 알 수 있던 값(공지 기간·공고명)만 쓴다.
 */
export function buildAptPriceModel(records: AptPriceRecord[], cutoff: string, opt?: AptPairOpts): AptPriceModel {
  const pairs = aptPairs(records, opt);
  const early = fitChecked(pairs.filter((p) => p.at < cutoff), yearBefore(cutoff));
  const after = pairs.filter((p) => p.at >= cutoff);
  const test = after.filter(testable);
  const cats = [...new Set(test.map((t) => t.cat))];
  // 계약기간이 바뀐 걸 공고 때 알 수 있던 짝 (1년 → 2년 등)
  const changed = after.filter((p) => knownScale(p) !== 1);
  const ch = changed.length ? checkOf(early, changed) : undefined;
  return {
    ...fitChecked(pairs, cutoff),
    check: {
      cutoff, all: checkOf(early, test), byCat: Object.fromEntries(cats.map((c) => [c, checkOf(early, test.filter((t) => t.cat === c))])),
      every: checkOf(early, after),
      changed: ch,
      periods: { pairs: after.length, priorKnown: r3(after.filter((p) => p.ma).length / (after.length || 1)), nowKnown: r3(after.filter((p) => p.mbKnown).length / (after.length || 1)), changed: changed.length },
    },
  };
}
