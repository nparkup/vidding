"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "@/lib/account";
import { A_LABEL, ASSESS_FEW, aValueOf, assessStats, bidAmount, type AssessData, type AssessSample, type AssessStats, type AValueParts } from "@/lib/awards/assess";
import type { AwardAnalysis } from "@/lib/awards/analysis";
import { won, wonFull } from "@/lib/format";
import type { NoticeInfo } from "@/lib/noticeInfo";
import type { Bid } from "@/lib/types";

const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 공고 상세의 사정율 분석·투찰금액: 같은 수요기관의 과거 예정가격 ÷ 기초금액(사정율) 흐름과 분포,
 * 낙찰이 많이 몰린 구간 3개, 사정율·하한율·A값으로 투찰금액 계산
 */
export function BidPriceAnalysis(props: { bid: Bid; info?: NoticeInfo; analysis: AwardAnalysis | null | undefined }) {
  const acc = useAccount();
  if (acc.status === "in") return <PriceAnalysisBody {...props} />;
  const loading = acc.status === "loading";
  // 로그인 전에는 실제 사정율 표본을 받지 않으므로(공개 파일에 없음) 흐린 화면은 이 공고에서 만든 예시 표본으로 채운다
  const analysis = props.analysis && !props.analysis.assess && props.analysis.assessLocked ? { ...props.analysis, assess: fakeAssess(props.bid, props.info) } : props.analysis;
  return <PriceAnalysisBody {...props} analysis={analysis} locked wrapRest={(rest) => <PriceAnalysisLocked loading={loading}>{rest}</PriceAnalysisLocked>} />;
}

/** 흐린 화면용 예시 표본: 실제 값이 아니다. 공고 번호로 정한 의사 난수라 같은 공고는 늘 같은 모양 */
export function fakeAssess(bid: Pick<Bid, "id" | "postedAt">, info?: NoticeInfo): AssessData {
  let seed = 0;
  for (const c of bid.id) seed = (seed * 31 + c.charCodeAt(0)) % 233280;
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const lo = 100 + (info?.baseRange?.[0] ?? -2), hi = 100 + (info?.baseRange?.[1] ?? 2);
  const end = Date.parse(`${bid.postedAt.slice(0, 10)}T00:00:00Z`);
  const samples: AssessSample[] = [];
  for (let i = 0; i < 40; i++) {
    const t = (rnd() + rnd() + rnd()) / 3;
    samples.push([new Date(end - (i + 1) * 34 * 86400e3).toISOString().slice(0, 10), Math.round((lo + (hi - lo) * t) * 1000) / 1000, 0, 0]);
  }
  return { scope: "same", samples };
}

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/**
 * 로그인 전: 제목·설명·'사정율이란?'은 그대로 두고, 그 아래 이 공고의 실제 분석(통계·그래프·구간·계산기)을 흐리게 보여 주고
 * 가운데에 '비드매트릭스로 분석 확인' 버튼. 누르면 로그인 화면으로 가고, 로그인 뒤 이 공고로 돌아온다. 흐린 부분은 누르거나 입력할 수 없다
 */
export function PriceAnalysisLocked({ loading, children }: { loading: boolean; children: React.ReactNode }) {
  const router = useRouter();
  const go = () => {
    const here = `${window.location.pathname.slice(BASE.length) || "/"}${window.location.search}`;
    router.push(`/login?next=${encodeURIComponent(here)}`);
  };
  return (
    <div className="relative" aria-label="사정율 분석 결과 (로그인 후 확인)">
      <div aria-hidden inert className="lock-nums pointer-events-none select-none blur-[1.5px]">{children}</div>
      <div className="absolute inset-0 flex items-center justify-center bg-white/30 p-4">
        {!loading && (
          <button type="button" onClick={go} className="btn-mint max-w-full whitespace-nowrap px-[22px] py-[11px] text-base sm:px-8 sm:py-4 sm:text-[22px]">비드매트릭스로 분석 확인</button>
        )}
      </div>
    </div>
  );
}

// 사정율 조절바: 처음 값(기준값)을 막대 위에 눈금으로 표시. 눈금 라벨은 사정율만, 초기화 버튼은 계산기 전체를 처음 값으로
function RatioSlider({ range, value, onChange, base, baseNote, onReset, dirty }: { range: [number, number]; value: number; onChange: (v: number) => void; base: number; baseNote: string; onReset: () => void; dirty: boolean }) {
  const [lo, hi] = range;
  const f = hi > lo ? Math.min(1, Math.max(0, (base - lo) / (hi - lo))) : 0.5;
  // 기본 조절 손잡이(약 16px)의 가운데가 움직이는 폭에 맞춘 위치
  const left = `calc(${(f * 100).toFixed(3)}% + ${(8 - f * 16).toFixed(2)}px)`;
  const moved = Math.abs(value - base) > 0.0005;
  return (
    <div className="mt-4">
      <div className="flex items-start gap-3">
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
        <input type="range" min={lo} max={hi} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} className="relative w-full accent-mint" aria-label="사정율" />
      </div>
      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-300">
        <span>{pct(lo, 0)}</span>
        <span className="min-w-0 px-2 text-center">기준값: {baseNote}</span>
        <span>{pct(hi, 0)}</span>
      </div>
      </div>
      <button
        type="button"
        onClick={onReset}
        disabled={!dirty}
        className="mt-[19px] shrink-0 rounded-lg border border-white/30 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
      >
        초기화
      </button>
      </div>
    </div>
  );
}

export function PriceAnalysisBody({ bid, info, analysis, locked = false, wrapRest = (x) => x }: { bid: Bid; info?: NoticeInfo; analysis: AwardAnalysis | null | undefined; locked?: boolean; wrapRest?: (rest: React.ReactNode) => React.ReactNode }) {
  const st = useMemo(() => assessStats(analysis?.assess, info?.baseRange, bid.postedAt.slice(0, 10), 1), [analysis, info?.baseRange, bid.postedAt]);
  // 표본이 5건보다 적으면 그 적은 건수로 계산하되 표시를 붙이고, 0건이면 비슷한 공고 묶음의 사정율을 참고로 쓴다
  const few = !!st && st.n < ASSESS_FEW;
  const wide = !!analysis?.assess?.wide;
  const sim = st ? undefined : analysis?.assessSimilar;
  const hasBase = !!info?.base;
  // 기초금액·예정가격·투찰금액은 모두 부가세 포함. 기초금액이 없으면 배정예산(부가세 포함), 그것도 없으면 추정가격(부가세 별도)에 10%를 더해 채운다
  const baseFrom: "base" | "budget" | "presmpt" | "list" = info?.base ? "base" : info?.budget ? "budget" : info?.presmpt ? "presmpt" : "list";
  const baseDefault = info?.base ?? info?.budget ?? (info?.presmpt ? Math.round(info.presmpt * 1.1) : bid.baseAmount);
  const baseLabel = {
    base: "기초금액 (공개됨, 부가세 포함)",
    budget: "기초금액 (미공개, 배정예산으로 채움 · 부가세 포함)",
    presmpt: "기초금액 (미공개, 추정가격 + 부가세 10%로 채움)",
    list: "기초금액 (미공개, 공고 금액으로 채움 · 부가세 포함으로 넣으세요)",
  }[baseFrom];
  const aParts = info?.aParts;
  const aDefault = aValueOf(aParts);
  const range = st?.range ?? (info?.baseRange ? [100 + info.baseRange[0], 100 + info.baseRange[1]] as [number, number] : [98, 102] as [number, number]);
  const clampR = (v: number) => Math.min(range[1], Math.max(range[0], v));
  const ratioDefault = st ? r3(!few && st.windows[0] ? (st.windows[0].lo + st.windows[0].hi) / 2 : st.q[2]) : sim ? r3(clampR(sim.q[1])) : 100;
  const baseNote = st ? (!few && st.windows[0] ? "낙찰이 많이 몰린 1순위 구간 가운데" : `과거 사정율 가운데 값${few ? ` (표본 ${st.n}건)` : ""}`) : sim ? "비슷한 공고 사정율 가운데 값 (참고)" : "과거 자료 없음, 100%";
  const period = wide ? `${st?.from.slice(0, 4) ?? ""}년부터 저장된 전체 기간` : "최근 4년";

  const [base, setBase] = useState(baseDefault);
  // 사용자가 바꾸기 전에는 늘 기준값을 따른다 (로그인 뒤 실제 표본이 늦게 와도 처음 값 = 기준값)
  const [ratioSet, setRatioSet] = useState<number | null>(null);
  const ratio = ratioSet ?? ratioDefault;
  const setRatio = (v: number) => setRatioSet(v);
  // 낙찰하한율이 없는 공고(규격가격동시입찰·최저가낙찰제 등): 예정가격 이하 최저가가 낙찰되므로 하한율을 묻지 않고
  // 과거 낙찰률(낙찰금액 ÷ 예정가격) 가운데 값을 하한율 자리에 넣어 참고 금액을 계산한다
  const noFloor = !(bid.lowerLimitRate && bid.lowerLimitRate > 0);
  const past = noFloor ? pastWinRate(analysis, bid) : undefined;
  const lwDefault = noFloor ? past?.value ?? 0 : bid.lowerLimitRate ?? 0;
  const [lwlt, setLwlt] = useState(lwDefault);
  const [aVal, setAVal] = useState(aDefault);
  useEffect(() => { setBase(baseDefault); setLwlt(lwDefault); setAVal(aDefault); }, [baseDefault, lwDefault, aDefault]);
  useEffect(() => { setRatioSet(null); }, [ratioDefault]);
  const dirty = ratioSet !== null && Math.abs(ratioSet - ratioDefault) > 0.0005 || base !== baseDefault || lwlt !== lwDefault || aVal !== aDefault;
  const resetAll = () => { setRatioSet(null); setBase(baseDefault); setLwlt(lwDefault); setAVal(aDefault); };
  const usingPast = noFloor && !!past && Math.abs(lwlt - past.value) < 0.0005;
  const rateName = noFloor ? "과거 낙찰률" : "하한율";
  const calc = lwlt > 0 && base > 0 ? bidAmount(base, ratio, lwlt, aVal) : undefined;
  const amountAt = (r: number) => (lwlt > 0 && base > 0 ? bidAmount(base, r, lwlt, aVal).amount : 0);
  // 예비가격 범위 끝(가장 높은 예정가격)에서도 하한 이상인 금액 = 어떤 예정가격이 뽑혀도 하한 미달이 안 되는 최소 금액
  const safe = amountAt(range[1]);
  // 지금 금액이 하한 이상이 되는 과거 사정율 비율 (사정율이 지금 값 이하로 뽑힌 경우)
  const inRange = st ? analysis!.assess!.samples.filter((x) => x[1] >= range[0] - 0.005 && x[1] <= range[1] + 0.005) : [];
  const passN = calc ? inRange.filter((x) => x[1] <= ratio + 1e-9).length : 0;

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold">사정율 분석 · 투찰금액</h2>
        {st && !locked && <span className="chip">{bid.demandAgency} {analysis?.assess?.scope === "agency" ? "전체 업무" : bid.bizType ?? "용역"} {st.n}건</span>}
      </div>
      <p className="mt-1 text-sm text-ink-500">
        사정율은 예정가격 ÷ 기초금액입니다.<br />같은 수요기관의 {period} 낙찰에서 사정율이 어디에 많이 모였는지 보고, 그 값으로 투찰금액을 계산합니다.
      </p>
      <AssessExplain />

      {wrapRest(<>
      {st ? (
        <>
          {(few || wide) && (
            <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">
              {wide && <>이 수요기관의 최근 4년 낙찰 중 예정가격·기초금액이 공개된 건이 5건보다 적어 기간을 {period}으로 넓혔습니다. </>}
              {few && <>표본이 {st.n}건뿐이라 분포가 한쪽으로 치우칠 수 있습니다. 몰린 구간은 보여 드리지 않고 가운데 값을 기준값으로 씁니다. 참고로만 보세요.</>}
            </p>
          )}
          <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat k="사정율 가운데 값" v={pct(st.q[2])} sub={`${pct(st.q[1], 2)} ~ ${pct(st.q[3], 2)}`} />
            <Stat k="최근 10건 평균" v={pct(st.recent)} sub={`${st.to} 까지`} />
            <Stat k="낙찰자 사정율" v={st.winner ? pct(st.winner.q[1]) : "자료 없음"} sub={st.winner ? `${st.winner.n}건 가운데 값` : "하한율이 없는 낙찰"} />
            <Stat k="개찰 1위 사정율" v={st.first ? pct(st.first.q[1]) : "모으는 중"} sub={st.first ? `${st.first.n}건 가운데 값` : "개찰 순위 수집 중"} />
          </dl>

          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <figure className="min-w-0">
              <figcaption className="text-sm font-semibold">사정율 흐름 <span className="font-normal text-ink-400">낙찰일 순</span></figcaption>
              <TrendChart st={st} samples={analysis!.assess!.samples} />
            </figure>
            <figure className="min-w-0">
              <figcaption className="text-sm font-semibold">구간별 분포 <span className="font-normal text-ink-400">0.2%p 구간 · 진한 막대가 낙찰이 많이 몰린 구간</span></figcaption>
              <DistChart st={st} />
            </figure>
          </div>

          {!few && <div className="mt-5">
            <h3 className="text-sm font-semibold">낙찰이 많이 몰린 사정율 구간</h3>
            <ol className="mt-2 divide-y divide-ink-100 rounded-xl border border-ink-100">
              {st.windows.map((w, i) => {
                const mid = r3((w.lo + w.hi) / 2);
                return (
                  <li key={w.lo} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                    <button type="button" onClick={() => setRatio(mid)} className="min-w-0 text-left">
                      <span className="font-bold tabular-nums">{i + 1}. {pct(w.lo, 2)} ~ {pct(w.hi, 2)}</span>
                      <span className="ml-2 text-xs tabular-nums text-ink-500">표본 {w.n}건 · 최근 가중 {Math.round(w.share * 100)}% (고르게 나뉘면 {Math.round(st.baseline * 100)}%)</span>
                    </button>
                    {amountAt(mid) > 0 && <span className="shrink-0 font-semibold tabular-nums">{wonFull(amountAt(mid))}</span>}
                  </li>
                );
              })}
            </ol>
            <p className="mt-1 text-xs text-ink-400">구간을 누르면 아래 계산기에 그 가운데 값이 들어갑니다.<br />최근 낙찰일수록 무겁게(2년마다 절반) 셉니다.</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-400">예정가격은 복수예비가격 추첨으로 정해져 해마다 크게 기울지 않습니다.<br />지난 낙찰 3만여 건을 되짚어 보면 1순위 구간에 실제 사정율이 든 비율은 10% 안팎으로, 100%를 가운데에 둔 같은 폭 구간(11%)과 비슷했습니다.<br />구간은 참고로 보시고, 금액은 하한율과 A값을 정확히 넣는 데 쓰세요.</p>
          </div>}
        </>
      ) : (
        <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">
          {analysis === undefined ? "낙찰 자료를 불러오는 중입니다." : sim ? "이 수요기관에는 예정가격·기초금액이 공개된 낙찰이 한 건도 없어, 비슷한 공고의 사정율을 참고로 보여 드립니다." : "이 수요기관에는 예정가격·기초금액이 공개된 낙찰이 한 건도 없고 비슷한 공고 자료도 모자라, 계산기는 100%에서 시작합니다. 직접 넣은 사정율로 계산합니다."}
        </p>
      )}
      {sim && (
        <div className="mt-3 rounded-xl border border-ink-100 px-4 py-3">
          <p className="text-sm font-semibold">비슷한 공고 기준 참고 <span className="font-normal text-ink-400">{sim.label} · 낙찰 {sim.n.toLocaleString("ko-KR")}건</span></p>
          <dl className="mt-2 grid grid-cols-3 gap-1.5 sm:gap-2">
            {([["하위 25%", sim.q[0]], ["가운데 값", sim.q[1]], ["상위 25%", sim.q[2]]] as const).map(([k, v]) => (
              <div key={k} className="min-w-0 rounded-xl bg-paper px-2 py-2 sm:px-3">
                <dt className="text-xs text-ink-500">{k}</dt>
                <dd className="mt-0.5 whitespace-nowrap text-sm font-bold tabular-nums sm:text-base">{pct(v, 2)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs leading-relaxed text-ink-400">가운데 값을 계산기 기준값으로 씁니다. 다른 수요기관을 포함한 묶음이라 이 기관의 경향과 다를 수 있으니 가이드로만 보세요.</p>
        </div>
      )}

      {/* 계산기 */}
      <div className="mt-5 rounded-2xl bg-ink p-4 text-white sm:p-5">
        <p className="text-sm font-semibold">투찰금액 계산</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label={baseLabel} suffix="원">
            <input inputMode="numeric" value={base ? base.toLocaleString("ko-KR") : ""} onChange={(e) => setBase(Number(e.target.value.replace(/\D/g, "")) || 0)} className="calc-input" />
          </Field>
          <Field label={noFloor ? "과거 낙찰률 (이 공고는 낙찰하한율 없음)" : "낙찰하한율"} suffix="%">
            <input inputMode="decimal" value={lwlt || ""} onChange={(e) => setLwlt(Number(e.target.value) || 0)} className="calc-input" placeholder={noFloor ? "과거 낙찰률" : "공고문 확인"} />
          </Field>
          <Field label={`사정율 (예비가격 범위 ${pct(range[0], 0)} ~ ${pct(range[1], 0)})`} suffix="%">
            <input inputMode="decimal" value={ratio} step={0.001} type="number" onChange={(e) => setRatio(Number(e.target.value) || 0)} className="calc-input" />
          </Field>
          <Field label={aDefault ? "A값 (공고 항목 합계)" : "A값 (공사만, 없으면 0)"} suffix="원">
            <input inputMode="numeric" value={aVal ? aVal.toLocaleString("ko-KR") : ""} onChange={(e) => setAVal(Number(e.target.value.replace(/\D/g, "")) || 0)} className="calc-input" placeholder="0" />
          </Field>
        </div>
        <RatioSlider range={range} value={ratio} onChange={setRatio} base={ratioDefault} baseNote={baseNote} onReset={resetAll} dirty={dirty} />
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div>
            <p className="text-xs text-ink-300">예상 예정가격 (기초금액 × 사정율, 부가세 포함)</p>
            <p className="text-lg font-bold tabular-nums">{calc ? wonFull(calc.plan) : "-"}</p>
          </div>
          <div className="min-w-0 text-right sm:col-start-2">
            <p className="text-xs text-ink-300">{noFloor ? "참고 투찰금액" : "투찰금액"} {aVal > 0 ? `((예정가격 − A값) × ${rateName} + A값` : `(예정가격 × ${rateName}`}, 부가세 포함)</p>
            <p className="text-2xl font-extrabold tabular-nums text-gold">{calc ? wonFull(calc.amount) : noFloor ? "과거 낙찰률을 넣어 주세요" : "하한율을 넣어 주세요"}</p>
          </div>
        </div>
        {noFloor && (
          <p className="mt-3 rounded-xl bg-white/10 px-3 py-2 text-xs leading-relaxed text-ink-200">
            이 공고는 {bid.contractMethod === "규격가격동시입찰" ? "규격가격동시입찰(규격 적합 업체 중 예정가격 이하 최저가)" : bid.contractMethod === "최저가" ? "최저가낙찰제(예정가격 이하 최저가)" : `${bid.contractMethod} 방식`}이라 낙찰하한율이 없습니다.<br />
            {past
              ? <>하한율이 없어 과거 낙찰률을 기준으로 계산했습니다. 기준: <b className="text-white">{past.basis}</b> <b className="tabular-nums text-white">{pct(past.value)}</b>{past.wide && " (같은 기관·비슷한 공고 자료가 모자라 넓은 범위의 값이라 정확도가 낮습니다. 참고용으로만 보세요.)"}{!usingPast && " 지금은 직접 넣은 비율로 계산 중입니다."}<br />낙찰을 보장하는 금액이 아닌 참고 금액이며, 더 낮게 쓴 업체가 있으면 낙찰되지 않습니다.</>
              : <>과거 낙찰률 자료도 없어 기준값을 채우지 못했습니다. 예정가격 대비 투찰할 비율을 직접 넣어 계산하세요.</>}
          </p>
        )}
        {!noFloor && !calc && (
          <p className="mt-1 text-xs leading-relaxed text-ink-300">나라장터 공고 정보에 낙찰하한율이 비어 있습니다. 공고문에서 확인해 넣으세요.</p>
        )}
        {calc && safe > 0 && !noFloor && (
          <div className="mt-3 grid gap-1 border-t border-white/15 pt-3 text-xs text-ink-300">
            {inRange.length > 0 && (
              <p className="tabular-nums">이 금액은 사정율이 {pct(ratio)} 이하로 뽑힐 때만 하한 이상입니다. 과거 {inRange.length}건 중 {passN}건({Math.round((passN / inRange.length) * 100)}%)이 그랬고, 나머지는 하한 미달입니다.</p>
            )}
            <p>
              예비가격 범위 끝({pct(range[1], 0)})이 뽑혀도 하한 이상인 금액: <span className="font-semibold tabular-nums text-white">{wonFull(safe)}</span>
              {hasBase || baseFrom === "budget" ? "" : " (기초금액이 추정값이라 공개 금액으로 다시 확인하세요)"}
            </p>
          </div>
        )}
        {aParts && (
          <details className="mt-3 text-xs text-ink-300">
            <summary className="cursor-pointer">A값 항목 보기 ({won(aDefault)})</summary>
            <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
              {(Object.keys(aParts) as (keyof AValueParts)[]).map((k) => (
                <li key={k} className="flex justify-between gap-2"><span>{A_LABEL[k]}</span><span className="tabular-nums">{wonFull(aParts[k] ?? 0)}</span></li>
              ))}
            </ul>
          </details>
        )}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-ink-400">
        예정가격은 개찰 때 복수예비가격 15개 중 4개를 추첨해 정해지므로 미리 알 수 없습니다.<br />과거 분포는 참고 자료이며, 하한율에 못 미치면 탈락하므로 금액은 원 단위로 올렸습니다.<br />기초금액·예정가격·투찰금액은 부가세 포함이고, 공고의 추정가격은 부가세 별도입니다.<br />최종 금액은 공고문과 나라장터 기초금액 공개 내용을 확인하세요.
      </p>
      </>)}
    </section>
  );
}

/**
 * 낙찰하한율이 없는 공고에 하한율 대신 쓸 과거 낙찰률(낙찰금액 ÷ 예정가격, %) 가운데 값.
 * 좁은 묶음부터: 같은 기관 같은 방식(규격가격동시입찰, 10건 이상) → 비슷한 공고 묶음(5건 이상) → 같은 업무 같은 방식 전체(정확도 낮음, 참고용 표시) → 이 공고의 직전 낙찰
 */
export function pastWinRate(a: AwardAnalysis | null | undefined, bid: Pick<Bid, "contractMethod" | "bizType">): { value: number; basis: string; wide: boolean } | undefined {
  if (!a) return undefined;
  const ok = (v?: number) => v !== undefined && v > 50 && v <= 110;
  const method = bid.contractMethod === "최저가" ? "최저가낙찰제" : bid.contractMethod;
  const rb = a.rateBand;
  const n = (v: number) => v.toLocaleString("ko-KR");
  if (rb?.scope === "agency" && ok(rb.q[2])) return { value: r3(rb.q[2]), basis: `이 기관의 ${method} 최근 ${n(rb.n)}건 낙찰률 가운데 값`, wide: false };
  const sr = a.similar?.stat.rate;
  if (sr && sr.n >= 5 && ok(sr.q[2])) return { value: r3(sr.q[2]), basis: `비슷한 공고(${a.similar!.label}) ${n(sr.n)}건 낙찰률 가운데 값`, wide: false };
  if (rb && ok(rb.q[2])) return { value: r3(rb.q[2]), basis: `${bid.bizType ?? ""} ${method} 전체 ${n(rb.n)}건 낙찰률 가운데 값`.trim(), wide: true };
  if (a.prior && ok(a.prior.rate)) return { value: r3(a.prior.rate), basis: "이 공고의 직전 낙찰 낙찰률", wide: false };
  return undefined;
}

/** 사정율이 무엇이고 어떻게 정해지는지 짧게 */
export function AssessExplain({ className = "mt-3 bg-paper" }: { className?: string }) {
  return (
    <details className={`${className} rounded-xl px-4 py-3 text-sm text-ink-600`}>
      <summary className="cursor-pointer font-semibold text-ink">사정율이란?</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
        <li>사정율 = 예정가격 ÷ 기초금액. 예정가격이 기초금액보다 몇 % 높거나 낮게 정해졌는지 나타냅니다.</li>
        <li>발주기관은 기초금액의 ±2%(공고에 따라 ±3%) 안에서 복수예비가격 15개를 만들고, 입찰 참가 업체들이 고른 번호 중 많이 뽑힌 4개의 평균이 예정가격이 됩니다. 그래서 사정율은 개찰 전까지 아무도 모릅니다.</li>
        <li>투찰금액 하한선 = 예정가격 × 낙찰하한율(공사는 A값 반영)입니다. 사정율이 높게 뽑히면 하한선도 올라가 그보다 낮게 쓴 금액은 하한 미달로 빠집니다.</li>
        <li>과거 사정율은 낙찰 결과에 공개된 예정가격 ÷ 기초금액으로 계산합니다. 추정가격(부가세 별도)이 아니라 기초금액(부가세 포함)이 기준입니다.</li>
        <li>4개 평균이라 대부분 100% 근처에 모이고, 특정 구간이 해마다 반복된다는 근거는 약합니다. 범위 끝까지 하한 이상인 금액을 함께 보세요.</li>
      </ul>
    </details>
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

function Field({ label, suffix, children }: { label: string; suffix: string; children: React.ReactNode }) {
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

/** dark: 어두운 남색 바탕용 색 (메인 비드아틀라스 섹션의 화면 예시) */
export function TrendChart({ st, samples, dark = false }: { st: AssessStats; samples: [string, number, number, number][]; dark?: boolean }) {
  const col = dark
    ? { zero: "#6A768F", grid: "rgba(255,255,255,0.10)", label: "#97A1B7", dot: "#4C95EC", dotStroke: "#001647", line: "#FED500" }
    : { zero: "#97A1B7", grid: "#E2E7F1", label: "#6A768F", dot: "#4C95EC", dotStroke: "#fff", line: "#1A55A6" };
  const xs = samples.filter((s) => s[1] >= st.range[0] - 0.005 && s[1] <= st.range[1] + 0.005).slice().reverse();
  const [lo, hi] = st.range;
  const x = (i: number) => PL + (xs.length <= 1 ? 0 : (i / (xs.length - 1)) * (W - PL - PR));
  const y = (v: number) => PT + ((hi - v) / (hi - lo)) * (H - PT - PB);
  const ticks = [lo, (lo + 100) / 2, 100, (hi + 100) / 2, hi];
  // 최근 10건 이동 평균
  const ma = xs.map((_, i) => { const s = xs.slice(Math.max(0, i - 9), i + 1); return s.reduce((a, b) => a + b[1], 0) / s.length; });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label="사정율 흐름">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke={t === 100 ? col.zero : col.grid} strokeDasharray={t === 100 ? "3 3" : undefined} />
          <text x={PL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill={col.label}>{t.toFixed(1)}</text>
        </g>
      ))}
      <text x={PL} y={H - 6} fontSize="10" fill={col.label}>{xs[0]?.[0].slice(0, 7)}</text>
      <text x={W - PR} y={H - 6} textAnchor="end" fontSize="10" fill={col.label}>{xs[xs.length - 1]?.[0].slice(0, 7)}</text>
      {xs.map((s, i) => (
        <circle key={i} cx={x(i)} cy={y(s[1])} r={3} fill={col.dot} stroke={col.dotStroke} strokeWidth={1}>
          <title>{`${s[0]} · 사정율 ${s[1].toFixed(3)}%${s[2] ? ` · 낙찰자 ${s[2].toFixed(3)}%` : ""}`}</title>
        </circle>
      ))}
      <polyline points={ma.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" stroke={col.line} strokeWidth={2} />
      <text x={W - PR} y={PT + 10} textAnchor="end" fontSize="10" fill={col.line}>선: 최근 10건 평균</text>
    </svg>
  );
}

export function DistChart({ st }: { st: AssessStats }) {
  const max = Math.max(1, ...st.bins);
  const n = st.bins.length;
  const bw = (W - PL - PR) / n;
  const y = (v: number) => PT + (1 - v / max) * (H - PT - PB);
  const hot = (lo: number, hi: number) => st.windows.some((w) => lo < w.hi - 1e-9 && hi > w.lo + 1e-9);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full" role="img" aria-label="사정율 구간별 분포">
      <line x1={PL} x2={W - PR} y1={H - PB} y2={H - PB} stroke="#CAD2E1" />
      <text x={PL - 6} y={PT + 8} textAnchor="end" fontSize="10" fill="#6A768F">{max}건</text>
      {st.bins.map((c, i) => {
        const lo = st.range[0] + i * st.binWidth, hi = lo + st.binWidth;
        const top = y(c);
        const h = Math.max(0, H - PB - top);
        return (
          <g key={i}>
            <rect x={PL + i * bw + 1} y={top} width={Math.max(1, bw - 2)} height={h} rx={Math.min(4, h / 2)} fill={hot(lo, hi) ? "#1A55A6" : "#A3CDFA"}>
              <title>{`${lo.toFixed(1)} ~ ${hi.toFixed(1)}% · ${c}건`}</title>
            </rect>
          </g>
        );
      })}
      {[st.range[0], 100, st.range[1]].map((t) => (
        <text key={t} x={PL + ((t - st.range[0]) / (st.range[1] - st.range[0])) * (W - PL - PR)} y={H - 6} textAnchor="middle" fontSize="10" fill="#6A768F">{t.toFixed(0)}%</text>
      ))}
    </svg>
  );
}
