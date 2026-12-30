/**
 * 입찰 분석 출처 선택(공동주택·국방전자조달·누리장터)의 빌드 자료 (data/src-analysis.json).
 * scripts/fetch-bids.ts 가 수집 결과를 넘기고, 화면 파일은 src/app/src-analysis/[file]/route.ts 가 나눠 만든다.
 * 형식·화면 쪽 계산은 src/lib/srcAnalysis.ts.
 */
import { classify } from "../classify";
import type { BizType } from "../types";
import type { D2bContract, D2bResult } from "../d2b";
import type { NuriContract, NuriResult } from "../nuri";
import type { AptAward, AptEntrants } from "../kapt/client";
import { APT_REGIONS } from "../apt";
import { namedRegion } from "../regionGuess";
import { corpKey, shortId, statsOf, type AptSaSummary, type SaContract, type SaCorpLite, type SaFile, type SaRank, type SaRow } from "../srcAnalysis";

export interface SrcAnalysisData {
  builtAt: string;
  d2b?: SaFile;
  nuri?: SaFile;
  apt?: { summary: AptSaSummary; regions: SaRow[][] };
}

const day = (iso?: string) => (iso ?? "").slice(0, 10);
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 9 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
/** 개찰 순위는 상위 TOP위까지 금액과 함께(rk), 그 아래 참가 업체는 이름만(en, 최대 EN_MAX곳): 경쟁사 참가 횟수에 쓴다 */
const TOP = 5;
/** 조달청 수요기관 정보(이름 → 시·도)에서 같은 이름(띄어쓰기 무시)을 찾는다 */
const dirRegion = (dir: Map<string, string> | undefined, name: string) => dir?.get(name) ?? dir?.get(name.replace(/\s+/g, ""));
const EN_MAX = 25;
/** 계약현황은 나라장터처럼 최근 기간만 */
const CONTRACT_DAYS = 31;

/** regions: 발주기관 → 시·도 (발주처 분석 지역, 공고 상세 담당 전화·지역제한으로 추정) */
export function d2bAnalysis(results: D2bResult[], contracts: D2bContract[], from: string, regions: Record<string, string> = {}, dir?: Map<string, string>): SaFile {
  const biz = (k: string): BizType => (k === "시설공사" ? "공사" : k === "물품" ? "물품" : "용역");
  const rows: SaRow[] = results.map((r) => {
    const top = r.ranks[0];
    const fail = /유찰|취소/.test(r.result ?? "") || !r.ranks.length ? (r.result || "결과 미공개") : undefined;
    return {
      id: r.id,
      no: r.ord ? `${r.no}-${r.ord}` : r.no,
      t: r.title,
      ag: r.agency,
      agId: shortId(r.agency),
      rg: namedRegion(r.agency) ?? regions[r.agency] ?? dirRegion(dir, r.agency),
      cat: classify(r.title, "", biz(r.kind)),
      d: day(r.openedAt),
      m: r.award || r.contract || undefined,
      a: fail ? undefined : top?.amount,
      rate: fail ? undefined : top?.rate,
      n: r.bidders || undefined,
      w: fail ? undefined : top?.name,
      wb: fail ? undefined : top?.bizno,
      fail,
      rk: r.ranks.length ? r.ranks.slice(0, TOP).map((x): SaRank => [x.rank, x.name, x.bizno, x.amount, x.rate]) : undefined,
      en: r.ranks.length > TOP ? r.ranks.slice(TOP, TOP + EN_MAX).map((x) => x.name) : undefined,
      b: r.base && r.planned ? r.base : undefined,
      p: r.base && r.planned ? r.planned : undefined,
    };
  }).sort((a, b) => b.d.localeCompare(a.d));
  const since = daysAgo(CONTRACT_DAYS);
  const cs: SaContract[] = contracts.filter((c) => (c.date ?? "") >= since).map((c) => ({ no: c.no, t: c.name, ag: c.agency, d: c.date, m: c.method, corp: c.corp, a: c.amount, planned: c.planned, rate: c.rate, cat: classify(c.name, "", c.side === "시설" ? "공사" : "물품") }));
  return { src: "d2b", builtAt: new Date().toISOString(), from, to: rows[0]?.d ?? kstToday(), rows, contracts: cs };
}

/** regions: 발주기관 → 시·도 (발주처 분석 지역, 공고의 주소·지역제한으로 추정) */
export function nuriAnalysis(results: NuriResult[], contracts: NuriContract[], regions: Record<string, string> = {}, dir?: Map<string, string>): SaFile {
  const biz = (b?: string): BizType => (b === "공사" ? "공사" : b === "물품" ? "물품" : "용역");
  const seen = new Set<string>();
  const rows: SaRow[] = [];
  for (const r of [...results].sort((a, b) => b.openedAt.localeCompare(a.openedAt))) {
    // 같은 공고의 재입찰은 가장 최근 회차만
    const k = `${r.no}-${r.ord}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const top = r.ranks[0];
    const fail = r.state !== "개찰완료" || !top ? (r.state || "결과 미공개") : undefined;
    rows.push({
      id: k,
      no: k,
      t: r.title,
      ag: r.agency,
      agId: shortId(r.agency),
      rg: namedRegion(r.agency) ?? regions[r.agency] ?? dirRegion(dir, r.agency),
      cat: classify(r.title, "", biz(r.biz)),
      d: day(r.openedAt),
      m: r.award,
      a: fail ? undefined : top?.amount,
      rate: fail ? undefined : top?.rate,
      n: r.bidders || undefined,
      w: fail ? undefined : top?.name,
      fail,
      rk: r.ranks.length ? r.ranks.slice(0, TOP).map((x): SaRank => [x.rank, x.name, undefined, x.amount, x.rate]) : undefined,
      en: r.ranks.length > TOP ? r.ranks.slice(TOP, TOP + EN_MAX).map((x) => x.name) : undefined,
    });
  }
  const since = daysAgo(CONTRACT_DAYS);
  const cs: SaContract[] = contracts.filter((c) => (c.date ?? "") >= since).map((c) => ({ no: c.no, t: c.name, ag: c.agency, d: c.date, corp: c.corps.join(", ") || undefined, a: c.amount, period: c.period, m: c.biz, cat: classify(c.name, "", biz(c.biz)) }));
  return { src: "nuri", builtAt: new Date().toISOString(), from: rows.at(-1)?.d ?? kstToday(), to: rows[0]?.d ?? kstToday(), rows, contracts: cs };
}

/** 공동주택: 낙찰 건(수의계약 제외) + 조회해 둔 응찰 업체 */
export function aptAnalysis(awards: AptAward[], entrants: Map<string, AptEntrants>): { summary: AptSaSummary; regions: SaRow[][] } {
  const seen = new Set<string>();
  const rows: SaRow[] = [];
  for (const a of awards) {
    if (a.prior.via !== "낙찰" || !a.prior.closedAt || seen.has(a.no)) continue;
    seen.add(a.no);
    const [code, cat] = a.key.split("|");
    const e = entrants.get(a.no);
    rows.push({
      id: a.no,
      no: a.no,
      t: a.prior.title,
      ag: a.apt || code,
      agId: code,
      rg: a.area || "기타",
      cat: cat || "기타 용역",
      d: a.prior.closedAt,
      m: a.award,
      a: a.prior.amount,
      n: e && e.n > 0 ? e.n : undefined,
      w: e?.winner,
      en: e && e.names.length ? e.names : undefined,
      bd: e?.bids?.length ? e.bids : undefined,
      s: a.prior.start ?? e?.st,
      e: a.prior.end ?? e?.en,
    });
  }
  rows.sort((a, b) => b.d.localeCompare(a.d));
  const regionNames = [...APT_REGIONS, "기타"];
  const regions: SaRow[][] = regionNames.map(() => []);
  for (const r of rows) { const i = regionNames.indexOf(r.rg ?? ""); regions[i >= 0 ? i : regionNames.length - 1].push(r); }

  const ag = new Map<string, [string, string, number, number]>();
  for (const r of rows) { const v = ag.get(r.agId) ?? [r.ag, r.rg ?? "", 0, 0]; v[2]++; v[3] += r.a ?? 0; ag.set(r.agId, v); }

  const cats: Record<string, ReturnType<typeof statsOf>> = {};
  for (const c of [...new Set(rows.map((r) => r.cat))]) cats[c] = statsOf(rows.filter((r) => r.cat === c));

  // 업체: 낙찰 업체·응찰 업체 이름
  const corps = new Map<string, { name: string; wins: number; bids: number; amount: number; cats: Map<string, number>; ag: Map<string, [string, number]>; rg: Map<string, number>; recent: SaRow[] }>();
  for (const r of rows) {
    const names = new Set([...(r.en ?? []), ...(r.w ? [r.w] : [])]);
    for (const name of names) {
      const k = corpKey(name);
      const c = corps.get(k) ?? { name, wins: 0, bids: 0, amount: 0, cats: new Map(), ag: new Map(), rg: new Map(), recent: [] as SaRow[] };
      c.bids++;
      if (name === r.w) { c.wins++; c.amount += r.a ?? 0; if (c.recent.length < 8) c.recent.push({ ...r, en: undefined, bd: undefined }); }
      c.cats.set(r.cat, (c.cats.get(r.cat) ?? 0) + 1);
      const a = c.ag.get(r.agId) ?? [r.ag, 0];
      a[1]++;
      c.ag.set(r.agId, a);
      if (r.rg) c.rg.set(r.rg, (c.rg.get(r.rg) ?? 0) + 1);
      corps.set(k, c);
    }
  }
  const corpList: SaCorpLite[] = [...corps.values()]
    .sort((a, b) => b.wins - a.wins || b.bids - a.bids)
    .slice(0, 4000)
    .map((c) => ({
      name: c.name, wins: c.wins, bids: c.bids, amount: c.amount,
      cats: [...c.cats].sort((a, b) => b[1] - a[1]).slice(0, 5),
      agencies: [...c.ag].map(([id, v]) => [id, v[0], v[1]] as [string, string, number]).sort((a, b) => b[2] - a[2]).slice(0, 6),
      regions: [...c.rg].sort((a, b) => b[1] - a[1]).slice(0, 5),
      recent: c.recent,
    }));

  const summary: AptSaSummary = {
    src: "apt",
    builtAt: new Date().toISOString(),
    from: rows.at(-1)?.d ?? kstToday(),
    to: rows[0]?.d ?? kstToday(),
    total: rows.length,
    regions: regionNames.map((n, i) => [n, i, regions[i].length] as [string, number, number]).filter((x) => x[2] > 0),
    agencies: [...ag].map(([id, v]) => [id, v[0], v[1], v[2], v[3]] as [string, string, string, number, number]).sort((a, b) => b[3] - a[3]),
    all: statsOf(rows),
    cats,
    recent: rows.slice(0, 400).map((r) => ({ ...r, en: undefined, bd: undefined })),
    corps: corpList,
    withEntrants: rows.filter((r) => r.en?.length).length,
  };
  return { summary, regions };
}
