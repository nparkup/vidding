"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnalysisGate, AnalysisUsageIntro } from "./AnalysisGate";
import { agencyUseKey } from "@/lib/analysisUsage";
import { readAgencyReturn, saveAgencyReturn } from "@/lib/agencyReturn";
import { BookOpen, Building, Building2, Ellipsis, Factory, Handshake, HeartHandshake, Landmark, LayoutGrid, School, Shield, type LucideIcon } from "lucide-react";
import { ScrollRow } from "@/components/ScrollRow";
import { INITIAL_ETC, INITIAL_KEYS, initialOf, sortName } from "@/lib/initial";
import { AgencyLogo } from "@/components/AgencyLogo";
import { BidRow } from "@/components/BidRow";
import { Tile as KindTile } from "@/components/CategoryTiles";
import { AGENCY_KINDS, KIND_LABEL, REGION_ORDER, agencyKind, agencyRegion, type AgencyKind } from "@/lib/agencyKind";
import { AssessDistWide } from "@/components/charts/AssessDistWide";
import { YearChart } from "@/components/charts/YearChart";
import { HBarList } from "@/components/charts/HBarList";
import { Treemap, type TreeItem } from "@/components/charts/Treemap";
import { MetricToggle } from "@/components/charts/ColumnChart";
import { ListFind, MoreButton, NameCountLine, useMoreList } from "@/components/analysis/MoreList";
import { NetworkGraph, type NetEdge, type NetNode } from "@/components/charts/NetworkGraph";
import { CHART } from "@/components/charts/useWidth";
import { METHOD_NAME } from "@/lib/awards/analysis";
import { DrawCard, FailCard, RegionCard } from "@/components/analysis/ExtraCards";
import { TOP_WINNERS, agencyId, type AgencySummary } from "@/lib/awards/agency";
import { agencyCut, cutCats, cutFirst, cutStats, periodRange, rangeKey, type AgencyCutFile } from "@/lib/awards/agencyCut";
import { RECENT, periodLabel } from "@/lib/awards/industry";
import { assessStats } from "@/lib/awards/assess";
import { RECENT_AWARD_YEARS, type AgencyRecentFile } from "@/lib/awards/agencyRecent";
import { won } from "@/lib/format";
import { bidHref } from "@/lib/links";
import { useBids } from "@/lib/useBids";
import { CATEGORIES, type Bid } from "@/lib/types";
import { SortButtons } from "@/components/SortButtons";
import { useAnalysisSrc } from "./SourcePicker";
import { isOther, srcAgencyCut, srcAgencyRecent, srcAgencySummary, srcJson, srcLabel, useSrcBids, type OtherSrc } from "@/lib/srcFiles";
import type { Src } from "@/lib/srcAnalysis";

/** 낙찰 상세 주소 (다른 출처는 ?src=) */
export const awardViewHref = (src: Src, aid: string, no: string) => `/awards/view?${isOther(src) ? `src=${src}&` : ""}agency=${aid}&no=${encodeURIComponent(no)}`;
/** 발주처 분석 조회 건수 키 (다른 출처는 agency:{src}.{id}) */
const agencyKeyOf = (src: Src, id: string) => (isOther(src) ? `agency:${src}.${id}` : agencyUseKey(id));

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const BASE = STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : "";
const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;

async function loadJson<T>(path: string): Promise<T | null> {
  const r = await fetch(`${BASE}${path}`);
  return r.ok ? ((await r.json()) as T) : null;
}

type Row = { name: string; id: string; n: number; open: number; kind: AgencyKind; region?: string; cho: string };

const KIND_ICON: Record<AgencyKind, LucideIcon> = {
  gov: Landmark, local1: Building2, local2: Building, edu: BookOpen, school: School, corp: Factory,
  mil: Shield, welfare: HeartHandshake, biz: Handshake, etc: Ellipsis,
};

const SORTS = [
  { key: "", label: "지금 공고 많은 순" },
  { key: "awards", label: "낙찰 건수 많은 순" },
  { key: "name", label: "이름순" },
];
const PAGE = 100;
/** 공동주택 지역 이름 → 발주처 지역 선택 값 */
const aptRegion = (rg?: string) => (rg && rg !== "기타" ? rg : undefined);

/** 가나다 색인 버튼. 해당 기관이 없으면 흐리게 하고 누를 수 없다 */
function ChoButton({ label, title, count, on, onClick }: { label: string; title?: string; count?: number; on: boolean; onClick: () => void }) {
  const empty = count === 0 && !on;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={empty}
      aria-pressed={on}
      title={count !== undefined ? `${title ?? label} ${count.toLocaleString()}곳` : title}
      className={`flex h-9 min-w-9 shrink-0 items-center justify-center rounded-lg border px-2.5 text-sm font-semibold tabular-nums transition ${
        on ? "border-mint bg-mint-50 text-mint-700" : empty ? "border-ink-100 bg-white text-ink-200" : "border-ink-100 bg-white text-ink-700 hover:border-ink-300"
      }`}
    >
      {label}
    </button>
  );
}

/** 발주처 분석: 전체·구분·지역으로 수요기관 고르기 → 그 기관의 10년치 낙찰 요약 */
export function AgencyExplorer() {
  const sp = useSearchParams();
  const router = useRouter();
  const id = sp.get("id") ?? "";
  const kind = (sp.get("kind") ?? "") as AgencyKind | "";
  const region = sp.get("region") ?? "";
  const sort = sp.get("sort") ?? "";
  const cho = INITIAL_KEYS.includes(sp.get("cho") ?? "") ? sp.get("cho")! : "";
  const src = useAnalysisSrc();
  const other = isOther(src);
  const isApt = src === "apt";
  const { bids: g2bBids } = useBids(!other);
  const { bids: srcBids, hrefOf } = useSrcBids(src);
  const allBids = other ? srcBids : g2bBids;
  // 정적 빌드 자료라 화면에서 지금 시각 기준으로 마감 지난 공고를 뺀다 (1분마다 다시 셈)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
  const bids = useMemo(() => (allBids ?? []).filter((b) => !b.closeAt || new Date(b.closeAt).getTime() > now), [allBids, now]);
  const [list, setList] = useState<[string, string, number, string?][] | null>(null);
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [sum, setSum] = useState<AgencySummary | null | undefined>();

  useEffect(() => {
    (other ? srcJson<[string, string, number, string?][]>(src as OtherSrc, "agencies") : loadJson<[string, string, number, string?][]>("/agency-data/index.json"))
      .then((l) => setList(l ?? [])).catch(() => setList([]));
  }, [other, src]);
  useEffect(() => {
    if (!id) { setSum(undefined); return; }
    let alive = true;
    setSum(undefined);
    (other ? srcAgencySummary(src as OtherSrc, id) : loadJson<AgencySummary>(`/agency-data/${id}.json`)).then((s) => alive && setSum(s)).catch(() => alive && setSum(null));
    return () => { alive = false; };
  }, [id, other, src]);
  useEffect(() => { setShown(PAGE); }, [kind, region, sort, q, cho]);

  const openCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of bids) m.set(b.demandAgency, (m.get(b.demandAgency) ?? 0) + 1);
    return m;
  }, [bids]);
  const rows = useMemo<Row[]>(
    () => (list ?? []).map(([name, aid, n, rg]) => ({ name, id: aid, n, open: openCount.get(name) ?? 0, kind: isApt ? "etc" : agencyKind(name), region: isApt ? aptRegion(rg) : agencyRegion(name) ?? aptRegion(rg), cho: initialOf(name) })),
    [list, openCount, isApt],
  );
  const t = q.replace(/\s+/g, "");
  const byName = useMemo(() => rows.filter((r) => !t || r.name.replace(/\s+/g, "").includes(t)), [rows, t]);
  /** 초성 버튼 숫자: 검색어·구분·지역은 적용하고 초성은 빼고 센다 */
  const choCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of byName) if ((!kind || r.kind === kind) && (!region || r.region === region)) c[r.cho] = (c[r.cho] ?? 0) + 1;
    return c;
  }, [byName, kind, region]);
  const byText = useMemo(() => (cho ? byName.filter((r) => r.cho === cho) : byName), [byName, cho]);
  /** 구분 타일 숫자: 지역·검색어는 적용하고 구분은 빼고 센다 */
  const kindCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of byText) if (!region || r.region === region) c[r.kind] = (c[r.kind] ?? 0) + 1;
    return c;
  }, [byText, region]);
  const regions = useMemo(() => {
    const c = new Map<string, number>();
    for (const r of byText) if (r.region && (!kind || r.kind === kind)) c.set(r.region, (c.get(r.region) ?? 0) + 1);
    return REGION_ORDER.filter((g) => c.has(g) || g === region).map((g) => [g, c.get(g) ?? 0] as const);
  }, [byText, kind, region]);
  const matches = useMemo(() => {
    const f = byText.filter((r) => (!kind || r.kind === kind) && (!region || r.region === region));
    const cmp: Record<string, (a: Row, b: Row) => number> = {
      "": (a, b) => b.open - a.open || b.n - a.n,
      awards: (a, b) => b.n - a.n || b.open - a.open,
      name: (a, b) => sortName(a.name).localeCompare(sortName(b.name), "ko"),
    };
    return f.sort(cmp[sort] ?? cmp[""]);
  }, [byText, kind, region, sort]);

  const setParam = (patch: Record<string, string>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) { if (v) p.set(k, v); else p.delete(k); }
    const qs = p.toString();
    router.replace(`/analysis/agency${qs ? `?${qs}` : ""}`, { scroll: false });
  };
  const pick = (aid: string) => setParam({ id: aid });
  const total = Object.values(kindCounts).reduce((a, b) => a + b, 0);

  return (
    <div className="container-x py-8">
      <section className="card p-4 sm:p-5" aria-label={isApt ? "단지 찾기" : "기관 구분 선택"}>
        {!isApt && <><p className="text-sm font-bold">기관 구분으로 찾기</p>
        <div className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-6 sm:gap-2 lg:grid-cols-11">
          <KindTile icon={LayoutGrid} label="전체" title="전체 수요기관" count={total} on={!kind} onClick={() => setParam({ kind: "" })} />
          {AGENCY_KINDS.map((k) => (
            <KindTile key={k.key} icon={KIND_ICON[k.key]} label={k.label} title={k.title} count={kindCounts[k.key] ?? 0} on={kind === k.key} onClick={() => setParam({ kind: kind === k.key ? "" : k.key })} />
          ))}
        </div></>}
        <div className={isApt ? "" : "mt-4"}>
          <p className={isApt ? "text-sm font-bold" : "label"} id="agency-cho">가나다순으로 찾기</p>
          <ScrollRow active={cho} aria-label="기관 이름 첫 글자" className="-mx-4 flex gap-1 px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <ChoButton label="전체" on={!cho} onClick={() => setParam({ cho: "" })} />
            {INITIAL_KEYS.map((k) => (
              <ChoButton
                key={k}
                label={k === INITIAL_ETC ? "A-Z·0-9" : k}
                title={k === INITIAL_ETC ? "영문·숫자로 시작하는 기관" : `${k}으로 시작하는 기관`}
                count={choCounts[k] ?? 0}
                on={cho === k}
                onClick={() => setParam(cho === k ? { cho: "" } : { cho: k, sort: sort || "name" })}
              />
            ))}
          </ScrollRow>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_10rem]">
          <div className="min-w-0">
            <label className="label" htmlFor="agency-q">{isApt ? "단지 이름 검색" : "기관 이름 검색"}</label>
            <input id="agency-q" className="input" placeholder={isApt ? "예: 래미안, 푸르지오" : src === "d2b" ? "예: 국군재정관리단, 해군군수사령부" : src === "nuri" ? "예: 재건축정비사업조합, 사회복지법인" : "예: 서울특별시교육청, 한국도로공사"} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="min-w-0">
            <label className="label" htmlFor="agency-region">지역</label>
            <select id="agency-region" className="input" value={region} onChange={(e) => setParam({ region: e.target.value })}>
              <option value="">전체 지역</option>
              {regions.map(([g, n]) => <option key={g} value={g}>{g} ({n.toLocaleString()})</option>)}
            </select>
          </div>
        </div>
        <SortButtons className="mt-3" value={sort} onChange={(v) => setParam({ sort: v })} options={SORTS.map((o) => [o.key, o.label] as const)} />
        <p className="mt-2 text-xs text-ink-500">
          {other ? `${srcLabel(src)} 낙찰 기록이 있는 ${isApt ? "단지" : "발주기관"}` : "지금 공고를 낸 수요기관"} {list ? list.length.toLocaleString() : "…"}곳 중 {list ? matches.length.toLocaleString() : "…"}곳.
          {region && !isApt && " 지역은 기관 이름에 든 시·도로 나누고, 이름에 없으면 공고(담당 부서 전화 지역번호·주소·지역 제한)로 정합니다. 그래도 모르는 기관은 지역을 고르면 빠집니다."}
          {!isApt && " 구분은 기관 이름으로 나눈 것이라 일부 기관은 다른 구분에 들어갈 수 있습니다."}
        </p>
        <AnalysisUsageIntro className="mt-3" />
      </section>

      {!id ? (
        <section className="card mt-6 overflow-hidden" aria-label="수요기관 목록">
          <div className="hidden grid-cols-[1fr_9rem_5rem_6rem_7rem] gap-3 border-b border-ink-100 bg-paper px-4 py-2 text-xs font-semibold text-ink-500 sm:grid">
            <span>{isApt ? "단지" : "수요기관"}</span><span>구분</span><span>지역</span><span className="text-right">지금 공고</span><span className="text-right">{other ? "낙찰" : "낙찰 (10년)"}</span>
          </div>
          <ul className="divide-y divide-ink-100">
            {matches.slice(0, shown).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => pick(r.id)} className="grid w-full min-w-0 grid-cols-1 gap-0.5 px-4 py-2.5 text-left text-sm hover:bg-paper sm:grid-cols-[1fr_9rem_5rem_6rem_7rem] sm:items-center sm:gap-3">
                  <span className="min-w-0 break-keep font-semibold">{r.name}</span>
                  <span className="text-xs text-ink-500 sm:text-sm sm:text-ink-600">
                    <span className="sm:hidden">{[isApt ? "공동주택" : KIND_LABEL[r.kind], r.region, `공고 ${r.open}`, `낙찰 ${r.n.toLocaleString()}`].filter(Boolean).join(" · ")}</span>
                    <span className="hidden sm:inline">{isApt ? "공동주택" : KIND_LABEL[r.kind]}</span>
                  </span>
                  <span className="hidden text-ink-600 sm:inline">{r.region ?? "-"}</span>
                  <span className="hidden text-right tabular-nums sm:inline">{r.open.toLocaleString()}</span>
                  <span className="hidden text-right tabular-nums sm:inline">{r.n.toLocaleString()}</span>
                </button>
              </li>
            ))}
            {list && !matches.length && <li className="px-4 py-4 text-sm text-ink-500">조건에 맞는 기관이 없습니다.</li>}
            {!list && <li className="px-4 py-4 text-sm text-ink-400">불러오는 중…</li>}
          </ul>
          {matches.length > shown && (
            <div className="border-t border-ink-100 p-3 text-center">
              <button type="button" className="btn-ghost text-sm" onClick={() => setShown((n) => n + PAGE)}>
                더 보기 ({shown.toLocaleString()} / {matches.length.toLocaleString()}곳)
              </button>
            </div>
          )}
        </section>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[320px_1fr]">
          <aside className="hidden min-w-0 lg:block">
            <p className="text-xs text-ink-500">{matches.length.toLocaleString()}곳 · {SORTS.find((s) => s.key === sort)?.label ?? SORTS[0].label}</p>
            <ul className="mt-2 max-h-[40rem] divide-y divide-ink-100 overflow-y-auto rounded-2xl border border-ink-100 bg-white">
              {matches.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => pick(r.id)} className={`flex w-full min-w-0 items-baseline justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-paper ${r.id === id ? "bg-mint-50" : ""}`}>
                    <span className="min-w-0 font-semibold">{r.name}</span>
                    <span className="shrink-0 text-xs text-ink-500">공고 {r.open} · 낙찰 {r.n.toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
          <div className="min-w-0">
            <button type="button" className="btn-ghost mb-3 text-sm" onClick={() => setParam({ id: "" })}>목록으로</button>
            {sum === undefined && <p className="card p-6 text-sm text-ink-400">불러오는 중…</p>}
            {sum === null && <p className="card p-6 text-sm text-ink-500">이 {isApt ? "단지" : "기관"}의 낙찰 기록을 찾지 못했습니다.</p>}
            {sum && (
              <AnalysisGate k={agencyKeyOf(src, id)} title={sum.name}>
                <AgencyDetail s={sum} aid={other ? id : agencyId(sum.name)} bids={bids.filter((b) => b.demandAgency === sum.name)} hrefOf={other ? hrefOf : undefined} />
              </AnalysisGate>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function AgencyDetail({ s, aid, bids, hrefOf }: { s: AgencySummary; aid: string; bids: Bid[]; hrefOf?: (b: Bid) => string }) {
  const src = useAnalysisSrc();
  const other = isOther(src);
  const recentN = s.groups.reduce((a, g) => a + g.n, 0);
  const [bidsN, setBidsN] = useState(12);
  // 업종·기간 선택 (/agency-cut/{id}.json). 기본(전체 업종·최근 기간)은 발주처 요약 그대로. 주소 ?cat=업종&period=기간 으로 바로 열 수 있다
  const sp = useSearchParams();
  const initCat = CATEGORIES.indexOf((sp.get("cat") ?? "") as (typeof CATEGORIES)[number]);
  const initPeriod = sp.get("period") || RECENT;
  // 상세에서 '발주처 분석으로'로 돌아왔으면(back=1) 보던 스크롤 위치·펼친 업체를 되살린다
  const [ret] = useState(() => (typeof window !== "undefined" && sp.get("back") === "1" ? readAgencyReturn(aid) : null));
  const firmRef = useRef(ret?.firm ?? "");
  const [cutFile, setCut] = useState<AgencyCutFile | null | undefined>();
  // 낙찰 목록 (/agency-recent/{id}.json): 낙찰 목록·업체별 낙찰 사업이 함께 쓴다
  const [rec, setRec] = useState<AgencyRecentFile | null | undefined>();
  useEffect(() => {
    let alive = true;
    setRec(undefined);
    (other ? srcAgencyRecent(src as OtherSrc, aid) : loadJson<AgencyRecentFile>(`/agency-recent/${aid}.json`)).then((f) => alive && setRec(f)).catch(() => alive && setRec(null));
    return () => { alive = false; };
  }, [s]);
  const [cat, setCat] = useState(initCat);
  const [period, setPeriod] = useState(initPeriod);
  useEffect(() => {
    let alive = true;
    setCut(undefined); setCat(initCat); setPeriod(initPeriod);
    (other ? srcAgencyCut(src as OtherSrc, aid) : loadJson<AgencyCutFile>(`/agency-cut/${aid}.json`)).then((f) => alive && setCut(f)).catch(() => alive && setCut(null));
    return () => { alive = false; };
  }, [s]);
  // 업종·기간 자료는 사이트 용량 한도로 일부 기관만 있다. 없으면 낙찰 목록(최근 3년)으로 대신 만들어 조회 기간·업종 선택을 계속 보여 준다
  // (v1로 두어 소재지·추첨·비고·사정율은 발주처 요약 값을 쓴다)
  const fallback = cutFile === null && !!rec?.rows.length;
  const cut = useMemo<AgencyCutFile | null | undefined>(
    () => (cutFile !== null ? cutFile : rec === undefined ? undefined : rec?.rows.length ? { ...agencyCut(rec.rows), v: 1 } : null),
    [cutFile, rec],
  );
  const cats = useMemo(() => (cut ? cutCats(cut) : []), [cut]);
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  // 고른 기간·업종으로 다시 센 값 (cut 자료가 있으면 기본 기간도 이것으로 그린다)
  const full = useMemo(() => (cut ? cutStats(cut, cat, period, today) : null), [cut, cat, period, today]);
  // 기관 요약 칸은 업종과 상관없이 고른 기간만 따른다
  const ps = useMemo(() => (cut ? cutStats(cut, -1, period, today) : null), [cut, period, today]);
  const first = useMemo(() => (cut ? cutFirst(cut) : "2016-01-01"), [cut]);
  const cutYears = useMemo(() => (cut ? [...new Set(cut.rows.map((r) => Math.floor(r[0] / 10000)))].sort((a, b) => b - a).slice(0, 11).map(String) : []), [cut]);
  const [from, to] = periodRange(cut ? period : RECENT, today, first);
  const rt = rangeText(from, to);
  const label = [cat >= 0 ? CATEGORIES[cat] : "", rt].filter(Boolean).join(" · ");
  const isDefault = period === RECENT && cat < 0;
  const view = full ? { groups: full.groups, winners: full.winners.map(([n, c, a]) => [n, c, a] as [string, number, number]), ranked: isDefault ? s.ranked : ([] as [string, number][]) } : s;
  const y1 = Number(from.slice(0, 4)), y2 = Number(to.slice(0, 4));
  const yearRows = (full && !(fallback && cat < 0) ? full.years : s.years).filter(([y]) => y >= y1 && y <= y2);
  // v2 자료면 사정율·소재지·추첨·비고도 기간·업종으로, 아니면 발주처 요약(최근 3년)
  const v2 = !!full?.extra;
  const extra = v2 ? full!.extra! : s;
  const extraLabel = v2 ? label : rangeText(periodRange(RECENT, today)[0], today);
  const onDetailClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    if (!a || !/\/awards\/view/.test(a.getAttribute("href") ?? "")) return;
    saveAgencyReturn({ id: aid, period, cat: cat >= 0 ? CATEGORIES[cat] : "", y: window.scrollY, firm: firmRef.current });
  };
  return (
    <div className="space-y-6" onClickCapture={onDetailClick}>
      <RestoreScroll y={ret?.y} ready={cut !== undefined && rec !== undefined} />
      {cut && cut.rows.length > 0 && (
        <section className="card p-4 sm:p-5" aria-label="조회 기간 선택">
          <p className="label">조회 기간</p>
          <PeriodChips opts={fallback ? [RECENT, ...cutYears] : [RECENT, "all", ...cutYears]} value={period} onChange={setPeriod} />
          <DateRange value={[from, to]} min={first} max={today} onChange={(a, b) => setPeriod(rangeKey(a, b))} className="mt-3" />
          <p className="mt-2 text-xs leading-relaxed text-ink-500">조회 기간은 낙찰일({other ? `${srcLabel(src)} 개찰일` : "나라장터 최종낙찰일, 없으면 개찰일"}) 기준이며 시작일과 종료일을 모두 포함합니다. 아래 모든 내용이 이 기간으로 바뀝니다(지금 공고 제외).{fallback && <> 이 기관은 최근 {RECENT_AWARD_YEARS}년 낙찰 안에서 고를 수 있습니다.</>}</p>
        </section>
      )}

      <section className="card p-6">
        <h2 className="text-2xl font-extrabold tracking-tight"><AgencyLogo name={s.name} size={30} maxW={170} className="mr-3 -mt-1" />{s.name}</h2>
        <p className="mt-1 text-sm text-ink-500">{rt} · {srcLabel(src)} 낙찰 {(ps ? ps.n : recentN).toLocaleString()}건</p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile k="낙찰" v={`${(ps ? ps.n : recentN).toLocaleString()}건`} />
          <Tile wide k="낙찰금액" v={won(ps ? ps.amount : s.groups.reduce((a, g) => a + g.amount, 0))} />
          <Tile k="단독 참가 비율" v={`${Math.round((ps ? ps.single : s.single) * 100)}%`} sub="참가 1곳 낙찰" />
          <Tile k="지금 공고" v={`${bids.length}건`} sub="기간과 무관, 마감 전" />
        </dl>
      </section>

      {cut && cats.length > 0 && (
        <section className="card p-4 sm:p-5" aria-label="업종 선택">
          <label className="label" htmlFor="ag-cut-cat">업종</label>
          <select id="ag-cut-cat" className="input" value={cat} onChange={(e) => setCat(Number(e.target.value))}>
            <option value={-1}>전체 업종</option>
            {cats.map(([c, n]) => <option key={c} value={c}>{CATEGORIES[c]} ({n.toLocaleString()}건)</option>)}
          </select>
          {full && cat >= 0 && (
            <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Tile k="낙찰" v={`${full.n.toLocaleString()}건`} sub={label} />
              <Tile wide k="낙찰금액" v={won(full.amount)} />
              <Tile k="낙찰받은 업체" v={`${full.firms.toLocaleString()}곳`} sub={`단독 참가 ${Math.round(full.single * 100)}%`} />
            </dl>
          )}
          <p className="mt-2 text-xs leading-relaxed text-ink-500">업종을 고르면 아래 내용이 고른 기간과 업종으로 바뀝니다. 낙찰 목록과 유찰·재입찰은 기간만 따릅니다.</p>
        </section>
      )}

      <section className="card p-6">
        <h3 className="font-bold">연도별 낙찰{cat >= 0 && full && <span className="text-sm font-normal text-ink-400"> {CATEGORIES[cat]}</span>}</h3>
        <YearChart years={yearRows.slice(-11)} title={rt} />
        <GroupShare s={view} period={label} />
      </section>

      <MethodTable s={view} period={label} />

      <WinnersCard treemap s={view} total={full?.firms} period={label} initialFirm={ret?.firm} onFirm={(n) => { firmRef.current = n; }} firmDetail={(name, count) => <FirmAwards id={aid} rec={rec} name={name} count={count} cat={cat} range={{ from, to }} />} />

      <AssessCard s={v2 ? { assess: full!.assess } : s} period={extraLabel} none={other ? `${srcLabel(src)}는 기초금액·예정가격을 공개하지 않아 사정율(예정가격 ÷ 기초금액)을 계산할 수 없습니다.` : undefined} />

      <FailCard fail={s.fail} range={{ from, to, label: rt }} agency={{ id: aid, name: s.name }} src={src} />

      <RegionCard s={extra} period={extraLabel} />

      <DrawCard s={extra} period={extraLabel} />

      <AgencyNetwork s={s} winners={full ? full.winners : undefined} period={label} />

      {bids.length > 0 && (
        <section className="card p-6">
          <h3 className="font-bold">이 기관의 지금 공고</h3>
          <div className="mt-3 space-y-3">
            {[...bids].sort((a, b) => a.closeAt.localeCompare(b.closeAt)).slice(0, bidsN).map((b) => <BidRow key={b.id} bid={b} href={hrefOf?.(b)} />)}
          </div>
          <MoreButton left={bids.length - bidsN} step={12} unit="건" onClick={() => setBidsN((v) => v + 12)} />
        </section>
      )}

      <RecentAwards s={s} aid={aid} rec={rec} range={{ from, to, label: rt }} />
    </div>
  );
}

const dotDate = (d: string) => d.replace(/-/g, ".");
/** "기간 : yyyy.mm.dd~yyyy.mm.dd" */
export const rangeText = (from: string, to: string) => `기간 : ${dotDate(from)}~${dotDate(to)}`;

/** 최근 낙찰 (/agency-recent/{id}.json, 최근 RECENT_AWARD_YEARS년)을 고른 기간으로 거른다. 항목을 누르면 낙찰 상세(참가 업체 전체 순위·복수예비가격)로 간다. 자료가 없으면 요약의 최근 20건 */
function RecentAwards({ s, aid: id, rec, range }: { s: AgencySummary; aid: string; rec: AgencyRecentFile | null | undefined; range: { from: string; to: string; label: string } }) {
  const src = useAnalysisSrc();
  const [n, setN] = useState(20);
  useEffect(() => setN(20), [id]);
  const all: [string, string, string, string, string, number, number, number, string][] = rec
    ? rec.rows.map((r) => [r[0], r[1], r[2], r[3], r[7], r[4], r[5], r[6], r[12]])
    : rec === null ? s.recent : [];
  const items = all.filter((x) => x[2] >= range.from && x[2] <= range.to);
  const total = items.length;
  // 목록 자료는 최근 몇 년치만 있다: 기간이 그보다 앞서면 알린다
  const short = rec && range.from < rec.from ? rec.from : rec === null && s.recent.length ? s.recent[s.recent.length - 1][2] : "";
  return (
    <section className="card p-6">
      <h3 className="font-bold">낙찰 목록 <span className="text-sm font-normal text-ink-400">{range.label} · {total.toLocaleString()}건</span></h3>
      {rec === undefined && <p className="mt-3 text-sm text-ink-400">불러오는 중…</p>}
      {rec !== undefined && items.length === 0 && <p className="mt-3 text-sm text-ink-500">이 기간 낙찰 목록이 없습니다.</p>}
      <div className="mt-3 space-y-3">
        {items.slice(0, n).map(([no, title, date, biz, m, amount, rate, bidders, winner]) => (
          <AwardRow key={no} href={awardViewHref(src, id, no)} rateLabel={isOther(src) ? "1순위 투찰률" : undefined} agency={s.name} title={title} date={date} biz={biz} method={METHOD_NAME[m as keyof typeof METHOD_NAME] ?? ""} amount={amount} rate={rate} bidders={bidders} winner={winner} />
        ))}
      </div>
      <MoreButton left={items.length - n} step={50} unit="건" onClick={() => setN((v) => v + 50)} />
      {short && <p className="mt-2 text-xs text-ink-500">낙찰 목록은 {dotDate(short)}부터 담고 있어, 그 앞 낙찰은 목록에 없습니다. 위 집계는 고른 기간 전체입니다.</p>}
      <p className="mt-2 text-xs text-ink-400">{src === "apt" ? "공고를 누르면 응찰 업체와 낙찰금액을 볼 수 있습니다." : isOther(src) ? "공고를 누르면 개찰 상위 5위 업체와 투찰금액을 볼 수 있습니다." : "공고를 누르면 참가 업체 전체 개찰 순위와 투찰금액, 복수예비가격을 볼 수 있습니다."}</p>
    </section>
  );
}

/** 낙찰 카드: '이 기관의 지금 공고'(BidRow)와 같은 모양. 낙찰일·업무·계약방법 칩, 사업명, 기관·낙찰 업체, 오른쪽 낙찰금액 */
/** fail 이 있으면 유찰 카드 (개찰일·유찰 사유, 오른쪽 '유찰') — 낙찰 공고 찾기(AwardFinder)가 쓴다 */
export function AwardRow({ href, agency, title, date, biz, method, amount, rate, bidders, winner, fail, no, rateLabel = "낙찰률" }: { href: string; agency: string; title: string; date: string; biz: string; method: string; amount: number; rate: number; bidders: number; winner: string; fail?: string; no?: string; rateLabel?: string }) {
  return (
    <Link href={href} className="group grid w-full min-w-0 grid-cols-1 gap-3 rounded-2xl border border-ink-100 bg-white p-4 text-left transition hover:border-mint hover:shadow-card sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {fail !== undefined
            ? <span className="chip border-coral/30 bg-coral-100/60 text-coral">유찰{fail ? ` · ${fail}` : ""} {dotDate(date)}</span>
            : <span className="chip border-mint/30 bg-mint-100/60 text-mint-700">낙찰 {dotDate(date)}</span>}
          {biz && <span className="chip">{biz}</span>}
          {method && <span className="chip">{method}</span>}
          {bidders > 0 && <span className="chip">{bidders.toLocaleString()}곳 참가</span>}
        </div>
        <p className="mt-2 text-[16px] font-semibold leading-snug group-hover:text-mint-600 [overflow-wrap:anywhere]">{title}</p>
        <p className="mt-1 text-sm text-ink-500">
          <AgencyLogo name={agency} size={16} maxW={72} className="mr-1.5 -mt-0.5" />
          {agency}{winner ? ` · 낙찰 ${winner}` : ""}
        </p>
        {no && <p className="mt-0.5 text-xs text-ink-400">공고번호 {no}</p>}
      </div>
      <div className="sm:text-right">
        {fail !== undefined ? <p className="text-sm font-semibold text-coral">유찰</p> : amount > 100 ? <p className="text-lg font-bold tabular-nums">{won(amount)}</p> : <p className="text-sm text-ink-400">낙찰금액 없음</p>}
        <p className="text-xs text-ink-300">{rate ? `${rateLabel} ${pct(rate)}` : ""}</p>
      </div>
    </Link>
  );
}

/** back=1 로 돌아왔을 때 자료가 다 그려지면 저장해 둔 스크롤 위치로 (높이가 모자라면 잠깐 더 기다린다) */
function RestoreScroll({ y, ready }: { y?: number; ready: boolean }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !ready || !y) return;
    done.current = true;
    let tries = 0;
    const go = () => {
      if (document.documentElement.scrollHeight >= y + innerHeight || tries++ > 40) { window.scrollTo({ top: y }); return; }
      setTimeout(go, 100);
    };
    requestAnimationFrame(go);
  }, [y, ready]);
  return null;
}

/** 낙찰받은 업체 순위에서 고른 업체가 이 기관에서 낙찰받은 사업 (고른 기간·업종, 낙찰 목록 자료 안에서) */
function FirmAwards({ id, rec, name, count, cat, range }: { id: string; rec: AgencyRecentFile | null | undefined; name: string; count: number; cat: number; range: { from: string; to: string } }) {
  const src = useAnalysisSrc();
  const [n, setN] = useState(50);
  if (rec === undefined) return <p className="mt-2 text-xs text-ink-400">불러오는 중…</p>;
  const rows = (rec?.rows ?? [])
    .filter((r) => r[12] === name && r[2] >= range.from && r[2] <= range.to && (cat < 0 || r[15] === cat))
    .sort((a, b) => b[2].localeCompare(a[2]));
  return (
    <div className="mt-2 rounded-xl border border-ink-100 bg-white px-3 py-2">
      <p className="text-xs font-semibold text-ink-500">{name} 낙찰 사업 {rows.length.toLocaleString()}건{rows.length < count ? ` (전체 ${count.toLocaleString()}건 중 목록 자료에 있는 것)` : ""}</p>
      {rows.length === 0 && <p className="mt-1 text-xs text-ink-500">낙찰 목록 자료에 이 업체의 사업이 없습니다.</p>}
      <ul className="mt-1 divide-y divide-ink-100">
        {rows.slice(0, n).map((r) => (
          <li key={r[0]} className="min-w-0">
            <Link href={awardViewHref(src, id, r[0])} className="group -mx-1 block rounded-lg px-1 py-1.5 text-sm hover:bg-paper">
              <p className="font-semibold group-hover:underline">{r[1]}</p>
              <p className="text-xs text-ink-500">{[r[2], `${r[3]} ${METHOD_NAME[r[7]] ?? ""}`, r[4] > 100 ? `낙찰금액 ${won(r[4])}${r[5] ? ` (낙찰률 ${pct(r[5])})` : ""}` : r[5] ? `낙찰률 ${pct(r[5])}` : "", r[6] ? `${r[6]}곳 참가` : ""].filter(Boolean).join(" · ")}</p>
            </Link>
          </li>
        ))}
      </ul>
      <MoreButton left={rows.length - n} step={50} unit="건" onClick={() => setN((v) => v + 50)} />
      {rows.length < count && rec && <p className="mt-1 text-xs text-ink-400">낙찰 목록 자료는 {dotDate(rec.from)}부터라 그 앞 낙찰은 빠집니다.</p>}
    </div>
  );
}

/** wide: 원 단위 전체 금액은 휴대폰에서 두 칸을 쓴다 */
export function Tile({ k, v, sub, wide }: { k: string; v: string; sub?: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 rounded-xl bg-paper px-3 py-2${wide ? " col-span-2" : ""}`}>
      <dt className="text-xs text-ink-500">{k}</dt>
      <dd className="mt-0.5 text-lg font-bold tabular-nums [overflow-wrap:anywhere]">{v}</dd>
      {sub && <dd className="text-xs text-ink-400">{sub}</dd>}
    </div>
  );
}

/** 최근 기간 업무·계약방법별 낙찰 건수 비중 (한 줄 막대) */
export function GroupShare({ s, period }: { s: Pick<AgencySummary, "groups">; period?: string }) {
  const gs = s.groups.slice(0, 4);
  const rest = s.groups.slice(4).reduce((a, g) => a + g.n, 0);
  const total = gs.reduce((a, g) => a + g.n, 0) + rest;
  if (!total) return null;
  const parts = [...gs.map((g, i) => ({ label: `${g.biz} ${METHOD_NAME[g.method]}`, n: g.n, color: CHART.cat[i] })), ...(rest ? [{ label: "그 밖", n: rest, color: CHART.ref }] : [])];
  return (
    <div className="mt-5">
      <p className="text-sm font-semibold">업무·계약방법 비중 <span className="font-normal text-ink-400">{period ?? periodLabel(RECENT)} {total.toLocaleString()}건</span></p>
      <div className="mt-2 flex h-3 gap-0.5 overflow-hidden rounded-full">
        {parts.map((p) => <span key={p.label} title={`${p.label} ${p.n.toLocaleString()}건`} style={{ width: `${(p.n / total) * 100}%`, background: p.color }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-500">
        {parts.map((p) => <li key={p.label} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />{p.label} {Math.round((p.n / total) * 100)}% ({p.n.toLocaleString()}건)</li>)}
      </ul>
    </div>
  );
}

/** 관계도: 기관 ― 자주 낙찰받은 업체 */
function AgencyNetwork({ s, winners, period }: { s: AgencySummary; winners?: [string, number, number, ...unknown[]][]; period?: string }) {
  const g = useMemo(() => {
    const nodes: NetNode[] = [{ id: "ag", label: s.name, group: "ag", weight: s.n, tip: [s.name, `낙찰 ${s.n.toLocaleString()}건`] }];
    const edges: NetEdge[] = [];
    for (const [n, c, a] of (winners ?? s.winners).slice(0, 10)) {
      nodes.push({ id: `w:${n}`, label: n, group: "win", weight: c, tip: [n, `낙찰 ${c}건 · ${won(a)}`] });
      edges.push({ a: "ag", b: `w:${n}`, w: c });
    }
    return { nodes, edges };
  }, [s, winners]);
  if (g.nodes.length < 3) return null;
  return (
    <section className="card p-6">
      <h3 className="font-bold">업체 관계도 <span className="text-sm font-normal text-ink-400">{period ?? periodLabel(RECENT)}, 원 크기 = 낙찰 건수</span></h3>
      <NetworkGraph
        nodes={g.nodes} edges={g.edges} centerId="ag" ariaLabel="수요기관과 낙찰받은 업체 관계도"
        groups={[{ key: "win", label: "낙찰받은 업체 순위", color: CHART.cat[0] }]}
      />
      <p className="mt-2 text-xs leading-relaxed text-ink-500">낙찰받은 업체 순위 1~10위를 기관에 바로 잇습니다.<br />원을 누르면 이어진 곳만 진하게 보입니다.</p>
    </section>
  );
}

/** 업무·계약방법별 낙찰률·참가업체 (최근 기간). 업종별 분석도 같이 쓴다 */
export function MethodTable({ s, period }: { s: Pick<AgencySummary, "groups">; period?: string }) {
  const [allGroups, setAllGroups] = useState(false);
  // 2026-11-29 이후 요약에만 있는 칸 (협상 낙찰자 기술 평가점수, 낙찰하한선 미달 비율)
  const hasTech = s.groups.some((g) => g.tech !== undefined);
  const hasUnder = s.groups.some((g) => g.under !== undefined);
  return (
    <section className="card p-6">
      <h3 className="font-bold">계약방법별 낙찰 <span className="text-sm font-normal text-ink-400">{period ?? periodLabel(RECENT)}</span></h3>
      <div className="mt-3 overflow-x-auto">
        <table className="table-x min-w-[520px]">
          <thead className="text-xs text-ink-500">
            <tr><th className="py-1.5">업무·계약방법</th><th>건수</th><th>낙찰률 가운데 (25~75%)</th><th>하한율 위 폭</th><th>참가업체</th>{hasUnder && <th>하한선 미달</th>}{hasTech && <th>낙찰자 기술점수</th>}</tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {(allGroups ? s.groups : s.groups.slice(0, 8)).map((g) => (
              <tr key={g.label}>
                <td className="py-2 font-semibold">{g.biz} {METHOD_NAME[g.method]}</td>
                <td className="tabular-nums">{g.n.toLocaleString()}</td>
                <td className="tabular-nums">{g.rate ? `${pct(g.rate[1])} (${pct(g.rate[0], 2)}~${pct(g.rate[2], 2)})` : "-"}</td>
                <td className="tabular-nums">{g.gap !== undefined ? `${g.gap >= 0 ? "+" : ""}${g.gap.toFixed(3)}%p` : "-"}</td>
                <td className="tabular-nums">{g.bidders ? `${g.bidders}곳` : "-"}</td>
                {hasUnder && <td className="tabular-nums">{g.under !== undefined ? `${Math.round(g.under * 1000) / 10}%` : "-"}</td>}
                {hasTech && <td className="tabular-nums">{g.tech !== undefined ? `${g.tech}점` : "-"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!allGroups && <MoreButton left={s.groups.length - 8} step={s.groups.length - 8} unit="개" onClick={() => setAllGroups(true)} />}
      <p className="mt-2 text-xs text-ink-400">하한율 위 폭은 낙찰률에서 그 공고 낙찰하한율을 뺀 값의 가운데 값입니다.<br />참가업체는 가운데 값입니다.{hasUnder ? " 하한선 미달은 참가업체 중 낙찰하한선에 못 미친 업체 비율입니다." : ""}{hasTech ? " 기술점수는 협상 낙찰자 기술 평가점수의 가운데 값입니다." : ""}</p>
    </section>
  );
}

export type WinnersBy = "count" | "amount";

/** 조회 기간 칩 (최근 기간·전체·연도). 칸이 모자라면 다음 줄로 넘긴다 (발주처·업종별 분석 공통) */
export function PeriodChips({ opts, value, onChange, className = "" }: { opts: string[]; value: string; onChange: (p: string) => void; className?: string }) {
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`} role="group" aria-label="조회 기간">
      {opts.map((p) => (
        <button key={p} type="button" aria-pressed={p === value} onClick={() => onChange(p)} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${p === value ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
          {periodLabel(p)}
        </button>
      ))}
    </div>
  );
}

/** 조회 기간 시작일·종료일 달력. 한쪽을 바꾸면 다른 쪽을 넘지 않게 맞춘다 */
export function DateRange({ value: [from, to], min, max, onChange, className = "" }: { value: [string, string]; min: string; max: string; onChange: (from: string, to: string) => void; className?: string }) {
  const set = (a: string, b: string) => { if (a && b) onChange(a, b); };
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2 sm:max-w-md ${className}`}>
      <div className="min-w-0">
        <label className="text-xs text-ink-500" htmlFor="period-from">시작일</label>
        <input id="period-from" type="date" className="input mt-1 min-w-0" value={from} min={min} max={max} onChange={(e) => set(e.target.value, e.target.value > to ? e.target.value : to)} />
      </div>
      <span className="pb-2.5 text-ink-400">~</span>
      <div className="min-w-0">
        <label className="text-xs text-ink-500" htmlFor="period-to">종료일</label>
        <input id="period-to" type="date" className="input mt-1 min-w-0" value={to} min={min} max={max} onChange={(e) => set(e.target.value < from ? e.target.value : from, e.target.value)} />
      </div>
    </div>
  );
}

/** 자주 낙찰받은 업체 제목 줄 + 낙찰 건수 순·낙찰 금액 순 고르기 (발주처·업종별 분석 공통) */
export function WinnersHead({ period, by, setBy }: { period: string; by: WinnersBy; setBy: (b: WinnersBy) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h3 className="font-bold">낙찰받은 업체 순위 <span className="text-sm font-normal text-ink-400">{period}</span></h3>
      <WinnersSort by={by} setBy={setBy} />
    </div>
  );
}

/** 낙찰 건수 순·낙찰 금액 순 고르기 */
export function WinnersSort({ by, setBy, className = "" }: { by: WinnersBy; setBy: (b: WinnersBy) => void; className?: string }) {
  return (
    <div className={`flex shrink-0 gap-1.5 ${className}`} role="group" aria-label="정렬 기준">
      {([["count", "낙찰 건수 순"], ["amount", "낙찰 금액 순"]] as const).map(([k, t]) => (
        <button key={k} type="button" aria-pressed={k === by} onClick={() => setBy(k)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${k === by ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** [이름, 건수, 금액, ...] 목록을 고른 기준으로 정렬해 TOP_WINNERS곳 */
export function sortWinners<T extends [string, number, number, ...unknown[]]>(rows: T[], by: WinnersBy, k = TOP_WINNERS): T[] {
  return [...rows].sort((a, b) => (by === "amount" ? b[2] - a[2] || b[1] - a[1] : b[1] - a[1] || b[2] - a[2])).slice(0, k);
}

/**
 * 자주 낙찰받은 업체 막대 목록: 고른 기준으로 정렬해 TOP_WINNERS곳, 그 뒤는 더 보기·업체 이름 찾기.
 * total: 이 기간 낙찰받은 업체 수(알면). loadMore: 더 긴 목록을 불러오는 함수(있으면 더 보기·찾기 때 부른다)
 */
export function WinnersList({ rows, by, total, loadMore, loading, findId, firmDetail, initialFirm, onFirm }: { rows: [string, number, number, ...unknown[]][]; by: WinnersBy; total?: number; loadMore?: () => void; loading?: boolean; findId: string; firmDetail?: (name: string, count: number) => ReactNode; initialFirm?: string; onFirm?: (name: string) => void }) {
  const [openFirm, setOpenFirmState] = useState(initialFirm ?? "");
  const setOpenFirm = (f: (v: string) => string) => setOpenFirmState((v) => { const nv = f(v); onFirm?.(nv); return nv; });
  const sorted = useMemo(() => sortWinners(rows, by, rows.length), [rows, by]);
  const m = useMoreList(sorted, (r) => r[0], TOP_WINNERS, by);
  const canLoad = !!loadMore && !loading;
  const all = total ?? rows.length;
  if (!rows.length) return null;
  return (
    <>
      {(all > TOP_WINNERS || rows.length > TOP_WINNERS) && <ListFind id={findId} q={m.q} setQ={m.setQ} placeholder="업체 이름으로 찾기" onFocus={canLoad ? loadMore : undefined} />}
      <HBarList rows={m.visible.map(({ row: [n, c, a, dt], rank }) => ({
        label: `${rank}. ${n}`, value: by === "amount" ? a : c,
        text: by === "amount" ? `${won(a)} · ${c.toLocaleString()}건` : `${c.toLocaleString()}건 · ${won(a)}`,
        title: typeof dt === "string" && dt ? `최근 낙찰 ${dt}` : undefined,
        ...(firmDetail ? { onToggle: () => setOpenFirm((v) => (v === n ? "" : n)), open: openFirm === n, detail: openFirm === n ? firmDetail(n, c) : undefined } : {}),
      }))} />
      {m.searching && !m.matched && !loading && <p className="mt-3 text-sm text-ink-500">찾는 업체가 목록에 없습니다.</p>}
      <MoreButton
        left={m.left || (canLoad && rows.length < all ? all - rows.length : 0)} step={m.step} loading={loading}
        onClick={() => { if (!m.left && canLoad) loadMore!(); m.more(); }}
      />
      {!loadMore && rows.length < all && (m.searching || !m.left) && (
        <p className="mt-2 text-xs text-ink-500">낙찰받은 업체 {all.toLocaleString()}곳 중 {by === "amount" ? "낙찰금액이 큰" : "낙찰이 많은"} {rows.length.toLocaleString()}곳까지 담았습니다.</p>
      )}
    </>
  );
}

/** 자주 낙찰받은 업체·개찰 상위 업체 (최근 기간) */
export function WinnersCard({ s, period, total, treemap, firmDetail, initialFirm, onFirm }: { s: { winners: [string, number, number, ...unknown[]][]; ranked: [string, number][] }; period?: string; total?: number; treemap?: boolean; firmDetail?: (name: string, count: number) => ReactNode; initialFirm?: string; onFirm?: (name: string) => void }) {
  const [by, setBy] = useState<WinnersBy>("count");
  return (
    <section className="card p-6">
      <WinnersHead period={period ?? periodLabel(RECENT)} by={by} setBy={setBy} />
      <WinnersList rows={s.winners} by={by} total={total} findId="ag-win-q" firmDetail={firmDetail} initialFirm={initialFirm} onFirm={onFirm} />
      {firmDetail && s.winners.length > 0 && <p className="mt-2 text-xs text-ink-400">업체 이름을 누르면 이 기관에서 낙찰받은 사업 목록이 펼쳐집니다.</p>}
      <RankedLine ranked={s.ranked} />
      {treemap && <WinnersTreemap rows={s.winners} total={total} />}
    </section>
  );
}

/** 낙찰업체 전체의 낙찰 비중을 면적으로. 건수·금액 기준을 따로 고른다 */
function WinnersTreemap({ rows, total }: { rows: [string, number, number, ...unknown[]][]; total?: number }) {
  const [by, setBy] = useState<WinnersBy>("count");
  const items = useMemo(() => sortWinners(rows, by, rows.length).map(([n, c, a, dt]): TreeItem => ({
    key: n, label: n, value: by === "amount" ? a : c,
    sub: by === "amount" ? won(a) : `${c.toLocaleString()}건`,
    tip: [n, `낙찰 ${c.toLocaleString()}건`, `낙찰금액 ${won(a)}`, ...(typeof dt === "string" && dt ? [`최근 낙찰 ${dt}`] : [])],
  })), [rows, by]);
  if (items.length < 2) return null;
  const partial = total !== undefined && total > rows.length;
  return (
    <div className="mt-5 border-t border-ink-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">낙찰업체 전체 비중 <span className="font-normal text-ink-400">칸 넓이 = {by === "amount" ? "낙찰금액" : "낙찰 건수"}</span></p>
        <MetricToggle value={by} onChange={setBy} options={[["count", "건수"], ["amount", "금액"]]} />
      </div>
      <Treemap items={items} ariaLabel={`낙찰업체별 ${by === "amount" ? "낙찰금액" : "낙찰 건수"} 비중`} />
      <p className="mt-2 text-xs leading-relaxed text-ink-500">
        {partial ? `낙찰받은 업체 ${total!.toLocaleString()}곳 중 자료에 담긴 ${rows.length.toLocaleString()}곳으로 그렸습니다.` : `낙찰받은 업체 ${rows.length.toLocaleString()}곳 전체로 그렸습니다.`}
        {items.length > 30 && " 앞 30곳 뒤는 '기타'로 묶었습니다. 기타 칸은 넓이를 그림의 10% 이하로 줄여 그렸고, 실제 비중은 칸 안 숫자로 적었습니다. 기타를 누르면 그 안을 펼쳐 봅니다."}
      </p>
    </div>
  );
}

/** 개찰 1~5위에 자주 든 업체(낙찰 제외): 앞 6곳, 나머지는 펼쳐 본다 */
export function RankedLine({ ranked }: { ranked: [string, number][] }) {
  return <NameCountLine label="개찰 1~5위에 자주 든 업체(낙찰 제외)" items={ranked} />;
}

/** 사정율 분포 (예정가격 ÷ 기초금액) */
export function AssessCard({ s, period, none }: { s: Pick<AgencySummary, "assess">; period?: string; none?: string }) {
  const st = useMemo(() => assessStats(s.assess, undefined), [s]);
  return (
    <section className="card p-6">
      <h3 className="font-bold">사정율 분포 <span className="text-sm font-normal text-ink-400">예정가격 ÷ 기초금액{period ? `, ${period}` : ""}</span></h3>
      {st ? (
        <>
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile k="표본" v={`${st.n.toLocaleString()}건`} sub={`${st.from} ~ ${st.to}`} />
            <Tile k="가운데 값" v={pct(st.q[2])} sub={`${pct(st.q[1], 2)} ~ ${pct(st.q[3], 2)}`} />
            <Tile k="최근 10건 평균" v={pct(st.recent)} />
            <Tile k="낙찰자 사정율" v={st.winner ? pct(st.winner.q[1]) : "자료 없음"} sub={st.winner ? `${st.winner.n}건 가운데 값` : undefined} />
          </dl>
          <AssessDistWide st={st} />
          {st.windows.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-semibold">낙찰이 많이 몰린 구간</p>
              <ol className="mt-2 grid gap-2 sm:grid-cols-3">
                {st.windows.map((w, i) => (
                  <li key={w.lo} className="rounded-xl bg-paper px-3 py-2 text-sm">
                    <span className="font-bold tabular-nums">{i + 1}. {pct(w.lo, 2)} ~ {pct(w.hi, 2)}</span>
                    <span className="block text-xs text-ink-500">표본 {w.n}건 · 최근 가중 {Math.round(w.share * 100)}%</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      ) : <p className="mt-3 text-sm text-ink-500">{none ?? "예정가격·기초금액이 공개된 낙찰이 적어 분포를 만들지 못했습니다."}</p>}
    </section>
  );
}
