"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ScrollRow } from "@/components/ScrollRow";
import { useAccount } from "@/lib/account";
import {
  CAL_KIND_LABEL, CAL_KIND_SHORT, CAL_SRC_LABEL, calFavNo, calHref, eventsOf, icsOf, kstHm, kstYmd,
  type CalEvent, type CalFile, type CalKind, type CalSrc,
} from "@/lib/calendar";
import { won } from "@/lib/format";
import { isHoliday } from "@/lib/holidays";
import { useListState } from "@/lib/useListState";
import { loadSiteJson, useMyBoxNos } from "@/lib/useSiteJson";

const KINDS: CalKind[] = ["close", "open", "brief"];
const SRCS: CalSrc[] = ["g", "a", "n"];
const BIZ = ["용역", "공사", "물품"] as const;
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const PAGE = 50;

/** 달력 칸·목록의 일정 종류 색 (마감 = 산호, 개찰 = 파랑, 현장설명 = 노랑 바탕) */
const KIND_TONE: Record<CalKind, string> = {
  close: "bg-coral-100 text-coral",
  open: "bg-mint-50 text-mint-700",
  brief: "bg-amber-100 text-ink-700",
};

const todayYmd = () => kstYmd(new Date().toISOString());
const monthOf = (ymd: string) => ymd.slice(0, 7);
function addMonth(ym: string, n: number) {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
/** 이 달을 일요일부터 채운 6주(또는 5주) 칸 */
function monthCells(ym: string): string[] {
  const first = new Date(`${ym}-01T00:00:00Z`);
  const start = new Date(first.getTime() - first.getUTCDay() * 86400e3);
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
  const weeks = Math.ceil((first.getUTCDay() + last.getUTCDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => new Date(start.getTime() + i * 86400e3).toISOString().slice(0, 10));
}
const dayLabel = (ymd: string) => `${Number(ymd.slice(5, 7))}월 ${Number(ymd.slice(8, 10))}일 (${DOW[new Date(`${ymd}T00:00:00Z`).getUTCDay()]})`;

function download(name: string, body: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: "text/calendar;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 입찰 달력: 마감·개찰·현장설명 일정을 날짜별 건수로 보고, 날짜를 누르면 그날 일정 목록 */
export function BidCalendar() {
  const [data, setData] = useState<CalFile | null>(null);
  const [error, setError] = useState(false);
  const [month, setMonth] = useListState("cal.month", "");
  const [day, setDay] = useListState("cal.day", "");
  const [src, setSrc] = useListState<"" | CalSrc>("cal.src", "");
  const [kinds, setKinds] = useListState<CalKind[]>("cal.kinds", KINDS);
  const [biz, setBiz] = useListState("cal.biz", "");
  const [q, setQ] = useListState("cal.q", "");
  const [hideClosed, setHideClosed] = useListState("cal.hideClosed", true);
  const [favOnly, setFavOnly] = useListState("cal.fav", false);
  const [limit, setLimit] = useState(PAGE);
  const favs = useMyBoxNos();
  const acc = useAccount();
  const today = todayYmd();

  useEffect(() => {
    loadSiteJson<CalFile>("calendar-data.json").then(setData).catch(() => setError(true));
    // 즐겨찾기 화면의 '달력으로 보기'에서 오면 즐겨찾기만
    if (new URLSearchParams(location.search).get("fav") === "1") setFavOnly(true);
  }, []);

  const ym = month || monthOf(today);
  const sel = day || today;

  /** 조건에 맞는 일정 전체 (날짜 → 일정들) */
  const byDay = useMemo(() => {
    const m = new Map<string, CalEvent[]>();
    if (!data) return m;
    const words = q.trim().split(/\s+/).filter(Boolean);
    for (const x of data.items) {
      if (src && x.s !== src) continue;
      if (biz && x.b !== biz) continue;
      if (hideClosed && x.x) continue;
      if (favOnly && !favs.has(calFavNo(x))) continue;
      if (words.length && !words.every((w) => `${x.t} ${x.ag} ${x.c}`.includes(w))) continue;
      for (const e of eventsOf(x)) {
        if (!kinds.includes(e.kind)) continue;
        const d = kstYmd(e.at);
        const l = m.get(d);
        if (l) l.push(e); else m.set(d, [e]);
      }
    }
    for (const l of m.values()) l.sort((a, b) => a.at.localeCompare(b.at) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
    return m;
  }, [data, src, biz, hideClosed, favOnly, favs, q, kinds]);

  useEffect(() => setLimit(PAGE), [sel, src, biz, hideClosed, favOnly, q, kinds]);

  const cells = useMemo(() => monthCells(ym), [ym]);
  const monthEvents = useMemo(() => cells.filter((d) => monthOf(d) === ym).flatMap((d) => byDay.get(d) ?? []), [cells, ym, byDay]);
  const dayEvents = byDay.get(sel) ?? [];
  const count = (l: CalEvent[], k: CalKind) => l.reduce((n, e) => n + (e.kind === k ? 1 : 0), 0);

  const toggleKind = (k: CalKind) => setKinds(kinds.includes(k) ? (kinds.length > 1 ? kinds.filter((x) => x !== k) : kinds) : KINDS.filter((x) => x === k || kinds.includes(x)));
  const go = (n: number) => { const m = addMonth(ym, n); setMonth(m); setDay(m === monthOf(today) ? today : `${m}-01`); };
  const site = typeof window === "undefined" ? "" : `${location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}`;
  const favLocked = acc.status !== "in" && favs.size === 0;

  return (
    <div className="container-x py-8">
      <div className="card grid grid-cols-1 gap-4 p-4 sm:p-5 lg:grid-cols-[auto_auto_auto_1fr] lg:items-end">
        <div className="min-w-0">
          <span className="label">출처</span>
          <ScrollRow className="flex gap-1.5" active={src}>
            <Pill on={!src} onClick={() => setSrc("")}>전체</Pill>
            {SRCS.map((s) => <Pill key={s} on={src === s} onClick={() => setSrc(s)}>{CAL_SRC_LABEL[s]}</Pill>)}
          </ScrollRow>
        </div>
        <div className="min-w-0">
          <span className="label">일정</span>
          <ScrollRow className="flex gap-1.5">
            {KINDS.map((k) => <Pill key={k} on={kinds.includes(k)} onClick={() => toggleKind(k)}>{CAL_KIND_LABEL[k]}</Pill>)}
          </ScrollRow>
        </div>
        <div className="min-w-0">
          <span className="label">업무</span>
          <ScrollRow className="flex gap-1.5" active={biz}>
            <Pill on={!biz} onClick={() => setBiz("")}>전체</Pill>
            {BIZ.map((b) => <Pill key={b} on={biz === b} onClick={() => setBiz(b)}>{b}</Pill>)}
          </ScrollRow>
        </div>
        <label className="min-w-0">
          <span className="label">검색어</span>
          <input className="input" placeholder="공고명·기관·업종 (예: 청소, 경기도)" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-ink-700 lg:col-span-4">
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-[#012060]" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} />
            참가 불가 / 지정 업체만 참가 제외
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-[#012060]" checked={favOnly} disabled={favLocked && !favOnly} onChange={(e) => setFavOnly(e.target.checked)} />
            즐겨찾기한 공고만
          </label>
          {favLocked && <Link href={`/login?next=${encodeURIComponent("/calendar?fav=1")}`} className="text-mint-600 underline-offset-2 hover:underline">로그인하면 즐겨찾기 공고 일정을 볼 수 있습니다</Link>}
          {favOnly && favs.size > 0 && (
            <button type="button" className="btn-ghost btn-sm ml-auto" onClick={() => download("즐겨찾기-입찰일정.ics", icsOf([...byDay.values()].flat().filter((e) => e.at >= new Date().toISOString()), site))}>
              즐겨찾기 일정 전체 .ics 받기
            </button>
          )}
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost btn-sm" onClick={() => go(-1)} aria-label="이전 달">이전</button>
          <h2 className="min-w-[8.5rem] text-center text-2xl font-extrabold tracking-[-0.03em]">{ym.slice(0, 4)}년 {Number(ym.slice(5))}월</h2>
          <button type="button" className="btn-ghost btn-sm" onClick={() => go(1)} aria-label="다음 달">다음</button>
          {(ym !== monthOf(today) || sel !== today) && <button type="button" className="btn-ghost btn-sm" onClick={() => { setMonth(""); setDay(""); }}>오늘</button>}
        </div>
        <p className="text-sm text-ink-500">
          이 달 일정 <b className="tabular-nums text-ink">{monthEvents.length.toLocaleString()}</b>건
          {KINDS.filter((k) => kinds.includes(k)).map((k) => <span key={k} className="ml-2 tabular-nums">{CAL_KIND_SHORT[k]} {count(monthEvents, k).toLocaleString()}</span>)}
        </p>
      </div>

      <p className="mt-2 flex flex-wrap gap-1.5 text-xs sm:hidden">
        {KINDS.filter((k) => kinds.includes(k)).map((k) => <span key={k} className={`rounded px-1.5 font-semibold leading-5 ${KIND_TONE[k]}`}>{CAL_KIND_LABEL[k]}</span>)}
        <span className="text-ink-400">칸 안 숫자는 건수</span>
      </p>
      <div className="card mt-3 overflow-hidden p-0">
        <div className="grid grid-cols-7 border-b border-ink-100 bg-paper text-center text-xs font-semibold text-ink-500">
          {DOW.map((d, i) => <div key={d} className={`py-2 ${i === 0 ? "text-coral" : i === 6 ? "text-mint-600" : ""}`}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {cells.map((d, i) => {
            const l = byDay.get(d) ?? [];
            const inMonth = monthOf(d) === ym;
            const dow = i % 7;
            const red = dow === 0 || isHoliday(d);
            const on = d === sel;
            return (
              <button
                key={d}
                type="button"
                onClick={() => { setDay(d); if (!inMonth) setMonth(monthOf(d)); }}
                aria-pressed={on}
                aria-label={`${dayLabel(d)} 일정 ${l.length}건`}
                className={`relative flex min-h-[64px] min-w-0 flex-col items-stretch gap-0.5 border-b border-r border-ink-100/70 p-1 text-left transition sm:min-h-[104px] sm:p-2 ${dow === 6 ? "border-r-0" : ""} ${on ? "z-[1] bg-mint-50 ring-2 ring-inset ring-mint" : "hover:bg-ink-50"} ${inMonth ? "" : "bg-ink-50/60 text-ink-300"}`}
              >
                <span className={`text-xs font-bold sm:text-sm ${!inMonth ? "text-ink-300" : red ? "text-coral" : dow === 6 ? "text-mint-600" : "text-ink"}`}>
                  {d === today ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-ink px-1 text-white sm:h-6 sm:min-w-6">{Number(d.slice(8))}</span> : Number(d.slice(8))}
                </span>
                {KINDS.filter((k) => kinds.includes(k)).map((k) => {
                  const n = count(l, k);
                  if (!n) return null;
                  return (
                    <span key={k} className={`block truncate rounded px-1 text-[10px] font-semibold leading-4 tabular-nums sm:text-xs sm:leading-5 ${KIND_TONE[k]} ${inMonth ? "" : "opacity-60"}`}>
                      <span className="hidden sm:inline">{CAL_KIND_LABEL[k]} {n.toLocaleString()}</span><span className="sm:hidden">{n < 100 ? `${CAL_KIND_SHORT[k]} ${n}` : n}</span>
                    </span>
                  );
                })}
              </button>
            );
          })}
        </div>
      </div>
      {!data && !error && <p className="mt-3 text-sm text-ink-500">일정을 불러오는 중입니다.</p>}
      {error && <p className="mt-3 text-sm text-coral">일정을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.</p>}

      <section className="card mt-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-extrabold tracking-[-0.02em]">
            {dayLabel(sel)} 일정 <span className="tabular-nums text-mint-600">{dayEvents.length.toLocaleString()}</span>건
          </h2>
          {dayEvents.length > 0 && (
            <button type="button" className="btn-ghost btn-sm" onClick={() => download(`입찰일정-${sel}.ics`, icsOf(dayEvents.slice(0, 1000), site))}>
              이 날 일정 .ics 받기{dayEvents.length > 1000 ? " (앞 1,000건)" : ""}
            </button>
          )}
        </div>
        {data && dayEvents.length === 0 && <p className="mt-4 text-sm text-ink-500">이 날 조건에 맞는 일정이 없습니다.</p>}
        <ul className="mt-4 divide-y divide-ink-100">
          {dayEvents.slice(0, limit).map((e) => (
            <li key={`${e.item.s}${e.item.k}${e.kind}`} className="grid grid-cols-1 gap-1.5 py-3 sm:grid-cols-[5.5rem_1fr_auto] sm:items-center sm:gap-4">
              <div className="flex items-center gap-2 sm:flex-col sm:items-start sm:gap-1">
                <span className="text-sm font-bold tabular-nums text-ink">{kstHm(e.at)}</span>
                <span className={`rounded px-1.5 text-xs font-semibold leading-5 ${KIND_TONE[e.kind]}`}>{CAL_KIND_LABEL[e.kind]}</span>
              </div>
              <div className="min-w-0">
                <Link href={calHref(e.item)} className="font-semibold leading-snug text-ink hover:text-mint-600">{e.item.t}</Link>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
                  <span className="chip">{CAL_SRC_LABEL[e.item.s]}</span>
                  <span className="chip">{e.item.b === e.item.c ? e.item.b : `${e.item.b} · ${e.item.c}`}</span>
                  {favs.has(calFavNo(e.item)) && <span className="chip border-mint/30 bg-mint-50 text-mint-700">즐겨찾기</span>}
                  <span className="min-w-0 break-keep">{e.item.ag}</span>
                </p>
              </div>
              <div className="text-sm tabular-nums text-ink-700 sm:text-right">
                {e.item.m ? <span className="font-semibold">{won(e.item.m)}</span> : <span className="text-ink-300">금액 미공개</span>}
                {e.kind !== "close" && <p className="text-xs text-ink-500">마감 {kstYmd(e.item.cl).slice(5).replace("-", ".")} {kstHm(e.item.cl)}</p>}
              </div>
            </li>
          ))}
        </ul>
        {dayEvents.length > limit && (
          <button type="button" onClick={() => setLimit(limit + PAGE)} className="btn-ghost mt-4 w-full">
            더 보기 ({(dayEvents.length - limit).toLocaleString()}건 남음)
          </button>
        )}
      </section>
      <p className="mt-4 text-xs leading-relaxed text-ink-400">
        일정은 매 영업일 06:40·11:40·16:40 수집한 공고 기준입니다. 정정 공고로 일정이 바뀔 수 있으니 투찰 전 공고 원문을 확인하세요.
        .ics 파일은 휴대폰 캘린더·구글 캘린더·아웃룩에서 열면 일정으로 추가됩니다.
      </p>
    </div>
  );
}

function Pill({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-semibold transition ${on ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}
