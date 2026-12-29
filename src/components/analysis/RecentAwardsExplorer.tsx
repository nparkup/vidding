"use client";

import { AptBidList } from "./AptBidList";
import Link from "next/link";
import { AnalysisUsageIntro } from "./AnalysisGate";
import { awardViewHref } from "./AgencyExplorer";
import { useEffect, useMemo, useState } from "react";
import { AwardsCharts } from "@/components/analysis/AwardsCharts";
import { won } from "@/lib/format";
import { failHref } from "@/lib/awards/failLink";
import { assessRate, methodGroup, priceRatio, type RecentAwardRow, type RecentAwardsFile, type RecentFailRow } from "@/lib/recentAwards";
import { useListState, hasListState, useRestored } from "@/lib/useListState";
import { SortButtons } from "@/components/SortButtons";
import { ChoiceButtons } from "@/components/ChoiceButtons";
import { useAnalysisSrc } from "./SourcePicker";
import { isOther, srcHome, srcJson, srcLabel, type OtherSrc } from "@/lib/srcFiles";
import { aptDetailUrl } from "@/lib/apt";
import type { Src } from "@/lib/srcAnalysis";

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const BASE = STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : "";
const KEY = "bidmate.awards.v1";
type Sort = "new" | "amount" | "bidders" | "rateLow";
type Period = "7" | "14" | "31";
type View = "award" | "fail";
interface Saved { biz: string; period: Period; method: string; sort: Sort; view?: View }

const pct = (n: number, d = 3) => `${n.toFixed(d).replace(/\.?0+$/, "")}%`;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 9 * 3600e3 - (n - 1) * 86400e3).toISOString().slice(0, 10);
const SRC_FOOT: Record<OtherSrc, string> = {
  apt: "공동주택관리정보시스템(K-apt) 입찰결과를 매일 모아 최근 한 달 치를 보여 줍니다. 응찰 업체는 조회해 둔 공고만 나오며, 업체별 입찰가격·순위는 공개되지 않습니다.",
  d2b: "국방전자조달 개찰 결과를 매일 모아 최근 한 달 치를 보여 줍니다. 낙찰금액·투찰률은 1순위 업체 값이며 개찰 순위는 상위 5위까지입니다.",
  nuri: "누리장터 개찰 결과를 매일 모아 최근 한 달 치를 보여 줍니다. 낙찰금액은 1순위 투찰금액, 투찰률은 1순위 금액 ÷ 기준금액이며 개찰 순위는 상위 5위까지입니다.",
};
const g2bUrl = (no: string, ord: string) => `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${no}&bidPbancOrd=${ord}`;

/** 최근 낙찰 결과 목록: 최근 한 달 나라장터 최종낙찰을 업무·기간·금액·계약방법으로 찾는다 */
export function RecentAwardsExplorer() {
  const src = useAnalysisSrc();
  const other = isOther(src);
  const label = srcLabel(src);
  const [data, setData] = useState<RecentAwardsFile | null | undefined>();
  const [q, setQ] = useListState("awards.q", "");
  const [biz, setBiz] = useListState("awards.biz", "");
  const [period, setPeriod] = useListState<Period>("awards.period", "7");
  const [method, setMethod] = useListState("awards.method", "");
  const [min, setMin] = useListState("awards.min", "");
  const [max, setMax] = useListState("awards.max", "");
  const [sort, setSort] = useListState<Sort>("awards.sort", "new");
  const [limit, setLimit] = useListState("awards.limit", 50);
  const [view, setView] = useListState<View>("awards.view", "award");
  const restored = useRestored();

  useEffect(() => {
    (other ? srcJson<RecentAwardsFile>(src as OtherSrc, "recent") : fetch(`${BASE}/recent-awards.json`).then((r) => (r.ok ? r.json() : null)))
      .then((d: RecentAwardsFile | null) => setData(d?.rows?.length ? d : null)).catch(() => setData(null));
    try {
      const s = JSON.parse(localStorage.getItem(KEY + (other ? `.${src}` : "")) ?? "null") as Saved | null;
      if (s && !hasListState("awards")) { setBiz(s.biz); setPeriod(s.period); setMethod(s.method); setSort(s.sort); if (s.view) setView(s.view); }
    } catch { /* 저장된 조건이 없어도 화면은 그대로 */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem(KEY + (other ? `.${src}` : ""), JSON.stringify({ biz, period, method, sort, view } satisfies Saved)); } catch { /* 무시 */ }
  }, [biz, period, method, sort, view]);
  useEffect(() => { if (restored.current) setLimit(50); }, [q, biz, period, method, min, max, sort, view, restored, setLimit]);

  const failShown = useMemo(() => {
    const since = daysAgo(Number(period));
    const words = q.trim().split(/\s+/).filter(Boolean);
    return (data?.fails ?? []).filter((r) => r[5] >= since && (!biz || r[2] === biz) && words.every((w) => `${r[3]} ${r[4]}`.includes(w)));
  }, [data, q, biz, period]);
  const failReasons = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of failShown) m.set(r[7], (m.get(r[7]) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [failShown]);

  const shown = useMemo(() => {
    const rows = data?.rows ?? [];
    const since = daysAgo(Number(period));
    const words = q.trim().split(/\s+/).filter(Boolean);
    const lo = Number(min) * 1e4 || 0, hi = Number(max) * 1e4 || Infinity;
    const xs = rows.filter((r) => {
      const amt = r[11] || r[9];
      return r[5] >= since && (!biz || r[2] === biz) && (!method || methodGroup(r[13]) === method) && amt >= lo && amt <= hi &&
        words.every((w) => `${r[3]} ${r[4]} ${r[7]}`.includes(w));
    });
    const by: Record<Sort, (a: RecentAwardRow, b: RecentAwardRow) => number> = {
      new: (a, b) => b[5].localeCompare(a[5]) || b[9] - a[9],
      amount: (a, b) => b[9] - a[9],
      bidders: (a, b) => b[6] - a[6],
      rateLow: (a, b) => (a[10] || 999) - (b[10] || 999),
    };
    return xs.sort(by[sort]);
  }, [data, q, biz, period, method, min, max, sort]);

  const summary = useMemo(() => {
    if (!shown.length) return null;
    const rates = shown.map((r) => r[10]).filter((x) => x > 0).sort((a, b) => a - b);
    const bidders = shown.map((r) => r[6]).filter((x) => x > 0);
    return {
      total: shown.reduce((s, r) => s + r[9], 0),
      medRate: rates.length ? rates[Math.floor(rates.length / 2)] : 0,
      avgBidders: bidders.length ? Math.round(bidders.reduce((a, b) => a + b, 0) / bidders.length) : 0,
    };
  }, [shown]);

  if (data === undefined) return <div className="container-x py-10 text-sm text-ink-400">불러오는 중…</div>;
  if (data === null) {
    return (
      <div className="container-x py-10">
        <div className="card p-6 text-sm text-ink-500">{other ? `${label} ` : ""}최근 낙찰 결과를 아직 만들지 못했습니다. 다음 사이트 갱신(영업일 06:40·11:40·16:40) 뒤에 다시 확인해 주세요.</div>
      </div>
    );
  }

  return (
    <div className="container-x py-8">
      <AnalysisUsageIntro className="mb-4" />
      <div className="card grid grid-cols-2 gap-3 p-4 lg:grid-cols-6 sm:p-5">
        <label className="col-span-2 min-w-0">
          <span className="label">검색어</span>
          <input className="input" placeholder="공고명, 수요기관, 낙찰업체" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="min-w-0">
          <span className="label">업무</span>
          <select className="input" value={biz} onChange={(e) => setBiz(e.target.value)}>
            <option value="">전체</option><option>용역</option><option>공사</option><option>물품</option>{!other && <option>외자</option>}
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">기간</span>
          <select className="input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
            <option value="7">최근 1주</option><option value="14">최근 2주</option><option value="31">최근 1개월</option>
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">{other ? "낙찰금액" : "기초금액"} (만원 이상)</span>
          <input className="input" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ""))} />
        </label>
        <label className="min-w-0">
          <span className="label">{other ? "낙찰금액" : "기초금액"} (만원 이하)</span>
          <input className="input" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} />
        </label>
        <div className="col-span-2 flex flex-wrap items-center gap-2 lg:col-span-6">
          {data.fails && (
            <ChoiceButtons label="결과 구분" value={view} onChange={setView} options={[["award", "낙찰"], ["fail", "유찰"]] as const} />
          )}
          {view === "award" && <>
          <select className="input w-auto py-1.5 text-sm" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="계약방법">
            <option value="">계약방법 전체</option><option>적격심사</option><option>협상</option><option>최저가</option><option>수의</option><option>기타</option>
          </select>
          <SortButtons value={sort} onChange={setSort} options={[["new", "최근 낙찰순"], ["amount", "낙찰금액 큰순"], ["bidders", "참가업체 많은순"], ["rateLow", "낙찰률 낮은순"]] as const} />
          </>}
        </div>
      </div>

      {view === "fail" && data.fails ? <FailList src={src} rows={failShown} reasons={failReasons} limit={limit} more={() => setLimit((l) => l + 50)} opened={data.opened} total={data.fails.length} from={data.from} to={data.to} /> : <>
      <p className="mt-3 text-sm text-ink-500">
        {data.from}~{data.to} {other ? `${label} 낙찰` : "최종낙찰"} {data.rows.length.toLocaleString()}건 중 {shown.length.toLocaleString()}건
        {summary && ` · 낙찰금액 합계 ${won(summary.total)}${summary.medRate ? ` · ${other ? "1순위 투찰률" : "낙찰률"} 중앙값 ${pct(summary.medRate)}` : ""}${summary.avgBidders ? ` · 평균 참가 ${summary.avgBidders.toLocaleString()}곳` : ""}`}
      </p>

      <AwardsCharts rows={shown} {...(other ? { rate: { title: "1순위 투찰률 분포", note: src === "nuri" ? "기준금액 대비" : "예정가격 대비" }, noRate: src === "apt" ? "공동주택은 업체별 입찰가격과 예정가격이 공개되지 않아 투찰률 분포를 만들 수 없습니다." : undefined } : {})} />

      <ul className="mt-3 space-y-3">
        {shown.slice(0, limit).map((r) => <AwardCard key={`${r[0]}-${r[1]}-${r[3]}-${r[8]}`} r={r} src={src} />)}
      </ul>
      {shown.length > limit && <button type="button" onClick={() => setLimit((l) => l + 50)} className="btn-ghost mt-4 w-full">더 보기 ({(shown.length - limit).toLocaleString()}건 남음)</button>}
      {!shown.length && <div className="card mt-3 p-6 text-sm text-ink-500">조건에 맞는 낙찰이 없습니다. 기간을 늘리거나 검색어를 줄여 보세요.</div>}
      </>}
      {other ? <p className="mt-6 text-xs leading-relaxed text-ink-400">{SRC_FOOT[src as OtherSrc]}<br />기초금액·예정가격·낙찰하한율·복수예비가격(사정율)은 {label}가 개찰 결과로 공개하지 않아 나라장터와 달리 보여 드릴 수 없습니다.</p> : <p className="mt-6 text-xs leading-relaxed text-ink-400">
        나라장터 낙찰정보를 매일 아침 모아 최근 한 달 치를 보여 줍니다 (오늘 {kstToday()} 기준). 낙찰률은 예정가격 대비, 사정율은 예정가격 ÷ 기초금액입니다.
        재입찰·분류가 여럿인 공고는 건마다 따로 나옵니다.<br />개찰 순위·비고·평가점수·복수예비가격은 받아 둔 공고만 나옵니다. 낙찰업체 소재지는 시·도와 시·군·구까지만 보여 줍니다.
      </p>}
    </div>
  );
}

/** 개찰 순위 한 줄: 순위·업체·투찰금액(투찰률), 비고·추첨 번호·협상 평가점수 */
function TopLine({ x, scored }: { x: RecentAwardRow[15][number]; scored: boolean }) {
  const [rank, name, amt, rt, note, d1, d2, tech, price] = x;
  return (
    <li className="flex min-w-0 flex-wrap gap-x-2">
      <span className="w-8 shrink-0 text-ink-400">{rank ? `${rank}위` : "-"}</span>
      <span className="min-w-0 flex-1">
        {name}
        {note && <span className="ml-1.5 rounded bg-coral-100/60 px-1.5 py-0.5 text-[11px] text-coral">{note}</span>}
        {(d1 || d2) ? <span className="ml-1.5 whitespace-nowrap text-[11px] text-ink-400" title="업체가 투찰할 때 고른 예비가격 번호">선택 {[d1, d2].filter(Boolean).join("·")}번</span> : null}
      </span>
      <span className="w-full pl-10 tabular-nums sm:w-auto sm:shrink-0 sm:pl-0">
        {amt ? won(amt) : ""}{rt ? <span className="ml-1 text-xs text-ink-500">({pct(rt)})</span> : ""}
        {scored && (tech || price) ? <span className="ml-1.5 text-[11px] text-ink-400">기술 {tech ?? 0} · 가격 {price ?? 0}</span> : null}
      </span>
    </li>
  );
}

/** 복수예비가격 15개 (기초금액 대비 %), 추첨된 번호 강조 */
function PriceDraw({ prices, drawn, base }: { prices: number[]; drawn: number[]; base: number }) {
  const set = new Set(drawn);
  const picked = prices.filter((_, i) => set.has(i + 1)).map(priceRatio);
  const avg = picked.length ? picked.reduce((a, b) => a + b, 0) / picked.length : 0;
  return (
    <details className="mt-3 rounded-xl border border-ink-100 px-3 py-2 text-sm">
      <summary className="cursor-pointer text-ink-500">
        복수예비가격 {prices.length}개{drawn.length ? ` · 추첨 ${drawn.join("·")}번` : ""}{avg ? ` · 추첨 평균 ${pct(avg, 4)}` : ""}
      </summary>
      <ol className="mt-2 grid grid-cols-3 gap-1.5 text-xs sm:grid-cols-5">
        {prices.map((v, i) => {
          const on = set.has(i + 1);
          const rate = priceRatio(v);
          return (
            <li key={i} className={`min-w-0 rounded-lg px-2 py-1.5 ${on ? "bg-mint-100 font-semibold text-mint-700" : "bg-paper text-ink-500"}`}>
              <span className="block text-[11px] text-ink-400">{i + 1}번{on ? " 추첨" : ""}</span>
              <span className="block tabular-nums">{pct(rate, 4)}</span>
              {base > 0 && <span className="block tabular-nums text-[11px] [overflow-wrap:anywhere]">{won(Math.round((base * rate) / 100))}</span>}
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11px] text-ink-400">기초금액 대비 비율입니다. 예정가격은 추첨된 예비가격의 평균입니다.</p>
    </details>
  );
}

/** 유찰 목록: 최근 기간 개찰에서 유찰로 끝난 공고와 사유 */
function FailList({ src, rows, reasons, limit, more, opened, total, from, to }: { src: Src; rows: RecentFailRow[]; reasons: [string, number][]; limit: number; more: () => void; opened?: number; total: number; from: string; to: string }) {
  return (
    <>
      <p className="mt-3 text-sm text-ink-500">
        {from}~{to} 개찰 {opened ? `${opened.toLocaleString()}건 중 ` : ""}유찰 {total.toLocaleString()}건{opened ? ` (유찰률 ${pct((total / opened) * 100, 1)})` : ""} · 조건에 맞는 {rows.length.toLocaleString()}건
      </p>
      {reasons.length > 0 && (
        <div className="card mt-3 p-4 sm:p-5">
          <h3 className="text-sm font-bold">유찰 사유</h3>
          <ul className="mt-2 space-y-1.5 text-sm">
            {reasons.map(([k, v]) => (
              <li key={k} className="flex min-w-0 items-center gap-2">
                <span className="w-28 shrink-0 text-ink-500">{k}</span>
                <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-paper"><span className="block h-full rounded-full bg-coral/70" style={{ width: `${(v / reasons[0][1]) * 100}%` }} /></span>
                <span className="w-24 shrink-0 text-right tabular-nums">{v.toLocaleString()}건 ({pct((v / rows.length) * 100, 1)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul className="mt-3 space-y-3">
        {rows.slice(0, limit).map((r) => (
          <li key={`${r[0]}-${r[1]}-${r[9]}`} className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="chip">{r[2]}</span>
              <span className="chip border-coral/30 bg-coral-100/60 text-coral">유찰 · {r[7]}</span>
              <span className="chip">개찰 {r[5]}</span>
              {r[9] && r[9] !== "000" && <span className="chip">재입찰 {Number(r[9])}회차</span>}
            </div>
            <h3 className="mt-2 font-bold leading-snug">{isOther(src) ? r[3] : <Link href={failHref({ no: r[0], ord: r[1], biz: r[2], title: r[3], date: r[5], reason: r[7], text: r[8], bidders: r[6], agency: r[4], rbid: r[9] })} className="hover:text-mint-700">{r[3]}</Link>}</h3>
            <p className="mt-1 text-sm text-ink-500">{r[4]} · 공고번호 {r[0]}-{r[1]} · 참가 {r[6].toLocaleString()}곳</p>
            {r[8] && r[8] !== r[7] && <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">개찰 결과: {r[8]}</p>}
            {!isOther(src) && <div className="mt-3 flex flex-wrap gap-2">
              <Link href={failHref({ no: r[0], ord: r[1], biz: r[2], title: r[3], date: r[5], reason: r[7], text: r[8], bidders: r[6], agency: r[4], rbid: r[9] })} className="btn-primary btn-sm">유찰 상세 보기</Link>
            </div>}
          </li>
        ))}
      </ul>
      {rows.length > limit && <button type="button" onClick={more} className="btn-ghost mt-4 w-full">더 보기 ({(rows.length - limit).toLocaleString()}건 남음)</button>}
      {!rows.length && <div className="card mt-3 p-6 text-sm text-ink-500">조건에 맞는 유찰 공고가 없습니다.</div>}
    </>
  );
}

function AwardCard({ r, src }: { r: RecentAwardRow; src: Src }) {
  const other = isOther(src);
  const [no, ord, biz, title, agency, date, bidders, winner, bizno, amount, rate, base, plnprc, method, lwlt, top, wrg, basis, prices, drawn, notes, bd, aid] = r;
  // 낙찰 상세: 나라장터는 공고번호로(낙찰 공고 찾기 색인), 다른 출처는 발주처 id가 있을 때만
  const full = `${no}${ord ? `-${ord}` : ""}`;
  const detail = other ? (aid ? `${awardViewHref(src, aid, full)}&from=recent` : "") : `/awards/view?no=${encodeURIComponent(no)}&from=recent`;
  const ranked = top.filter((x) => x[0] > 0);
  const unranked = top.filter((x) => x[0] === 0);
  const scored = top.some((x) => (x[7] ?? 0) > 0 || (x[8] ?? 0) > 0);
  const ar = assessRate(r);
  const cells: [string, string, string?][] = other ? [
    ["낙찰금액", amount ? won(amount) : "-", rate ? `1순위 투찰률 ${pct(rate)}` : src === "apt" ? "예정가격 비공개" : undefined],
    ["참가업체", bidders ? `${bidders.toLocaleString()}곳` : "-", src === "apt" && !bidders ? "응찰 업체 조회 전" : undefined],
  ] : [
    ["낙찰금액", won(amount), rate ? `낙찰률 ${pct(rate)}` : undefined],
    ["기초금액", base ? won(base) : "-", undefined],
    ["예정가격", plnprc ? won(plnprc) : "-", ar ? `사정율 ${pct(ar, 4)}` : undefined],
    ["참가업체", bidders ? `${bidders.toLocaleString()}곳` : "-"],
    ["낙찰하한 금액", lwlt && base ? won(Math.round((base * lwlt) / 100)) : lwlt ? pct(lwlt) : "-", lwlt && base ? `낙찰하한율 ${pct(lwlt)} · 기초금액 기준` : undefined],
  ];
  return (
    <li className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="chip">{biz}</span>
        {method && <span className="chip">{methodGroup(method) === "기타" ? method.split(" / ")[0] : methodGroup(method)}</span>}
        <span className="chip">낙찰 {date}</span>
        {basis && <span className="chip">적격심사 기준 {basis}</span>}
      </div>
      <h3 className="mt-2 font-bold leading-snug">{detail ? <Link href={detail} className="hover:text-mint-700">{title}</Link> : title}</h3>
      <p className="mt-1 text-sm text-ink-500">{agency} · 공고번호 {no}{ord ? `-${ord}` : ""}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
        {cells.map(([k, v, sub]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-ink-400">{k}</dt>
            <dd className="font-semibold tabular-nums [overflow-wrap:anywhere]">{v}</dd>
            {sub && <dd className="text-[11px] text-ink-400">{sub}</dd>}
          </div>
        ))}
      </dl>
      <div className="mt-3 rounded-xl bg-paper px-3 py-2.5 text-sm">
        <p className="min-w-0"><span className="text-ink-400">낙찰업체</span> <span className="font-semibold">{winner || "-"}</span>{wrg && <span className="ml-1.5 text-xs text-ink-400">소재지 {wrg}</span>}</p>
        {ranked.length > 0 && (
          <ol className="mt-1.5 space-y-0.5 text-xs text-ink-500">
            {ranked.map((x) => <TopLine key={`${x[0]}-${x[1]}`} x={x} scored={scored} />)}
          </ol>
        )}
        {src === "apt" && !!bd?.length && (
          <div className="mt-1.5 border-t border-ink-100 pt-1.5 text-ink-500">
            <p className="text-xs">응찰 업체 {bd.length.toLocaleString()}곳 응찰금액</p>
            <div className="mt-1"><AptBidList bids={bd} method={method} size="sm" /></div>
          </div>
        )}
        {unranked.length > 0 && src === "apt" && !bd?.length && (
          <div className="mt-1.5 border-t border-ink-100 pt-1.5 text-xs text-ink-500">
            <p>함께 응찰한 업체 {unranked.length.toLocaleString()}곳 <span className="text-ink-400">(입찰가격 비공개, 금액은 그 업체의 같은 업종 최근 낙찰)</span></p>
            <ul className="mt-1 space-y-0.5">
              {unranked.map((x) => (
                <li key={x[1]} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{x[1]}</span>
                  {x[2] > 0
                    ? <span className="ml-auto text-right"><b className="tabular-nums text-ink">{won(x[2])}</b> <span className="text-ink-400">{x[4]}</span></span>
                    : <span className="ml-auto text-ink-400">최근 3년 같은 업종 낙찰 없음</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {unranked.length > 0 && src !== "apt" && (
          <ol className="mt-1.5 space-y-0.5 border-t border-ink-100 pt-1.5 text-xs text-ink-500" aria-label="순위 없이 끝난 업체">
            {unranked.map((x) => <TopLine key={`0-${x[1]}`} x={x} scored={scored} />)}
          </ol>
        )}
        {!!notes && notes[0] > 0 && (notes[1] + notes[2] + notes[3] > 0) && (
          <p className="mt-1.5 text-xs text-ink-500">
            참가 {notes[0].toLocaleString()}곳 중
            {notes[1] > 0 && ` 낙찰하한선 미달 ${notes[1].toLocaleString()}곳`}
            {notes[2] > 0 && ` · 평가 부적격 ${notes[2].toLocaleString()}곳`}
            {notes[3] > 0 && ` · 그 밖 ${notes[3].toLocaleString()}곳`}
          </p>
        )}
      </div>
      {prices && prices.length > 0 && <PriceDraw prices={prices} drawn={drawn ?? []} base={base} />}
      <div className="mt-3 flex flex-wrap gap-2">
        {detail && <Link href={detail} className="btn-primary btn-sm">낙찰 상세 보기</Link>}
        {bizno && <Link href={other ? `/analysis/rival?src=${src}&cid=${bizno}` : `/analysis/rival?bizno=${bizno}`} className="btn-ghost btn-sm">이 업체 투찰 성향</Link>}
        <a href={src === "apt" ? aptDetailUrl(no) : other ? srcHome[src as OtherSrc] : g2bUrl(no, ord)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">{srcLabel(src)}에서 보기</a>
      </div>
    </li>
  );
}
