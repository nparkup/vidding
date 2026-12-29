/**
 * 발주처(수요기관) 분석: 같은 수요기관의 10년치 낙찰(idx/agency)로 연도별 발주 규모, 업무·계약방법별 낙찰률·참가업체 수,
 * 자주 낙찰받은 업체, 사정율 분포, 최근 낙찰을 만든다.
 * 빌드(scripts/awards/forBuild.ts)가 지금 공고의 수요기관마다 만들어 /agency-data/{id}.json 으로 낸다. 화면은 /agencies.
 * 이 파일은 Node 전용 모듈을 쓰지 않는다.
 */
import { METHOD_NAME, quantile, type AgencyRow, type MethodCode } from "./analysis";
import { assessSamples, type AssessData } from "./assess";
import type { FailStat } from "./fail";

/** 수요기관 이름 → 파일 id (8자리 16진수) */
export function agencyId(name: string): string {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 16777619); }
  let h2 = 5381;
  for (let i = 0; i < name.length; i++) h2 = (Math.imul(h2, 33) ^ name.charCodeAt(i)) >>> 0;
  return ((h >>> 0).toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 12);
}

export interface AgencyGroupStat {
  biz: string;
  method: MethodCode;
  label: string;
  n: number;
  /** 낙찰률 [25%, 50%, 75%] (있는 건만) */
  rate?: [number, number, number];
  /** 낙찰률 − 낙찰하한율 (%p) 가운데 값 */
  gap?: number;
  /** 참가업체 수 가운데 값 */
  bidders: number;
  /** 낙찰금액 합(원) */
  amount: number;
  /** 협상 낙찰자(1순위) 기술 평가점수 가운데 값 (평가점수를 받은 공고 3건 이상일 때) */
  tech?: number;
  /** 참가업체 중 낙찰하한선 미달 비율 0~1 (개찰 비고를 받은 공고 3건 이상일 때) */
  under?: number;
}

/** 개찰 순위 비고로 본 탈락 (최근 RECENT_YEARS년, 비고를 받은 공고만) */
export interface NoteStat {
  /** 비고를 받은 공고 수 */
  n: number;
  /** 그 공고들의 참가업체 합 */
  bidders: number;
  /** 낙찰하한선 미달 업체 수 */
  under: number;
  /** 적격·협상 평가 부적격 업체 수 */
  unfit: number;
  /** 그 밖 비정상(무효 등) 업체 수 */
  other: number;
}

export interface AgencySummary {
  v: 1;
  name: string;
  /** 지역(시·도). 이름에 시·도가 없으면 공고 원본으로 추정 (src/lib/regionGuess.ts) */
  rg?: string;
  builtAt: string;
  /** 낙찰일 범위 */
  from: string;
  to: string;
  n: number;
  /** 연도별 [연도, 건수, 낙찰금액 합(원), 참가업체 수 평균] (오래된 순) */
  years: [number, number, number, number][];
  /** 업무·계약방법별 (건수 많은 순, 최근 RECENT_YEARS년) */
  groups: AgencyGroupStat[];
  /** 최근 RECENT_YEARS년 자주 낙찰받은 업체 [업체명, 건수, 낙찰금액 합] (건수 상위·금액 상위 STORE_WINNERS곳씩 합친 것, 건수 순) */
  winners: [string, number, number][];
  /** 최근 RECENT_YEARS년 개찰 1~5위에 자주 든 업체 [업체명, 횟수] (낙찰 제외, 최대 RANKED_MAX곳) */
  ranked: [string, number][];
  /** 1곳 단독 낙찰(참가 1곳) 비율 0~1, 최근 RECENT_YEARS년 */
  single: number;
  /** 사정율 표본 (업무 무관) */
  assess?: AssessData;
  /** 최근 낙찰 20건 [공고번호, 공고명, 낙찰일, 업무, 계약방법, 낙찰금액, 낙찰률, 참가업체 수, 낙찰업체] */
  recent: [string, string, string, string, MethodCode, number, number, number, string][];
  // 아래는 2026-11-29부터 (낙찰정보 추가 항목). 예전 색인으로 만들면 없다
  /** 최근 RECENT_YEARS년 낙찰 업체 소재지: n = 소재지를 아는 낙찰 수, sido = [시·도, 건수], gu = [시·도 시·군·구, 건수] (많은 순, 최대 REGION_TOP곳) */
  regions?: { n: number; sido: [string, number][]; gu: [string, number][] };
  /** 최근 RECENT_YEARS년 적격심사 기준 [기준, 건수] (많은 순) */
  basis?: [string, number][];
  /** 최근 RECENT_YEARS년 복수예비가격 추첨 번호: n = 공고 수, counts[i] = (i+1)번이 뽑힌 횟수 */
  drawn?: { n: number; counts: number[] };
  /** 개찰 순위 비고로 본 탈락 */
  notes?: NoteStat;
  /** 유찰·재입찰 (개찰결과 목록, src/lib/awards/fail.ts). 발주처 분석은 빌드가, 업종별 분석은 수집이 붙인다 */
  fail?: FailStat;
}

/** 소재지 분포에 담는 곳 수 */
export const REGION_TOP = 12;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * '각 수요기관'처럼 여러 수요기관을 뭉뚱그린 표기인지 (조달청 단가계약·제3자단가 등에서 수요기관 칸에 들어간다).
 * 한 기관이 아니므로 발주기관 목록·검색·기관별 낙찰 업체·발주처 분석에서 뺀다.
 */
export function isVagueAgency(name: string | undefined | null): boolean {
  const t = (name ?? "").replace(/[\s·.,()（）]/g, "");
  if (!t) return true;
  return /^(각|전체|모든|해당|기타|다수|복수|각급)?(수요|발주|계약)?(기관|수요처|발주처)(들|별|등)?$/.test(t) || /각(수요|발주)?(기관|수요처)/.test(t);
}

/** 자주 낙찰받은 업체 목록 길이 (발주처·업종별 분석 공통). 건수 순·금액 순 각각 이만큼 보여 준다 */
export const TOP_WINNERS = 20;
/** 발주처 요약에 담는 자주 낙찰받은 업체: 건수 상위·금액 상위 이만큼씩 (화면은 TOP_WINNERS곳 뒤 더 보기·검색) */
export const STORE_WINNERS = 50;
/** 발주처 요약에 담는 개찰 1~5위에 자주 든 업체 수 */
export const RANKED_MAX = 30;

/** '최근 N년' 기간 (발주처·업종별 분석, 우리 회사 진단 공통) */
export const RECENT_YEARS = 3;
/** 최근 RECENT_YEARS년이 시작하는 날 (YYYY-MM-DD) */
export const recentFrom = (today: string) => `${Number(today.slice(0, 4)) - RECENT_YEARS}${today.slice(4)}`;

/**
 * 업체 집계 [이름, 건수, 금액, ...]에서 건수 상위 TOP_WINNERS곳과 금액 상위 TOP_WINNERS곳을 합쳐(겹치면 한 번) 건수 순으로 돌려준다.
 * 화면은 이 목록을 건수 순 또는 금액 순으로 다시 정렬해 TOP_WINNERS곳씩 보여 준다.
 */
export function topWinners<T extends [unknown, number, number, ...unknown[]]>(xs: T[], k = TOP_WINNERS): T[] {
  const byCount = [...xs].sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  const keep = new Set(byCount.slice(0, k));
  for (const x of [...xs].sort((a, b) => b[2] - a[2] || b[1] - a[1]).slice(0, k)) keep.add(x);
  return byCount.filter((x) => keep.has(x));
}

export function agencySummary(name: string, rows: AgencyRow[], today: string): AgencySummary | undefined {
  // 같은 공고번호(재입찰 등)는 최근 것만
  const seen = new Set<string>();
  const xs = [...rows].sort((a, b) => b[2].localeCompare(a[2])).filter((r) => (seen.has(r[0]) ? false : (seen.add(r[0]), true)));
  if (!xs.length) return undefined;
  const recent = xs.filter((r) => r[2] >= recentFrom(today));

  const byYear = new Map<number, { n: number; amt: number; bid: number; bn: number }>();
  for (const r of xs) {
    const y = Number(r[2].slice(0, 4));
    const v = byYear.get(y) ?? byYear.set(y, { n: 0, amt: 0, bid: 0, bn: 0 }).get(y)!;
    v.n++; v.amt += r[4] > 100 ? r[4] : 0;
    if (r[6] > 0) { v.bid += r[6]; v.bn++; }
  }
  const years = [...byYear.entries()].sort((a, b) => a[0] - b[0]).map(([y, v]) => [y, v.n, Math.round(v.amt), v.bn ? Math.round((v.bid / v.bn) * 10) / 10 : 0] as [number, number, number, number]);

  const g = new Map<string, AgencyRow[]>();
  for (const r of recent) { const k = `${r[3]}|${r[7]}`; (g.get(k) ?? g.set(k, []).get(k)!).push(r); }
  const sorted = (v: number[]) => v.sort((a, b) => a - b);
  const groups: AgencyGroupStat[] = [...g.entries()].map(([k, rs]) => {
    const [biz, method] = k.split("|") as [string, MethodCode];
    const rates = sorted(rs.map((r) => r[5]).filter((v) => v > 0 && v <= 110));
    const gaps = sorted(rs.filter((r) => r[5] > 0 && r[11] > 0).map((r) => r[5] - r[11]));
    const bids = sorted(rs.map((r) => r[6]).filter((v) => v > 0));
    const techs = sorted(rs.map((r) => (r[20] ? r[20][0] : 0)).filter((v) => v > 0));
    const nt = rs.map((r) => r[19]).filter((v): v is Exclude<typeof v, 0 | undefined> => !!v && v[0] > 0);
    const ntTotal = nt.reduce((a, v) => a + v[0], 0);
    return {
      biz, method, label: `${biz} ${METHOD_NAME[method]}`, n: rs.length,
      ...(techs.length >= 3 ? { tech: r3(quantile(techs, 0.5)) } : {}),
      ...(nt.length >= 3 && ntTotal ? { under: r3(nt.reduce((a, v) => a + v[1], 0) / ntTotal) } : {}),
      rate: rates.length >= 3 ? [r3(quantile(rates, 0.25)), r3(quantile(rates, 0.5)), r3(quantile(rates, 0.75))] as [number, number, number] : undefined,
      gap: gaps.length >= 3 ? r3(quantile(gaps, 0.5)) : undefined,
      bidders: bids.length ? Math.round(quantile(bids, 0.5)) : 0,
      amount: Math.round(rs.reduce((a, r) => a + (r[4] > 100 ? r[4] : 0), 0)),
    };
  }).sort((a, b) => b.n - a.n);

  const win = new Map<string, [number, number]>();
  const rk = new Map<string, number>();
  for (const r of recent) {
    if (r[12]) { const v = win.get(r[12]) ?? [0, 0]; v[0]++; v[1] += r[4] > 100 ? r[4] : 0; win.set(r[12], v); }
    for (const [nm] of r[14] ?? []) if (nm && nm !== r[12]) rk.set(nm, (rk.get(nm) ?? 0) + 1);
  }
  const winners = topWinners([...win.entries()].map(([n, [c, a]]) => [n, c, Math.round(a)] as [string, number, number]), STORE_WINNERS);
  const ranked = [...rk.entries()].sort((a, b) => b[1] - a[1]).slice(0, RANKED_MAX);
  const withBidders = recent.filter((r) => r[6] > 0);
  const extra = extraStats(recent);

  return {
    v: 1, name, builtAt: new Date().toISOString(), from: xs[xs.length - 1][2], to: xs[0][2], n: xs.length,
    years, groups, winners, ranked,
    single: withBidders.length ? Math.round((withBidders.filter((r) => r[6] === 1).length / withBidders.length) * 1000) / 1000 : 0,
    assess: assessSamples(xs, "", "", today, true),
    recent: xs.slice(0, 20).map((r) => [r[0], r[1], r[2], r[3], r[7], r[4], r[5], r[6], r[12]]),
    ...extra,
  };
}

/** 적격심사 기준 이름을 짧게 (예: "조달청 적격심사 세부기준" → 그대로 두되 공백만 정리) */
const basisName = (s: string) => s.replace(/\s+/g, " ").trim();

/** 낙찰 업체 소재지·적격심사 기준·추첨 번호·개찰 비고 (2026-11-29 이후 색인에 있는 칸만, 없으면 빈 객체) */
export function extraStats(rows: AgencyRow[]): Pick<AgencySummary, "regions" | "basis" | "drawn" | "notes"> {
  const sido = new Map<string, number>();
  const gu = new Map<string, number>();
  const basis = new Map<string, number>();
  const counts = Array.from({ length: 15 }, () => 0);
  let rn = 0, dn = 0;
  const notes: NoteStat = { n: 0, bidders: 0, under: 0, unfit: 0, other: 0 };
  for (const r of rows) {
    const w = r[16];
    if (w) {
      rn++;
      const [sd] = w.split(" ");
      sido.set(sd, (sido.get(sd) ?? 0) + 1);
      if (w.includes(" ")) gu.set(w, (gu.get(w) ?? 0) + 1);
    }
    const b = r[17] ? basisName(r[17]) : "";
    if (b) basis.set(b, (basis.get(b) ?? 0) + 1);
    const d = r[18];
    if (d?.length) { dn++; for (const x of d) if (x >= 1 && x <= 15) counts[x - 1]++; }
    const nt = r[19];
    if (nt && nt[0] > 0) { notes.n++; notes.bidders += nt[0]; notes.under += nt[1]; notes.unfit += nt[2]; notes.other += nt[3]; }
  }
  const top = (m: Map<string, number>, k = REGION_TOP) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
  return {
    ...(rn ? { regions: { n: rn, sido: top(sido, 17), gu: top(gu) } } : {}),
    ...(basis.size ? { basis: top(basis, 8) } : {}),
    ...(dn ? { drawn: { n: dn, counts } } : {}),
    ...(notes.n ? { notes } : {}),
  };
}
