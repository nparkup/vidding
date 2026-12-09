"use client";

import Link from "next/link";
import { type ReactNode, type Ref, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "@/lib/account";
import { wonFull } from "@/lib/format";
import { PriceAnalysisLocked } from "@/components/BidPriceAnalysis";

/**
 * 공동주택·누리장터·국방전자조달 공고 상세의 '분석 · 투찰금액' 카드.
 * 나라장터 공고 상세의 사정율 분석·투찰금액(BidPriceAnalysis)과 같은 자리·같은 모양:
 * 제목·설명·'~이란?' → 통계 4칸 → 흐름·분포 그래프 → 많이 몰린 구간 3개 → 어두운 계산기.
 * 로그인 전에는 제목·설명만 보이고 아래는 흐리게(예시 표본으로) 덮고 '비드매트릭스로 분석 확인' 버튼 (나라장터와 같은 규칙).
 * 출처마다 공개하는 값이 달라 지표가 다르다: 누리장터·국방전자조달은 지난 개찰 1순위 투찰률(낙찰율), 공동주택은 직전 계약 대비 낙찰금액 변화율.
 */

/** [YYYY-MM-DD, 값 %] 최근 순 */
export type RateSample = [string, number];

export interface SrcPriceProps {
  title: string;
  /** 제목 오른쪽 칩 (로그인 후만) */
  chip?: string;
  intro: ReactNode;
  explain?: { title: string; items: string[] };
  /** 지표 이름 (예: 1순위 투찰률) */
  metric: string;
  samples: RateSample[];
  /** 표본 없이 분위수만 있을 때 (공동주택 변화율, 누리장터 묶음 통계) */
  quant?: { low: number; mid: number; high: number; n: number; lowLabel?: string; highLabel?: string };
  /** 네 번째 통계 칸 */
  extraStat?: { k: string; v: string; sub?: string };
  /** 자료가 없을 때 안내 (있으면 계산기 대신 이 문구만) */
  empty?: string;
  calc: {
    baseLabel: string;
    base: number;
    /** 결과 이름 (예: 투찰금액) */
    resultLabel: string;
    /** 낙찰하한율이 있으면 사정율 계산기: 예정가격 = 기초 × 사정율, 투찰금액 = 예정가격 × 하한율 */
    lower?: number;
    assessRange?: [number, number];
    /**
     * 계약기간 변경 (공동주택): 계산기 제목 줄 오른쪽 '계약기간 변경' 버튼을 누르면 기준 금액의 계약기간과 이번 계약기간(개월)을 넣어
     * 기준 금액을 기간 비율로 환산한다. priorMonths 는 기준 금액의 계약기간을 알 때 미리 채운다.
     */
    period?: {
      priorMonths?: number;
      priorLabel?: string;
      /** 넣을 수 있는 범위 (개월). 이번 계약기간은 공고에 맞춰, 기준 금액 계약기간은 알면 그 값으로 고정 */
      nowRange: [number, number];
      priorRange: [number, number];
      /** 공고 내용에서 찾은 이번 계약기간 */
      nowMonths?: number;
      /** 범위를 잡은 근거 한 줄 */
      basis: string;
    };
  };
  notes: string[];
  footer?: ReactNode;
}

const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
function quant(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

interface Stats {
  n: number;
  from: string;
  to: string;
  q: [number, number, number, number, number];
  recent: number;
  range: [number, number];
  bins: number[];
  binWidth: number;
  windows: { lo: number; hi: number; n: number; share: number }[];
}

const MIN_N = 5;

/** 표본 → 통계와 그래프 범위(가운데 90%를 넉넉히), 많이 몰린 구간(그래프 폭의 1/10) 3개 */
function statsOf(samples: RateSample[]): Stats | undefined {
  if (samples.length < MIN_N) return undefined;
  const sorted = samples.map((s) => s[1]).sort((a, b) => a - b);
  const p5 = quant(sorted, 0.05), p95 = quant(sorted, 0.95);
  const pad = Math.max(0.5, (p95 - p5) * 0.15);
  let lo = Math.floor((p5 - pad) * 2) / 2, hi = Math.ceil((p95 + pad) * 2) / 2;
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const xs = samples.filter((s) => s[1] >= lo && s[1] <= hi);
  const nb = 20;
  const binWidth = (hi - lo) / nb;
  const bins = new Array<number>(nb).fill(0);
  for (const s of xs) bins[Math.min(nb - 1, Math.max(0, Math.floor((s[1] - lo) / binWidth)))]++;
  const width = (hi - lo) / 10;
  const cand: Stats["windows"] = [];
  for (let a = lo; a + width <= hi + 1e-9; a = r3(a + width / 5)) {
    const b = r3(a + width);
    const n = xs.filter((x) => x[1] >= a && x[1] < b).length;
    cand.push({ lo: r3(a), hi: b, n, share: xs.length ? n / xs.length : 0 });
  }
  cand.sort((a, b) => b.n - a.n);
  const windows: Stats["windows"] = [];
  for (const c of cand) {
    if (windows.length >= 3 || c.n === 0) break;
    if (windows.some((x) => c.lo < x.hi && c.hi > x.lo)) continue;
    windows.push(c);
  }
  const recent = samples.slice(0, 10).map((s) => s[1]);
  return {
    n: samples.length,
    from: samples[samples.length - 1][0],
    to: samples[0][0],
    q: [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => r3(quant(sorted, p))) as Stats["q"],
    recent: r3(recent.reduce((a, b) => a + b, 0) / recent.length),
    range: [lo, hi],
    bins,
    binWidth,
    windows,
  };
}

/** 흐린 화면용 예시 표본: 실제 값이 아니다. 시드가 같으면 늘 같은 모양 */
function fakeSamples(seedText: string, center: number, spread: number): RateSample[] {
  let seed = 0;
  for (const c of seedText) seed = (seed * 31 + c.charCodeAt(0)) % 233280;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const end = Date.now();
  return Array.from({ length: 40 }, (_, i) => [new Date(end - (i + 1) * 20 * 86400e3).toISOString().slice(0, 10), r3(center + ((rnd() + rnd() + rnd()) / 3 - 0.5) * 2 * spread)] as RateSample);
}

export function SrcPriceAnalysis(input: SrcPriceProps & { seed: string }) {
  const acc = useAccount();
  // 투찰률 계산기는 기준값(표본 5건 이상·분위수)이 없으면 0% 기준이 되므로 안내만 둔다 (로그인 전후 같게)
  // 표본이 1~4건이면 그래프 대신 그 건들의 가운데 값·최저·최고로 계산한다 (자료가 적어도 금액은 제시)
  const few = input.samples.length > 0 && input.samples.length < MIN_N && !input.quant;
  const noBase = !input.empty && !input.calc.lower && !input.samples.length && !input.quant;
  const fewQuant = () => { const v = input.samples.map((x) => x[1]).sort((a, b) => a - b); return { low: v[0], mid: r3(quant(v, 0.5)), high: v[v.length - 1], n: v.length, lowLabel: "최저", highLabel: "최고" }; };
  const props = noBase ? { ...input, empty: `${input.metric}이 공개된 지난 개찰 결과가 없어 분석과 계산을 하지 않습니다.` } : few ? { ...input, samples: [], quant: fewQuant(), extraStat: input.extraStat ?? { k: "표본", v: `${input.samples.length}건`, sub: "자료가 적어 참고만" } } : input;
  if (acc.status === "in") return <Body {...props} />;
  const loading = acc.status === "loading";
  // 로그인 전에는 실제 표본 대신 예시 표본으로 흐린 화면을 채운다 (나라장터 사정율 분석과 같은 규칙)
  const center = props.calc.lower ? 100 : props.quant?.mid ?? 90;
  // 표본 없이 분위수만 있는 출처(공동주택)는 흐린 화면도 분위수 칸만 예시 값으로 채운다
  const fake = props.empty ? props : props.samples.length
    ? { ...props, samples: fakeSamples(props.seed, center, 2), quant: undefined, extraStat: props.extraStat && { ...props.extraStat, v: "00" } }
    : { ...props, quant: props.quant && { ...props.quant, low: 95, mid: 100, high: 105, n: 0 }, extraStat: props.extraStat && { ...props.extraStat, v: "00" } };
  return <Body {...fake} locked wrapRest={(rest) => <PriceAnalysisLocked loading={loading}>{rest}</PriceAnalysisLocked>} />;
}

function Body({ title, chip, intro, explain, metric, samples, quant: qv, extraStat, empty, calc, notes, footer, locked = false, wrapRest = (x) => x }: SrcPriceProps & { locked?: boolean; wrapRest?: (x: ReactNode) => ReactNode }) {
  const st = useMemo(() => statsOf(samples), [samples]);
  const assess = !!calc.lower;
  // 사정율 계산기 범위는 공고의 예비가격 범위, 투찰률 계산기 범위는 그래프 범위(표본이 없으면 분위수 주변)
  const range: [number, number] = assess
    ? calc.assessRange ? [100 + calc.assessRange[0], 100 + calc.assessRange[1]] : [98, 102]
    : st?.range ?? (qv ? [Math.floor(qv.low - 2), Math.ceil(qv.high + 2)] : [80, 100]);
  const rateDefault = st ? r3(st.windows[0] ? (st.windows[0].lo + st.windows[0].hi) / 2 : st.q[2]) : qv ? r3(qv.mid) : 0;
  const ratioDefault = 100;
  const sliderDefault = assess ? ratioDefault : rateDefault;
  const baseNote = assess ? "예비가격 범위 가운데 100%" : st ? (st.windows[0] ? "가장 많이 몰린 구간 가운데" : `${metric} 가운데 값`) : `${metric} 가운데 값`;

  const [base, setBase] = useState(calc.base);
  const [val, setValSet] = useState<number | null>(null);
  const v = val ?? sliderDefault;
  const [lower, setLower] = useState(calc.lower ?? 0);
  // 계약기간 변경 (팝업에서 정해 적용): 기준 금액 × (이번 개월 ÷ 기준 개월)
  const [periodPop, setPeriodPop] = useState(false);
  const [period, setPeriod] = useState<[number, number] | null>(null);
  useEffect(() => { setPeriod(null); setPeriodPop(false); }, [calc.period?.priorMonths, calc.base]);
  const [pm, nm] = period ?? [0, 0];
  const periodK = period && pm > 0 && nm > 0 ? nm / pm : 1;
  const baseEff = Math.round(base * periodK);
  useEffect(() => { setBase(calc.base); setLower(calc.lower ?? 0); }, [calc.base, calc.lower]);
  useEffect(() => { setValSet(null); }, [sliderDefault]);
  const dirty = (val !== null && Math.abs(val - sliderDefault) > 0.0005) || base !== calc.base || lower !== (calc.lower ?? 0) || periodK !== 1;
  const reset = () => { setValSet(null); setBase(calc.base); setLower(calc.lower ?? 0); setPeriod(null); };

  const plan = assess && base > 0 ? Math.round((base * v) / 100) : 0;
  const amount = base > 0 ? (assess ? (lower > 0 ? Math.ceil((plan * lower) / 100) : 0) : Math.round((baseEff * v) / 100)) : 0;
  const rateAmount = (r: number) => (base > 0 ? Math.round((baseEff * r) / 100) : 0);
  const baseName = calc.baseLabel.split(" (")[0];

  return (
    <section id="price" className="card scroll-mt-24 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">{title}</h2>
        {chip && !locked && !empty && <span className="chip">{chip}</span>}
      </div>
      <p className="mt-1 text-sm text-ink-500">{intro}</p>
      {explain && (
        <details className="mt-3 rounded-xl bg-paper px-4 py-3 text-sm text-ink-600">
          <summary className="cursor-pointer font-semibold text-ink">{explain.title}</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
            {explain.items.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </details>
      )}

      {empty ? (
        <>
          <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">{empty}</p>
          {footer}
        </>
      ) : wrapRest(<>
        {st ? (
          <>
            <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat k={`${metric} 가운데 값`} v={pct(st.q[2])} sub={`${pct(st.q[1], 2)} ~ ${pct(st.q[3], 2)}`} />
              <Stat k="최근 10건 평균" v={pct(st.recent)} sub={`${st.to} 까지`} />
              <Stat k="표본" v={`${st.n.toLocaleString("ko-KR")}건`} sub={`${st.from} ~ ${st.to}`} />
              {extraStat ? <Stat k={extraStat.k} v={extraStat.v} sub={extraStat.sub} /> : <Stat k="가운데 80%" v={`${pct(st.q[0], 2)} ~`} sub={pct(st.q[4], 2)} />}
            </dl>
            <div className="mt-5 grid gap-4 lg:grid-cols-2">
              <figure className="min-w-0">
                <figcaption className="text-sm font-semibold">{metric} 흐름 <span className="font-normal text-ink-400">개찰일 순</span></figcaption>
                <Trend st={st} samples={samples} metric={metric} />
              </figure>
              <figure className="min-w-0">
                <figcaption className="text-sm font-semibold">구간별 분포 <span className="font-normal text-ink-400">진한 막대가 많이 몰린 구간</span></figcaption>
                <Dist st={st} />
              </figure>
            </div>
            <div className="mt-5">
              <h3 className="text-sm font-semibold">{metric}이 많이 몰린 구간</h3>
              <ol className="mt-2 divide-y divide-ink-100 rounded-xl border border-ink-100">
                {st.windows.map((w, i) => {
                  const mid = r3((w.lo + w.hi) / 2);
                  return (
                    <li key={w.lo} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <button type="button" onClick={() => !assess && setValSet(mid)} className="min-w-0 text-left">
                        <span className="font-bold tabular-nums">{i + 1}. {pct(w.lo, 2)} ~ {pct(w.hi, 2)}</span>
                        <span className="ml-2 text-xs tabular-nums text-ink-500">표본 {w.n}건 · {Math.round(w.share * 100)}%</span>
                      </button>
                      {rateAmount(mid) > 0 && <span className="shrink-0 font-semibold tabular-nums">{wonFull(rateAmount(mid))}</span>}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-1 text-xs text-ink-400">{assess ? "금액은 기초금액에 그 비율을 곱한 참고값입니다." : "구간을 누르면 아래 계산기에 그 가운데 값이 들어갑니다."}</p>
            </div>
          </>
        ) : qv ? (
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat k={`${metric} 가운데 값`} v={pct(qv.mid)} sub={`${qv.n.toLocaleString("ko-KR")}건`} />
            <Stat k={qv.lowLabel ?? "하위 25%"} v={pct(qv.low)} />
            <Stat k={qv.highLabel ?? "상위 25%"} v={pct(qv.high)} />
            {extraStat ? <Stat k={extraStat.k} v={extraStat.v} sub={extraStat.sub} /> : <Stat k="기준 금액" v={base > 0 ? wonFull(base) : "-"} />}
          </dl>
        ) : (
          <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">같은 조건의 지난 개찰 결과가 {MIN_N}건이 안 돼 분포를 보여 드리지 않습니다. 계산기는 직접 넣은 값으로 계산합니다.</p>
        )}

        {/* 계산기 */}
        <div className="mt-5 rounded-2xl bg-ink p-4 text-white sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{calc.resultLabel} 계산</p>
            {calc.period && !assess && (
              <button type="button" onClick={() => setPeriodPop(true)} aria-haspopup="dialog" className={`shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${periodK !== 1 ? "border-mint bg-mint text-white hover:bg-mint/80" : "border-white/30 text-white hover:bg-white/10"}`}>
                계약기간 변경
              </button>
            )}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={calc.baseLabel} suffix="원">
              <input inputMode="numeric" value={base ? base.toLocaleString("ko-KR") : ""} onChange={(e) => setBase(Number(e.target.value.replace(/\D/g, "")) || 0)} className="calc-input" />
            </Field>
            <Field label={assess ? `사정율 (예비가격 범위 ${pct(range[0], 0)} ~ ${pct(range[1], 0)})` : metric} suffix="%">
              <input inputMode="decimal" value={v || ""} step={0.001} type="number" onChange={(e) => setValSet(Number(e.target.value) || 0)} className="calc-input" />
            </Field>
            {assess && (
              <Field label="낙찰하한율" suffix="%">
                <input inputMode="decimal" value={lower || ""} onChange={(e) => setLower(Number(e.target.value) || 0)} className="calc-input" placeholder="공고문 확인" />
              </Field>
            )}
          </div>
          {periodK !== 1 && base > 0 && (
            <p className="mt-3 rounded-xl bg-white/5 px-3 py-2 text-xs tabular-nums text-ink-200">
              계약기간 {pm}개월 → {nm}개월 적용: 기간 환산 {baseName} <b className="text-white">{wonFull(baseEff)}</b>
              <button type="button" onClick={() => setPeriod(null)} className="ml-2 underline underline-offset-2 hover:text-white">해제</button>
            </p>
          )}
          <Slider range={range} value={v} onChange={setValSet} base={sliderDefault} baseNote={baseNote} onReset={reset} dirty={dirty} />
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {assess && (
              <div>
                <p className="text-xs text-ink-300">예상 예정가격 (기초금액 × 사정율)</p>
                <p className="text-lg font-bold tabular-nums">{plan ? wonFull(plan) : "-"}</p>
              </div>
            )}
            <div>
              <p className="text-xs text-ink-300">{calc.resultLabel} ({assess ? "예정가격 × 하한율" : `${baseName}${periodK !== 1 ? " × 기간 비율" : ""} × ${metric}`})</p>
              <p className="text-2xl font-extrabold tabular-nums text-gold">{amount ? wonFull(amount) : assess ? "하한율을 넣어 주세요" : "금액을 넣어 주세요"}</p>
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink-400">
          {notes.map((n, i) => <span key={i}>{i > 0 && <br />}{n}</span>)}
        </p>
        {footer}
      </>)}
      {periodPop && calc.period && (
        <PeriodDialog
          base={base}
          baseName={baseName}
          priorLabel={calc.period.priorLabel ?? baseName}
          period={calc.period}
          initial={period ?? [calc.period.priorMonths ?? clampTo(12, calc.period.priorRange), calc.period.nowMonths ?? clampTo(calc.period.priorMonths ?? 12, calc.period.nowRange)]}
          onClose={() => setPeriodPop(false)}
          onApply={(p) => { setPeriod(p && p[0] !== p[1] ? p : null); setPeriodPop(false); }}
        />
      )}
    </section>
  );
}

const MONTH_PRESETS = [6, 12, 24, 36];
const clampTo = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/** 계약기간 변경 팝업: 기준 금액의 계약기간과 이번 계약기간(개월)을 정해 적용한다 */
function PeriodDialog({ base, baseName, priorLabel, period: P, initial, onClose, onApply }: { base: number; baseName: string; priorLabel: string; period: NonNullable<SrcPriceProps["calc"]["period"]>; initial: [number, number]; onClose: () => void; onApply: (p: [number, number] | null) => void }) {
  const priorKnown = !!P.priorMonths;
  const priorRange: [number, number] = P.priorMonths ? [P.priorMonths, P.priorMonths] : P.priorRange;
  const [pm, setPm] = useState(initial[0]);
  const [nm, setNm] = useState(initial[1]);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  const inR = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  const ok = inR(pm, priorRange) && inR(nm, P.nowRange);
  const k = ok ? nm / pm : 1;
  const num = (v: string) => Math.min(60, Number(v.replace(/\D/g, "")) || 0);
  const row = (label: string, v: number, set: (n: number) => void, [lo, hi]: [number, number], note: string, ref?: Ref<HTMLInputElement>) => (
    <div>
      <label className="block">
        <span className="label">{label} <span className="font-normal text-ink-400">{lo === hi ? `${lo}개월 고정` : `${lo}~${hi}개월`}</span></span>
        <span className="mt-1 flex items-center gap-2">
          <input ref={ref} type="number" inputMode="numeric" min={lo} max={hi} value={v || ""} disabled={lo === hi} onChange={(e) => set(num(e.target.value))} onBlur={() => set(clampTo(v || lo, [lo, hi]))} className="input disabled:bg-paper disabled:text-ink-500" />
          <span className="shrink-0 text-sm text-ink-500">개월</span>
        </span>
      </label>
      {v > 0 && !inR(v, [lo, hi]) && <p className="mt-1 text-xs text-coral">{lo}~{hi}개월 안으로 넣어 주세요.</p>}
      <p className="mt-1 text-xs text-ink-400">{note}</p>
      {lo !== hi && <div className="mt-2 flex flex-wrap gap-1.5">
        {[...new Set([lo, ...MONTH_PRESETS, hi])].filter((m) => m >= lo && m <= hi).sort((a, b) => a - b).map((m) => (
          <button key={m} type="button" onClick={() => set(m)} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${v === m ? "border-mint bg-mint text-white" : "border-ink-100 text-ink-600 hover:bg-paper"}`}>{m}개월</button>
        ))}
      </div>}
    </div>
  );
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-ink-900/40 px-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="period-q" className="card w-full max-w-md p-6 text-ink shadow-lift">
        <p id="period-q" className="text-lg font-bold">계약기간 변경</p>
        <p className="mt-1 text-sm leading-relaxed text-ink-500">공고서의 이번 계약기간이 {priorLabel}과 다르면 기간을 넣어 주세요. {baseName}을 기간 비율로 환산해 계산합니다.</p>
        <div className="mt-4 space-y-4">
          {row(priorLabel.endsWith("계약") ? `${priorLabel}기간` : `${priorLabel} 계약기간`, pm, setPm, priorRange, priorKnown ? `${priorLabel}의 계약기간 자료 기준입니다.` : `${priorLabel}의 계약기간 자료가 없어 12개월로 두었습니다. 알고 있으면 고쳐 넣으세요.`, first)}
          {row("이번 계약기간", nm, setNm, P.nowRange, `범위 근거: ${P.basis}`)}
        </div>
        <p className="mt-3 rounded-xl bg-paper px-3 py-2 text-sm tabular-nums">
          {ok && base > 0
            ? <>기간 환산 {baseName} <b>{wonFull(Math.round(base * k))}</b> <span className="text-ink-400">({k === 1 ? "같음" : `${(Math.round(k * 1000) / 1000).toLocaleString("ko-KR")}배`})</span></>
            : ok ? `${baseName}을 넣으면 환산 금액이 나옵니다.` : "두 기간을 모두 넣어 주세요."}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">취소</button>
          <button type="button" onClick={() => onApply(ok ? [pm, nm] : null)} disabled={!ok} className="btn-mint">적용</button>
        </div>
      </div>
    </div>
  );
}

function Slider({ range, value, onChange, base, baseNote, onReset, dirty }: { range: [number, number]; value: number; onChange: (v: number) => void; base: number; baseNote: string; onReset: () => void; dirty: boolean }) {
  const [lo, hi] = range;
  const f = hi > lo ? Math.min(1, Math.max(0, (base - lo) / (hi - lo))) : 0.5;
  const left = `calc(${(f * 100).toFixed(3)}% + ${(8 - f * 16).toFixed(2)}px)`;
  const moved = Math.abs(value - base) > 0.0005;
  return (
    <div className="mt-4 flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <div className="relative pt-7">
          <button
            type="button"
            onClick={() => onChange(base)}
            title="기준값으로 되돌리기"
            className={`absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums transition ${moved ? "border-mint bg-mint text-white hover:bg-mint/80" : "border-white/25 bg-white/5 text-ink-200"}`}
            style={{ left, ...(f < 0.12 ? { transform: "translateX(-8px)" } : f > 0.88 ? { transform: "translateX(calc(-100% + 8px))" } : {}) }}
          >
            기준 {pct(base)}
          </button>
          <span aria-hidden className="pointer-events-none absolute bottom-0 top-6 w-0.5 -translate-x-1/2 rounded bg-mint" style={{ left }} />
          <input type="range" min={lo} max={hi} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} className="relative w-full accent-mint" aria-label="비율" />
        </div>
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-300">
          <span>{pct(lo, 1)}</span>
          <span className="min-w-0 px-2 text-center">기준값: {baseNote}</span>
          <span>{pct(hi, 1)}</span>
        </div>
      </div>
      <button type="button" onClick={onReset} disabled={!dirty} className="mt-[19px] shrink-0 rounded-lg border border-white/30 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent">
        초기화
      </button>
    </div>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-paper px-3 py-2">
      <dt className="text-xs text-ink-500">{k}</dt>
      <dd className="mt-0.5 font-bold tabular-nums [overflow-wrap:anywhere]">{v}</dd>
      {sub && <dd className="text-xs text-ink-400">{sub}</dd>}
    </div>
  );
}

function Field({ label, suffix, children }: { label: string; suffix: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="text-xs text-ink-300">{label}</span>
      <span className="mt-1 flex items-center gap-2">
        {children}
        <span className="shrink-0 text-xs text-ink-300">{suffix}</span>
      </span>
    </label>
  );
}

const W = 360, H = 170, PL = 44, PR = 8, PT = 8, PB = 22;

function Trend({ st, samples, metric }: { st: Stats; samples: RateSample[]; metric: string }) {
  const [lo, hi] = st.range;
  const xs = samples.filter((s) => s[1] >= lo && s[1] <= hi).slice().reverse();
  const x = (i: number) => PL + (xs.length <= 1 ? 0 : (i / (xs.length - 1)) * (W - PL - PR));
  const y = (v: number) => PT + ((hi - v) / (hi - lo)) * (H - PT - PB);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => lo + (hi - lo) * t);
  const ma = xs.map((_, i) => { const s = xs.slice(Math.max(0, i - 9), i + 1); return s.reduce((a, b) => a + b[1], 0) / s.length; });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label={`${metric} 흐름`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke="#E2E7F1" />
          <text x={PL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#6A768F">{t.toFixed(1)}</text>
        </g>
      ))}
      <text x={PL} y={H - 6} fontSize="10" fill="#6A768F">{xs[0]?.[0].slice(0, 7)}</text>
      <text x={W - PR} y={H - 6} textAnchor="end" fontSize="10" fill="#6A768F">{xs[xs.length - 1]?.[0].slice(0, 7)}</text>
      {xs.map((s, i) => (
        <circle key={i} cx={x(i)} cy={y(s[1])} r={3} fill="#4C95EC" stroke="#fff" strokeWidth={1}>
          <title>{`${s[0]} · ${metric} ${s[1].toFixed(3)}%`}</title>
        </circle>
      ))}
      <polyline points={ma.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke="#1A55A6" strokeWidth={2} />
      <text x={W - PR} y={PT + 10} textAnchor="end" fontSize="10" fill="#1A55A6">선: 최근 10건 평균</text>
    </svg>
  );
}

function Dist({ st }: { st: Stats }) {
  const max = Math.max(1, ...st.bins);
  const n = st.bins.length;
  const bw = (W - PL - PR) / n;
  const y = (v: number) => PT + (1 - v / max) * (H - PT - PB);
  const hot = (lo: number, hi: number) => st.windows.some((w) => lo < w.hi - 1e-9 && hi > w.lo + 1e-9);
  const [lo, hi] = st.range;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label="구간별 분포">
      <line x1={PL} x2={W - PR} y1={H - PB} y2={H - PB} stroke="#CAD2E1" />
      <text x={PL - 6} y={PT + 8} textAnchor="end" fontSize="10" fill="#6A768F">{max}건</text>
      {st.bins.map((c, i) => {
        const a = lo + i * st.binWidth, b = a + st.binWidth;
        const top = y(c);
        const h = Math.max(0, H - PB - top);
        return (
          <rect key={i} x={PL + i * bw + 1} y={top} width={Math.max(1, bw - 2)} height={h} rx={Math.min(4, h / 2)} fill={hot(a, b) ? "#1A55A6" : "#A3CDFA"}>
            <title>{`${a.toFixed(2)} ~ ${b.toFixed(2)}% · ${c}건`}</title>
          </rect>
        );
      })}
      {[lo, (lo + hi) / 2, hi].map((t, i) => (
        <text key={t} x={PL + ((t - lo) / (hi - lo)) * (W - PL - PR)} y={H - 6} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"} fontSize="10" fill="#6A768F">{t.toFixed(1)}%</text>
      ))}
    </svg>
  );
}

/** 계산기 아래 링크 버튼 (예: 계약기간 바꿔 계산하기) */
export function PriceFooterLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="btn-primary mt-4 w-full">{children}</Link>;
}
