"use client";

import Link from "next/link";
import { useMemo } from "react";
import { bidHref } from "@/lib/links";
import { dateTime, won } from "@/lib/format";
import { FilterPill } from "@/components/FilterPill";
import { MORE_STEP, MoreButton } from "@/components/MoreButton";
import { ScrollRow } from "@/components/ScrollRow";
import { SortButtons } from "@/components/SortButtons";
import { CHANGE_SOURCES, KEY_FIELDS, changeLabel, changeNo, changeSource, changeSummary, type ChangeSource, type NoticeChange } from "@/lib/noticeChanges";
import { useMyBoxNos, useNoticeChanges } from "@/lib/useSiteJson";
import { useMyboxOn } from "@/lib/useMyboxOn";
import { useListState } from "@/lib/useListState";

type Kind = "" | "정정" | "취소";
type Scope = "all" | "key" | "mine";

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** 진행 중인 공고의 사이트 안 상세 (나라장터 /bids/view, 누리장터·공동주택 각 상세) */
export const liveHref = (c: NoticeChange) => (c.bidId ? bidHref(c.bidId) : c.href);

/** 정정·취소 공고를 누르면 여는 곳: 진행 중이면 공고 상세, 아니면 정정·취소 상세 */
export function changeHref(c: NoticeChange): string {
  return liveHref(c) ?? `/changes/view?${new URLSearchParams({ src: changeSource(c), no: c.no, ...(c.ord ? { ord: c.ord } : {}) })}`;
}

type Sort = "new" | "close" | "amtDesc" | "amtAsc";
const SORTS: readonly (readonly [Sort, string])[] = [["new", "최신 공고순"], ["close", "마감 임박순"], ["amtDesc", "금액 높은순"], ["amtAsc", "금액 낮은순"]];
const BIZ = ["용역", "공사", "물품", "외자"];

/** 정정·취소 공고 목록 (필터는 브라우저에서). 필터 카드는 입찰 달력과 같은 모양(이름 붙은 알약 줄 + 검색어) */
export function NoticeChangesList() {
  const { data, error } = useNoticeChanges();
  const mine = useMyBoxNos();
  const myboxOn = useMyboxOn();
  const [kind, setKind] = useListState<Kind>("changes.kind", "");
  const [scope, setScope] = useListState<Scope>("changes.scope", "all");
  const [biz, setBiz] = useListState("changes.biz", "");
  const [src, setSrc] = useListState<"" | ChangeSource>("changes.src", "");
  const [q, setQ] = useListState("changes.q", "");
  const [sort, setSort] = useListState<Sort>("changes.sort", "new");
  const [shown, setShown] = useListState("changes.limit", MORE_STEP);

  const list = useMemo(() => {
    const words = q.split(/\s+/).map(norm).filter(Boolean);
    const l = (data?.items ?? []).filter((c) =>
      (!kind || c.kind === kind)
      && (!src || changeSource(c) === src)
      && (!biz || (c.bizType ?? "용역") === biz)
      && (scope !== "key" || c.kind === "취소" || c.fields.some((f) => KEY_FIELDS.includes(f.field)))
      && (scope !== "mine" || mine.has(c.no))
      && words.every((w) => norm(`${c.title} ${c.agency} ${c.demandAgency} ${c.no}`).includes(w)));
    // 마감 임박순은 아직 마감 전인 공고를 먼저, 금액순은 금액 없는 공고를 뒤로
    const now = Date.now();
    const close = (c: NoticeChange) => { const t = c.closeAt ? Date.parse(c.closeAt) : NaN; return Number.isFinite(t) && t > now ? t : Infinity; };
    const amt = (c: NoticeChange) => c.baseAmount || 0;
    if (sort === "close") l.sort((a, b) => close(a) - close(b) || b.at.localeCompare(a.at));
    else if (sort === "amtDesc") l.sort((a, b) => amt(b) - amt(a) || b.at.localeCompare(a.at));
    else if (sort === "amtAsc") l.sort((a, b) => (amt(a) || Infinity) - (amt(b) || Infinity) || b.at.localeCompare(a.at));
    else l.sort((a, b) => b.at.localeCompare(a.at));
    return l;
  }, [data, kind, scope, biz, src, q, mine, sort]);

  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">정정·취소 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!data) return <div className="mt-6 space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 animate-pulse rounded-2xl bg-ink-100/60" />)}</div>;

  const counts = { 정정: data.items.filter((c) => c.kind === "정정").length, 취소: data.items.filter((c) => c.kind === "취소").length };
  const bySource = (k: ChangeSource) => data.items.filter((c) => changeSource(c) === k).length;
  const reset = () => setShown(MORE_STEP);
  return (
    <div>
      <div className="card grid grid-cols-1 gap-4 p-4 sm:p-5 lg:grid-cols-[auto_auto_1fr] lg:items-end">
        <div className="min-w-0">
          <span className="label">출처</span>
          <ScrollRow className="flex gap-1.5" active={src}>
            <FilterPill on={!src} onClick={() => { setSrc(""); reset(); }}>전체</FilterPill>
            {CHANGE_SOURCES.map((k) => <FilterPill key={k} on={src === k} onClick={() => { setSrc(k); reset(); }}>{k} {bySource(k).toLocaleString()}</FilterPill>)}
          </ScrollRow>
        </div>
        <div className="min-w-0">
          <span className="label">구분</span>
          <ScrollRow className="flex gap-1.5" active={kind}>
            {([["", `전체 ${data.items.length.toLocaleString()}`], ["정정", `정정 ${counts.정정.toLocaleString()}`], ["취소", `취소 ${counts.취소.toLocaleString()}`]] as [Kind, string][]).map(([k, l]) => (
              <FilterPill key={l} on={kind === k} onClick={() => { setKind(k); reset(); }}>{l}</FilterPill>
            ))}
          </ScrollRow>
        </div>
        <div className="min-w-0">
          <span className="label">업무</span>
          <ScrollRow className="flex gap-1.5" active={biz}>
            <FilterPill on={!biz} onClick={() => { setBiz(""); reset(); }}>전체</FilterPill>
            {BIZ.map((b) => <FilterPill key={b} on={biz === b} onClick={() => { setBiz(b); reset(); }}>{b}</FilterPill>)}
          </ScrollRow>
        </div>
        <div className="min-w-0 lg:col-span-2">
          <span className="label">바뀐 내용</span>
          <ScrollRow className="flex gap-1.5" active={scope}>
            {([["all", "모든 정정"], ["key", "금액·마감·자격 변경만"], ["mine", `관심공고만${mine.size ? ` (${mine.size})` : ""}`]] as [Scope, string][]).filter(([k]) => myboxOn || k !== "mine").map(([k, l]) => (
              <FilterPill key={k} on={scope === k} onClick={() => { setScope(k); reset(); }}>{l}</FilterPill>
            ))}
          </ScrollRow>
        </div>
        <label className="min-w-0">
          <span className="label">검색어</span>
          <input value={q} onChange={(e) => { setQ(e.target.value); reset(); }} placeholder="공고명, 기관·단지, 공고번호 검색" className="input" />
        </label>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">{list.length.toLocaleString()}건</p>
        <SortButtons value={sort} onChange={(v) => { setSort(v); reset(); }} options={SORTS} />
      </div>
      {scope === "mine" && mine.size === 0 && (
        <p className="mt-3 rounded-xl bg-paper p-4 text-sm text-ink-500">내 공고 보관함에 담은 공고가 없습니다.<br />공고 상세에서 관심공고로 담으면 정정·취소가 여기에 모입니다.</p>
      )}
      <ul className="mt-3 space-y-3">
        {list.slice(0, shown).map((c) => <ChangeCard key={`${changeSource(c)}-${c.no}-${c.ord}-${c.at}`} c={c} mine={mine.has(c.no)} />)}
      </ul>
      <MoreButton shown={shown} total={list.length} onMore={() => setShown((n) => n + MORE_STEP)} />
      {list.length === 0 && <p className="card mt-3 p-10 text-center text-ink-500">조건에 맞는 정정·취소 공고가 없습니다.</p>}
    </div>
  );
}

export function ChangeCard({ c, mine }: { c: NoticeChange; mine?: boolean }) {
  const title = <span className="[overflow-wrap:anywhere]">{c.title}</span>;
  return (
    <li className="min-w-0 rounded-2xl border border-ink-100 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`chip font-bold ${c.kind === "취소" ? "border-coral/30 bg-coral-100/60 text-coral" : "border-amber/40 bg-amber-100/60 text-ink"}`}>{changeLabel(c)}</span>
        <span className="chip">{changeSource(c)}</span>
        <span className="chip">{c.bizType ?? "용역"}{c.category && String(c.category) !== c.bizType ? ` · ${c.category}` : ""}</span>
        {mine && <span className="chip border-mint-100 bg-mint-50 text-mint-600">관심공고</span>}
        <span className="text-xs text-ink-300">{c.detected ? "변경 확인" : "게시"} {dateTime(c.at)}</span>
      </div>
      <p className="mt-2 text-[16px] font-semibold leading-snug">
<Link href={changeHref(c)} className="hover:text-mint-600">{title}</Link>
      </p>
      <p className="mt-1 text-sm text-ink-500">{c.demandAgency || c.agency} · 공고번호 {changeNo(c)}{c.source === "공동주택" && c.prevOrd ? ` · 앞선 공고 ${c.prevOrd}` : ""}{c.baseAmount ? ` · ${won(c.baseAmount)}` : ""}</p>
      {c.fields.length > 0 ? (
        <dl className="mt-3 grid min-w-0 grid-cols-1 gap-x-3 gap-y-1.5 rounded-xl bg-paper p-3 text-sm sm:grid-cols-[110px_1fr]">
          {c.fields.map((f) => (
            <div key={f.field} className="contents">
              <dt className={`font-semibold ${KEY_FIELDS.includes(f.field) ? "text-ink" : "text-ink-500"}`}>{f.field}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]"><span className="text-ink-300 line-through">{f.before}</span> <span className="text-ink-300">→</span> <b>{f.after}</b></dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-3 rounded-xl bg-paper p-3 text-sm text-ink-500">{changeSummary(c)}</p>
      )}
    </li>
  );
}
