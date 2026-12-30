"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { APT_CATEGORIES, APT_REGIONS, type AptBid, type AptBidsFile, type AptCategory } from "@/lib/apt";
import { shortDate, won } from "@/lib/format";
import { aptBidHref } from "@/lib/links";
import { PredictHelpButton } from "./PredictHelpButton";
import { loadSiteJson } from "@/lib/useSiteJson";
import { CloseDdayBadge } from "./Badges";
import { CloseDay } from "./CloseDay";
import { Tile } from "./CategoryTiles";
import { BidsExplorerFallback } from "./BidsExplorer";
import { aptClosedLabel, EXCLUDE_CLOSED_LABEL } from "@/lib/openBid";
import { ArrowUpDown, BrushCleaning, Building, Droplets, Ellipsis, HardHat, LayoutGrid, Package, PlugZap, Shield, SprayCan, type LucideIcon } from "lucide-react";
import { useListState, hasListState, useRestored } from "@/lib/useListState";
import { SortButtons } from "@/components/SortButtons";
import { MORE_STEP, MoreButton } from "@/components/MoreButton";
import type { ListVerdict } from "@/lib/listEligibility";

/** 공동주택 입찰공고 업종별 선 아이콘 (공고 검색 업종 타일과 같은 모양) */
const APT_ICONS: Record<string, LucideIcon> = {
  청소: BrushCleaning,
  경비: Shield,
  소독: SprayCan,
  승강기유지: ArrowUpDown,
  전기안전관리: PlugZap,
  "정화조·저수조": Droplets,
  "기타 용역": Ellipsis,
  "주택관리(위탁)": Building,
  공사: HardHat,
  "물품·기타": Package,
};

/** 업종 타일 묶음: 나라장터 공고 검색과 같은 업무 구분 순서(용역·공사·물품). lg 에서는 11칸을 나눠 한 줄 */
const APT_GROUPS: { name: string; cats: AptCategory[]; span: string; cols: string }[] = [
  { name: "용역", cats: APT_CATEGORIES.filter((c) => c !== "공사" && c !== "물품·기타"), span: "lg:col-span-9", cols: "lg:grid-cols-9" },
  { name: "공사", cats: ["공사"], span: "lg:col-span-1", cols: "lg:grid-cols-1" },
  { name: "물품", cats: ["물품·기타"], span: "lg:col-span-1", cols: "lg:grid-cols-1" },
];

const PAGE = MORE_STEP;
/** 직전 낙찰을 비교하는 분야 (공사·기타는 단지마다 일이 달라 비교하지 않는다) */
const COMPARABLE = new Set<string>(["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"]);
const KEY = "bidmate.aptbids.v1";
type Sort = "close" | "new" | "amtDesc" | "amtAsc";
/** 카드에 보이는 금액(같은 단지 직전 계약, 없으면 비슷한 단지 기준 금액). 금액 없는 공고는 금액순에서 항상 뒤로 */
const amountOf = (b: AptBid) => b.prior?.amount ?? (COMPARABLE.has(b.category) ? b.ref?.amount : undefined) ?? 0;
const byAmount = (dir: 1 | -1) => (a: AptBid, b: AptBid) => Number(!amountOf(a)) - Number(!amountOf(b)) || dir * (amountOf(a) - amountOf(b));
interface Saved { cats: string[]; region: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const hoursLeft = (iso: string) => (new Date(iso).getTime() - Date.now()) / 3600e3;

/**
 * 공고 고르기 모드 (공동주택 입찰 예측 2단계): 나라장터 BidPicker 와 같은 역할.
 * judge 가 '불가'로 본 공고는 목록·건수에서 빼고, 카드를 누르면 onPick.
 */
export interface AptPicker {
  judge?: (b: AptBid) => ListVerdict;
  onPick: (b: AptBid) => void;
}

/** 공동주택 입찰공고 검색: 나라장터 입찰 공고 검색(BidsExplorer)과 같은 배치. 누르면 공고 상세(/apt-bids/view)로 간다 */
export function AptBidsExplorer({ picker }: { picker?: AptPicker } = {}) {
  // 고르기 모드는 목록 화면과 조건을 따로 둔다
  const ns = picker ? "aptpick" : "apt";
  const [data, setData] = useState<AptBidsFile | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useListState(`${ns}.q`, "");
  const [cats, setCats] = useListState<string[]>(`${ns}.cats`, []);
  const [region, setRegion] = useListState(`${ns}.region`, "");
  const [urgent, setUrgent] = useListState(`${ns}.urgent`, false);
  /** 지명경쟁(지명 업체만 참가) 공고 빼기, 기본 선택 */
  const [hideClosed, setHideClosed] = useListState(`${ns}.hideClosed`, true);
  const [rawSort, setSort] = useListState<Sort | "prior">(`${ns}.sort`, "new");
  // 예전 정렬 값 "직전 계약금액 높은순"(prior)은 금액 높은순으로 읽는다
  const sort: Sort = rawSort === "prior" ? "amtDesc" : rawSort;
  const [limit, setLimit] = useListState(`${ns}.limit`, PAGE);
  const restored = useRestored();

  useEffect(() => {
    loadSiteJson<AptBidsFile>("apt-bids-data.json").then(setData).catch(() => setError(true));
    if (picker) return;
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
      if (s && !hasListState("apt")) { setCats(s.cats ?? []); setRegion(s.region ?? ""); }
    } catch { /* 저장값이 없으면 기본 조건 */ }
  }, []);
  useEffect(() => {
    if (!picker) try { localStorage.setItem(KEY, JSON.stringify({ cats, region } satisfies Saved)); } catch { /* 저장 못 해도 화면은 그대로 */ }
    if (restored.current) setLimit(PAGE);
  }, [cats, region, restored, setLimit]);

  const judge = picker?.judge;
  const items = useMemo(() => {
    const xs = data?.items ?? [];
    return picker && judge ? xs.filter((b) => hoursLeft(b.closeAt) > 0 && judge(b).verdict !== "불가") : xs;
  }, [data, picker, judge]);
  const excluded = picker && judge ? (data?.items ?? []).filter((b) => hoursLeft(b.closeAt) > 0).length - items.length : 0;

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of items) if (hoursLeft(b.closeAt) > 0 && (!region || b.region === region) && (!hideClosed || !aptClosedLabel(b))) m.set(b.category, (m.get(b.category) ?? 0) + 1);
    return m;
  }, [items, region, hideClosed]);

  const shown = useMemo(() => {
    const all = q.trim().split(/\s+/).filter(Boolean);
    const words = all.filter((w) => !w.startsWith("-")).map(norm);
    const not = all.filter((w) => w.startsWith("-") && w.length > 1).map((w) => norm(w.slice(1)));
    const xs = items.filter((b) => {
      const left = hoursLeft(b.closeAt);
      if (left <= 0 || (urgent && left > 72)) return false;
      if (hideClosed && aptClosedLabel(b)) return false;
      if (cats.length && !cats.includes(b.category)) return false;
      if (region && b.region !== region) return false;
      const hay = norm(`${b.title} ${b.apt} ${b.classLabel} ${b.no}`);
      return words.every((w) => hay.includes(w)) && !not.some((w) => hay.includes(w));
    });
    const by: Record<Sort, (a: AptBid, b: AptBid) => number> = {
      close: (a, b) => a.closeAt.localeCompare(b.closeAt),
      new: (a, b) => b.postedAt.localeCompare(a.postedAt) || a.closeAt.localeCompare(b.closeAt),
      amtDesc: byAmount(-1),
      amtAsc: byAmount(1),
    };
    return xs.sort(by[sort]);
  }, [items, q, cats, region, urgent, hideClosed, sort]);

  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">공동주택 입찰공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!data) return <BidsExplorerFallback />;

  const toggle = (c: string) => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c]);
  return (
    <>
      {/* 나라장터 업종 타일(CategoryTiles)과 같은 모양: 업무 구분(용역·공사·물품) 묶음 이름 아래 타일 */}
      <section className="card mt-6 p-4 sm:p-5" aria-label="업종 선택">
        <p className="text-sm font-bold">업종으로 찾기 <span className="font-normal text-ink-400">여러 개 고를 수 있습니다</span></p>
        <div className="mt-3 grid gap-4 lg:grid-cols-[repeat(11,minmax(0,1fr))] lg:gap-x-2">
          {APT_GROUPS.map((g, i) => (
            <div key={g.name} className={g.span}>
              <p className="mb-1.5 text-xs font-semibold text-ink-400">{g.name}</p>
              <div className={`grid grid-cols-4 gap-1.5 sm:grid-cols-7 sm:gap-2 ${g.cols}`}>
                {i === 0 && <Tile icon={LayoutGrid} label="전체" title="전체 업종" count={[...counts.values()].reduce((a, b) => a + b, 0)} on={cats.length === 0} onClick={() => setCats([])} />}
                {g.cats.map((c) => (
                  <Tile key={c} icon={APT_ICONS[c] ?? Ellipsis} label={c} count={counts.get(c) ?? 0} on={cats.includes(c)} onClick={() => toggle(c)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <form
        key={`${q}|${region}|${urgent}|${hideClosed}`}
        className="card mt-3 grid min-w-0 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setQ(String(f.get("q") ?? ""));
          setRegion(String(f.get("region") ?? ""));
          setUrgent(!!f.get("urgent"));
          setHideClosed(!!f.get("hideClosed"));
          setLimit(PAGE);
        }}
      >
        <input name="q" defaultValue={q} placeholder="공고명, 단지명, 입찰번호 검색 (예: 경비, -재활용)" className="input min-w-0 sm:col-span-2 lg:col-span-1" aria-label="검색어" />
        <select name="region" defaultValue={region} className="input lg:w-32" aria-label="지역">
          <option value="">전체 지역</option>
          {APT_REGIONS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={urgent} className="h-4 w-4 accent-[#1F64C2]" /> 3일 내 마감
        </label>
        {picker ? <input type="hidden" name="hideClosed" value="1" /> : (
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="hideClosed" value="1" defaultChecked={hideClosed} className="h-4 w-4 accent-[#1F64C2]" /> {EXCLUDE_CLOSED_LABEL}
        </label>
        )}
        <button className="btn-primary">검색</button>
      </form>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">{picker ? `참가할 수 있는 공고 ${shown.length.toLocaleString()}건${excluded ? ` · 참가 조건이 맞지 않는 공고 ${excluded.toLocaleString()}건 제외` : ""}` : `${shown.length.toLocaleString()}건`}</p>
        <SortButtons value={sort} onChange={setSort} options={[ 
            ["new", "최신 공고순"], ["close", "마감 임박순"], ["amtDesc", "금액 높은순"], ["amtAsc", "금액 낮은순"],
          ] as const} />
      </div>
      <ul className="mt-3 space-y-3">
        {shown.slice(0, limit).map((b) => {
          if (!picker) return <AptRow key={b.no} bid={b} />;
          const v = picker.judge?.(b);
          return <AptRow key={b.no} bid={b} onPick={picker.onPick} note={v?.verdict === "확인 필요" ? `참가자격 확인 필요: ${v.reasons.join(" · ")}` : undefined} />;
        })}
        {shown.length === 0 && <li className="card p-10 text-center text-ink-500">검색 조건에 맞는 공고가 없습니다.</li>}
      </ul>
      <MoreButton shown={limit} total={shown.length} onMore={() => setLimit(limit + PAGE)} />
      {!picker && <p className="mt-6 text-xs leading-relaxed text-ink-300">
        직전 계약은 같은 단지·같은 업종의 최근 3개 연도 낙찰·수의계약 중 가장 최근 건입니다.<br />투찰 전 반드시 공고문 원문을 확인하세요.
      </p>}
    </>
  );
}

/** 공고 카드: 나라장터 BidRow 와 같은 모양. onPick 을 주면 고르기 버튼(공동주택 입찰 예측 2단계)이 된다 */
function AptRow({ bid: b, onPick, note }: { bid: AptBid; onPick?: (b: AptBid) => void; note?: string }) {
  const closed = aptClosedLabel(b);
  const cls = "group grid w-full min-w-0 grid-cols-1 gap-3 rounded-2xl border border-ink-100 bg-white p-4 text-left transition hover:border-mint hover:shadow-card sm:grid-cols-[1fr_auto] sm:items-center sm:p-5";
  const body = (
    <>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <CloseDdayBadge iso={b.closeAt} />
          <span className="chip">{b.category}</span>
          <span className="chip">{b.region || "전국"}</span>
          {b.award && <span className="chip">{b.award}</span>}
          {b.kind && b.kind !== "일반경쟁" && !closed && <span className="chip">{b.kind}</span>}
          {b.state !== "신규공고" && <span className="chip border-amber/40 bg-amber-100/60 text-ink">{b.state}</span>}
          {b.urgent && <span className="chip border-coral/30 bg-coral-100/60 text-coral">긴급</span>}
          {closed && <span className="chip border-coral/30 bg-coral-100/60 text-coral" title={closed}>참가 불가 · {closed.split(" · ")[1] ?? closed}</span>}
        </div>
        <p className="mt-2 text-[16px] font-semibold leading-snug group-hover:text-mint-600 [overflow-wrap:anywhere]">
          <CloseDay iso={b.closeAt} />
          {b.title}
        </p>
        <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{b.apt}{b.system ? ` · ${b.system}` : ""}{b.way ? ` ${b.way}` : ""}</p>
        {note && <p className="mt-1 text-xs font-medium text-ink-500">{note}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:flex-nowrap sm:justify-end sm:gap-5">
        <div className="sm:text-right">
          {b.prior ? (
            <p className="text-lg font-bold tabular-nums">{won(b.prior.amount)}</p>
          ) : COMPARABLE.has(b.category) && b.ref ? (
            <p className="text-lg font-bold tabular-nums text-ink-500">{won(b.ref.amount)}</p>
          ) : COMPARABLE.has(b.category) ? (
            <p className="whitespace-nowrap text-sm text-ink-300">직전 계약 자료 없음</p>
          ) : <p className="whitespace-nowrap text-sm text-ink-300">금액 비공개</p>}
          <p className="whitespace-nowrap text-xs text-ink-300">마감 {shortDate(b.closeAt)}{b.prior ? ` · ${b.prior.via === "수의계약" ? "직전 수의계약" : "직전 낙찰"}` : COMPARABLE.has(b.category) && b.ref ? " · 비슷한 단지 기준" : ""}</p>
        </div>
        {!onPick && !closed && <PredictHelpButton />}
      </div>
    </>
  );
  if (onPick) return <li className="min-w-0"><button type="button" onClick={() => onPick(b)} className={cls}>{body}</button></li>;
  return <li className="min-w-0"><Link href={aptBidHref(b.no)} className={cls}>{body}</Link></li>;
}
