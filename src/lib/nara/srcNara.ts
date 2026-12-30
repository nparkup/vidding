/**
 * 입찰 분석 출처 선택(공동주택·국방전자조달·누리장터)을 나라장터와 같은 화면으로 보여 주기 위한 변환.
 * 빌드 자료(data/src-analysis.json 의 SaRow)를 나라장터 화면이 읽는 모양(최근 낙찰 RecentAwardsFile, 수요기관 색인 AgencyRow,
 * 업종별 분석 IndustrySummary·IndustryPeriodFile, 경쟁사 AwardWin, 계약 Contract)으로 바꾼다.
 * 파일은 src/app/src-analysis/[file]/route.ts 가 내고, 화면 쪽 읽기는 src/lib/srcFiles.ts.
 * 출처마다 없는 값(공동주택 투찰금액·순위·예정가격, 세 출처 공통 기초금액·낙찰하한율·복수예비가격)은 0·빈 값으로 둔다.
 */
import { CATEGORIES, CATEGORY_GROUPS, type BizType, type ServiceCategory } from "../types";
import { methodCode, type AgencyRow, type RankCell } from "../awards/analysis";
import { agencyId } from "../awards/agency";
import { failReason, FAIL_KEEP, FAIL_YEARS, type FailRow, type FailStat } from "../awards/fail";
import { industryId, industryIndexRow, industryPeriods, industrySummary, type IndustryIndexRow, type IndustryPeriodFile, type IndustrySummary } from "../awards/industry";
import type { AwardWin } from "../awards/read";
import type { AptBidLine } from "../apt";
import type { RecentAwardRow, RecentAwardsFile, RecentFailRow, RecentTop } from "../recentAwards";
import type { Contract } from "../contracts";
import { corpId, saShard, SA_SHARDS, type SaAgencyPack, type SaContract, type SaCorpRow, type SaFile, type SaFindRow, type SaRow, type Src } from "../srcAnalysis";
import type { SrcAnalysisData } from "./srcAnalysis";
import { lastWinWhere, WinIndex, type LastWin } from "../kapt/lastWin";

/** 공동주택 분야 → 나라장터 업종 (src/lib/aptBid.ts 와 같은 대응) */
const APT_CAT: Record<string, ServiceCategory> = {
  청소: "청소", 경비: "경비", 소독: "방역·소독", 승강기유지: "시설관리", 전기안전관리: "시설관리", "정화조·저수조": "시설관리",
  "주택관리(위탁)": "통합관리", "기타 용역": "기타 용역", 공사: "건축·토목공사", "물품·기타": "기타 물품",
};

const BIZ_OF = new Map<string, BizType>();
for (const [b, cs] of Object.entries(CATEGORY_GROUPS)) for (const c of cs) BIZ_OF.set(c, b as BizType);

/** 나라장터 업종 이름 */
export const naraCat = (src: Src, r: Pick<SaRow, "cat">): ServiceCategory =>
  src === "apt" ? APT_CAT[r.cat] ?? "기타 용역" : (CATEGORIES as string[]).includes(r.cat) ? (r.cat as ServiceCategory) : "기타 용역";
export const naraBiz = (src: Src, r: Pick<SaRow, "cat">): BizType => BIZ_OF.get(naraCat(src, r)) ?? "용역";

/** 공고번호 "번호-차수" → [번호, 차수] (차수가 없으면 "") */
export function splitNo(no: string): [string, string] {
  const m = no.match(/^(.+)-(\d{1,3})$/);
  return m ? [m[1], m[2]] : [no, ""];
}

/** 수요기관 id: 공동주택은 단지 코드, 나머지는 나라장터와 같은 이름 해시 */
export const agencyKeyOf = (src: Src, r: Pick<SaRow, "ag" | "agId">) => (src === "apt" ? r.agId : agencyId(r.ag));

/** 낙찰 줄 → 수요기관 색인 줄 (유찰은 넣지 않는다) */
export function toAgencyRow(src: Src, r: SaRow): AgencyRow {
  const top: RankCell[] = (r.rk ?? []).map((x) => [x[1], x[4] ?? 0, x[3]] as RankCell);
  const wr = r.rk?.find((x) => x[1] === r.w)?.[0] ?? (r.w ? 1 : 0);
  return [r.no, r.t, r.d, naraBiz(src, r), r.a ?? 0, r.rate ?? 0, r.n ?? r.en?.length ?? 0, methodCode(r.m), 0, r.b ?? 0, r.p ?? 0, 0, r.w ?? "", wr, top,
    CATEGORIES.indexOf(naraCat(src, r)), "", "", [], 0, 0];
}

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const minusDays = (d: string, n: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() - n * 864e5).toISOString().slice(0, 10);

/** 출처 하나의 줄 전체 */
export function srcRows(d: SrcAnalysisData | null, src: Src): SaRow[] {
  if (src === "apt") return d?.apt?.regions.flat() ?? [];
  return (src === "d2b" ? d?.d2b : src === "nuri" ? d?.nuri : undefined)?.rows ?? [];
}

/** 공동주택 낙찰 줄로 업체별 같은 업종 최근 낙찰 색인 */
const aptWins = (rows: SaRow[]) => new WinIndex(rows.filter((r) => !r.fail && r.w && r.a).map((r) => ({ name: r.w!, apt: r.agId, aptName: r.ag, cat: r.cat, title: r.t, date: r.d, amount: r.a!, no: r.no })));

/* ---------- 최근 낙찰 결과 (/awards) ---------- */

export function recentFile(src: Src, rows: SaRow[], days = 31): RecentAwardsFile | null {
  if (!rows.length) return null;
  const to = rows.reduce((m, r) => (r.d > m ? r.d : m), "");
  const from = minusDays(to, days - 1);
  const xs = rows.filter((r) => r.d >= from);
  const out: RecentAwardRow[] = [];
  const fails: RecentFailRow[] = [];
  // 공동주택 응찰 업체: 금액 칸에 그 업체의 같은 업종 최근 낙찰금액, 비고 칸에 "단지 · 날짜" (K-apt는 떨어진 업체 입찰가격이 없다)
  const wins = src === "apt" ? aptWins(rows) : undefined;
  for (const r of xs) {
    const [no, ord] = splitNo(r.no);
    const biz = naraBiz(src, r);
    if (r.fail) { fails.push([no, ord, biz, r.t, r.ag, r.d, r.n ?? 0, failReason(r.fail, r.n ?? 0), r.fail, ""]); continue; }
    const top: RecentTop[] = r.rk?.length
      ? r.rk.map((x) => [x[0], x[1], x[3] ?? 0, x[4] ?? 0] as RecentTop)
      : (r.en ?? []).filter((n) => n !== r.w).map((n) => {
        const w = wins?.last(n, r.agId, r.cat, r.t);
        return (w ? [0, n, w[1], 0, `${lastWinWhere(w)} · ${w[0]}`] : [0, n, 0, 0]) as RecentTop;
      });
    const row: RecentAwardRow = [no, ord, biz, r.t, r.ag, r.d, r.n ?? r.en?.length ?? 0, r.w ?? "", r.w ? corpId(r.w) : "", r.a ?? 0, r.rate ?? 0, 0, 0, r.m ?? "", 0, top, "", "", [], [], 0];
    // 공동주택: K-apt 공개 화면에서 모은 응찰 업체별 응찰금액. 마지막 칸은 낙찰 상세 주소용 발주처 id
    row.push(r.bd?.length ? r.bd : [], agencyKeyOf(src, r));
    out.push(row);
  }
  return { from, to, builtAt: new Date().toISOString(), rows: out, ...(src === "apt" ? {} : { fails, opened: xs.length }) };
}

/* ---------- 발주처 분석 (/analysis/agency) ---------- */

/** 유찰·재입찰 요약 (나라장터 FailStat 모양) */
function failStat(src: Src, rows: SaRow[], today: string): FailStat | undefined {
  if (src === "apt" || !rows.length) return undefined;
  const since = `${Number(today.slice(0, 4)) - FAIL_YEARS}${today.slice(4)}`;
  const ys = new Map<number, [number, number, number]>();
  const reasons = new Map<string, number>();
  const biz = new Map<string, [number, number]>();
  const recent: FailRow[] = [];
  const rebid = new Set<string>();
  const seenNo = new Map<string, number>();
  for (const r of rows) { const [no] = splitNo(r.no); seenNo.set(no, (seenNo.get(no) ?? 0) + 1); }
  for (const [no, c] of seenNo) if (c > 1) rebid.add(no);
  let any = false;
  for (const r of [...rows].sort((a, b) => b.d.localeCompare(a.d))) {
    const y = Number(r.d.slice(0, 4));
    const v = ys.get(y) ?? [0, 0, 0];
    const [no, ord] = splitNo(r.no);
    v[0]++;
    if (rebid.has(no) && ord && ord !== "000" && ord !== "0" && ord !== "00") v[2]++;
    const b = naraBiz(src, r);
    const bv = r.d >= since ? biz.get(b) ?? [0, 0] : undefined;
    if (bv) { bv[0]++; biz.set(b, bv); }
    if (r.fail) {
      any = true;
      v[1]++;
      const why = failReason(r.fail, r.n ?? 0);
      if (r.d >= since) { reasons.set(why, (reasons.get(why) ?? 0) + 1); if (bv) bv[1]++; }
      if (recent.length < FAIL_KEEP) recent.push([no, ord, r.t, r.d, b as FailRow[4], why, r.fail, r.n ?? 0]);
    }
    ys.set(y, v);
  }
  if (!any) return undefined;
  return {
    years: [...ys.entries()].sort((a, b) => a[0] - b[0]).map(([y, v]) => [y, ...v] as [number, number, number, number]),
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    biz: [...biz.entries()].sort((a, b) => b[1][0] - a[1][0]).map(([b, [o, f]]) => [b as FailRow[4], o, f]),
    recent,
  };
}

export interface SrcAgencyFiles {
  /** [이름, id, 낙찰 건수, 지역(공동주택)] */
  index: [string, string, number, string?][];
  shards: Record<string, SaAgencyPack>[];
}

export function agencyFiles(src: Src, rows: SaRow[]): SrcAgencyFiles {
  const today = kstToday();
  const by = new Map<string, { name: string; rg?: string; rows: SaRow[] }>();
  for (const r of rows) {
    const id = agencyKeyOf(src, r);
    const v = by.get(id) ?? by.set(id, { name: r.ag, rg: r.rg, rows: [] }).get(id)!;
    v.rows.push(r);
  }
  // 공동주택: 응찰 업체마다 같은 업종 공고를 가장 최근에 낙찰받은 금액 (같은 단지 먼저, 없으면 다른 단지)
  const wins = src === "apt" ? aptWins(rows) : undefined;
  const shards: Record<string, SaAgencyPack>[] = Array.from({ length: SA_SHARDS }, () => ({}));
  const index: SrcAgencyFiles["index"] = [];
  for (const [id, v] of by) {
    const won = v.rows.filter((r) => !r.fail);
    const en: Record<string, string[]> = {};
    const lw: Record<string, (LastWin | 0)[]> = {};
    const bd: Record<string, AptBidLine[]> = {};
    if (src === "apt") for (const r of won) if (r.en?.length) {
      en[r.no] = r.en;
      if (r.bd?.length) bd[r.no] = r.bd;
      const l = r.en.map((n) => (n === r.w ? 0 : wins!.last(n, r.agId, r.cat, r.t) ?? 0));
      if (l.some(Boolean)) lw[r.no] = l;
    }
    shards[saShard(id)][id] = {
      name: v.name,
      ...(v.rg ? { rg: v.rg } : {}),
      rows: won.map((r) => toAgencyRow(src, r)),
      ...(Object.keys(en).length ? { en } : {}),
      ...(Object.keys(lw).length ? { lw } : {}),
      ...(Object.keys(bd).length ? { bd } : {}),
      ...(() => { const f = failStat(src, v.rows, today); return f ? { fail: f } : {}; })(),
    };
    index.push([v.name, id, won.length, ...(v.rg ? [v.rg] : [])] as [string, string, number, string?]);
  }
  index.sort((a, b) => b[2] - a[2]);
  return { index, shards };
}

/* ---------- 업종별 분석 (/analysis/industry) ---------- */

/** 기간별 기관 목록은 파일 크기 때문에 이만큼만 */
const PERIOD_LIST = 2000;

export interface SrcIndustryFiles {
  index: IndustryIndexRow[];
  /** 업종 id → 요약·기간별 자료 */
  byId: Record<string, { summary: IndustrySummary; periods: IndustryPeriodFile }>;
}

export function industryFiles(src: Src, rows: SaRow[]): SrcIndustryFiles {
  const today = kstToday();
  const g = new Map<ServiceCategory, { rows: AgencyRow[]; ags: string[] }>();
  for (const r of rows) {
    if (r.fail) continue;
    const c = naraCat(src, r);
    const v = g.get(c) ?? g.set(c, { rows: [], ags: [] }).get(c)!;
    v.rows.push(toAgencyRow(src, r));
    v.ags.push(r.ag);
  }
  const index: IndustryIndexRow[] = [];
  const byId: SrcIndustryFiles["byId"] = {};
  for (const c of CATEGORIES) {
    const v = g.get(c);
    if (!v) continue;
    const s = industrySummary(c, v.rows, v.ags, today);
    if (!s) continue;
    const p = industryPeriods(c, v.rows, v.ags, today);
    for (const k of Object.keys(p.periods)) p.periods[k].list = p.periods[k].list.slice(0, PERIOD_LIST);
    index.push(industryIndexRow(s));
    byId[industryId(c)] = { summary: s, periods: p };
  }
  return { index, byId };
}

/* ---------- 경쟁사 투찰 성향 (/analysis/rival) ---------- */

export interface SrcCorpFiles {
  list: SaCorpRow[];
  shards: Record<string, AwardWin[]>[];
}

/** 업체 목록 길이 (이름 찾기용) */
const CORP_LIST = 30000;

export function corpFiles(src: Src, rows: SaRow[]): SrcCorpFiles {
  const wins = new Map<string, { name: string; bizno: string; wins: AwardWin[]; bids: number }>();
  const touch = (name: string, bizno?: string) => {
    const k = corpId(name);
    const v = wins.get(k) ?? wins.set(k, { name, bizno: bizno ?? "", wins: [], bids: 0 }).get(k)!;
    if (!v.bizno && bizno) v.bizno = bizno;
    return v;
  };
  for (const r of rows) {
    if (r.fail) continue;
    const names = new Set<string>([...(r.rk ?? []).map((x) => x[1]), ...(r.en ?? []), ...(r.w ? [r.w] : [])].filter(Boolean));
    for (const n of names) touch(n, r.rk?.find((x) => x[1] === n)?.[2]).bids++;
    if (!r.w) continue;
    const [no, ord] = splitNo(r.no);
    const top: AwardWin["top"] = r.rk?.length
      ? r.rk.map((x) => ({ rank: x[0], bizno: corpId(x[1]), name: x[1], amount: x[3] ?? 0, rate: x[4] ?? 0 }))
      : (r.en ?? []).map((n) => ({ rank: n === r.w ? 1 : 0, bizno: corpId(n), name: n, amount: n === r.w ? r.a ?? 0 : 0, rate: 0 }));
    touch(r.w, r.wb).wins.push({
      bidNtceNo: no, bidNtceOrd: ord, title: r.t, amount: r.a ?? 0, agency: r.ag, date: r.d,
      cls: { bidNtceNo: no }, winner: r.w, biz: naraBiz(src, r), rate: r.rate ?? 0, bidders: r.n ?? r.en?.length ?? 0, method: r.m ?? "",
      region: src === "apt" ? r.rg ?? "" : "", lic: "", base: 0, plnprc: 0, lwlt: 0, rng: "", basis: "", top,
    });
  }
  const shards: Record<string, AwardWin[]>[] = Array.from({ length: SA_SHARDS }, () => ({}));
  const list: SaCorpRow[] = [];
  for (const [k, v] of wins) {
    if (v.wins.length) shards[saShard(k)][k] = v.wins;
    list.push([v.name, k, v.wins.length, v.bids, v.bizno]);
  }
  list.sort((a, b) => b[2] - a[2] || b[3] - a[3]);
  return { list: list.slice(0, CORP_LIST), shards };
}

/* ---------- 낙찰 공고 찾기 (/awards/find) ---------- */

/** 연도별 찾기 줄 (최근 해부터) */
export function findFiles(src: Src, rows: SaRow[]): { years: number[]; byYear: Record<string, SaFindRow[]> } {
  const byYear: Record<string, SaFindRow[]> = {};
  for (const r of [...rows].sort((a, b) => b.d.localeCompare(a.d))) {
    const y = r.d.slice(0, 4);
    (byYear[y] ??= []).push([r.no, r.t, r.ag, agencyKeyOf(src, r), r.d, naraBiz(src, r), r.m ?? "", r.a ?? 0, r.rate ?? 0, r.n ?? r.en?.length ?? 0, r.w ?? "", r.fail ?? ""]);
  }
  return { years: Object.keys(byYear).map(Number).sort((a, b) => b - a), byYear };
}

/* ---------- 계약현황 (/contracts) ---------- */

export function contractList(src: Src, f: SaFile | undefined, aptRows: SaRow[]): Contract[] {
  if (src === "apt") {
    // 공동주택은 계약 공개 자료가 없어 최근 한 달 낙찰(낙찰 = 계약 상대 결정)을 계약으로 보여 준다
    const to = aptRows.reduce((m, r) => (r.d > m ? r.d : m), "");
    const from = minusDays(to, 30);
    return aptRows.filter((r) => r.d >= from && r.w).map((r): Contract => ({
      no: r.no, biz: naraBiz(src, r), title: r.t, category: naraCat(src, r), agency: r.ag, demand: r.ag, date: r.d, amount: r.a ?? 0,
      period: r.s && r.e ? `${r.s} ~ ${r.e}` : undefined, end: r.e, method: r.m ?? "", corps: [{ name: r.w! }],
    }));
  }
  return (f?.contracts ?? []).map((c: SaContract): Contract => {
    const cat = ((CATEGORIES as string[]).includes(c.cat ?? "") ? c.cat : "기타 용역") as ServiceCategory;
    return {
      no: c.no, biz: BIZ_OF.get(cat) ?? "용역", title: c.t, category: cat, agency: c.ag, demand: c.ag, date: c.d ?? "", amount: c.a ?? 0,
      period: c.period, method: c.m ?? "", corps: (c.corp ?? "").split(/\s*,\s*/).filter(Boolean).map((name) => ({ name })),
    };
  });
}
