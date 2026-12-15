"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { GROUP_OF, loadJson } from "@/components/analysis/IndustryExplorer";
import { Tile } from "@/components/analysis/AgencyExplorer";
import { MoreButton } from "@/components/analysis/MoreList";
import { CHART } from "@/components/charts/useWidth";
import { isVagueAgency, recentFrom } from "@/lib/awards/agency";
import { RECENT, industryId, periodLabel, type FirmStat, type IndustryAgencyRow, type IndustrySummary } from "@/lib/awards/industry";
import type { AwardWin } from "@/lib/awards/read";
import { classify } from "@/lib/classify";
import { won } from "@/lib/format";
import type { BizType, ServiceCategory } from "@/lib/types";

/** 조회한 업체가 낙찰받은 업종 하나 (낙찰 건수 많은 순) */
export interface CorpIndustry {
  cat: ServiceCategory;
  /** 저장 기간 전체 낙찰 건수·금액 */
  n: number;
  amount: number;
  /** 최근 RECENT_YEARS년 낙찰 건수·금액 (업종별 분석의 최근 기간과 맞춰 보기 위함) */
  n4: number;
  amount4: number;
  share: number;
  /** 최근 RECENT_YEARS년 이 업종에서 낙찰받은 기관 [기관, 건수, 낙찰금액] (건수 많은 순) */
  agencies4: [string, number, number][];
}

const BIZ: Record<string, BizType> = { 용역: "용역", 공사: "공사", 물품: "물품", 외자: "외자" };

/**
 * 낙찰 공고마다 업종별 분석과 같은 규칙(공고명·투찰 가능 업종, src/lib/classify.ts)으로 업종을 매기고
 * 낙찰 건수가 많은 순으로 모은다. 같은 공고가 두 줄이면 한 번만 센다.
 */
export function corpIndustries(wins: AwardWin[]): CorpIndustry[] {
  const seen = new Set<string>();
  const since = recentFrom(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10));
  const m = new Map<ServiceCategory, CorpIndustry & { ag: Map<string, [number, number]> }>();
  let total = 0;
  for (const w of wins) {
    if (seen.has(w.bidNtceNo)) continue;
    seen.add(w.bidNtceNo);
    const biz = BIZ[w.biz ?? ""] ?? (w.cls?.mainWork ? "공사" : "용역");
    const cat = classify(w.title, w.lic ?? "", biz);
    const v = m.get(cat) ?? m.set(cat, { cat, n: 0, amount: 0, n4: 0, amount4: 0, share: 0, agencies4: [], ag: new Map() }).get(cat)!;
    v.n++; v.amount += w.amount;
    if (w.date >= since) {
      v.n4++; v.amount4 += w.amount;
      if (w.agency && !isVagueAgency(w.agency)) { const a = v.ag.get(w.agency) ?? [0, 0]; a[0]++; a[1] += w.amount; v.ag.set(w.agency, a); }
    }
    total++;
  }
  return [...m.values()]
    .map(({ ag, ...v }) => ({ ...v, share: total ? v.n / total : 0, agencies4: [...ag.entries()].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).map(([k, [c, a]]) => [k, c, Math.round(a)] as [string, number, number]) }))
    .sort((a, b) => b.n - a.n || b.amount - a.amount);
}

/**
 * 이 회사의 주력 업종만 고른다. 공고명으로 매긴 업종이라 한두 건짜리 업종은 다른 일을 한 번 받았거나 분류가 빗나간 경우가 많다.
 * 최근 RECENT_YEARS년 낙찰이 5건 이상이면 그 기간으로, 아니면 저장 기간 전체로 본다.
 * 비중 10% 이상이고 2건 이상인 업종만 (맨 앞 업종은 항상), 많아야 4개.
 */
export function mainIndustries(list: CorpIndustry[]): { main: CorpIndustry[]; rest: number; restN: number } {
  const total4 = list.reduce((a, c) => a + c.n4, 0);
  const recent = total4 >= 5;
  const nOf = (c: CorpIndustry) => (recent ? c.n4 : c.n);
  const total = recent ? total4 : list.reduce((a, c) => a + c.n, 0);
  const sorted = [...list].sort((a, b) => nOf(b) - nOf(a) || b.n - a.n || b.amount - a.amount);
  const main = sorted.filter((c, i) => i === 0 || (nOf(c) >= 2 && total > 0 && nOf(c) / total >= 0.1)).slice(0, 4);
  const rest = sorted.filter((c) => !main.includes(c));
  return { main, rest: rest.length, restN: rest.reduce((a, c) => a + c.n, 0) };
}

const pctOf = (x: number) => (x >= 0.995 ? "100%" : x < 0.01 ? "1% 미만" : `${Math.round(x * 100)}%`);
const normName = (s: string) => s.replace(/\s+|주식회사|\(주\)|㈜|\(유\)|유한회사|\(합\)|합자회사/g, "");

/** 진단 맨 위 카드에 넣는 한 줄: 이 회사의 주력 업종 (비중 순) */
export function CorpIndustryLine({ list }: { list: CorpIndustry[] }) {
  const { main } = useMemo(() => mainIndustries(list), [list]);
  if (!main.length) return null;
  return (
    <div className="mt-4 rounded-xl bg-mint-50 px-4 py-3">
      <p className="text-xs font-semibold text-mint-700">이 회사의 주력 업종 <span className="font-normal text-ink-500">낙찰 공고 기준, 비중 순</span></p>
      <p className="mt-1 text-sm leading-relaxed">
        <span className="text-lg font-extrabold">{main[0].cat}</span>
        <span className="ml-1.5 text-ink-500">{GROUP_OF[main[0].cat]} · 낙찰 {main[0].n.toLocaleString()}건 ({pctOf(main[0].share)})</span>
      </p>
      {main.length > 1 && <p className="mt-0.5 text-xs text-ink-500">그 밖에 {main.slice(1).map((c) => `${c.cat} ${pctOf(c.share)}`).join(", ")}</p>}
      <a href="#mine-industry" className="mt-2 inline-block text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">업종 안에서 우리 회사 위치 보기</a>
    </div>
  );
}

/**
 * 우리 회사 진단 아래쪽: 이 회사의 주력 업종과, 그 업종에서 우리 회사의 자리,
 * 우리 회사가 낙찰받은 기관에서 같은 업종을 낙찰받은 다른 업체.
 * 업종 전체(전국 모든 기관·모든 업체) 분석은 업종별 분석 화면으로 넘긴다.
 */
export function MineIndustry({ list, name }: { list: CorpIndustry[]; name: string }) {
  const { main, rest, restN } = useMemo(() => mainIndustries(list), [list]);
  const [cat, setCat] = useState<ServiceCategory | "">(main[0]?.cat ?? "");
  useEffect(() => { setCat(main[0]?.cat ?? ""); }, [main]);
  const [sum, setSum] = useState<IndustrySummary | null | undefined>();
  const [agencyIds, setAgencyIds] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    loadJson<[string, string, number][]>("/agency-data/index.json").then((l) => setAgencyIds(new Map((l ?? []).map(([n, id]) => [n, id])))).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!cat) return;
    let alive = true;
    setSum(undefined);
    loadJson<IndustrySummary>(`/industry-data/${industryId(cat)}.json`).then((s) => alive && setSum(s)).catch(() => alive && setSum(null));
    return () => { alive = false; };
  }, [cat]);
  // 자주 낙찰받은 업체 순위: 업종 요약 목록에 없으면 최근 기간의 긴 업체 목록(/industry-period/{id}-{기간}-firms.json)에서 찾는다
  const [firms, setFirms] = useState<FirmStat[] | null>(null);
  // 이 업종의 기관별 낙찰 업체 (/industry-period/{id}-{기간}-ag.json): 우리 회사가 낙찰받은 기관만 골라 쓴다
  const [ags, setAgs] = useState<IndustryAgencyRow[] | null | undefined>();
  useEffect(() => {
    if (!cat) return;
    let alive = true;
    setFirms(null); setAgs(undefined);
    loadJson<FirmStat[]>(`/industry-period/${industryId(cat)}-${RECENT}-firms.json`).then((l) => alive && setFirms(l ?? [])).catch(() => alive && setFirms([]));
    loadJson<IndustryAgencyRow[]>(`/industry-period/${industryId(cat)}-${RECENT}-ag.json`).then((l) => alive && setAgs(l ?? null)).catch(() => alive && setAgs(null));
    return () => { alive = false; };
  }, [cat]);
  const me = main.find((c) => c.cat === cat);
  const place = useMemo(() => {
    if (!sum || !name) return undefined;
    const k = normName(name);
    const pool: [string, number, number, ...unknown[]][] = firms && firms.length > sum.winners.length ? firms : sum.winners;
    const byCount = [...pool].sort((a, b) => b[1] - a[1] || b[2] - a[2]);
    const i = byCount.findIndex(([n]) => normName(n) === k);
    return i >= 0 ? i + 1 : 0;
  }, [sum, name, firms]);
  // 우리 회사가 이 업종을 낙찰받은 기관마다, 같은 기간 같은 업종을 낙찰받은 다른 업체
  const atMine = useMemo(() => {
    if (!me) return [];
    const k = normName(name);
    const byName = new Map<string, IndustryAgencyRow>();
    for (const r of ags ?? []) byName.set(r[0], r);
    for (const [a, c, amt] of sum?.agencies ?? []) if (!byName.has(a) && sum?.agencyWinners?.[a]) byName.set(a, [a, c, amt, sum.agencyWinners[a].firms, sum.agencyWinners[a].top]);
    return me.agencies4.map(([a, n, amt]) => {
      const r = byName.get(a);
      const others = (r?.[4] ?? []).filter(([f]) => normName(f) !== k);
      return { agency: a, n, amt, total: r?.[1] ?? 0, firms: r?.[3] ?? 0, others };
    });
  }, [me, ags, sum, name]);
  const [agShown, setAgShown] = useState(5);
  useEffect(() => { setAgShown(5); }, [cat]);
  if (!main.length || !cat) return null;
  const ind4 = sum ? sum.groups.reduce((a, g) => a + g.n, 0) : 0;
  const indAmt4 = sum ? sum.groups.reduce((a, g) => a + g.amount, 0) : 0;
  const max = Math.max(1, ...main.map((c) => c.n));
  return (
    <div id="mine-industry" className="scroll-mt-24 space-y-6">
      <section className="card p-6">
        <h3 className="font-bold">우리 회사 주력 업종 <span className="text-sm font-normal text-ink-400">업종별 분석 21개 업종 기준</span></h3>
        <p className="mt-1 text-xs leading-relaxed text-ink-500">낙찰받은 공고마다 공고명과 투찰 가능 업종으로 업종을 매기고, 낙찰 비중이 10% 이상인 업종만 남겼습니다.<br />업종을 누르면 아래에 그 업종에서 우리 회사의 자리가 나옵니다.</p>
        <ol className="mt-3 divide-y divide-ink-100">
          {main.map((c) => {
            const on = c.cat === cat;
            return (
              <li key={c.cat} className="min-w-0 py-2">
                <button type="button" aria-pressed={on} onClick={() => setCat(c.cat)} className="block w-full min-w-0 text-left text-sm">
                  <span className="flex min-w-0 items-baseline justify-between gap-2">
                    <span className={`min-w-0 break-keep font-semibold ${on ? "text-mint-700" : ""}`}>{c.cat} <span className="text-xs font-normal text-ink-400">{GROUP_OF[c.cat]}</span></span>
                    <span className="shrink-0 text-xs tabular-nums text-ink-500">{c.n.toLocaleString()}건 · {pctOf(c.share)}</span>
                  </span>
                  <span className="mt-0.5 block text-xs tabular-nums text-ink-500">낙찰금액 {won(c.amount)}</span>
                  <span className="mt-1 block h-2 rounded-full bg-paper">
                    <span className="block h-2 rounded-full" style={{ width: `${Math.max(1.5, (c.n / max) * 100)}%`, background: on ? CHART.cat[0] : CHART.cat[2] }} />
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {rest > 0 && <p className="mt-2 text-xs text-ink-400">그 밖에 {rest}개 업종에서 낙찰 {restN.toLocaleString()}건이 있지만 건수가 적어 뺐습니다.</p>}
      </section>

      <section className="card p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-bold">{cat}에서 {name || "우리 회사"}의 자리 <span className="text-sm font-normal text-ink-400">{periodLabel(RECENT)}</span></h3>
          <Link href={`/analysis/industry?cat=${encodeURIComponent(cat)}`} className="text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">업종 전체는 업종별 분석에서 보기</Link>
        </div>
        {sum === undefined && <p className="mt-3 text-sm text-ink-400">불러오는 중…</p>}
        {sum === null && <p className="mt-3 text-sm text-ink-500">이 업종의 낙찰 분석을 아직 만들지 못했습니다. 다음 정기 갱신 뒤 다시 확인해 주세요.</p>}
        {sum && (
          <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile k="우리 회사 낙찰" v={`${(me?.n4 ?? 0).toLocaleString()}건`} sub={ind4 ? `업종 전체 ${ind4.toLocaleString()}건 중 ${pctOf((me?.n4 ?? 0) / ind4)}` : undefined} />
            <Tile wide k="우리 회사 낙찰금액" v={won(me?.amount4 ?? 0)} sub={indAmt4 ? `업종 전체 ${won(indAmt4)} 중 ${pctOf((me?.amount4 ?? 0) / indAmt4)}` : undefined} />
            <Tile k="낙찰받은 업체 순위" v={place ? `${place}위` : "순위 밖"} sub={place ? `낙찰 건수 기준, 업체 ${sum.firms.toLocaleString()}곳 중` : firms === null ? "순위 찾는 중" : `낙찰 많은 업체 ${Math.max(firms.length, sum.winners.length).toLocaleString()}곳 안에 없음`} />
          </dl>
        )}

        <h4 className="mt-6 text-sm font-semibold">우리 회사가 낙찰받은 기관에서 이 업종을 낙찰받은 다른 업체</h4>
        <p className="mt-1 text-xs text-ink-500">{periodLabel(RECENT)} 우리 회사가 {cat} 낙찰을 받은 기관만 봅니다. 다음 공고에서 맞붙을 가능성이 큰 업체입니다.</p>
        {!atMine.length && <p className="mt-3 text-sm text-ink-500">{periodLabel(RECENT)} 이 업종 낙찰이 없습니다.</p>}
        {atMine.length > 0 && ags === undefined && <p className="mt-3 text-sm text-ink-400">불러오는 중…</p>}
        {atMine.length > 0 && ags !== undefined && (
          <ul className="mt-3 divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-100">
            {atMine.slice(0, agShown).map((r) => {
              const aid = agencyIds.get(r.agency);
              return (
                <li key={r.agency} className="min-w-0 px-3 py-2.5 text-sm">
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <p className="min-w-0 font-semibold">{r.agency}</p>
                    {aid && <Link href={`/analysis/agency?id=${aid}&cat=${encodeURIComponent(cat)}&period=${encodeURIComponent(RECENT)}`} className="shrink-0 text-xs font-semibold text-mint-700 underline-offset-2 hover:underline">이 기관 발주처 분석</Link>}
                  </div>
                  <p className="mt-0.5 text-xs tabular-nums text-ink-500">우리 회사 {r.n}건 · {won(r.amt)}{r.total ? ` · 이 기관 이 업종 낙찰 ${r.total.toLocaleString()}건, 업체 ${r.firms.toLocaleString()}곳` : ""}</p>
                  {r.others.length
                    ? <p className="mt-1 text-xs leading-relaxed">{r.others.slice(0, 5).map(([f, c, a]) => `${f} ${c}건 · ${won(a)}`).join(" / ")}</p>
                    : <p className="mt-1 text-xs text-ink-400">{r.total ? "이 기간 이 업종은 우리 회사만 낙찰받았습니다." : "이 기관의 업종 자료가 아직 없습니다."}</p>}
                </li>
              );
            })}
          </ul>
        )}
        {ags !== undefined && <MoreButton left={atMine.length - agShown} step={5} unit="곳" onClick={() => setAgShown((v) => v + 5)} />}
      </section>
    </div>
  );
}
