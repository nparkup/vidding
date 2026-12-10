/**
 * 발주처 분석의 업종·기간 선택용 자료: 수요기관 한 곳의 낙찰을 줄마다 몇 개 숫자로 줄여 /agency-cut/{agencyId}.json 으로 낸다.
 * 배포 때 정적 빌드 뒤 scripts/awards/agencyCuts.ts 가 R2 수요기관 색인(idx/agency)에서 만들고,
 * 화면(src/components/analysis/AgencyExplorer.tsx)이 고른 업종·기간으로 다시 센다.
 * 이 파일은 Node 전용 모듈을 쓰지 않는다.
 */
import { quantile, type AgencyRow, type MethodCode } from "./analysis";
import { extraStats, recentFrom, type AgencyGroupStat, type AgencySummary } from "./agency";
import type { AssessData, AssessSample } from "./assess";
import type { FirmStat } from "./industry";

const BIZ = ["공사", "용역", "물품", "외자"] as const;
const METHODS: MethodCode[] = ["Q", "N", "L", "S", "O"];

/**
 * 한 줄: [낙찰일 YYYYMMDD, 업종 순번(-1 모름), 업무 순번, 계약방법 순번, 낙찰금액(원), 낙찰률×1000, 참가업체 수, 낙찰업체 순번(-1 없음), 낙찰하한율×1000,
 *  (v2부터) 사정율×1000(0 없음), 낙찰자 투찰 비율×1000, 1위 투찰 비율×1000 (사정율 분포용), 낙찰자 소재지 순번(-1), 적격심사 기준 순번(-1), 추첨 번호 비트(1번=1), 개찰 비고 [전체, 하한 미달, 부적격, 그 밖]]
 */
export type CutRow = [number, number, number, number, number, number, number, number, number, ...number[]];
export interface AgencyCutFile { v: 1 | 2; firms: string[]; rows: CutRow[]; /** v2: 소재지·적격심사 기준 이름 표 */ regions?: string[]; basis?: string[] }

const r3i = (n: number) => Math.round(n * 1000);
/** 사정율 표본 값 (src/lib/awards/assess.ts assessSamples 와 같은 계산) */
function assessCols(r: AgencyRow): [number, number, number] {
  const [, , , , amount, , , method, , base, plnprc, lwlt, , , top] = r;
  if (!(base > 0 && plnprc > 0) || method === "N") return [0, 0, 0];
  const ratio = (plnprc / base) * 100;
  if (!(ratio > 90 && ratio < 110)) return [0, 0, 0];
  const bid = (amt: number | undefined) => {
    if (!(lwlt > 0 && amt && amt > 0)) return 0;
    const v = (amt / (base * (lwlt / 100))) * 100;
    return v > 90 && v < 110 ? r3i(v) : 0;
  };
  return [r3i(ratio), bid(amount), bid(top?.[0]?.[2])];
}

/** 수요기관 색인 줄 → 화면용 줄 (같은 공고번호는 최근 것만) */
export function agencyCut(rows: AgencyRow[]): AgencyCutFile {
  const seen = new Set<string>();
  const firms: string[] = [];
  const fi = new Map<string, number>();
  const out: CutRow[] = [];
  const regions: string[] = [], ri = new Map<string, number>();
  const basis: string[] = [], bi = new Map<string, number>();
  const idx = (v: string | undefined, list: string[], m: Map<string, number>) => { if (!v) return -1; let i = m.get(v); if (i === undefined) { i = list.length; list.push(v); m.set(v, i); } return i; };
  for (const r of [...rows].sort((a, b) => b[2].localeCompare(a[2]))) {
    if (seen.has(r[0])) continue;
    seen.add(r[0]);
    let w = -1;
    if (r[12]) { w = fi.get(r[12]) ?? -1; if (w < 0) { w = firms.length; firms.push(r[12]); fi.set(r[12], w); } }
    const nt = r[19] || [0, 0, 0, 0];
    const drawn = (r[18] ?? []).reduce((m, x) => (x >= 1 && x <= 15 ? m | (1 << (x - 1)) : m), 0);
    out.push([Number(r[2].replace(/-/g, "")), r[15] ?? -1, Math.max(0, BIZ.indexOf(r[3] as (typeof BIZ)[number])), Math.max(0, METHODS.indexOf(r[7])), Math.round(r[4]), Math.round(r[5] * 1000), r[6], w, Math.round(r[11] * 1000),
      ...assessCols(r), idx(r[16], regions, ri), idx(r[17], basis, bi), drawn, nt[0], nt[1], nt[2], nt[3]]);
  }
  return { v: 2, firms, rows: out, regions, basis };
}

export interface CutStats {
  n: number;
  amount: number;
  firms: number;
  /** 참가 1곳 낙찰 비율 0~1 */
  single: number;
  winners: FirmStat[];
  groups: AgencyGroupStat[];
  /** 연도별 [연도, 건수, 낙찰금액, 평균 참가업체] (업종만 거른 값, 기간과 무관) */
  years: [number, number, number, number][];
  /** v2 자료일 때 기간·업종으로 다시 센 소재지·적격심사 기준·추첨 번호·개찰 비고 */
  extra?: Pick<AgencySummary, "regions" | "basis" | "drawn" | "notes">;
  /** v2 자료일 때 기간·업종 안 사정율 표본 */
  assess?: AssessData;
}

const ymd = (d: number) => `${String(d).slice(0, 4)}-${String(d).slice(4, 6)}-${String(d).slice(6, 8)}`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** 직접 고른 기간 "YYYY-MM-DD~YYYY-MM-DD" (시작일·종료일 모두 포함) */
export const RANGE_RE = /^(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})$/;
export const rangeKey = (from: string, to: string) => `${from}~${to}`;

/** 기간 값 → [시작일, 종료일] (YYYY-MM-DD). first: 자료의 가장 이른 낙찰일 */
export function periodRange(period: string, today: string, first = "2016-01-01"): [string, string] {
  const m = RANGE_RE.exec(period);
  if (m) return [m[1], m[2]];
  if (/^\d+y$/.test(period)) return [recentFrom(today), today];
  if (period === "all") return [first, today];
  return [`${period}-01-01`, `${period}-12-31` < today ? `${period}-12-31` : today];
}

/** 자료의 가장 이른 낙찰일 (YYYY-MM-DD) */
export function cutFirst(f: AgencyCutFile): string {
  let d = Infinity;
  for (const r of f.rows) if (r[0] < d) d = r[0];
  return d === Infinity ? "2016-01-01" : ymd(d);
}

/** cat: 업종 순번(-1이면 전체), period: 최근 기간("3y") | "all" | 연도 | "YYYY-MM-DD~YYYY-MM-DD". 기간은 낙찰일(최종낙찰일) 기준 */
export function cutStats(f: AgencyCutFile, cat: number, period: string, today: string): CutStats {
  const from4 = Number(recentFrom(today).replace(/-/g, ""));
  const byCat = f.rows.filter((r) => cat < 0 || r[1] === cat);
  const rm = RANGE_RE.exec(period);
  const ra = rm ? Number(rm[1].replace(/-/g, "")) : 0, rb = rm ? Number(rm[2].replace(/-/g, "")) : 0;
  const inPeriod = (d: number) => (rm ? d >= ra && d <= rb : /^\d+y$/.test(period) ? d >= from4 : period === "all" ? true : Math.floor(d / 10000) === Number(period));
  const xs = byCat.filter((r) => inPeriod(r[0]));

  const ys = new Map<number, [number, number, number, number]>();
  for (const r of byCat) {
    const y = Math.floor(r[0] / 10000);
    const v = ys.get(y) ?? [0, 0, 0, 0];
    v[0]++; v[1] += r[4] > 100 ? r[4] : 0;
    if (r[6] > 0) { v[2] += r[6]; v[3]++; }
    ys.set(y, v);
  }
  const years = [...ys.entries()].sort((a, b) => a[0] - b[0]).map(([y, v]) => [y, v[0], Math.round(v[1]), v[3] ? Math.round((v[2] / v[3]) * 10) / 10 : 0] as [number, number, number, number]);

  const win = new Map<number, [number, number, number]>();
  let amount = 0, withB = 0, single = 0;
  const g = new Map<string, CutRow[]>();
  for (const r of xs) {
    const amt = r[4] > 100 ? r[4] : 0;
    amount += amt;
    if (r[6] > 0) { withB++; if (r[6] === 1) single++; }
    if (r[7] >= 0) { const v = win.get(r[7]) ?? [0, 0, 0]; v[0]++; v[1] += amt; if (r[0] > v[2]) v[2] = r[0]; win.set(r[7], v); }
    const k = `${r[2]}|${r[3]}`;
    (g.get(k) ?? g.set(k, []).get(k)!).push(r);
  }
  const sorted = (v: number[]) => v.sort((a, b) => a - b);
  const groups: AgencyGroupStat[] = [...g.entries()].map(([k, rs]) => {
    const [bi, mi] = k.split("|").map(Number);
    const biz = BIZ[bi], method = METHODS[mi];
    const rates = sorted(rs.map((r) => r[5] / 1000).filter((v) => v > 0 && v <= 110));
    const gaps = sorted(rs.filter((r) => r[5] > 0 && r[8] > 0).map((r) => (r[5] - r[8]) / 1000));
    const bids = sorted(rs.map((r) => r[6]).filter((v) => v > 0));
    return {
      biz, method, label: `${biz} ${method}`, n: rs.length,
      rate: rates.length >= 3 ? [r3(quantile(rates, 0.25)), r3(quantile(rates, 0.5)), r3(quantile(rates, 0.75))] as [number, number, number] : undefined,
      gap: gaps.length >= 3 ? r3(quantile(gaps, 0.5)) : undefined,
      bidders: bids.length ? Math.round(quantile(bids, 0.5)) : 0,
      amount: Math.round(rs.reduce((a, r) => a + (r[4] > 100 ? r[4] : 0), 0)),
    };
  }).sort((a, b) => b.n - a.n);
  // 화면이 더 보기·검색을 하도록 낙찰받은 업체 전부 (건수 순)
  const winners = [...win.entries()].map(([i, [c, a, d]]) => [f.firms[i], c, Math.round(a), ymd(d)] as FirmStat).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  let extra: CutStats["extra"], assess: CutStats["assess"];
  if (f.v === 2) {
    // extraStats 가 읽는 칸(16 소재지, 17 기준, 18 추첨, 19 비고)만 채운 줄로 다시 센다
    const fake = xs.map((r) => {
      const a: unknown[] = [];
      a[16] = r[12] >= 0 ? f.regions?.[r[12]] ?? "" : "";
      a[17] = r[13] >= 0 ? f.basis?.[r[13]] ?? "" : "";
      a[18] = r[14] ? Array.from({ length: 15 }, (_, i) => i + 1).filter((i) => r[14] & (1 << (i - 1))) : [];
      a[19] = r[15] ? [r[15], r[16], r[17], r[18]] : 0;
      return a as unknown as AgencyRow;
    });
    extra = extraStats(fake);
    const samples: AssessSample[] = xs.filter((r) => r[9] > 0).sort((a, b) => b[0] - a[0]).map((r) => [ymd(r[0]), r[9] / 1000, r[10] / 1000, r[11] / 1000]);
    assess = samples.length ? { scope: "agency", samples } : undefined;
  }
  return { n: xs.length, amount: Math.round(amount), firms: win.size, single: withB ? single / withB : 0, winners, groups, years, extra, assess };
}

/** 이 기관 낙찰에 있는 업종 순번과 건수 (많은 순) */
export function cutCats(f: AgencyCutFile): [number, number][] {
  const c = new Map<number, number>();
  for (const r of f.rows) if (r[1] >= 0) c.set(r[1], (c.get(r[1]) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}
