"use client";

import { useMemo } from "react";
import { useAccount } from "@/lib/account";
import { AssessExplain, DistChart, fakeAssess, PriceAnalysisLocked, TrendChart } from "@/components/BidPriceAnalysis";
import { ASSESS_FEW, aValueOf, assessStats, type AssessData, type AssessStats } from "@/lib/awards/assess";
import { wonFull } from "@/lib/format";
import type { NoticeInfo } from "@/lib/noticeInfo";
import { Dist, fakeSamples, Trend } from "@/components/SrcPriceAnalysis";
import { MIN_N, quant, rateStats, type RateSample } from "@/lib/rateStats";

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pct = (n: number) => `${r3(n)}%`;
const pct3 = (n: number) => `${r3(n).toFixed(3)}%`;

export type RateKind = "qual" | "nego" | "other";
export type PreRatio = { value: number; basis: string };

/** 사정율 표본: 같은 수요기관 낙찰의 예정가격 ÷ 기초금액 (로그인 회원만 실제 표본) */
export type AssessInput = {
  data?: AssessData;
  locked?: boolean;
  similar?: { label: string; q: [number, number, number]; n: number };
  agency: string;
  biz: string;
  /** 표본 설명 (기본: 같은 수요기관 낙찰). 국방전자조달은 계약 예정가격 ÷ 공고 기초예비가격 */
  note?: string;
  /** 표본 단위 이름 (기본 '수요기관 낙찰', 국방전자조달 '발주기관 계약') */
  unit?: string;
  /** 낙찰자·개찰 1위 사정율을 만들 수 없는 자료 (국방전자조달) */
  rankless?: boolean;
};

/** 같은 수요기관 사정율 통계 (예비가격 범위 안, 1건 이상) */
export function assessOf(data: AssessData | undefined, baseRange: [number, number] | undefined, postedAt: string): AssessStats | undefined {
  return assessStats(data, baseRange, postedAt.slice(0, 10), 1);
}

const winMid = (w: { lo: number; hi: number }) => r3((w.lo + w.hi) / 2);

/**
 * 예상 예정가격의 기준 사정율 (처음 값). 같은 수요기관 표본이 충분하면 낙찰이 많이 몰린 1순위 구간 가운데(공고 상세와 같은 값),
 * 적으면 과거 같은 사업·비슷한 공고 값, 그것도 없으면 같은 수요기관 가운데 값 → 비슷한 공고 묶음 가운데 값 → 기초금액 그대로
 */
export function defaultPre(st: AssessStats | undefined, fcPre: PreRatio | undefined, similar: AssessInput["similar"] | undefined, unit = "수요기관 낙찰"): PreRatio | undefined {
  if (st && st.n >= ASSESS_FEW && st.windows[0]) return { value: winMid(st.windows[0]), basis: `같은 ${unit} ${st.n}건 중 몰린 구간 1순위 가운데` };
  if (fcPre) return fcPre;
  if (st) return { value: r3(st.q[2]), basis: `같은 ${unit} 사정율 가운데 값 (표본 ${st.n}건)` };
  if (similar) return { value: r3(similar.q[1]), basis: `비슷한 공고 ${similar.n.toLocaleString()}건 사정율 가운데 값` };
  return undefined;
}

/**
 * 추천 투찰률 하나 (조절바 처음 값).
 * - 협상·종합심사: 예상 최저 경쟁 투찰률 (이 금액 이하면 가격 점수 만점)
 * - 적격심사·최저가 계열: 과거 낙찰자 투찰률 가운데 값 (하한율 아래면 하한율), 자료가 없으면 하한율 + 0.25%p,
 *   하한율도 없으면 예상 최저 경쟁 투찰률
 */
export function recommendRate(x: { nego: boolean; floor?: number; suggest?: number; rival: number; window?: { low: number; high: number } }): { rate: number; why: string } {
  if (x.nego) return { rate: r3(x.rival), why: "예상 최저 경쟁 금액입니다. 이 금액 이하면 가격 점수 만점입니다." };
  const w = x.window;
  if (w && w.low <= w.high) {
    const r = recommendRate({ ...x, window: undefined });
    if (r.rate < w.low - 1e-9) return { rate: r3(w.low), why: "과거 낙찰자 투찰률로는 이 회사 점수가 통과 기준에 못 미쳐, 통과 가능한 가장 낮은 투찰률로 올렸습니다." };
    if (r.rate > w.high + 1e-9) return { rate: r3(w.high), why: "과거 낙찰자 투찰률이 이 회사의 통과 구간보다 높아, 통과 가능한 가장 높은 투찰률로 낮췄습니다." };
    return r;
  }
  if (x.suggest !== undefined) return { rate: Math.min(100, r3(Math.max(x.floor ?? 0, x.suggest))), why: "같은 사업·비슷한 공고 낙찰자가 쓴 투찰률의 가운데 값입니다." };
  if (x.floor !== undefined) return { rate: Math.min(100, r3(x.floor + 0.25)), why: "과거 낙찰 자료가 없어 낙찰하한선 위 0.25%p로 잡았습니다." };
  return { rate: r3(x.rival), why: "하한율이 없어 예상 최저 경쟁 금액으로 잡았습니다." };
}

/**
 * 입찰점수 예측 3-3 '투찰금액 정하기' (모든 공고 같은 틀, 사용자 요청 2026-12-17).
 * 1 이 공고의 가격 기준 → 2 사정율과 예상 예정가격 → 3 낙찰 기준 금액(세 칸 고정) → 4 투찰금액(추천 금액 하나 + 조절바)
 * 값이 없는 칸은 숨기지 않고 '없음'·'자료 없음'·'점수 계산 전'으로 둔다.
 * 투찰률은 예정가격 대비. 금액 = A값 + (예상 예정가격 − A값) × 투찰률, 예상 예정가격 = 기초금액 × 사정율
 */
export function BidRateGuide({
  kind, method, base, baseLabel, info, postedAt, assess, priv, firstRates, pre, onPre, floor, window, suggest, rec, bidRate, onBidRate, rivalRate, rivalHint, firstMean, winRate, chanceAt,
}: {
  kind: RateKind;
  /** 낙찰 방식 이름 (평가표 기준) */
  method: string;
  base: number;
  baseLabel: string;
  info?: NoticeInfo;
  postedAt: string;
  /** 같은 수요기관 사정율 (나라장터) */
  assess?: AssessInput;
  /** 누리장터: 공공데이터에 예정가격·복수예비가격이 없어 사정율을 계산할 수 없다 */
  priv?: string;
  /** 누리장터: 사정율 대신 가까운 지난 개찰의 1순위 투찰률 (공고 상세 '투찰률 분석'과 같은 표본) */
  firstRates?: FirstRateInput;
  /** 지금 쓰는 사정율 (예정가격 ÷ 기초금액, %) */
  pre?: PreRatio;
  onPre?: (p: PreRatio) => void;
  /** 낙찰하한율 (%) */
  floor?: number;
  /** 평가 기준 통과 투찰률 범위 */
  window?: { low: number; high: number };
  /** 과거 낙찰자 투찰률 (가운데 절반) */
  suggest?: { value: number; low: number; high: number; basis: string };
  /** 추천 투찰률 (recommendRate) */
  rec: { rate: number; why: string };
  bidRate: number;
  onBidRate: (v: number) => void;
  rivalRate: number;
  rivalHint?: string;
  /** 비슷한 공고 개찰 1위 평균 투찰률 */
  firstMean?: { value: number; n: number };
  /** 과거 낙찰률 */
  winRate?: { value: number; basis: string };
  /** 투찰률별 낙찰 가능성 (참가 예상 업체 수가 있어야 계산) */
  chanceAt?: (rate: number) => { low: number; high: number; level: string } | undefined;
}) {
  const b = info?.base ?? base;
  const preRatio = pre?.value ?? 100;
  const aVal = aValueOf(info?.aParts);
  const plan = b > 0 ? (b * preRatio) / 100 : 0;
  const amtAt = (p: number, rate: number) => Math.ceil(aVal + (p - aVal) * (rate / 100));
  const amt = (rate: number) => (plan > 0 ? amtAt(plan, rate) : 0);
  const money = (rate: number) => (plan > 0 ? wonFull(amt(rate)) : pct(rate));
  const range = info?.baseRange;
  const planLo = b > 0 && range ? (b * (100 + range[0])) / 100 : 0;
  const planHi = b > 0 && range ? (b * (100 + range[1])) / 100 : 0;

  const nego = kind === "nego";
  const hasFloor = !nego && floor !== undefined;

  // 조절바 범위: 기준선이 모두 보이게
  const lows = [80, bidRate, rec.rate - 1, nego ? rivalRate : 100, hasFloor ? floor! - 2 : 100, suggest ? suggest.low - 1 : 100, window ? window.low - 1 : 100, firstMean ? firstMean.value - 1 : 100];
  const min = Math.max(50, Math.floor(Math.min(...lows)));
  const max = 100;

  // 내 투찰금액이 기준선과 어떤 관계인지 한 줄로
  let status: { tone: "mint" | "coral" | "ink"; text: string } | undefined;
  if (hasFloor) {
    const f = floor!;
    if (bidRate < f) status = { tone: "coral", text: `낙찰하한선보다 ${plan > 0 ? wonFull(amt(f) - amt(bidRate)) : `${r3(f - bidRate)}%p`} 낮아 낙찰 대상에서 빠집니다.` };
    else if (kind === "qual" && window && bidRate > window.high) status = { tone: "coral", text: "통과 가능한 금액보다 높아 평가 기준 점수에 못 미칩니다." };
    else {
      // 예정가격은 추첨이라 예상값보다 높게 뽑히면 하한선도 올라간다. 이 금액이 하한 이상으로 남는 사정율 상한
      const cut = plan > 0 && b > 0 ? ((aVal + (amt(bidRate) - aVal) / (f / 100)) / b) * 100 : 0;
      const risk = planHi > 0 && amt(bidRate) < amtAt(planHi, f) && cut > 0
        ? ` 단, 예정가격이 ${baseLabel}의 ${cut.toFixed(3)}%보다 높게 뽑히면 하한 미달입니다. 어떤 예정가격이 뽑혀도 안전하려면 ${wonFull(amtAt(planHi, f))} 이상으로 쓰세요.`
        : "";
      status = { tone: risk ? "ink" : "mint", text: `예상 하한선보다 ${plan > 0 ? wonFull(amt(bidRate) - amt(f)) : `${r3(bidRate - f)}%p`} 높습니다.${kind === "qual" && window && bidRate <= window.high ? " 평가 기준 점수도 통과합니다." : ""}${risk}` };
    }
  } else if (nego) {
    if (bidRate <= rivalRate) status = { tone: "mint", text: "예상 최저 경쟁 금액 이하라 가격 점수 만점입니다." };
    else status = { tone: "ink", text: `예상 최저 경쟁 금액보다 ${plan > 0 ? wonFull(amt(bidRate) - amt(rivalRate)) : `${r3(bidRate - rivalRate)}%p`} 높아 가격 점수는 배점의 ${Math.round((rivalRate / bidRate) * 1000) / 10}%입니다.` };
  } else {
    status = bidRate <= rivalRate
      ? { tone: "mint", text: "예상 최저 경쟁 금액 이하입니다. 가장 낮은 금액부터 낙찰 대상이 됩니다." }
      : { tone: "ink", text: `예상 최저 경쟁 금액보다 ${plan > 0 ? wonFull(amt(bidRate) - amt(rivalRate)) : `${r3(bidRate - rivalRate)}%p`} 높습니다. 가장 낮은 금액부터 낙찰 대상이 됩니다.` };
  }

  const marks: Mark[] = [];
  if (hasFloor) marks.push({ rate: floor!, label: "하한선", tone: "coral" });
  if (nego || !hasFloor) marks.push({ rate: rivalRate, label: "최저 경쟁", tone: "ink" });
  const band = kind === "qual" ? (window ? { lo: window.low, hi: window.high, label: "통과 구간" } : suggest ? { lo: suggest.low, hi: suggest.high, label: "과거 낙찰 구간" } : undefined) : undefined;

  // 추천 금액 아래 한 줄: 낙찰 가능 범위
  const span = (() => {
    if (nego) return winRate && winRate.value > rec.rate ? `과거 낙찰자는 ${money(winRate.value)}(투찰률 ${pct(winRate.value)})까지 썼습니다. 이보다 높으면 가격 점수에서 밀립니다.` : undefined;
    const lo = hasFloor ? floor! : window?.low ?? suggest?.low;
    if (lo === undefined) return undefined;
    let hi = suggest ? Math.max(suggest.high, lo) : lo + 0.5;
    if (kind === "qual" && window) hi = Math.max(lo, Math.min(hi, window.high));
    return `낙찰 가능 범위는 ${money(r3(lo))} ~ ${money(r3(hi))}입니다. ${hasFloor ? "하한선보다 낮으면 낙찰 대상에서 빠지고, " : ""}범위보다 높으면 ${suggest ? "과거 낙찰자 대부분보다 높아 " : ""}낙찰 가능성이 크게 떨어집니다.`;
  })();
  const recChance = chanceAt?.(rec.rate);

  // 낙찰 기준 금액 칸 (늘 같은 순서, 없는 값은 shownTiles 가 뺀다)
  const tiles: TileProps[] = shownTiles(([
    hasFloor
      ? { label: "낙찰하한선 (이 금액 이상 투찰)", value: money(floor!), rate: `낙찰하한율 ${pct(floor!)}`, coral: true,
          note: planLo > 0 && planHi > 0
            ? `예정가격이 ${baseLabel}의 ${100 + range![0]}~${100 + range![1]}% 안에서 정해지므로 실제 하한선은 ${wonFull(amtAt(planLo, floor!))} ~ ${wonFull(amtAt(planHi, floor!))} 사이입니다. ${wonFull(amtAt(planHi, floor!))} 이상이면 어떤 예정가격이 뽑혀도 하한 미달이 되지 않습니다.`
            : "이보다 낮게 투찰하면 낙찰 대상에서 빠집니다." }
      : { label: "낙찰하한선", empty: "없음", note: nego ? "협상에 의한 계약이라 낙찰하한율이 없습니다." : "이 공고에는 낙찰하한율이 없습니다. 예정가격 이하에서 가장 낮은 금액이 낙찰됩니다." },
    kind === "qual"
      ? window
        ? { label: "가격 기준 (평가 기준 통과 금액)", value: `${money(window.low)} ~ ${money(window.high)}`, rate: `투찰률 ${pct(window.low)} ~ ${pct(window.high)}`, note: "지금 업체 점수로 평가 기준을 통과하는 범위입니다. 낮은 쪽일수록 먼저 심사받습니다." }
        : { label: "가격 기준 (평가 기준 통과 금액)", empty: "점수 계산 전", note: "입찰 기업 점수를 계산하면 평가 기준을 통과하는 금액이 여기에 나옵니다." }
      : nego
        ? { label: "가격 기준 (가격 만점 금액)", value: money(rivalRate), rate: `투찰률 ${pct(rivalRate)}`, note: `예상 최저 경쟁 금액입니다. 가격 점수 = 가격 배점 × 가장 낮은 투찰금액 ÷ 내 투찰금액.${rivalHint ? ` ${rivalHint}` : ""}` }
        : undefined,
    !nego && suggest
      ? { label: "과거 낙찰자 투찰 구간 (가운데 절반)", value: `${money(suggest.low)} ~ ${money(suggest.high)}`, rate: `투찰률 ${pct(suggest.low)} ~ ${pct(suggest.high)}, 가운데 ${pct(suggest.value)}`, note: suggest.basis }
      : nego && (firstMean || winRate)
        ? firstMean && winRate && winRate.value > firstMean.value
          ? { label: "과거 낙찰자 투찰 구간", value: `${money(firstMean.value)} ~ ${money(winRate.value)}`, rate: `개찰 1위 평균 ${pct(firstMean.value)} ~ 과거 낙찰률 ${pct(winRate.value)}`, note: `비슷한 공고 ${firstMean.n.toLocaleString()}건 개찰 1위 평균과 ${winRate.basis || "과거 낙찰률"}` }
          : firstMean
            ? { label: "과거 개찰 1위 투찰금액", value: money(firstMean.value), rate: `투찰률 ${pct(firstMean.value)}`, note: `비슷한 공고 ${firstMean.n.toLocaleString()}건 개찰 1위 평균` }
            : { label: "과거 낙찰률", value: money(winRate!.value), rate: `투찰률 ${pct(winRate!.value)}`, note: winRate!.basis }
        : { label: "과거 낙찰자 투찰 구간", empty: "자료 없음", note: "같은 사업·비슷한 공고의 낙찰 기록이 모자라 비워 둡니다." },
  ] as (TileProps | undefined)[]).filter((t): t is TileProps => !!t));
  // 최저가 경쟁: 가격 기준은 칸 대신 투찰금액 영역 맨 위에 한 줄로 (사용자 요청 2026-12-18)
  const lowest = kind === "other"
    ? `평가점수 없이 ${hasFloor ? `낙찰하한선(${money(floor!)}) 이상에서 ` : ""}가장 낮은 금액을 쓴 업체부터 낙찰 대상입니다.`
    : undefined;
  const bidN = hasTileValue(tiles) ? 4 : 3;
  // 1 가격 기준: 공고에 없는 값은 칸째 뺀다
  const facts: [string, string, boolean][] = [["낙찰 방식", method, false]];
  if (b > 0) facts.push([`${baseLabel} (부가세 포함)`, wonFull(b), true]);
  if (hasFloor) facts.push(["낙찰하한율", pct(floor!), true]);

  return (
    <div className="mt-4 space-y-6">
      {/* 1 이 공고의 가격 기준 */}
      <Block n={1} title="이 공고의 가격 기준">
        <dl className={`grid gap-px overflow-hidden rounded-xl bg-ink-100 ${colsOf(facts.length)}`}>
          {facts.map(([k, v, num]) => <div key={k} className="min-w-0 bg-ink-50 p-3"><dt className="text-xs font-semibold text-ink-500">{k}</dt><dd className={`mt-0.5 font-bold ${num ? "tabular-nums" : ""}`}>{v}</dd></div>)}
        </dl>
      </Block>

      {/* 2 사정율과 예상 예정가격 */}
      <Block n={2} title={priv && firstRates ? "투찰률 분석과 예상 예정가격" : "사정율과 예상 예정가격"}>
        <div className="rounded-2xl bg-ink-50 p-4">
          {nego
            ? <p className="text-sm text-ink-500">협상에 의한 계약은 가격 점수가 다른 업체 금액과의 비율로 정해져, 사정율로 투찰금액을 정하지 않습니다. 예상 예정가격만 참고로 계산합니다.</p>
            : priv
              ? <>
                  <p className="text-sm text-ink-500">{priv} 공공데이터에는 예정가격과 복수예비가격이 없어 사정율(예정가격 ÷ {baseLabel})을 계산할 수 없습니다. 예상 예정가격은 {baseLabel} 그대로 쓰고, 대신 지난 개찰 1순위 투찰률({baseLabel} 대비)이 어디에 몰렸는지 봅니다.</p>
                  {firstRates && <FirstRateArea input={firstRates} baseLabel={baseLabel} money={(r) => (b > 0 ? wonFull(amtAt(b, r)) : "")} bidRate={bidRate} onBidRate={onBidRate} />}
                </>
              : assess && <AssessArea assess={assess} info={info} postedAt={postedAt} pre={pre} onPre={onPre} money={(r, p) => (b > 0 ? wonFull(amtAt((b * p) / 100, r)) : "")} recRate={rec.rate} />}
          <p className="mt-3 rounded-xl bg-white px-3 py-2 text-sm [overflow-wrap:anywhere]">
            예상 예정가격{b > 0 ? <> <b className="tabular-nums">{wonFull(Math.round(plan))}</b></> : " 계산할 수 없음"}
            <span className="text-xs text-ink-500">{b > 0 ? ` = ${baseLabel} ${wonFull(b)} × ${preRatio.toFixed(3)}% (${pre?.basis ?? (priv ? `예정가격 자료가 없어 ${baseLabel} 그대로` : "과거 사정율 자료가 없어 기초금액 그대로")})` : ` (${baseLabel}이 공고에 없어 금액 대신 투찰률로 보여 드립니다)`}{aVal > 0 ? ` · A값 ${wonFull(aVal)}은 그대로 더함` : ""}</span>
          </p>
        </div>
      </Block>

      {/* 3 낙찰 기준 금액 (값이 없으면 숨기고 투찰금액이 3번) */}
      <TileBlock n={3} tiles={tiles} />

      {/* 4 투찰금액: 추천 금액 하나 + 조절바 */}
      <Block n={bidN} title="투찰금액">
        <div className="rounded-2xl border border-mint/40 bg-mint-50 p-4">
          {lowest && <p className="mb-3 text-sm text-ink-700 [overflow-wrap:anywhere]"><b className="mr-1.5 rounded-md bg-ink px-2 py-0.5 text-xs font-bold text-white">최저가 경쟁 입찰</b>{lowest}</p>}
          <div className="rounded-xl bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-bold">추천 투찰금액</p>
              <p className="min-w-0 text-right">
                <b className="text-2xl font-extrabold tabular-nums [overflow-wrap:anywhere]">{money(rec.rate)}</b>
                {plan > 0 && <span className="ml-1.5 whitespace-nowrap text-xs font-semibold text-ink-500">(투찰률 {pct(rec.rate)})</span>}
              </p>
            </div>
            <p className="mt-1 text-sm text-ink-700">
              {rec.why}
              {recChance && <span className="font-semibold text-mint-700"> 낙찰 가능성 {recChance.low === recChance.high ? `${recChance.low}%` : `${recChance.low}~${recChance.high}%`} ({recChance.level}).</span>}
            </p>
            <Slider rate={bidRate} amount={plan > 0 ? amt(bidRate) : undefined} onChange={onBidRate} min={min} max={max} marks={marks} band={band} status={status} />
          </div>
          <p className="mt-3 text-xs leading-relaxed text-ink-500">
            조절바를 움직이면 금액과 아래 예상 평가점수가 바로 바뀝니다. 맨 위 초기화를 누르면 추천 금액으로 돌아갑니다.
            {span && <><br />{span}</>}
          </p>
        </div>
        <p className="mt-2 text-xs text-ink-500">투찰률은 예정가격 대비 비율입니다. 예정가격은 개찰 때 정해지므로 금액은 예상 예정가격 기준 참고값입니다.</p>
      </Block>
    </div>
  );
}

export function Block({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-2 text-sm font-bold">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-md bg-ink-50 text-[11px] font-bold tabular-nums text-ink">{n}</span>
        {title}
      </p>
      {children}
    </div>
  );
}

/** empty: 값이 없을 때 회색 글자. '없음'·'자료 없음'처럼 없는 칸은 숨기고, '점수 계산 전'처럼 곧 채워질 칸만 남긴다.
 * plain: 금액이 아닌 설명 값('최저가')이라 이 칸만 남으면 영역을 숨긴다 */
export type TileProps = { label: string; value?: string; rate?: string; note: string; coral?: boolean; empty?: string; plain?: boolean };

/** 보여 줄 칸: 없는 값('…없음')은 뺀다 (사용자 요청 2026-12-18) */
export const shownTiles = (tiles: TileProps[]) => tiles.filter((t) => !(t.empty && /없음$/.test(t.empty)));
/** 금액이 있는 칸이 하나라도 있어야 '낙찰 기준 금액' 영역을 보여 준다. 없으면 영역을 숨기고 다음 번호를 당긴다 */
export const hasTileValue = (tiles: TileProps[]) => tiles.some((t) => t.value && !t.plain);
/** 칸 수에 맞춘 넓은 화면 열 수 */
export const colsOf = (n: number) => (n >= 3 ? "sm:grid-cols-3" : n === 2 ? "sm:grid-cols-2" : "");

/** 낙찰 기준 금액 영역 (칸이 모두 비면 그리지 않음) */
export function TileBlock({ n, tiles }: { n: number; tiles: TileProps[] }) {
  if (!hasTileValue(tiles)) return null;
  return (
    <Block n={n} title="낙찰 기준 금액">
      <dl className={`grid gap-3 rounded-2xl bg-ink-50 p-4 ${colsOf(tiles.length)}`}>
        {tiles.map((t) => <Tile key={t.label} {...t} />)}
      </dl>
    </Block>
  );
}

/** 낙찰 기준 금액 한 칸: 추천 투찰금액과 같은 흰 카드. 값이 없으면 회색 글자로 이유와 함께 */
export function Tile({ label, value, rate, note, coral, empty }: TileProps) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl bg-white p-3">
      <dt className="text-xs font-semibold text-ink-500">{label}</dt>
      <dd className="mt-0.5">
        {empty
          ? <b className="block text-lg font-extrabold text-ink-300">{empty}</b>
          : <b className={`block text-lg font-extrabold tabular-nums [overflow-wrap:anywhere] ${coral ? "text-coral" : "text-ink"}`}>{value}</b>}
        {rate && <p className="text-xs font-semibold text-ink-500">{rate}</p>}
        <p className="mt-1.5 text-xs leading-relaxed text-ink-500">{note}</p>
      </dd>
    </div>
  );
}

/**
 * 같은 수요기관 사정율: 통계 4칸, 흐름·분포 그래프, 낙찰이 많이 몰린 구간(누르면 그 사정율로 예상 예정가격과 금액을 다시 계산).
 * 로그인 전에는 공고 상세처럼 예시 표본으로 흐리게 보여 준다
 */
function AssessArea({ assess, info, postedAt, pre, onPre, money, recRate }: {
  assess: AssessInput; info?: NoticeInfo; postedAt: string; pre?: PreRatio; onPre?: (p: PreRatio) => void;
  money: (rate: number, preRatio: number) => string; recRate: number;
}) {
  const acc = useAccount();
  // 사정율 표본은 로그인 회원만 (나라장터는 표본 자체가 로그인 뒤에 오고, 국방전자조달은 공개 파일에 있어도 가린다)
  const locked = acc.status !== "in" && !!assess.locked;
  const data = locked ? fakeAssess({ id: `${assess.agency}${postedAt}`, postedAt }, info) : assess.data;
  const st = useMemo(() => assessOf(data, info?.baseRange, postedAt), [data, info?.baseRange, postedAt]);
  const few = !!st && st.n < ASSESS_FEW;
  const intro = <p className="text-sm text-ink-500">{assess.note ?? <>같은 수요기관의 {data?.wide ? "저장된 전체 기간" : "최근 4년"} 낙찰에서 사정율(예정가격 ÷ 기초금액)이 어디에 몰렸는지 보고, 예상 예정가격을 정합니다.</>}</p>;

  if (!st) {
    return (
      <>
        {intro}
        <AssessExplain className="mt-3 bg-white" />
        {assess.similar ? (
          <div className="mt-3">
            <p className="text-sm text-ink-500">이 수요기관에는 예정가격·기초금액이 공개된 낙찰이 없어, 비슷한 공고의 사정율을 참고로 씁니다. <span className="text-xs">({assess.similar.label} · 낙찰 {assess.similar.n.toLocaleString()}건)</span></p>
            <dl className="mt-2 grid grid-cols-3 gap-2">
              {([["하위 25%", assess.similar.q[0]], ["가운데 값", assess.similar.q[1]], ["상위 25%", assess.similar.q[2]]] as const).map(([k, v]) => (
                <div key={k} className="min-w-0 rounded-xl bg-white p-3"><dt className="text-xs font-semibold text-ink-500">{k}</dt><dd className="mt-0.5 text-base font-extrabold tabular-nums sm:text-lg">{pct3(v)}</dd></div>
              ))}
            </dl>
          </div>
        ) : (
          <p className="mt-3 text-sm text-ink-500">이 수요기관에는 예정가격·기초금액이 공개된 낙찰이 없고 비슷한 공고 자료도 모자랍니다.</p>
        )}
      </>
    );
  }

  const body = (
    <>
      {(few || data?.wide) && (
        <p className="mt-3 rounded-xl bg-white px-3 py-2 text-xs leading-relaxed text-ink-500">
          {data?.wide && <>최근 4년 표본이 5건보다 적어 기간을 저장된 전체 기간으로 넓혔습니다. </>}
          {few && <>표본이 {st.n}건뿐이라 몰린 구간은 보여 드리지 않습니다. 참고로만 보세요.</>}
        </p>
      )}
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat k="사정율 가운데 값" v={pct3(st.q[2])} />
        <Stat k="최근 10건 평균" v={pct3(st.recent)} />
        <Stat k="낙찰자 사정율" v={st.winner ? pct3(st.winner.q[1]) : "자료 없음"} />
        <Stat k="개찰 1위 사정율" v={st.first ? pct3(st.first.q[1]) : assess.rankless ? "자료 없음" : "모으는 중"} />
      </dl>
      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <figure className="min-w-0 rounded-xl bg-white p-3">
          <figcaption className="text-xs font-semibold">사정율 흐름 <span className="font-normal text-ink-400">낙찰일 순</span></figcaption>
          <TrendChart st={st} samples={data!.samples} />
        </figure>
        <figure className="min-w-0 rounded-xl bg-white p-3">
          <figcaption className="text-xs font-semibold">구간별 분포 <span className="font-normal text-ink-400">진한 막대가 낙찰이 많이 몰린 구간</span></figcaption>
          <DistChart st={st} />
        </figure>
      </div>
      {!few && st.windows.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-bold">낙찰이 많이 몰린 사정율 구간 <span className="text-xs font-normal text-ink-500">누르면 예상 예정가격과 아래 금액이 그 사정율로 바뀝니다</span></p>
          <ol className="mt-2 overflow-hidden rounded-xl bg-white">
            {st.windows.map((w, i) => {
              const mid = winMid(w);
              const on = !!pre && Math.abs(pre.value - mid) < 0.0005;
              const m = money(recRate, mid);
              return (
                <li key={w.lo} className={i ? "border-t border-ink-100" : ""}>
                  <button type="button" disabled={!onPre || locked} onClick={() => onPre?.({ value: mid, basis: `같은 ${assess.unit ?? "수요기관 낙찰"} ${st.n}건 중 몰린 구간 ${i + 1}순위 가운데` })}
                    className={`flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-left text-sm ${on ? "bg-mint-50" : "hover:bg-ink-50/60"}`}>
                    <span className="min-w-0">
                      <b className="tabular-nums">{i + 1}. {pct3(w.lo)} ~ {pct3(w.hi)}</b>
                      <span className="ml-2 text-xs tabular-nums text-ink-500">표본 {w.n}건 · 최근 가중 {Math.round(w.share * 100)}% (고르게 나뉘면 {Math.round(st.baseline * 100)}%)</span>
                    </span>
                    <span className={`shrink-0 text-xs font-semibold ${on ? "text-mint-700" : "text-ink-500"}`}>{on ? "지금 기준" : m ? `추천 금액 ${m}` : "이 사정율로 계산"}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="mt-1 text-xs leading-relaxed text-ink-400">{assess.unit ? "최근 개찰일수록 무겁게(2년마다 절반) 셉니다. 예정가격은 추첨으로 정해지므로 구간은 참고로 보세요." : "최근 낙찰일수록 무겁게(2년마다 절반) 셉니다. 지난 낙찰을 되짚어 보면 1순위 구간에 실제 사정율이 든 비율은 10% 안팎이라, 구간은 참고로 보세요."}</p>
        </div>
      )}
    </>
  );

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        {intro}
        {!locked && <span className="chip">{assess.agency} {data?.scope === "agency" ? "전체 업무" : assess.biz} {st.n}건</span>}
      </div>
      <AssessExplain className="mt-3 bg-white" />
      {locked ? <PriceAnalysisLocked loading={acc.status === "loading"}>{body}</PriceAnalysisLocked> : body}
    </>
  );
}

export type FirstRateInput = { samples: RateSample[]; label: string; seed: string };

/**
 * 누리장터 지난 개찰 1순위 투찰률: 통계 4칸, 흐름·분포 그래프, 많이 몰린 구간(누르면 내 투찰금액이 그 투찰률로).
 * 공고 상세 '투찰률 분석 · 투찰금액'과 같은 표본(lib/nuriPredict nuriRateTier). 로그인 전에는 예시 표본으로 흐리게
 */
function FirstRateArea({ input, baseLabel, money, bidRate, onBidRate }: {
  input: FirstRateInput; baseLabel: string; money: (rate: number) => string; bidRate: number; onBidRate: (v: number) => void;
}) {
  const acc = useAccount();
  const locked = acc.status !== "in";
  const samples = useMemo(() => (locked && input.samples.length ? fakeSamples(input.seed, 90, 2) : input.samples), [locked, input.samples, input.seed]);
  const st = useMemo(() => rateStats(samples), [samples]);
  const explain = (
    <details className="mt-3 rounded-xl bg-white px-4 py-3 text-sm text-ink-600">
      <summary className="cursor-pointer font-semibold text-ink">투찰률이란?</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
        <li>투찰률 = 1순위 투찰금액 ÷ 공고 금액({baseLabel}).</li>
        <li>누리장터 공고는 발주자가 정한 기준으로 낙찰자를 정해 조달청 낙찰하한율·복수예비가격이 없습니다. 그래서 사정율 대신 지난 개찰의 1순위 투찰률로 봅니다.</li>
        <li>누리장터가 투찰률을 공개하지 않은 건은 1순위 투찰금액을 그 공고의 금액으로 나눠 계산했습니다.</li>
      </ul>
    </details>
  );
  if (!input.samples.length) return <>{explain}<p className="mt-3 text-sm text-ink-500">가까운 누리장터 지난 개찰에 1순위 투찰률이 공개된 결과가 없어 그래프를 그리지 않습니다.</p></>;

  let body: React.ReactNode;
  if (!st) {
    // 1~4건: 그래프 대신 그 건들의 최저·가운데·최고
    const v = samples.map((x) => x[1]).sort((a, c) => a - c);
    body = (
      <>
        <p className="mt-3 rounded-xl bg-white px-3 py-2 text-xs text-ink-500">표본이 {v.length}건뿐이라 그래프 대신 최저·가운데·최고 값만 보여 드립니다. 참고로만 보세요.</p>
        <dl className="mt-2 grid grid-cols-3 gap-2">
          <Stat k="최저" v={pct3(v[0])} />
          <Stat k="가운데 값" v={pct3(quant(v, 0.5))} />
          <Stat k="최고" v={pct3(v[v.length - 1])} />
        </dl>
      </>
    );
  } else {
    body = (
      <>
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat k="1순위 투찰률 가운데 값" v={pct3(st.q[2])} />
          <Stat k="최근 10건 평균" v={pct3(st.recent)} />
          <Stat k="표본" v={`${st.n.toLocaleString("ko-KR")}건`} />
          <Stat k="가운데 절반" v={`${r3(st.q[1]).toFixed(2)} ~ ${r3(st.q[3]).toFixed(2)}%`} />
        </dl>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <figure className="min-w-0 rounded-xl bg-white p-3">
            <figcaption className="text-xs font-semibold">1순위 투찰률 흐름 <span className="font-normal text-ink-400">개찰일 순</span></figcaption>
            <Trend st={st} samples={samples} metric="1순위 투찰률" />
          </figure>
          <figure className="min-w-0 rounded-xl bg-white p-3">
            <figcaption className="text-xs font-semibold">구간별 분포 <span className="font-normal text-ink-400">진한 막대가 많이 몰린 구간</span></figcaption>
            <Dist st={st} />
          </figure>
        </div>
        {st.windows.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-bold">1순위 투찰률이 많이 몰린 구간 <span className="text-xs font-normal text-ink-500">누르면 아래 내 투찰금액이 그 투찰률로 바뀝니다</span></p>
            <ol className="mt-2 overflow-hidden rounded-xl bg-white">
              {st.windows.map((w, i) => {
                const mid = winMid(w);
                const on = Math.abs(bidRate - mid) < 0.005;
                const m = money(mid);
                return (
                  <li key={w.lo} className={i ? "border-t border-ink-100" : ""}>
                    <button type="button" disabled={locked} onClick={() => onBidRate(mid)}
                      className={`flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-left text-sm ${on ? "bg-mint-50" : "hover:bg-ink-50/60"}`}>
                      <span className="min-w-0">
                        <b className="tabular-nums">{i + 1}. {pct3(w.lo)} ~ {pct3(w.hi)}</b>
                        <span className="ml-2 text-xs tabular-nums text-ink-500">표본 {w.n}건 · {Math.round(w.share * 100)}%</span>
                      </span>
                      <span className={`shrink-0 text-xs font-semibold tabular-nums ${on ? "text-mint-700" : "text-ink-500"}`}>{on ? "지금 금액" : m ? `${m} (투찰률 ${pct(mid)})` : "이 투찰률로"}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">지난 개찰의 1순위 금액이 몰린 구간이라 참고로 보세요. 낙찰은 평가 점수·자격 심사로도 정해집니다.</p>
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm text-ink-500">{input.label} 지난 개찰의 1순위 투찰률입니다.</p>
        {!locked && <span className="chip">{input.label} {input.samples.length}건</span>}
      </div>
      {explain}
      {locked ? <PriceAnalysisLocked loading={acc.status === "loading"}>{body}</PriceAnalysisLocked> : body}
    </>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white p-3">
      <dt className="text-xs font-semibold text-ink-500">{k}</dt>
      <dd className="mt-0.5 text-base font-extrabold tabular-nums">{v}</dd>
    </div>
  );
}

type Mark = { rate: number; label: string; tone: "coral" | "ink" };

function Slider({ rate, amount, onChange, min, max, marks, band, status }: {
  rate: number; amount?: number; onChange: (v: number) => void; min: number; max: number;
  marks: Mark[]; band?: { lo: number; hi: number; label: string };
  status?: { tone: "mint" | "coral" | "ink"; text: string };
}) {
  const x = (r: number) => `${Math.min(100, Math.max(0, ((r - min) / (max - min)) * 100))}%`;
  const statusTone = status?.tone === "coral" ? "text-coral" : status?.tone === "mint" ? "text-mint-700" : "text-ink";
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="label">내 투찰금액</span>
        <span className="min-w-0 text-right tabular-nums">
          {amount !== undefined
            ? <><b className="text-base [overflow-wrap:anywhere]">{wonFull(amount)}</b><span className="ml-1.5 whitespace-nowrap text-xs font-semibold text-ink-500">(투찰률 {rate.toFixed(2)}%)</span></>
            : <b className="text-sm">{rate.toFixed(2)}%</b>}
        </span>
      </div>
      <div className="relative mt-6">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-0">
          {band && <span className="absolute -top-1.5 h-3 rounded bg-mint/25" style={{ left: x(band.lo), width: `calc(${x(band.hi)} - ${x(band.lo)})` }} />}
          {marks.map((m) => {
            const pos = (m.rate - min) / (max - min);
            return (
              <span key={m.label} className="absolute -top-4 h-8 w-0.5 -translate-x-1/2" style={{ left: x(m.rate), background: m.tone === "coral" ? "#EF5A43" : "#012060" }}>
                <span className={`absolute bottom-full mb-0.5 whitespace-nowrap leading-tight ${pos < 0.1 ? "left-0 text-left" : pos > 0.9 ? "right-0 text-right" : "left-1/2 -translate-x-1/2 text-center"} text-[10px] font-semibold ${m.tone === "coral" ? "text-coral" : "text-ink"}`}>{m.label}</span>
              </span>
            );
          })}
        </div>
        <input type="range" min={min} max={max} step={0.01} value={rate} onChange={(e) => onChange(Number(e.target.value))} className="relative w-full accent-[#2372D9]" aria-label="내 투찰금액" />
      </div>
      <div className="flex justify-between text-[11px] tabular-nums text-ink-300">
        <span>{min}%</span>
        {band && <span className="text-mint-700">파랑 = {band.label}</span>}
        <span>{max}%</span>
      </div>
      {status && <p className={`mt-1 text-sm font-semibold ${statusTone}`}>{status.text}</p>}
    </div>
  );
}
