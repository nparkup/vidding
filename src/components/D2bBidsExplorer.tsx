"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { HardHat, Handshake, LayoutGrid, Package, Wrench, type LucideIcon } from "lucide-react";
import { D2B_KINDS, type D2bBid, type D2bBidsFile } from "@/lib/d2b";
import { shortDate, won } from "@/lib/format";
import { d2bBidHref } from "@/lib/links";
import { PredictHelpButton } from "./PredictHelpButton";
import { loadSiteJson } from "@/lib/useSiteJson";
import { CloseDdayBadge } from "./Badges";
import { CloseDay } from "./CloseDay";
import { Tile } from "./CategoryTiles";
import { useListState } from "@/lib/useListState";

const KIND_ICONS: Record<string, LucideIcon> = { 물품: Package, 용역: Wrench, 시설공사: HardHat, 공개수의: Handshake };
const PAGE = 50;
type Sort = "close" | "new" | "amount";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const hoursLeft = (iso: string) => (new Date(iso).getTime() - Date.now()) / 3600e3;

/** 국방전자조달 입찰공고 검색: 구분·발주기관·검색어로 거르고, 누르면 공고 상세(/d2b-bids/view)로 간다 */
export function D2bBidsExplorer() {
  const [data, setData] = useState<D2bBidsFile | null>(null);
  const [error, setError] = useState(false);
  const [q, setQ] = useListState("d2b.q", "");
  const [kinds, setKinds] = useListState<string[]>("d2b.kinds", []);
  const [agency, setAgency] = useListState("d2b.agency", "");
  const [urgent, setUrgent] = useListState("d2b.urgent", false);
  const [sort, setSort] = useListState<Sort>("d2b.sort", "close");
  const [limit, setLimit] = useListState("d2b.limit", PAGE);

  useEffect(() => {
    loadSiteJson<D2bBidsFile>("d2b-bids-data.json").then(setData).catch(() => setError(true));
  }, []);

  const live = useMemo(() => (data?.items ?? []).filter((b) => hoursLeft(b.closeAt) > 0), [data]);
  /** 공고가 많은 발주기관부터 */
  const agencies = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of live) m.set(b.agency, (m.get(b.agency) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [live]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of live) if (!agency || b.agency === agency) m.set(b.kind, (m.get(b.kind) ?? 0) + 1);
    return m;
  }, [live, agency]);

  const shown = useMemo(() => {
    const all = q.trim().split(/\s+/).filter(Boolean);
    const words = all.filter((w) => !w.startsWith("-")).map(norm);
    const not = all.filter((w) => w.startsWith("-") && w.length > 1).map((w) => norm(w.slice(1)));
    const xs = live.filter((b) => {
      if (urgent && hoursLeft(b.closeAt) > 72) return false;
      if (kinds.length && !kinds.includes(b.kind)) return false;
      if (agency && b.agency !== agency) return false;
      const hay = norm(`${b.title} ${b.agency} ${b.category} ${b.no} ${b.g2bNo ?? ""} ${(b.items ?? []).map((i) => i.name).join(" ")}`);
      return words.every((w) => hay.includes(w)) && !not.some((w) => hay.includes(w));
    });
    const amt = (b: D2bBid) => b.base ?? b.budget ?? -1;
    const by: Record<Sort, (a: D2bBid, b: D2bBid) => number> = {
      close: (a, b) => a.closeAt.localeCompare(b.closeAt),
      new: (a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "") || a.closeAt.localeCompare(b.closeAt),
      amount: (a, b) => amt(b) - amt(a),
    };
    return xs.sort(by[sort]);
  }, [live, q, kinds, agency, urgent, sort]);

  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">국방전자조달 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!data) return <div className="card mt-6 p-10 text-center text-ink-500">국방전자조달 공고를 불러오는 중…</div>;
  if (!data.items.length) return <div className="card mt-6 p-10 text-center text-ink-500">국방전자조달 공고를 준비하고 있습니다. 다음 정기 갱신 때 채워집니다.</div>;

  const toggle = (c: string) => setKinds(kinds.includes(c) ? kinds.filter((x) => x !== c) : [...kinds, c]);
  return (
    <>
      <section className="card mt-6 p-4 sm:p-5" aria-label="구분 선택">
        <p className="text-sm font-bold">구분으로 찾기 <span className="font-normal text-ink-400">여러 개 고를 수 있습니다</span></p>
        <div className="mt-3 grid grid-cols-5 gap-1.5 sm:max-w-xl sm:gap-2">
          <Tile icon={LayoutGrid} label="전체" title="전체 구분" count={[...counts.values()].reduce((a, b) => a + b, 0)} on={kinds.length === 0} onClick={() => setKinds([])} />
          {D2B_KINDS.map((c) => <Tile key={c} icon={KIND_ICONS[c]} label={c} count={counts.get(c) ?? 0} on={kinds.includes(c)} onClick={() => toggle(c)} />)}
        </div>
      </section>

      <div className="card mt-3 grid min-w-0 grid-cols-[1fr_auto] items-center gap-3 p-4 sm:grid-cols-[1fr_auto_auto]">
        <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="공고명·발주기관·품목 (예: 피복, 정비, -급식)" className="input col-span-2 min-w-0 sm:col-span-1" aria-label="검색어" />
        <select value={agency} onChange={(e) => { setAgency(e.target.value); setLimit(PAGE); }} className="input min-w-0 sm:w-56" aria-label="발주기관">
          <option value="">전체 발주기관</option>
          {agencies.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}
        </select>
        <div className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-2 px-1 sm:col-span-3">
          <label className="flex items-center gap-2 whitespace-nowrap text-sm">
            <input type="checkbox" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} className="h-4 w-4 accent-[#1F64C2]" /> 3일 내 마감
          </label>
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">{shown.length.toLocaleString()}건{data.dupG2b ? ` · 나라장터에도 올라온 ${data.dupG2b.toLocaleString()}건은 나라장터 입찰 공고에서 보입니다` : ""}</p>
        <label className="flex items-center gap-2 text-sm text-ink-500">
          <span className="whitespace-nowrap">정렬</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="input h-9 w-auto py-0 pr-8 text-sm" aria-label="정렬 기준">
            <option value="close">마감 임박순</option>
            <option value="new">최신 공고순</option>
            <option value="amount">금액 높은순</option>
          </select>
        </label>
      </div>
      <ul className="mt-3 space-y-3">
        {shown.slice(0, limit).map((b) => <D2bRow key={b.id} bid={b} />)}
        {shown.length === 0 && <li className="card p-10 text-center text-ink-500">검색 조건에 맞는 공고가 없습니다.</li>}
      </ul>
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="btn-ghost mt-4 w-full">
          더 보기 ({limit.toLocaleString()} / {shown.length.toLocaleString()}건)
        </button>
      )}
      <p className="mt-6 text-xs leading-relaxed text-ink-300">
        국방전자조달시스템(D2B)은 방위사업청과 각 군 조달부대가 군수품·시설공사를 조달하는 곳입니다. 입찰하려면 국방전자조달 업체 등록과 공동인증서가 따로 필요합니다.<br />
        투찰 전 반드시 국방전자조달 원문 공고를 확인하세요.
      </p>
    </>
  );
}

function D2bRow({ bid: b }: { bid: D2bBid }) {
  const amount = b.base ?? b.budget;
  return (
    <li className="min-w-0">
      <Link
        href={d2bBidHref(b.id)}
        className="group grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-ink-100 bg-white p-4 transition hover:border-mint hover:shadow-card sm:grid-cols-[1fr_auto] sm:items-center sm:p-5"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <CloseDdayBadge iso={b.closeAt} />
            <span className="chip">{b.kind}</span>
            {b.category && b.category !== b.kind && <span className="chip">{b.category}</span>}
            {b.contract && <span className="chip">{b.contract}</span>}
            {b.award && <span className="chip">{b.award}</span>}
            {b.state && !/정상|일반/.test(b.state) && <span className="chip border-amber/40 bg-amber-100/60 text-ink">{b.state}</span>}
          </div>
          <p className="mt-2 text-[16px] font-semibold leading-snug group-hover:text-mint-600 [overflow-wrap:anywhere]">
            <CloseDay iso={b.closeAt} />
            {b.title}
          </p>
          <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{b.agency}{b.items?.length ? ` · ${b.items.map((i) => i.name).slice(0, 2).join(", ")}${b.items.length > 2 ? " 외" : ""}` : ""}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-3 sm:flex-nowrap sm:justify-end sm:gap-5">
          <div className="sm:text-right">
            {amount ? (
              <>
                <p className="text-xs text-ink-500">{b.base ? "기초예비가격" : "예산금액"}</p>
                <p className="text-lg font-bold tabular-nums">{won(amount)}</p>
              </>
            ) : <p className="whitespace-nowrap text-sm text-ink-300">금액 비공개</p>}
            <p className="whitespace-nowrap text-xs text-ink-300">마감 {shortDate(b.closeAt)}</p>
          </div>
          <PredictHelpButton />
        </div>
      </Link>
    </li>
  );
}
