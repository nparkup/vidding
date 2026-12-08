"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Ellipsis, HardHat, LayoutGrid, Package, Wrench, type LucideIcon } from "lucide-react";
import { NURI_BIZ, type NuriBid, type NuriBidsFile } from "@/lib/nuri";
import { shortDate, won } from "@/lib/format";
import { nuriBidHref } from "@/lib/links";
import { PredictHelpButton } from "./PredictHelpButton";
import { loadSiteJson } from "@/lib/useSiteJson";
import { CloseDdayBadge } from "./Badges";
import { CloseDay } from "./CloseDay";
import { Tile } from "./CategoryTiles";
import { EXCLUDE_CLOSED_LABEL, nuriClosedLabel } from "@/lib/openBid";
import { useListState, hasListState, useRestored } from "@/lib/useListState";
import { SortButtons } from "@/components/SortButtons";
import { AgencyLogo } from "./AgencyLogo";
import type { ListVerdict } from "@/lib/listEligibility";

const BIZ_ICONS: Record<string, LucideIcon> = { 용역: Wrench, 공사: HardHat, 물품: Package, 기타: Ellipsis };
const PAGE = 50;
const KEY = "bidmate.nuribids.v1";
type Sort = "close" | "new" | "budget" | "budgetAsc";
interface Saved { biz: string[]; region: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const hoursLeft = (iso: string) => (new Date(iso).getTime() - Date.now()) / 3600e3;
/** 참가가능지역의 시·도 */
const sidoOf = (r: string) => r.split(/\s+/)[0];

/**
 * 공고 고르기 모드 (누리장터 입찰 예측 2단계): 나라장터 BidPicker 와 같은 역할.
 * only 에 없는 공고(예측할 수 없는 공고)와 judge 가 '불가'로 본 공고는 목록·건수에서 빼고, 카드를 누르면 onPick.
 */
export interface NuriPicker {
  judge?: (b: NuriBid) => ListVerdict;
  only?: Set<string>;
  onPick: (b: NuriBid) => void;
}

/** 누리장터 민간 입찰공고 검색: 나라장터 입찰 공고 검색(BidsExplorer)과 같은 배치. 누르면 공고 상세(/nuri-bids/view)로 간다 */
export function NuriBidsExplorer({ picker }: { picker?: NuriPicker } = {}) {
  // 고르기 모드는 목록 화면과 조건을 따로 둔다
  const ns = picker ? "nuripick" : "nuri";
  const [data, setData] = useState<NuriBidsFile | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useListState(`${ns}.q`, "");
  const [biz, setBiz] = useListState<string[]>(`${ns}.biz`, []);
  const [region, setRegion] = useListState(`${ns}.region`, "");
  const [urgent, setUrgent] = useListState(`${ns}.urgent`, false);
  const [sheetOnly, setSheetOnly] = useListState(`${ns}.sheetOnly`, false);
  /** 참가 불가(수의시담·지명경쟁) 공고 빼기, 기본 선택 */
  const [hideClosed, setHideClosed] = useListState(`${ns}.hideClosed`, true);
  const [sort, setSort] = useListState<Sort>(`${ns}.sort`, "new");
  const [limit, setLimit] = useListState(`${ns}.limit`, PAGE);
  const restored = useRestored();

  useEffect(() => {
    loadSiteJson<NuriBidsFile>("nuri-bids-data.json").then(setData).catch(() => setError(true));
    if (picker) return;
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
      if (s && !hasListState("nuri")) { setBiz(s.biz ?? []); setRegion(s.region ?? ""); }
    } catch { /* 저장값이 없으면 기본 조건 */ }
  }, []);
  useEffect(() => {
    if (!picker) try { localStorage.setItem(KEY, JSON.stringify({ biz, region } satisfies Saved)); } catch { /* 저장 못 해도 화면은 그대로 */ }
    if (restored.current) setLimit(PAGE);
  }, [biz, region, restored, setLimit]);

  const judge = picker?.judge;
  const only = picker?.only;
  const open = useMemo(() => (data?.items ?? []).filter((b) => hoursLeft(b.closeAt) > 0 && (!hideClosed || !nuriClosedLabel(b))), [data, hideClosed]);
  const live = useMemo(() => (picker ? open.filter((b) => (!only || only.has(`${b.no}-${b.ord}`)) && (!judge || judge(b).verdict !== "불가")) : open), [open, picker, only, judge]);
  const excluded = open.length - live.length;
  const regions = useMemo(() => [...new Set(live.flatMap((b) => b.regions.map(sidoOf)))].sort(), [live]);
  /** 지역을 고르면 그 지역 제한 공고와 지역 제한이 없는 공고를 함께 보여 준다 */
  const inRegion = (b: NuriBid) => !region || !b.regions.length || b.regions.some((r) => sidoOf(r) === region);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of live) if (inRegion(b)) m.set(b.biz, (m.get(b.biz) ?? 0) + 1);
    return m;
  }, [live, region]);

  const shown = useMemo(() => {
    const all = q.trim().split(/\s+/).filter(Boolean);
    const words = all.filter((w) => !w.startsWith("-")).map(norm);
    const not = all.filter((w) => w.startsWith("-") && w.length > 1).map((w) => norm(w.slice(1)));
    const xs = live.filter((b) => {
      if (urgent && hoursLeft(b.closeAt) > 72) return false;
      if (sheetOnly && !b.sheet) return false;
      if (biz.length && !biz.includes(b.biz)) return false;
      if (!inRegion(b)) return false;
      const hay = norm(`${b.title} ${b.agency} ${b.category} ${b.no} ${b.licenseGroups.flat().map((r) => r.name).join(" ")}`);
      return words.every((w) => hay.includes(w)) && !not.some((w) => hay.includes(w));
    });
    const by: Record<Sort, (a: NuriBid, b: NuriBid) => number> = {
      close: (a, b) => a.closeAt.localeCompare(b.closeAt),
      new: (a, b) => b.postedAt.localeCompare(a.postedAt) || a.closeAt.localeCompare(b.closeAt),
      budget: (a, b) => (b.refAmount ?? b.budget ?? -1) - (a.refAmount ?? a.budget ?? -1),
      // 금액이 없는 공고는 낮은순에서도 뒤로
      budgetAsc: (a, b) => { const x = a.refAmount ?? a.budget ?? -1, y = b.refAmount ?? b.budget ?? -1; return Number(x < 0) - Number(y < 0) || x - y; },
    };
    return xs.sort(by[sort]);
  }, [live, q, biz, region, urgent, sheetOnly, sort]);

  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">누리장터 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!data) return <div className="card mt-6 p-10 text-center text-ink-500">누리장터 공고를 불러오는 중…</div>;

  const toggle = (c: string) => setBiz(biz.includes(c) ? biz.filter((x) => x !== c) : [...biz, c]);
  return (
    <>
      <section className="card mt-6 p-4 sm:p-5" aria-label="업무 선택">
        <p className="text-sm font-bold">업무로 찾기 <span className="font-normal text-ink-400">여러 개 고를 수 있습니다</span></p>
        <div className="mt-3 grid grid-cols-5 gap-1.5 sm:max-w-xl sm:gap-2">
          <Tile icon={LayoutGrid} label="전체" title="전체 업무" count={[...counts.values()].reduce((a, b) => a + b, 0)} on={biz.length === 0} onClick={() => setBiz([])} />
          {NURI_BIZ.map((c) => <Tile key={c} icon={BIZ_ICONS[c]} label={c} count={counts.get(c) ?? 0} on={biz.includes(c)} onClick={() => toggle(c)} />)}
        </div>
      </section>

      <form
        key={`${q}|${region}|${urgent}|${sheetOnly}|${hideClosed}`}
        className="card mt-3 grid min-w-0 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setQ(String(f.get("q") ?? ""));
          setRegion(String(f.get("region") ?? ""));
          setUrgent(!!f.get("urgent"));
          setSheetOnly(!!f.get("sheet"));
          setHideClosed(!!f.get("hideClosed"));
          setLimit(PAGE);
        }}
      >
        <input name="q" defaultValue={q} placeholder="공고명, 기관명, 면허, 공고번호 검색 (예: 재건축, -채용)" className="input min-w-0 sm:col-span-2 lg:col-span-1" aria-label="검색어" />
        <select name="region" defaultValue={region} className="input lg:w-32" aria-label="지역">
          <option value="">전체 지역</option>
          {regions.map((r) => <option key={r}>{r}</option>)}
        </select>
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={urgent} className="h-4 w-4 accent-[#1F64C2]" /> 3일 내 마감
        </label>
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="sheet" value="1" defaultChecked={sheetOnly} className="h-4 w-4 accent-[#1F64C2]" /> 배점표 있음
        </label>
        {picker ? <input type="hidden" name="hideClosed" value="1" /> : (
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="hideClosed" value="1" defaultChecked={hideClosed} className="h-4 w-4 accent-[#1F64C2]" /> {EXCLUDE_CLOSED_LABEL}
        </label>
        )}
        <button className="btn-primary">검색</button>
      </form>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">{picker ? `참가할 수 있는 공고 ${shown.length.toLocaleString()}건${excluded ? ` · 예측할 수 없거나 참가 조건이 맞지 않는 공고 ${excluded.toLocaleString()}건 제외` : ""}` : `${shown.length.toLocaleString()}건 · 지역을 고르면 지역 제한이 없는 공고도 함께 보입니다`}</p>
        <SortButtons value={sort} onChange={setSort} options={[ 
            ["new", "최신 공고순"], ["close", "마감 임박순"], ["budget", "금액 높은순"], ["budgetAsc", "금액 낮은순"],
          ] as const} />
      </div>
      <ul className="mt-3 space-y-3">
        {shown.slice(0, limit).map((b) => {
          if (!picker) return <NuriRow key={b.no} bid={b} />;
          const v = picker.judge?.(b);
          return <NuriRow key={b.no} bid={b} onPick={picker.onPick} note={v?.verdict === "확인 필요" ? `참가자격 확인 필요: ${v.reasons.join(" · ")}` : undefined} />;
        })}
        {shown.length === 0 && <li className="card p-10 text-center text-ink-500">{picker && !live.length ? "조회한 기업이 참가할 수 있는 마감 전 누리장터 공고가 없습니다." : "검색 조건에 맞는 공고가 없습니다."}</li>}
      </ul>
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="btn-ghost mt-4 w-full">
          더 보기 ({limit.toLocaleString()} / {shown.length.toLocaleString()}건)
        </button>
      )}
      {!picker && <p className="mt-6 text-xs leading-relaxed text-ink-300">
        누리장터는 나라장터 수요기관이 아닌 민간(기업·재건축조합·사회복지법인·종교단체 등)이 조달청 전자조달 시스템으로 입찰하는 곳입니다.
        누리장터 이용자 등록이 따로 필요할 수 있습니다.<br />투찰 전 반드시 공고문 원문을 확인하세요.
      </p>}
    </>
  );
}

/** 공고 카드: 나라장터 BidRow 와 같은 모양. onPick 을 주면 고르기 버튼(누리장터 입찰 예측 2단계)이 된다 */
function NuriRow({ bid: b, onPick, note }: { bid: NuriBid; onPick?: (b: NuriBid) => void; note?: string }) {
  const amount = b.refAmount ?? b.budget;
  const closed = nuriClosedLabel(b);
  const sidos = b.regions.map(sidoOf).filter((x, i, a) => a.indexOf(x) === i);
  const licenses = b.licenseGroups.map((g) => g.map((r) => r.name).join("+")).join(" 또는 ");
  const cls = "group grid w-full min-w-0 grid-cols-1 gap-3 rounded-2xl border border-ink-100 bg-white p-4 text-left transition hover:border-mint hover:shadow-card sm:grid-cols-[1fr_auto] sm:items-center sm:p-5";
  const body = (
    <>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <CloseDdayBadge iso={b.closeAt} />
          <span className="chip">{b.category && b.category !== b.biz ? `${b.biz} · ${b.category}` : b.biz}</span>
          <span className="chip">{sidos.length ? `${sidos.join("·")} 제한` : "전국"}</span>
          {b.award && <span className="chip">{b.award.replace("에의한낙찰자결정", "")}</span>}
          {b.method === "직찰" && <span className="chip">직접 제출</span>}
          {b.sheet && <span className="chip border-mint/40 bg-mint-100 text-mint-600">배점표 있음</span>}
          {b.state !== "등록공고" && <span className="chip border-amber/40 bg-amber-100/60 text-ink">{b.state}</span>}
          {closed && <span className="chip border-coral/30 bg-coral-100/60 text-coral" title={closed}>참가 불가 · {closed.split(" · ")[1]}</span>}
        </div>
        <p className="mt-2 text-[16px] font-semibold leading-snug group-hover:text-mint-600 [overflow-wrap:anywhere]">
          <CloseDay iso={b.closeAt} />
          {b.title}
        </p>
        <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">
          <AgencyLogo name={b.agency} size={16} maxW={72} className="mr-1.5 -mt-0.5" />
          {b.agency} · 면허 {licenses || "제한없음"}
        </p>
        {note && <p className="mt-1 text-xs font-medium text-ink-500">{note}</p>}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:flex-nowrap sm:justify-end sm:gap-5">
        <div className="sm:text-right">
          <p className={amount ? "text-lg font-bold tabular-nums" : "whitespace-nowrap text-sm text-ink-300"}>{amount ? won(amount) : "금액 비공개"}</p>
          <p className="whitespace-nowrap text-xs text-ink-300">마감 {shortDate(b.closeAt)}{amount ? ` · ${b.refAmount ? "기준금액" : "배정예산"}` : ""}</p>
        </div>
        {!onPick && !closed && <PredictHelpButton />}
      </div>
    </>
  );
  if (onPick) return <li className="min-w-0"><button type="button" onClick={() => onPick(b)} className={cls}>{body}</button></li>;
  return <li className="min-w-0"><Link href={nuriBidHref(b.no)} className={cls}>{body}</Link></li>;
}
