"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { BidRow } from "@/components/BidRow";
import { CategoryTiles } from "@/components/CategoryTiles";
import { DrawCard, FailCard, RegionCard } from "@/components/analysis/ExtraCards";
import { AssessCard, GroupShare, MethodTable, PeriodChips, RankedLine, Tile, rangeText, WinnersHead, WinnersList, WinnersSort, sortWinners, type WinnersBy } from "@/components/analysis/AgencyExplorer";
import { MoreButton, useMoreList } from "@/components/analysis/MoreList";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { LineChart } from "@/components/charts/LineChart";
import { YearChart } from "@/components/charts/YearChart";
import { CHART } from "@/components/charts/useWidth";
import { HBarList } from "@/components/charts/HBarList";
import { daysLeft } from "@/lib/analysis";
import { METHOD_NAME } from "@/lib/awards/analysis";
import { TOP_WINNERS, isVagueAgency } from "@/lib/awards/agency";
import { AGENCY_KINDS, agencyKind, type AgencyKind } from "@/lib/agencyKind";
import { AGENCY_TOP, RECENT, industryId, periodLabel, type FirmStat, type IndustryAgencyRow, type IndustryIndexRow, type IndustryPeriodData, type IndustrySummary } from "@/lib/awards/industry";
import { won } from "@/lib/format";
import { periodRange } from "@/lib/awards/agencyCut";
import { useBids } from "@/lib/useBids";
import { useAnalysisSrc } from "./SourcePicker";
import { isOther, srcIndustry, srcJson, srcLabel, useSrcBids, type OtherSrc } from "@/lib/srcFiles";
import type { Src } from "@/lib/srcAnalysis";

const SRC_LIST: Record<OtherSrc, string> = { apt: "/apt-bids", d2b: "/d2b-bids", nuri: "/nuri-bids" };
/** 업종 기간 자료 (나라장터 /industry-period/{id}-{기간}[-ag|-firms].json, 다른 출처는 업종 파일 하나에 기간별로 들어 있다) */
async function periodJson<T>(src: Src, id: string, period: string, part: "" | "ag" | "firms"): Promise<T | null> {
  if (!isOther(src)) return loadJson<T>(`/industry-period/${id}-${period}${part ? `-${part}` : ""}.json`);
  const f = await srcIndustry(src, id);
  const d = f?.periods.periods[period];
  if (!d) return null;
  return (part === "ag" ? d.list : part === "firms" ? d.firmList ?? d.winners : d) as T;
}
import { CATEGORIES, CATEGORY_GROUPS, type Bid, type ServiceCategory } from "@/lib/types";

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const BASE = STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : "";
const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;

export async function loadJson<T>(path: string): Promise<T | null> {
  const r = await fetch(`${BASE}${path}`);
  return r.ok ? ((await r.json()) as T) : null;
}

export const GROUP_OF = Object.fromEntries(Object.entries(CATEGORY_GROUPS).flatMap(([g, cs]) => cs.map((c) => [c, g]))) as Record<ServiceCategory, string>;

/** 업종별 분석: 업종 고르기(공고 검색과 같은 타일) → 그 업종의 10년치 낙찰 요약 */
export function IndustryExplorer() {
  const sp = useSearchParams();
  const router = useRouter();
  const raw = sp.get("cat") ?? "";
  const cat = (CATEGORIES as string[]).includes(raw) ? (raw as ServiceCategory) : "";
  const src = useAnalysisSrc();
  const other = isOther(src);
  const { bids: g2bBids } = useBids(!other);
  const { bids: srcBids, hrefOf } = useSrcBids(src);
  const bids = other ? srcBids : g2bBids;
  const [list, setList] = useState<IndustryIndexRow[] | null>(null);
  const [agencyIds, setAgencyIds] = useState<Map<string, string>>(new Map());
  const [sum, setSum] = useState<IndustrySummary | null | undefined>();

  useEffect(() => {
    (other ? srcJson<IndustryIndexRow[]>(src as OtherSrc, "ind") : loadJson<IndustryIndexRow[]>("/industry-data/index.json")).then((l) => setList(l ?? [])).catch(() => setList([]));
    // 주요 발주기관 이름에서 발주처 분석으로 바로 가기 (지금 공고가 있는 기관만 발주처 분석이 있다)
    (other ? srcJson<[string, string, number][]>(src as OtherSrc, "agencies") : loadJson<[string, string, number][]>("/agency-data/index.json"))
      .then((l) => setAgencyIds(new Map((l ?? []).map(([n, id]) => [n, id])))).catch(() => undefined);
  }, [other, src]);
  useEffect(() => {
    if (!cat) { setSum(undefined); return; }
    let alive = true;
    setSum(undefined);
    (other ? srcIndustry(src as OtherSrc, industryId(cat)).then((f) => f?.summary ?? null) : loadJson<IndustrySummary>(`/industry-data/${industryId(cat)}.json`)).then((s) => alive && setSum(s && { ...s, agencies: s.agencies.filter(([a]) => !isVagueAgency(a)) })).catch(() => alive && setSum(null));
    return () => { alive = false; };
  }, [cat, other, src]);

  const open = useMemo(() => (bids ?? []).filter((b) => daysLeft(b.closeAt) > 0), [bids]);
  const openCount = useMemo(() => {
    const c: Record<string, number> = {};
    for (const b of open) c[b.category] = (c[b.category] ?? 0) + 1;
    return c;
  }, [open]);
  const byName = useMemo(() => new Map((list ?? []).map((r) => [r[0], r])), [list]);

  const pick = (c: string) => {
    const p = new URLSearchParams(sp.toString());
    if (c) p.set("cat", c); else p.delete("cat");
    const qs = p.toString();
    router.replace(`/analysis/industry${qs ? `?${qs}` : ""}`, { scroll: false });
  };

  return (
    <div className="container-x py-8">
      <CategoryTiles value={cat} counts={openCount} onPick={pick} />
      <p className="mt-2 text-xs text-ink-500">타일 숫자는 지금 마감 전인 {srcLabel(src)} 공고 수입니다. 낙찰은 공고명과 투찰 가능 업종으로 공고 검색과 같은 규칙에 따라 업종을 나눴습니다.</p>

      {!cat ? (
        <section className="card mt-6 overflow-hidden" aria-label="업종 목록">
          <div className="border-b border-ink-100 px-4 py-3">
            <h2 className="font-bold">업종 한눈에 보기</h2>
            <p className="mt-0.5 text-xs text-ink-500">업종을 누르면 그 업종의 낙찰 분석을 봅니다. 낙찰률·참가업체는 최근 해 적격심사 공고의 가운데 값입니다.</p>
          </div>
          <div className="hidden grid-cols-[1fr_5rem_6rem_7rem_12rem_7rem_5rem] gap-3 border-b border-ink-100 bg-paper px-4 py-2 text-xs font-semibold text-ink-500 lg:grid">
            <span>업종</span><span>업무</span><span className="text-right">지금 공고</span><span className="text-right">{other ? "낙찰" : "낙찰 (10년)"}</span><span className="text-right">{periodLabel(RECENT)} 낙찰금액</span><span className="text-right">낙찰률</span><span className="text-right">참가업체</span>
          </div>
          <ul className="divide-y divide-ink-100">
            {CATEGORIES.map((c) => {
              const r = byName.get(c);
              const o = openCount[c] ?? 0;
              return (
                <li key={c}>
                  <button type="button" onClick={() => pick(c)} className="grid w-full min-w-0 grid-cols-1 gap-0.5 px-4 py-2.5 text-left text-sm hover:bg-paper lg:grid-cols-[1fr_5rem_6rem_7rem_12rem_7rem_5rem] lg:items-center lg:gap-3">
                    <span className="min-w-0 break-keep font-semibold">{c}</span>
                    <span className="text-xs text-ink-500 lg:hidden">
                      {[GROUP_OF[c], `지금 공고 ${o.toLocaleString()}건`, r ? `낙찰 ${r[2].toLocaleString()}건` : "", r?.[4] ? `낙찰률 ${pct(r[4])}` : "", r?.[5] ? `참가 ${r[5]}곳` : ""].filter(Boolean).join(" · ")}
                    </span>
                    {r && r[3] > 0 && <span className="text-xs text-ink-500 lg:hidden">{periodLabel(RECENT)} 낙찰금액 {won(r[3])}</span>}
                    <span className="hidden text-ink-600 lg:inline">{GROUP_OF[c]}</span>
                    <span className="hidden text-right tabular-nums lg:inline">{o.toLocaleString()}</span>
                    <span className="hidden text-right tabular-nums lg:inline">{r ? r[2].toLocaleString() : "-"}</span>
                    <span className="hidden text-right tabular-nums lg:inline">{r && r[3] > 0 ? won(r[3]) : "-"}</span>
                    <span className="hidden text-right tabular-nums lg:inline">{r?.[4] ? pct(r[4]) : "-"}</span>
                    <span className="hidden text-right tabular-nums lg:inline">{r?.[5] ? `${r[5]}곳` : "-"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {list && !list.length && <p className="border-t border-ink-100 px-4 py-3 text-sm text-ink-500">업종별 낙찰 분석을 준비하고 있습니다. 다음 정기 갱신 뒤 낙찰 숫자가 채워집니다.</p>}
        </section>
      ) : (
        <div className="mt-6 min-w-0">
          <button type="button" className="btn-ghost mb-3 text-sm" onClick={() => pick("")}>업종 목록으로</button>
          {sum === undefined && <p className="card p-6 text-sm text-ink-400">불러오는 중…</p>}
          {sum === null && <p className="card p-6 text-sm text-ink-500">이 업종의 낙찰 분석을 아직 만들지 못했습니다. 다음 정기 갱신 뒤 다시 확인해 주세요.</p>}
          {sum && <IndustryDetail s={sum} bids={open.filter((b) => b.category === sum.name)} agencyIds={agencyIds} hrefOf={other ? hrefOf : undefined} />}
        </div>
      )}
    </div>
  );
}

/** 업종 하나의 낙찰 분석. embedded: 다른 화면(우리 회사 진단) 안에 넣을 때 지금 공고·최근 낙찰은 빼고 제목 카드를 생략한다 */
export function IndustryDetail({ s, bids, agencyIds, embedded, hrefOf }: { s: IndustrySummary; bids: Bid[]; agencyIds: Map<string, string>; embedded?: boolean; hrefOf?: (b: Bid) => string }) {
  const src = useAnalysisSrc();
  const other = isOther(src);
  const [bidsN, setBidsN] = useState(12);
  // 조회 기간: 발주처 분석처럼 맨 위에서 고르고 아래 모든 내용(유찰·재입찰, 지금 공고, 최근 낙찰 빼고)이 이 기간을 따른다
  const p = usePeriodData(s);
  const { period, data, today } = p;
  const label = periodLabel(period);
  const [from, to] = periodRange(period, today, `${s.years[0]?.[0] ?? 2016}-01-01`);
  const rt = rangeText(from, to);
  // 기간으로 다시 센 통계가 없는 예전 파일이면 업종 요약(최근 기간) 값을 그 기간 표시로 보여 준다
  const st = data?.stats;
  const view = st ? { groups: st.groups } : s;
  const statLabel = st ? label : periodLabel(RECENT);
  const y1 = Number(from.slice(0, 4)), y2 = Number(to.slice(0, 4));
  const yearRows = s.years.filter(([y]) => y >= y1 && y <= y2);
  return (
    <div className="space-y-6">
      <PeriodPicker s={s} p={p} />

      {!embedded && <section className="card p-6">
        <p className="text-xs font-semibold text-ink-400">{GROUP_OF[s.name]}</p>
        <h2 className="mt-0.5 text-2xl font-extrabold tracking-tight">{s.name}</h2>
        <p className="mt-1 text-sm text-ink-500">{rt} · {srcLabel(src)} 낙찰 {data ? data.n.toLocaleString() : "-"}건</p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Tile k="낙찰" v={data ? `${data.n.toLocaleString()}건` : "-"} sub={label} />
          <Tile wide k="낙찰금액" v={data ? won(data.amount) : "-"} />
          <Tile k="낙찰받은 업체" v={data ? `${data.firms.toLocaleString()}곳` : "-"} sub={data?.agencyCount ? `발주기관 ${data.agencyCount.toLocaleString()}곳` : "서로 다른 업체"} />
          <Tile k="단독 참가 비율" v={`${Math.round((st ? st.single : s.single) * 100)}%`} sub={`참가 1곳 낙찰${st ? "" : `, ${statLabel}`}`} />
          <Tile k="지금 공고" v={`${bids.length.toLocaleString()}건`} sub="기간과 무관, 마감 전" />
        </dl>
      </section>}

      <section className="card p-6">
        <h3 className="font-bold">연도별 낙찰</h3>
        <YearChart years={yearRows.slice(-11)} title={rt} />
        <GroupShare s={view} period={statLabel} />
      </section>

      <TrendCard s={s} />

      <MethodTable s={view} period={statLabel} />

      <PeriodSection s={s} p={p} agencyIds={agencyIds} />

      <AssessCard s={st ? { assess: st.assess } : s} period={statLabel} none={other ? `${srcLabel(src)}는 기초금액·예정가격을 공개하지 않아 사정율(예정가격 ÷ 기초금액)을 계산할 수 없습니다.` : undefined} />

      <FailCard fail={s.fail} src={src} />

      <RegionCard s={st?.extra ?? s} period={statLabel} />

      <DrawCard s={st?.extra ?? s} period={statLabel} />

      {!embedded && bids.length > 0 && (
        <section className="card p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-bold">이 업종의 지금 공고 <span className="text-sm font-normal text-ink-400">마감 임박 순</span></h3>
            <Link href={`${other ? SRC_LIST[src as OtherSrc] : "/bids"}?cat=${encodeURIComponent(s.name)}`} className="text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">공고 검색에서 {bids.length.toLocaleString()}건 모두 보기</Link>
          </div>
          <div className="mt-3 space-y-3">
            {[...bids].sort((a, b) => a.closeAt.localeCompare(b.closeAt)).slice(0, bidsN).map((b) => <BidRow key={b.id} bid={b} href={hrefOf?.(b)} />)}
          </div>
          <MoreButton left={bids.length - bidsN} step={12} unit="건" onClick={() => setBidsN((v) => v + 12)} />
        </section>
      )}

      {!embedded && <section className="card p-6">
        <h3 className="font-bold">최근 낙찰</h3>
        <ul className="mt-3 divide-y divide-ink-100">
          {s.recent.map(([no, title, date, biz, m, amount, rate, bidders, winner], i) => (
            <li key={no} className="min-w-0 py-2 text-sm">
              <p className="font-semibold">{title}</p>
              <p className="text-xs text-ink-500">{[date, s.recentAgency[i], `${biz} ${METHOD_NAME[m]}`, winner, amount > 100 ? `낙찰금액 ${won(amount)}${rate ? ` (${other ? "1순위 투찰률" : "낙찰률"} ${pct(rate)})` : ""}` : rate ? `낙찰률 ${pct(rate)}` : "", bidders ? `${bidders}곳 참가` : ""].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      </section>}
    </div>
  );
}

/** 연도별 적격심사 낙찰률(가운데 값)과 참가업체 수(가운데 값) */
function TrendCard({ s }: { s: IndustrySummary }) {
  const t = s.trend.slice(-10);
  const rated = t.filter((x) => x[1] > 0);
  // 낙찰률 선은 값이 처음 있는 해부터 그린다 (앞쪽 빈 해로 그래프 대부분이 비지 않게)
  const tr = t.slice(Math.max(0, t.findIndex((x) => x[1] > 0)));
  if (!t.length) return null;
  const thisYear = new Date().getFullYear();
  return (
    <section className="card p-6">
      <h3 className="font-bold">낙찰률·참가업체 추이 <span className="text-sm font-normal text-ink-400">최근 10년, 해마다 가운데 값</span></h3>
      {rated.length >= 2 && (
        <div className="mt-4">
          <p className="text-sm font-semibold">적격심사 낙찰률</p>
          <LineChart
            ariaLabel="연도별 적격심사 낙찰률"
            xs={tr.map(([y]) => `${String(y).slice(2)}년`)}
            series={[{ name: "적격심사 낙찰률", color: CHART.cat[0], values: tr.map((x) => (x[1] > 0 ? x[1] : null)) }]}
            tips={tr.map(([y, r, , n]) => [`${y}년${y === thisYear ? " (올해, 진행 중)" : ""}`, r > 0 ? `낙찰률 가운데 ${pct(r)}` : "표본 부족", `적격심사 낙찰 ${n.toLocaleString()}건`])}
            fmt={(v) => `${v.toFixed(1)}%`}
          />
        </div>
      )}
      <div className="mt-5">
        <p className="text-sm font-semibold">참가업체 수</p>
        <ColumnChart
          ariaLabel="연도별 참가업체 수 가운데 값"
          fmt={(v) => `${Math.round(v).toLocaleString()}곳`}
          cols={t.map(([y, , b]) => ({ key: String(y), label: `${String(y).slice(2)}년`, value: b, hot: y === thisYear, tip: [`${y}년${y === thisYear ? " (올해, 진행 중)" : ""}`, b ? `참가업체 가운데 ${b.toLocaleString()}곳` : "자료 없음"] }))}
        />
      </div>
      <p className="mt-2 text-xs text-ink-400">낙찰률은 적격심사 낙찰 5건 이상인 해만 그립니다.<br />참가업체 수는 모든 계약방법의 가운데 값입니다.</p>
    </section>
  );
}


type PeriodState = ReturnType<typeof usePeriodData>;

/** 업종 하나의 조회 기간(최근 기간·전체·연도별)과 그 기간 자료 (/industry-period/{id}-{기간}.json) */
function usePeriodData(s: IndustrySummary) {
  const src = useAnalysisSrc();
  const [period, setPeriod] = useState(RECENT);
  const [d, setD] = useState<IndustryPeriodData | null | undefined>();
  const id = industryId(s.name);
  const today = useMemo(() => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), []);
  useEffect(() => { setPeriod(RECENT); }, [s]);
  useEffect(() => {
    let alive = true;
    setD(undefined);
    periodJson<IndustryPeriodData>(src, id, period, "").then((x) => alive && setD(x && { ...x, agencies: x.agencies.filter(([a]) => !isVagueAgency(a)) })).catch(() => alive && setD(null));
    return () => { alive = false; };
  }, [id, period, src]);
  // 기간 자료가 아직 없으면 최근 기간은 업종 요약에 든 값으로 보여 준다
  const fallback: IndustryPeriodData | null = period === RECENT ? {
    period, n: s.groups.reduce((a, g) => a + g.n, 0), amount: s.groups.reduce((a, g) => a + g.amount, 0), firms: s.firms, agencyCount: 0,
    winners: s.winners.map(([n, c, a]) => [n, c, a, ""] as FirmStat), agencies: s.agencies.filter(([a]) => !isVagueAgency(a)), agencyWinners: s.agencyWinners ?? {},
  } : null;
  const data = d ?? (d === null ? fallback : undefined);
  return { src, id, period, setPeriod, loaded: d, data, today };
}

/** 조회 기간 칩 (발주처 분석과 같은 자리·모양) */
function PeriodPicker({ s, p }: { s: IndustrySummary; p: PeriodState }) {
  const other = isOther(p.src);
  const years = s.years.map(([y]) => String(y)).reverse();
  return (
    <section className="card p-4 sm:p-5" aria-label="조회 기간 선택">
      <p className="label">조회 기간</p>
      <PeriodChips opts={[RECENT, "all", ...years]} value={p.period} onChange={p.setPeriod} />
      <p className="mt-2 text-xs leading-relaxed text-ink-500">조회 기간은 낙찰일({other ? `${srcLabel(p.src)} 개찰일` : "나라장터 최종낙찰일, 없으면 개찰일"}) 기준입니다. 아래 내용이 이 기간으로 바뀝니다. 낙찰률·참가업체 추이는 최근 10년, 유찰·재입찰과 최근 낙찰은 {periodLabel(RECENT)} 그대로입니다.</p>
      {p.data === undefined && <p className="mt-2 text-xs text-ink-400">불러오는 중…</p>}
      {p.data === null && <p className="mt-2 text-xs text-ink-500">이 기간 자료는 다음 정기 갱신 뒤 채워집니다.</p>}
    </section>
  );
}

/** 고른 기간의 자주 낙찰받은 업체와 발주기관별 낙찰 업체 */
function PeriodSection({ s, p, agencyIds }: { s: IndustrySummary; p: PeriodState; agencyIds: Map<string, string> }) {
  const { src, id, period, loaded: d, data } = p;
  const [by, setBy] = useState<WinnersBy>("count");
  // 자주 낙찰받은 업체 더 보기·찾기용 긴 목록 (/industry-period/{id}-{기간}-firms.json): undefined 아직, null 불러오는 중
  const [firms, setFirms] = useState<FirmStat[] | null | undefined>();
  useEffect(() => { setFirms(undefined); }, [id, period, src]);
  const loadFirms = () => {
    if (firms !== undefined) return;
    setFirms(null);
    periodJson<FirmStat[]>(src, id, period, "firms").then((l) => setFirms(l ?? [])).catch(() => setFirms([]));
  };
  const rows = firms && firms.length > (data?.winners.length ?? 0) ? firms : data?.winners ?? [];
  return (
    <>
      <section className="card p-6">
        <WinnersHead period={periodLabel(period)} by={by} setBy={setBy} />
        {data === undefined && <p className="mt-3 text-sm text-ink-400">불러오는 중…</p>}
        {data === null && <p className="mt-3 text-sm text-ink-500">이 기간 자료는 다음 정기 갱신 뒤 채워집니다.</p>}
        {data && (data.winners.length
          ? <WinnersList key={`${id}-${period}`} rows={rows} by={by} total={data.firms} loadMore={d && firms === undefined ? loadFirms : undefined} loading={firms === null} findId="ind-win-q" />
          : <p className="mt-3 text-sm text-ink-500">이 기간 낙찰이 없습니다.</p>)}
        {period === RECENT && <RankedLine ranked={s.ranked} />}
      </section>

      {data && <AgencyWinners key={`${id}-${period}`} d={data} cat={s.name} listPath={d ? `${id}|${period}` : null} agencyIds={agencyIds} />}
    </>
  );
}

/** 발주기관별 낙찰 업체: 이 업종 낙찰이 많은 기관(펼치면 낙찰 업체) + 기관 구분·검색·더 보기로 이 업종의 모든 발주기관 */
function AgencyWinners({ d, cat, listPath, agencyIds }: { d: IndustryPeriodData; cat: ServiceCategory; listPath: string | null; agencyIds: Map<string, string> }) {
  const src = useAnalysisSrc();
  const isApt = src === "apt";
  const [open, setOpen] = useState<string | null>(d.agencies[0]?.[0] ?? null);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<IndustryAgencyRow[] | null | undefined>();
  const [limit, setLimit] = useState(AGENCY_TOP);
  const load = () => {
    if (all !== undefined || !listPath) return;
    setAll(null);
    const [lid, lp] = listPath.split("|");
    periodJson<IndustryAgencyRow[]>(src, lid, lp, "ag").then((l) => setAll((l ?? []).filter((r) => !isVagueAgency(r[0])))).catch(() => setAll([]));
  };
  const [kind, setKind] = useState<AgencyKind | "">("");
  const t = q.replace(/\s+/g, "");
  useEffect(() => { setLimit(AGENCY_TOP); }, [t, kind]);
  // 전체 목록을 받기 전에는 상위 기관 안에서 먼저 보여 준다
  const pool = useMemo<IndustryAgencyRow[]>(
    () => all ?? d.agencies.map(([n, c, a]) => [n, c, a, d.agencyWinners[n]?.firms ?? 0, d.agencyWinners[n]?.top ?? []] as IndustryAgencyRow),
    [all, d],
  );
  const matches = useMemo(
    () => pool.map((r, i) => ({ r, rank: i + 1 })).filter(({ r }) => (!t || r[0].replace(/\s+/g, "").includes(t)) && (!kind || agencyKind(r[0]) === kind)),
    [pool, t, kind],
  );
  /** 구분 칩 숫자: 검색어는 적용하고 구분은 빼고 센다 (전체 목록을 받은 뒤) */
  const kindCounts = useMemo(() => {
    if (!all) return null;
    const c: Record<string, number> = {};
    for (const r of all) if (!t || r[0].replace(/\s+/g, "").includes(t)) { const k = agencyKind(r[0]); c[k] = (c[k] ?? 0) + 1; }
    return c;
  }, [all, t]);
  // 검색·구분을 고르면 첫 기관을 펼친다
  const first = (t || kind) ? matches[0]?.r[0] : undefined;
  useEffect(() => { if (first) setOpen(first); }, [first]);
  const rows = matches.slice(0, limit).map(({ r, rank }) => ({ rank, name: r[0], n: r[1], amt: r[2], w: d.agencyWinners[r[0]] ?? { firms: r[3], top: r[4] } }));
  // 남은 기관: 전체 목록을 받았으면 정확히, 아니면 이 기간 발주기관 수로 어림
  const left = all || !listPath ? Math.max(0, matches.length - limit) : (t || kind) ? 1 : Math.max(0, (d.agencyCount || pool.length) - limit);
  const chip = (on: boolean) => `rounded-full border px-3 py-1 text-xs font-semibold ${on ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`;
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <section className="card p-6">
      <h3 className="font-bold">발주기관별 낙찰 업체 <span className="text-sm font-normal text-ink-400">{periodLabel(d.period)}</span></h3>
      {!isApt && <div className="mt-3 min-w-0">
        <p className="label">기관으로 구분</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="기관으로 구분">
          <button type="button" aria-pressed={!kind} onClick={() => setKind("")} className={chip(!kind)}>
            전체{kindCounts ? ` ${Object.values(kindCounts).reduce((a, b) => a + b, 0).toLocaleString()}` : ""}
          </button>
          {AGENCY_KINDS.map((k) => (
            <button key={k.key} type="button" title={k.title} aria-pressed={kind === k.key} onClick={() => { load(); setKind(kind === k.key ? "" : k.key); }} className={chip(kind === k.key)}>
              {k.label}{kindCounts ? ` ${(kindCounts[k.key] ?? 0).toLocaleString()}` : ""}
            </button>
          ))}
        </div>
      </div>}
      <div className="mt-3 min-w-0">
        <label className="label" htmlFor="ind-ag-q">이 업종의 {isApt ? "단지" : "발주기관"} 검색</label>
        <input id="ind-ag-q" className="input" placeholder={listPath ? (isApt ? "예: 래미안, 푸르지오" : "예: 서울특별시교육청, 한국도로공사") : "기관 검색은 다음 정기 갱신 뒤 쓸 수 있습니다"} disabled={!listPath} value={q} onFocus={load} onChange={(e) => { load(); setQ(e.target.value); }} />
        <p className="mt-1.5 text-xs text-ink-500">
          {all === null ? "기관 목록을 불러오는 중…"
            : all ? `이 기간 이 업종에 낙찰이 있는 기관 ${all.length.toLocaleString()}곳 중 ${matches.length.toLocaleString()}곳 (낙찰 많은 순)`
            : `이 업종 낙찰이 많은 기관 ${d.agencies.length}곳입니다. 기관을 누르면 이 업종에서 그 기관 공고를 낙찰받은 업체를 봅니다.`}
        </p>
      </div>
      <ol className="mt-2 divide-y divide-ink-100">
        {rows.map((r) => {
          const on = open === r.name;
          return (
            <li key={r.name} className="min-w-0 py-2">
              <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : r.name)} className="block w-full min-w-0 text-left text-sm">
                <span className="flex min-w-0 items-baseline justify-between gap-2">
                  <span className="min-w-0 font-semibold">{r.rank}. {r.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-ink-500">{r.n.toLocaleString()}건<span className="ml-1.5 text-ink-400">{on ? "닫기" : "업체 보기"}</span></span>
                </span>
                <span className="mt-0.5 block text-xs tabular-nums text-ink-500">낙찰금액 {won(r.amt)}</span>
                <span className="mt-1 block h-2 rounded-full bg-paper">
                  <span className="block h-2 rounded-full" style={{ width: `${Math.max(1.5, (r.n / max) * 100)}%`, background: on ? CHART.cat[0] : CHART.cat[2] }} />
                </span>
              </button>
              {on && <AgencyFirms name={r.name} w={r.w} aid={agencyIds.get(r.name)} cat={cat} period={d.period} />}
            </li>
          );
        })}
        {all !== null && (t || kind) && !matches.length && <li className="py-3 text-sm text-ink-500">이 기간 이 업종에 낙찰이 있는 기관 중 맞는 곳이 없습니다.</li>}
      </ol>
      <MoreButton left={left} step={AGENCY_TOP} loading={all === null} onClick={() => { load(); setLimit((l) => l + AGENCY_TOP); }} />
    </section>
  );
}

/** 펼친 기관의 낙찰 업체: 건수·금액 순, 20곳 뒤 더 보기. 담긴 목록보다 업체가 많으면 발주처 분석(같은 업종·기간)으로 이어 준다 */
function AgencyFirms({ name, w, aid, cat, period }: { name: string; w?: { firms: number; top: FirmStat[] }; aid?: string; cat: ServiceCategory; period: string }) {
  const src = useAnalysisSrc();
  const [by, setBy] = useState<WinnersBy>("count");
  const sorted = useMemo(() => (w ? sortWinners(w.top, by, w.top.length) : []), [w, by]);
  const m = useMoreList(sorted, (r) => r[0], TOP_WINNERS, by);
  if (!w || !w.top.length) return <div className="mt-3 rounded-xl bg-paper p-3 text-sm text-ink-500 sm:p-4">이 기관의 낙찰 업체는 다음 정기 갱신 뒤 채워집니다.</div>;
  const more = w.firms > w.top.length;
  const href = aid ? `/analysis/agency?${isOther(src) ? `src=${src}&` : ""}id=${aid}&cat=${encodeURIComponent(cat)}&period=${encodeURIComponent(period)}` : null;
  return (
    <div className="mt-3 rounded-xl bg-paper p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">낙찰받은 업체 {w.firms.toLocaleString()}곳</p>
        {href && <Link href={href} className="text-xs font-semibold text-mint-700 underline-offset-2 hover:underline">이 기관 발주처 분석</Link>}
      </div>
      <WinnersSort by={by} setBy={setBy} className="mt-2" />
      <div className="mt-2 hidden grid-cols-[1fr_4rem_12rem_6rem] gap-3 text-xs font-semibold text-ink-500 sm:grid">
        <span>업체</span><span className="text-right">낙찰</span><span className="text-right">낙찰금액</span><span className="text-right">최근 낙찰</span>
      </div>
      <ol className="mt-1 divide-y divide-ink-100">
        {m.visible.map(({ row: [f, fc, fa, fd], rank }) => (
          <li key={f} className="grid min-w-0 grid-cols-1 gap-0.5 py-1.5 text-sm sm:grid-cols-[1fr_4rem_12rem_6rem] sm:items-baseline sm:gap-3">
            <span className="min-w-0 break-keep font-semibold [overflow-wrap:anywhere]">{rank}. {f}</span>
            <span className="text-xs tabular-nums text-ink-500 sm:hidden">{[`${fc.toLocaleString()}건`, won(fa), fd && `최근 ${fd}`].filter(Boolean).join(" · ")}</span>
            <span className="hidden text-right tabular-nums sm:inline">{fc.toLocaleString()}건</span>
            <span className="hidden text-right tabular-nums sm:inline">{won(fa)}</span>
            <span className="hidden text-right text-xs tabular-nums text-ink-500 sm:inline">{fd}</span>
          </li>
        ))}
      </ol>
      <MoreButton left={m.left} step={m.step} onClick={m.more} />
      {more && !m.left && (
        <p className="mt-2 text-xs text-ink-500">
          여기엔 {by === "amount" ? "낙찰금액이 큰" : "낙찰이 많은"} {w.top.length}곳까지 담았습니다.
          {href && <> 나머지 {(w.firms - w.top.length).toLocaleString()}곳은 <Link href={href} className="font-semibold text-mint-700 underline-offset-2 hover:underline">{name} 발주처 분석</Link>에서 이 업종·기간으로 모두 볼 수 있습니다.</>}
        </p>
      )}
    </div>
  );
}
