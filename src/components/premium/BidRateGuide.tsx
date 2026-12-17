"use client";

import { AssessExplain } from "@/components/BidPriceAnalysis";
import { aValueOf } from "@/lib/awards/assess";
import { wonFull } from "@/lib/format";
import type { NoticeInfo } from "@/lib/noticeInfo";

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const pct = (n: number) => `${r3(n)}%`;

export type RateKind = "qual" | "nego" | "other";

/**
 * 입찰점수 예측 3-3 '투찰금액 정하기'.
 * 먼저 낙찰되려면 지켜야 할 기준 금액(낙찰하한선, 통과 가능한 금액, 과거 낙찰자 구간 또는 예상 최저 경쟁 금액)을 보여 주고,
 * 조절바는 그 기준선 위에서 내 투찰금액을 고르는 도구로 둔다.
 * 투찰률은 예정가격 대비. 금액 = A값 + (예상 예정가격 − A값) × 투찰률, 예상 예정가격 = 기초금액 × 예상 사정율
 */
export function BidRateGuide({
  kind, base, baseLabel, info, pre, floor, window, suggest, bidRate, onBidRate, rivalRate, rivalHint, bidHint, firstMean, winRate, chanceAt, hideGuide,
}: {
  kind: RateKind;
  base: number;
  baseLabel: string;
  info?: NoticeInfo;
  /** 예상 사정율 (예정가격 ÷ 기초금액, %) */
  pre?: { value: number; basis: string };
  /** 낙찰하한율 (%) */
  floor?: number;
  /** 평가 기준 통과 투찰률 범위 */
  window?: { low: number; high: number };
  /** 과거 낙찰자 투찰률 (가운데 절반) */
  suggest?: { value: number; low: number; high: number; basis: string };
  bidRate: number;
  onBidRate: (v: number) => void;
  rivalRate: number;
  rivalHint?: string;
  bidHint?: string;
  /** 비슷한 공고 개찰 1위 평균 투찰률 */
  firstMean?: { value: number; n: number };
  /** 과거 낙찰률 (협상: 최대 금액 기준) */
  winRate?: { value: number; basis: string };
  /** 투찰률별 낙찰 가능성 (참가 예상 업체 수가 있어야 계산) */
  chanceAt?: (rate: number) => { low: number; high: number; level: string } | undefined;
  /** 협상계약 공고: 낙찰하한율 기준 추천 금액·낙찰 기준 금액·하한선 표시를 숨긴다 (사용자 요청) */
  hideGuide?: boolean;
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
  // 조절바 범위: 기준선이 모두 보이게 (낙찰하한율·예상 최저 경쟁·과거 구간보다 조금 아래부터)
  const lows = [80, bidRate, nego ? rivalRate : 100, floor !== undefined ? floor - 2 : 100, suggest ? suggest.low - 1 : 100, window ? window.low - 1 : 100, firstMean ? firstMean.value - 1 : 100];
  const min = Math.max(50, Math.floor(Math.min(...lows)));
  const max = 100;

  // 내 투찰금액이 기준선과 어떤 관계인지 한 줄로
  let status: { tone: "mint" | "coral" | "ink"; text: string } | undefined;
  if (!hideGuide && kind === "qual" && floor !== undefined) {
    if (bidRate < floor) status = { tone: "coral", text: `낙찰하한선보다 ${plan > 0 ? wonFull(amt(floor) - amt(bidRate)) : `${r3(floor - bidRate)}%p`} 낮아 낙찰 대상에서 빠집니다.` };
    else if (window && bidRate > window.high) status = { tone: "coral", text: `통과 가능한 금액보다 높아 평가 기준 점수에 못 미칩니다.` };
    else {
      // 예정가격은 추첨이라 예상값보다 높게 뽑히면 하한선도 올라간다. 이 금액이 하한 이상으로 남는 사정율 상한
      const cut = plan > 0 && b > 0 ? ((aVal + (amt(bidRate) - aVal) / (floor / 100)) / b) * 100 : 0;
      const risk = planHi > 0 && amt(bidRate) < amtAt(planHi, floor) && cut > 0
        ? ` 단, 예정가격이 ${baseLabel}의 ${cut.toFixed(3)}%보다 높게 뽑히면 하한 미달입니다. 어떤 예정가격이 뽑혀도 안전하려면 ${wonFull(amtAt(planHi, floor))} 이상으로 쓰세요.`
        : "";
      status = { tone: risk ? "ink" : "mint", text: `예상 하한선보다 ${plan > 0 ? wonFull(amt(bidRate) - amt(floor)) : `${r3(bidRate - floor)}%p`} 높습니다.${window && bidRate <= window.high ? " 평가 기준 점수도 통과합니다." : ""}${risk}` };
    }
  } else if (nego) {
    if (bidRate <= rivalRate) status = { tone: "mint", text: "예상 최저 경쟁 금액 이하라 가격 점수 만점입니다." };
    else status = { tone: "ink", text: `예상 최저 경쟁 금액보다 ${plan > 0 ? wonFull(amt(bidRate) - amt(rivalRate)) : `${r3(bidRate - rivalRate)}%p`} 높아 가격 점수는 배점의 ${Math.round((rivalRate / bidRate) * 1000) / 10}%입니다.` };
  }

  const tiers = hideGuide ? undefined : recommendTiers({ kind, floor, window, suggest, rivalRate, firstMean, winRate });

  const marks: Mark[] = [];
  if (!hideGuide && kind === "qual" && floor !== undefined) marks.push({ rate: floor, label: "하한선", tone: "coral" });
  // 협상: 예상 최저 경쟁 투찰금액은 따로 조절바를 두지 않고 내 투찰금액 조절바 위에 금액과 함께 표시 (사용자 요청)
  if (nego) marks.push({ rate: rivalRate, label: "최저 경쟁 투찰금액", sub: plan > 0 ? wonFull(amt(rivalRate)) : pct(rivalRate), tone: "ink" });
  const band = !hideGuide && kind === "qual" ? (window ? { lo: window.low, hi: window.high, label: "통과 구간" } : suggest ? { lo: suggest.low, hi: suggest.high, label: "과거 낙찰 구간" } : undefined) : undefined;

  return (
    <div className="mt-4 space-y-4">
      {/* 추천 투찰금액: 최소·중간·최대와 그 금액의 낙찰 가능성 */}
      {tiers && (
        <div className="rounded-2xl border border-mint/40 bg-mint-50 p-4">
          <p className="text-sm font-bold">추천 투찰금액</p>
          <p className="mt-1 text-xs text-ink-500">{tiers.note}</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-3">
            {tiers.list.map((t) => {
              const c = chanceAt?.(t.rate);
              return (
                <li key={t.key} className="flex min-w-0 flex-col rounded-xl bg-white p-3">
                  <p className="text-xs font-semibold text-ink-500">{t.label}</p>
                  <p className="mt-0.5 text-lg font-extrabold tabular-nums [overflow-wrap:anywhere]">{money(t.rate)}</p>
                  <p className="text-xs font-semibold text-ink-500">투찰률 {pct(t.rate)}</p>
                  <p className="mt-1.5 text-xs font-semibold text-mint-700">{c ? `낙찰 가능 · 가능성 ${c.low === c.high ? `${c.low}%` : `${c.low}~${c.high}%`} (${c.level})` : "낙찰 가능 범위"}</p>
                  <p className="mb-2 mt-0.5 text-xs leading-relaxed text-ink-500">{t.why}</p>
                  <button type="button" onClick={() => onBidRate(t.rate)} className={`btn-sm mt-auto w-full ${Math.abs(bidRate - t.rate) < 0.005 ? "btn-primary" : "btn-ghost"}`}>
                    {Math.abs(bidRate - t.rate) < 0.005 ? "선택됨" : "이 금액으로 계산"}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 text-xs font-semibold text-ink [overflow-wrap:anywhere]">{tiers.limit(money)}</p>
        </div>
      )}

      {/* 기준 금액 */}
      {!hideGuide && <div className="rounded-2xl bg-ink-50 p-4">
        <p className="text-sm font-bold">낙찰 기준 금액</p>
        <AssessExplain className="mt-2 bg-white" />
        {plan > 0 && (
          <p className="mt-1 text-xs text-ink-500 [overflow-wrap:anywhere]">
            예상 예정가격(부가세 포함) <b className="tabular-nums text-ink">{wonFull(Math.round(plan))}</b> = {baseLabel} {wonFull(b)} × {preRatio.toFixed(3)}%{pre ? ` (${pre.basis})` : " (과거 사정율 자료가 없어 기초금액 그대로)"}{aVal > 0 ? ` · A값 ${wonFull(aVal)}은 그대로 더함` : ""}
          </p>
        )}
        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
          {kind === "qual" && floor !== undefined && (
            <Fact tone="coral" label="낙찰하한선 (이 금액 이상 투찰)" value={money(floor)} rate={`낙찰하한율 ${pct(floor)}`}
              note={planLo > 0 && planHi > 0
                ? `예정가격이 ${baseLabel}의 ${100 + range![0]}~${100 + range![1]}% 안에서 정해지므로 실제 하한선은 ${wonFull(amtAt(planLo, floor))} ~ ${wonFull(amtAt(planHi, floor))} 사이입니다. 이보다 낮으면 낙찰 대상에서 빠지고, ${wonFull(amtAt(planHi, floor))} 이상이면 어떤 예정가격이 뽑혀도 하한 미달이 되지 않습니다.`
                : "이보다 낮게 투찰하면 낙찰 대상에서 빠집니다."} />
          )}
          {kind === "qual" && window && (
            <Fact tone="mint" label="평가 기준 통과 금액" value={`${money(window.low)} ~ ${money(window.high)}`} rate={`투찰률 ${pct(window.low)} ~ ${pct(window.high)}`}
              note="지금 입력한 업체 점수로 평가 기준을 통과하는 범위입니다. 낮은 쪽일수록 먼저 심사받습니다." />
          )}
          {kind === "qual" && suggest && (
            <Fact tone="ink" label="과거 낙찰자 투찰 구간 (가운데 절반)" value={`${money(suggest.low)} ~ ${money(suggest.high)}`} rate={`투찰률 ${pct(suggest.low)} ~ ${pct(suggest.high)}, 가운데 ${pct(suggest.value)}`}
              note={suggest.basis} />
          )}
          {nego && (
            <>
              <Fact tone="ink" label="낙찰하한선" value="없음" rate="협상에 의한 계약"
                note="기술평가를 통과한 업체 가운데 기술+가격 합산 점수 순으로 협상합니다. 가격 점수 = 가격 배점 × 가장 낮은 투찰금액 ÷ 내 투찰금액." />
              <Fact tone="mint" label="예상 최저 경쟁 투찰금액 (이 금액 이하면 가격 만점)" value={money(rivalRate)} rate={`투찰률 ${pct(rivalRate)}`} note={rivalHint} />
              {firstMean && Math.abs(firstMean.value - rivalRate) > 0.005 && (
                <Fact tone="ink" label={`비슷한 공고 ${firstMean.n.toLocaleString()}건 개찰 1위 평균`} value={money(firstMean.value)} rate={`투찰률 ${pct(firstMean.value)}`} />
              )}
            </>
          )}
          {kind === "other" && (
            <Fact tone="ink" label="가격 평가" value="최저가 순위" rate="" note={floor !== undefined ? `낙찰하한율 ${pct(floor)} = ${money(floor)} 이상에서 가장 낮은 금액이 낙찰됩니다.` : "가장 낮은 금액을 쓴 업체부터 낙찰 대상이 됩니다."} />
          )}
        </dl>
      </div>}

      {/* 내 투찰금액 */}
      <Slider label="내 투찰금액" rate={bidRate} amount={plan > 0 ? amt(bidRate) : undefined} onChange={onBidRate} min={min} max={max} marks={marks} band={band}
        status={status} hint={bidHint} />
      <p className="text-xs text-ink-500">투찰률은 예정가격 대비 비율입니다. 예정가격은 개찰 때 정해지므로 금액은 예상 예정가격 기준 참고값입니다.</p>
    </div>
  );
}

/** 낙찰 기준 금액 한 칸: 위 추천 투찰금액 카드와 같은 흰 카드 (색 띠 없이, 하한선 금액만 경고색) */
function Fact({ label, value, rate, note, tone }: { label: string; value: string; rate: string; note?: string; tone: "coral" | "mint" | "ink" }) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl bg-white p-3">
      <dt className="text-xs font-semibold text-ink-500">{label}</dt>
      <dd className="mt-0.5">
        <b className={`block text-lg font-extrabold tabular-nums [overflow-wrap:anywhere] ${tone === "coral" ? "text-coral" : "text-ink"}`}>{value}</b>
        {rate && <p className="text-xs font-semibold text-ink-500">{rate}</p>}
        {note && <p className="mt-1.5 text-xs leading-relaxed text-ink-500">{note}</p>}
      </dd>
    </div>
  );
}

type Mark = { rate: number; label: string; sub?: string; tone: "coral" | "ink" };

function Slider({ label, rate, amount, onChange, min, max, marks, band, status, hint }: {
  label: string; rate: number; amount?: number; onChange: (v: number) => void; min: number; max: number;
  marks: Mark[]; band?: { lo: number; hi: number; label: string };
  status?: { tone: "mint" | "coral" | "ink"; text: string }; hint?: string;
}) {
  const x = (r: number) => `${Math.min(100, Math.max(0, ((r - min) / (max - min)) * 100))}%`;
  const statusTone = status?.tone === "coral" ? "text-coral" : status?.tone === "mint" ? "text-mint-700" : "text-ink";
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="label">{label}</span>
        <span className="min-w-0 text-right tabular-nums">
          {amount !== undefined
            ? <><b className="text-base [overflow-wrap:anywhere]">{wonFull(amount)}</b><span className="ml-1.5 whitespace-nowrap text-xs font-semibold text-ink-500">(투찰률 {rate.toFixed(2)}%)</span></>
            : <b className="text-sm">{rate.toFixed(2)}%</b>}
        </span>
      </div>
      <div className={`relative ${marks.some((m) => m.sub) ? "mt-12" : "mt-5"}`}>
        {/* 기준선·구간 표시 */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-0">
          {band && <span className="absolute -top-1.5 h-3 rounded bg-mint/25" style={{ left: x(band.lo), width: `calc(${x(band.hi)} - ${x(band.lo)})` }} />}
          {marks.map((m) => {
            const pos = (m.rate - min) / (max - min);
            // 금액까지 붙은 긴 이름표는 막대 끝에서 잘리지 않게 가장자리 쪽이면 선 한쪽으로 붙인다
            const edge = m.sub ? 0.2 : 0.1;
            return (
              <span key={m.label} className="absolute -top-4 h-8 w-0.5 -translate-x-1/2" style={{ left: x(m.rate), background: m.tone === "coral" ? "#EF5A43" : "#012060" }}>
                <span className={`absolute bottom-full mb-0.5 whitespace-nowrap leading-tight ${pos < edge ? "left-0 text-left" : pos > 1 - edge ? "right-0 text-right" : "left-1/2 -translate-x-1/2 text-center"} text-[10px] font-semibold ${m.tone === "coral" ? "text-coral" : "text-ink"}`}>
                  {m.label}
                  {m.sub && <b className="block text-[11px] font-bold tabular-nums">{m.sub}</b>}
                </span>
              </span>
            );
          })}
        </div>
        <input type="range" min={min} max={max} step={0.01} value={rate} onChange={(e) => onChange(Number(e.target.value))} className="relative w-full accent-[#2372D9]" aria-label={label} />
      </div>
      <div className="flex justify-between text-[11px] tabular-nums text-ink-300">
        <span>{min}%</span>
        {band && <span className="text-mint-700">파랑 = {band.label}</span>}
        <span>{max}%</span>
      </div>
      {status && <p className={`mt-1 text-sm font-semibold ${statusTone}`}>{status.text}</p>}
      {hint && <p className="mt-1 text-xs text-ink-500">{hint}</p>}
    </div>
  );
}

type Tier = { key: string; label: string; rate: number; why: string };

/**
 * 추천 투찰금액 세 값.
 * - 적격심사: 최소 = 낙찰하한선(통과 구간 시작), 중간 = 과거 낙찰자 투찰률 가운데 값, 최대 = 과거 낙찰자 4분의 3 지점(통과 구간 안).
 *   하한선 바로 위가 가장 먼저 심사받고, 최대보다 높으면 과거 낙찰자 대부분보다 높아 순서에서 밀린다.
 * - 협상: 최소 = 예상 최저 경쟁 금액(가격 만점), 최대 = 과거 낙찰률(낙찰자가 실제로 쓴 수준), 중간 = 둘 사이.
 */
function recommendTiers(x: {
  kind: RateKind; floor?: number; window?: { low: number; high: number };
  suggest?: { value: number; low: number; high: number }; rivalRate: number; firstMean?: { value: number }; winRate?: { value: number };
}): { list: Tier[]; note: string; limit: (money: (r: number) => string) => string } | undefined {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  if (x.kind === "qual") {
    const lo = x.window?.low ?? x.floor ?? x.suggest?.low;
    if (lo === undefined) return undefined;
    let hi = x.suggest ? Math.max(x.suggest.high, lo) : lo + 0.5;
    if (x.window) hi = Math.min(hi, x.window.high);
    hi = Math.max(lo, hi);
    let mid = x.suggest ? x.suggest.value : (lo + hi) / 2;
    mid = Math.min(hi, Math.max(lo, mid));
    return {
      note: "적격심사는 평가 기준을 통과한 업체 가운데 낙찰하한선 바로 위 금액을 쓴 업체부터 낙찰됩니다. 세 금액 모두 하한선 이상이라 낙찰 대상입니다.",
      list: [
        { key: "lo", label: "최소", rate: r(lo), why: x.window && x.floor !== undefined && x.window.low > x.floor ? "평가 기준을 통과하는 가장 낮은 금액입니다." : "낙찰하한선입니다. 이보다 낮으면 낙찰 대상에서 빠집니다." },
        { key: "mid", label: "중간", rate: r(mid), why: x.suggest ? "과거 낙찰자가 쓴 투찰률의 가운데 값입니다." : "최소와 최대의 가운데입니다." },
        { key: "hi", label: "최대", rate: r(hi), why: x.suggest ? "과거 낙찰자 4명 중 3명이 이 금액 이하로 썼습니다." : "과거 낙찰 자료가 없어 하한선 위 0.5%p로 잡았습니다." },
      ],
      limit: (m) => `최대 ${m(r(hi))}까지는 낙찰 가능 범위입니다. 이보다 높게 쓰면 과거 낙찰자 대부분보다 높아 낙찰 가능성이 크게 떨어지고, ${m(r(lo))}보다 낮으면 낙찰 대상이 아닙니다.`,
    };
  }
  if (x.kind === "nego") {
    const lo = Math.min(x.rivalRate, x.firstMean?.value ?? x.rivalRate);
    const hi = Math.max(lo, x.winRate?.value ?? lo + 3);
    return {
      note: "협상에 의한 계약은 낙찰하한선이 없고, 기술평가를 통과한 업체 중 기술+가격 합산 점수로 순위를 정합니다. 낮게 쓸수록 가격 점수가 오릅니다.",
      list: [
        { key: "lo", label: "최소", rate: r(lo), why: "예상 최저 경쟁 금액입니다. 이 금액 이하면 가격 점수 만점입니다." },
        { key: "mid", label: "중간", rate: r((lo + hi) / 2), why: "최소와 최대의 가운데입니다." },
        { key: "hi", label: "최대", rate: r(hi), why: x.winRate ? "과거 낙찰자가 실제로 쓴 투찰률입니다." : "과거 낙찰률 자료가 없어 최소보다 3%p 높게 잡았습니다." },
      ],
      limit: (m) => `최대 ${m(r(hi))}까지는 과거 낙찰자 수준이라 기술 점수가 앞서면 낙찰 가능합니다. 이보다 높게 쓰면 가격 점수에서 밀립니다.`,
    };
  }
  return undefined;
}
