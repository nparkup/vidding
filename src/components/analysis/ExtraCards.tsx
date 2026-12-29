"use client";

/**
 * 발주처·업종별 분석에 붙는 낙찰정보 추가 항목 (2026-11-29): 유찰·재입찰, 낙찰 업체 소재지, 개찰 비고로 본 탈락,
 * 복수예비가격 추첨 번호, 적격심사 기준. 예전 색인으로 만든 요약에는 칸이 없어 카드가 나오지 않는다.
 */
import { SRC_LABEL, type Src } from "@/lib/srcAnalysis";
import { useState } from "react";
import { MoreButton } from "@/components/analysis/MoreList";
import type { AgencySummary } from "@/lib/awards/agency";
import { FAIL_YEARS, failRate, type FailStat } from "@/lib/awards/fail";
import { failHref } from "@/lib/awards/failLink";
import Link from "next/link";

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d).replace(/\.0+$/, "")}%`;
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

function Bars({ rows, total, color = "bg-mint" }: { rows: [string, number][]; total: number; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <ul className="mt-3 space-y-1.5 text-sm">
      {rows.map(([k, v]) => (
        <li key={k} className="flex min-w-0 items-center gap-2">
          <span className="w-28 shrink-0 truncate text-ink-500 sm:w-36" title={k}>{k}</span>
          <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-paper"><span className={`block h-full rounded-full ${color}`} style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="w-28 shrink-0 text-right tabular-nums text-ink-700">{v.toLocaleString()}건 ({pct(total ? v / total : 0)})</span>
        </li>
      ))}
    </ul>
  );
}

/** 유찰·재입찰: 최근 FAIL_YEARS년 유찰률, 연도별 유찰, 사유, 최근 유찰 공고 */
/** range: 발주처 분석 조회 기간 [시작일, 종료일] (YYYY-MM-DD)와 화면 표기. 주면 연도 집계·최근 유찰 공고를 그 기간으로 거른다 (사유·업무별은 최근 FAIL_YEARS년 자료뿐) */
export function FailCard({ fail, title = "유찰·재입찰", range, agency, src = "g2b" }: { fail?: FailStat; title?: string; range?: { from: string; to: string; label: string }; agency?: { id: string; name: string }; src?: Src }) {
  const [n, setN] = useState(8);
  const today = kstToday();
  const since = Number(today.slice(0, 4)) - FAIL_YEARS;
  const y1 = range ? Number(range.from.slice(0, 4)) : 0, y2 = range ? Number(range.to.slice(0, 4)) : 0;
  const inRange = (fail?.years ?? []).filter(([y]) => y >= y1 && y <= y2);
  const r = range
    ? (() => { let opens = 0, fails = 0, rebids = 0; for (const [, o, f, rb] of inRange) { opens += o; fails += f; rebids += rb; } return opens ? { rate: fails / opens, opens, fails, rebids } : undefined; })()
    : failRate(fail, today);
  if (!fail || !r) return null;
  const reasonTotal = fail.reasons.reduce((a, x) => a + x[1], 0);
  const years = range ? inRange : fail.years.slice(-10);
  const recent = range ? fail.recent.filter((x) => x[3] >= range.from && x[3] <= range.to) : fail.recent;
  const oldNote = range && y1 < since ? ` (최근 ${FAIL_YEARS}년 자료)` : "";
  return (
    <section className="card p-6">
      <h3 className="font-bold">{title} <span className="text-sm font-normal text-ink-400">{range ? range.label : `${since}년부터`}</span></h3>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">개찰한 공고</dt><dd className="mt-0.5 font-bold tabular-nums">{r.opens.toLocaleString()}건</dd></div>
        <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">유찰</dt><dd className="mt-0.5 font-bold tabular-nums text-coral">{r.fails.toLocaleString()}건</dd><dd className="text-[11px] text-ink-400">유찰률 {pct(r.rate)}</dd></div>
        <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">재입찰한 공고</dt><dd className="mt-0.5 font-bold tabular-nums">{r.rebids.toLocaleString()}건</dd><dd className="text-[11px] text-ink-400">{pct(r.opens ? r.rebids / r.opens : 0)}</dd></div>
        {fail.biz.length > 0 && (
          <div className="rounded-xl bg-paper p-3">
            <dt className="text-xs text-ink-400">업무별 유찰률{oldNote}</dt>
            <dd className="mt-0.5 space-y-0.5 text-xs tabular-nums">{fail.biz.slice(0, 4).map(([b, o, f]) => <span key={b} className="block">{b} {pct(o ? f / o : 0)} ({f.toLocaleString()}/{o.toLocaleString()})</span>)}</dd>
          </div>
        )}
      </dl>
      {years.length > 1 && (
        <div className="mt-4 overflow-x-auto">
          <table className="table-x min-w-[420px] text-sm">
            <thead className="text-xs text-ink-500"><tr><th className="py-1.5">연도</th><th>개찰</th><th>유찰</th><th>유찰률</th><th>재입찰</th></tr></thead>
            <tbody className="divide-y divide-ink-100">
              {[...years].reverse().map(([y, o, f, rb]) => (
                <tr key={y}><td className="py-1.5 font-semibold">{y}</td><td className="tabular-nums">{o.toLocaleString()}</td><td className="tabular-nums">{f.toLocaleString()}</td><td className="tabular-nums">{pct(o ? f / o : 0)}</td><td className="tabular-nums">{rb.toLocaleString()}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fail.reasons.length > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">유찰 사유{oldNote}</h4>
          <Bars rows={fail.reasons} total={reasonTotal} color="bg-coral/70" />
        </>
      )}
      {recent.length > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">최근 유찰 공고</h4>
          <ul className="mt-2 divide-y divide-ink-100">
            {recent.slice(0, n).map(([no, ord, t, date, biz, why, text, bidders]) => (
              <li key={`${no}-${ord}`} className="min-w-0 py-2 text-sm">
                {src !== "g2b" ? <p className="font-semibold">{t}</p> : <Link href={failHref({ no, ord, biz, title: t, date, reason: why, text, bidders, agency: agency?.name, agencyId: agency?.id })} className="font-semibold hover:text-mint-700">{t}</Link>}
                <p className="text-xs text-ink-500">{[date, biz, `${why}${text && text !== why ? ` (${text})` : ""}`, `참가 ${bidders}곳`].join(" · ")}</p>
              </li>
            ))}
          </ul>
          <MoreButton left={recent.length - n} step={8} unit="건" onClick={() => setN((v) => v + 8)} />
        </>
      )}
      <p className="mt-3 text-xs text-ink-400">{SRC_LABEL[src]} 개찰결과 기준입니다. 같은 공고가 재입찰까지 갔으면 마지막 결과로 셉니다.<br />유찰 뒤 새 공고번호로 다시 낸 공고는 따로 셉니다.</p>
    </section>
  );
}

/** 낙찰 업체 소재지 (시·도, 시·군·구) */
export function RegionCard({ s, period = "최근 3년" }: { s: Pick<AgencySummary, "regions">; period?: string }) {
  const [by, setBy] = useState<"sido" | "gu">("sido");
  const g = s.regions;
  if (!g?.n) return null;
  const rows = by === "sido" ? g.sido.slice(0, 12) : g.gu;
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">낙찰 업체 소재지 <span className="text-sm font-normal text-ink-400">{period}, 소재지를 아는 낙찰 {g.n.toLocaleString()}건</span></h3>
        <div className="flex shrink-0 gap-1.5" role="group" aria-label="소재지 단위">
          {([["sido", "시·도"], ["gu", "시·군·구"]] as const).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setBy(k)} aria-pressed={by === k} className={`rounded-full border px-3 py-1 text-xs font-semibold ${by === k ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>{label}</button>
          ))}
        </div>
      </div>
      <Bars rows={rows} total={g.n} />
      <p className="mt-3 text-xs text-ink-400">낙찰자 주소의 시·도와 시·군·구만 셉니다. 지역 제한 공고가 많으면 한 지역에 몰립니다.</p>
    </section>
  );
}

/** 개찰 비고로 본 탈락, 복수예비가격 추첨 번호, 적격심사 기준 */
export function DrawCard({ s, period = "최근 3년" }: { s: Pick<AgencySummary, "drawn" | "basis" | "notes">; period?: string }) {
  const { drawn, basis, notes } = s;
  if (!drawn?.n && !basis?.length && !notes?.n) return null;
  const maxD = drawn ? Math.max(1, ...drawn.counts) : 1;
  const totalPicks = drawn ? drawn.counts.reduce((a, b) => a + b, 0) : 0;
  const basisTotal = (basis ?? []).reduce((a, x) => a + x[1], 0);
  return (
    <section className="card p-6">
      <h3 className="font-bold">개찰 결과 자세히 <span className="text-sm font-normal text-ink-400">{period}</span></h3>
      {notes && notes.n > 0 && (
        <>
          <h4 className="mt-4 text-sm font-bold">탈락한 업체</h4>
          <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">살펴본 공고</dt><dd className="mt-0.5 font-bold tabular-nums">{notes.n.toLocaleString()}건</dd><dd className="text-[11px] text-ink-400">참가 {notes.bidders.toLocaleString()}곳</dd></div>
            <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">낙찰하한선 미달</dt><dd className="mt-0.5 font-bold tabular-nums">{notes.under.toLocaleString()}곳</dd><dd className="text-[11px] text-ink-400">참가업체의 {pct(notes.bidders ? notes.under / notes.bidders : 0)}</dd></div>
            <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">평가 부적격</dt><dd className="mt-0.5 font-bold tabular-nums">{notes.unfit.toLocaleString()}곳</dd><dd className="text-[11px] text-ink-400">적격심사·협상 평가</dd></div>
            <div className="rounded-xl bg-paper p-3"><dt className="text-xs text-ink-400">그 밖 (무효 등)</dt><dd className="mt-0.5 font-bold tabular-nums">{notes.other.toLocaleString()}곳</dd></div>
          </dl>
        </>
      )}
      {drawn && drawn.n > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">복수예비가격 추첨 번호 <span className="font-normal text-ink-400">공고 {drawn.n.toLocaleString()}건</span></h4>
          <div className="mt-3 grid grid-cols-[repeat(15,minmax(0,1fr))] items-end gap-1" style={{ height: 96 }} aria-label="번호별 추첨 횟수">
            {drawn.counts.map((c, i) => (
              <div key={i} className="flex h-full min-w-0 flex-col justify-end" title={`${i + 1}번 ${c.toLocaleString()}회`}>
                <span className="block rounded-t bg-mint/70" style={{ height: `${(c / maxD) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-[repeat(15,minmax(0,1fr))] gap-1 text-center text-[10px] tabular-nums text-ink-400">
            {drawn.counts.map((c, i) => <span key={i}>{i + 1}<span className="block">{totalPicks ? Math.round((c / totalPicks) * 1000) / 10 : 0}%</span></span>)}
          </div>
          <p className="mt-2 text-xs text-ink-400">번호마다 뽑힌 비율입니다. 고르게 뽑히면 번호마다 약 6.7%입니다.</p>
        </>
      )}
      {basis && basis.length > 0 && (
        <>
          <h4 className="mt-5 text-sm font-bold">적격심사 기준</h4>
          <Bars rows={basis} total={basisTotal} color="bg-sky" />
        </>
      )}
    </section>
  );
}
