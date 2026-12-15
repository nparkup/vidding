"use client";

import { LoadingBar } from "./LoadingBar";
import { useShowMore } from "@/components/ShowMore";
import { LineChart } from "@/components/charts/LineChart";
import { StepTitle } from "./StepNo";
import { CHART } from "@/components/charts/useWidth";
import { AmountRate } from "@/components/AmountRate";
import { won, wonRate } from "@/lib/format";
import { accountCall, hasSession } from "@/lib/account";
import type { Scorecard } from "@/lib/scorecard";
import { useEffect, useState } from "react";
import type { OpeningDetail } from "@/lib/awards/opening";
import { METHOD_NAME, methodCode, priorOf, type AwardAnalysis, type Forecast, type LikelyBidder, type PartGroup, type PastAward, type Related, type SimilarStat, type WinChance } from "@/lib/awards/analysis";

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const OPENING_API = STATIC ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "";

/**
 * 빌드 때 만든 공고별 낙찰 결과 분석. 없으면 null.
 * 사정율 표본(assess·assessSimilar)은 공개 파일에 없고(assessLocked), 로그인 회원이면 서버에서 받아 채운다
 */
export async function loadAwardAnalysis(id: string): Promise<AwardAnalysis | null> {
  const r = await fetch(`${STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : ""}/award-analysis/${encodeURIComponent(id)}.json`);
  if (!r.ok) return null;
  const a = (await r.json()) as AwardAnalysis | null;
  if (a?.assessLocked && hasSession()) {
    try {
      const j = await accountCall<{ assess?: Pick<AwardAnalysis, "assess" | "assessSimilar"> | null }>(`assess&id=${encodeURIComponent(id)}`);
      if (j.assess) Object.assign(a, j.assess);
    } catch { /* 서버에 못 닿으면 사정율 분석 없이 보여 준다 */ }
  }
  return a;
}

const pct = (n: number, d = 3) => `${Math.round(n * 10 ** d) / 10 ** d}%`;
/** 이 공고 기초금액 × 비율 (원). 기초금액이 없으면 빈 문자열 */
const atBaseN = (base: number | undefined, rate: number) => (base && base > 0 && rate > 0 ? Math.floor((base * rate) / 100) : 0);
const short = (d: string) => d.slice(0, 7).replace("-", ".");

const LEVEL_TONE: Record<string, string> = {
  낮음: "bg-mint-50 text-mint-700",
  보통: "bg-ink-100 text-ink",
  높음: "bg-amber-100 text-ink",
  "매우 높음": "bg-coral-100 text-ink",
};

const exRow = ([no, title, , date, amount, rate, bidders, winner, wr]: NonNullable<SimilarStat["ex"]>[number]) => ({ key: no, date, winner, wr: wr ?? 0, amount, rate, bidders, title });

/** 결과 패널 옆: 낙찰 결과로 본 경쟁 강도·낙찰 가능성·가격 기준 */
export function ForecastCard({ fc, chance, isNego, bidRate, baseAmount, analysis, step, kind, rivalsLink, likelyRates, checking }: { /** 참가 예상 기업 확인 중: 같은 사업 업체만 보이고 나머지는 확인 뒤에 보인다 */ checking?: boolean; /** 아래 '참가 예상 기업의 예상 점수·투찰금액' 영역이 있으면 목록 밑에 바로가기를 둔다 */ rivalsLink?: boolean; /** 업체 이름 → 그 업체가 같은 사업 개찰에서 쓴 투찰률로 낸 예상 투찰률. 있으면 참가 예상 기업 줄에 예상 투찰금액을 보여 준다 */ likelyRates?: Record<string, number>; fc: Forecast; chance?: WinChance; isNego: boolean; bidRate: number; baseAmount: number; analysis?: AwardAnalysis | null; step?: number | string; kind?: { bizType?: string; contractMethod: string } }) {
  if (!fc.competition && !fc.winRate) return null;
  const prePrice = fc.pre && baseAmount ? Math.round((baseAmount * fc.pre.value) / 100) : 0;
  // 비율은 금액을 기준으로 쓴다: 금액 = 공고 기초금액 × 비율 (예정가격은 개찰 때 정해짐), 비율은 그 금액 옆 보조값
  const amountOf = (rate: number) => (baseAmount > 0 ? Math.floor((baseAmount * rate) / 100) : 0);
  // 참가 예상 기업 줄 오른쪽: 예상 투찰금액(같은 사업에서 쓴 투찰률 기준)이 있으면 금액을 먼저, 근거는 그 아래
  const likelyCell = (b: LikelyBidder, text: string) => {
    const r = likelyRates?.[b.name];
    return (
      <span className="ml-auto text-right text-xs text-ink-500">
        {r ? <span className="block text-sm text-ink-900"><span className="mr-1 text-xs text-ink-500">예상 투찰금액</span><AmountRate amount={amountOf(r)} rate={r} label="투찰률" /></span> : null}
        {text}
      </span>
    );
  };
  // 최근 낙찰 결과: 같은 사업 이력이 있으면 그것, 없으면 비슷한 공고의 최근 낙찰
  const prior = priorOf(analysis);
  const recent: { key: string; date: string; winner: string; wr: number; amount: number; rate: number; bidders: number; title?: string }[] = analysis?.history.length
    ? analysis.history.filter((h) => h.no !== prior?.no).slice(0, 3).map((h) => ({ key: h.no, date: h.date, winner: h.winner, wr: h.wr, amount: h.amount, rate: h.rate, bidders: h.bidders }))
    : (analysis?.related?.ex ?? analysis?.similar?.stat.ex ?? []).slice(0, 3).map(exRow);
  // 묶음 공고이고 같은 사업 이력이 없으면 업무마다 최근 낙찰 2건
  const recentGroups = !analysis?.history.length && analysis?.parts
    ? analysis.parts.map((p) => ({ label: `${p.name} 최근 낙찰`, rows: [...ownEx(p.own), ...(p.related?.ex ?? [])].sort((a, b) => b[3].localeCompare(a[3])).slice(0, 2).map(exRow) }))
    : [{ label: analysis?.history.length ? "같은 사업 최근 낙찰" : "비슷한 공고 최근 낙찰", rows: recent }];
  return (
    <section className="card min-w-0 p-6">
      <StepTitle n={step}>낙찰 결과로 본 예측</StepTitle>
      <dl className="mt-3 space-y-3 text-sm">
        {fc.competition && (
          <div>
            <dt className="flex items-center justify-between gap-2">
              <span className="text-ink-500">경쟁 강도</span>
              <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${LEVEL_TONE[fc.competition.level]}`}>{fc.competition.level}</span>
            </dt>
            <dd className="mt-0.5 text-xs text-ink-500">{fc.competition.text}</dd>
          </div>
        )}
        {analysis && (
          <div>
            <dt className="text-ink-500">이 공고의 직전 낙찰</dt>
            {prior ? (
              <dd className="mt-1 rounded-xl border border-ink-100 bg-ink-50 px-3 py-2">
                <div className="flex min-w-0 items-baseline justify-between gap-2">
                  <span className="min-w-0 text-base font-bold">{prior.winner || "업체명 없음"}</span>
                  <span className="shrink-0 text-right text-base">{prior.amount > 100 ? <AmountRate amount={prior.amount} rate={prior.rate} label="낙찰률" stack /> : "금액 없음"}</span>
                </div>
                <p className="mt-0.5 text-xs text-ink-500">
                  {[prior.date, prior.wr ? `개찰 ${prior.wr}위` : "", prior.rate && !(prior.amount > 100) ? `낙찰률 ${pct(prior.rate)}` : "", prior.bidders ? `${prior.bidders.toLocaleString()}곳 참가` : ""].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-ink-300">{prior.title}</p>
                {prior.lots && prior.lots.length > 0 && (
                  <div className="mt-2 border-t border-ink-100 pt-2">
                    {prior.lotItem && <p className="mb-1 text-xs text-ink-500">{prior.winner} 낙찰 품목: {prior.lotItem}</p>}
                    <p className="text-xs font-semibold text-ink-500">이 공고는 여러 업체가 몫을 나눠 낙찰받았습니다. 다른 몫의 낙찰 업체</p>
                    <ul className="mt-1 space-y-0.5 text-xs">
                      {prior.lots.slice(0, 5).map(([name, amount, rate, item]) => (
                        <li key={name} className="flex min-w-0 items-baseline justify-between gap-2">
                          <span className="min-w-0 font-semibold text-ink-700">{name}{item && <span className="ml-1.5 font-normal text-ink-500">{item}</span>}</span>
                          <span className="shrink-0 text-right tabular-nums text-ink-500">{amount > 100 ? won(amount) : ""}{rate > 0 ? ` (낙찰률 ${pct(rate)})` : ""}</span>
                        </li>
                      ))}
                    </ul>
                    {prior.lots.length > 5 && <p className="mt-0.5 text-xs text-ink-300">외 {prior.lots.length - 5}곳</p>}
                  </div>
                )}
              </dd>
            ) : (
              <dd className="mt-0.5 text-xs text-ink-500">같은 수요기관의 같은 사업 낙찰 기록을 찾지 못했습니다.</dd>
            )}
          </div>
        )}
        {fc.winRate && (
          <div className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-ink-500">과거 낙찰금액</dt>
            <dd className="min-w-0 text-right"><AmountRate amount={amountOf(fc.winRate.value)} rate={fc.winRate.value} label="낙찰률" /> <span className="block text-xs text-ink-300">{fc.winRate.basis}{!isNego && fc.suggestRate ? " (당시 하한율 기준)" : ""}{baseAmount > 0 ? " · 금액은 기초금액 기준" : ""}</span></dd>
          </div>
        )}
        {isNego && fc.rival && (
          <div className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-ink-500">예상 최저 경쟁 투찰금액</dt>
            <dd className="min-w-0 text-right"><AmountRate amount={amountOf(fc.rival.value)} rate={fc.rival.value} label="투찰률" /> <span className="block text-xs text-ink-300">가격점수에 반영{baseAmount > 0 ? " · 금액은 기초금액 기준" : ""}</span></dd>
          </div>
        )}
        {!isNego && fc.suggestRate && (
          <div className="flex items-baseline justify-between gap-2">
            <dt className="shrink-0 text-ink-500">과거 낙찰자 투찰금액</dt>
            <dd className="min-w-0 text-right"><AmountRate amount={amountOf(fc.suggestRate.value)} rate={fc.suggestRate.value} label="투찰률" /> <span className="block text-xs text-ink-300">{baseAmount > 0 ? `${won(amountOf(fc.suggestRate.low))} ~ ${won(amountOf(fc.suggestRate.high))} (${pct(fc.suggestRate.low)} ~ ${pct(fc.suggestRate.high)})` : `${pct(fc.suggestRate.low)} ~ ${pct(fc.suggestRate.high)}`} · 투찰률 기본값{baseAmount > 0 ? " · 금액은 기초금액 기준" : ""}</span></dd>
          </div>
        )}
        {fc.likelyParts ? (
          <div>
            <dt className="text-ink-500">참가 예상 기업 (업무별)</dt>
            <dd className="mt-1 space-y-2">
              {fc.likelyParts.map((p) => (
                <div key={p.name}>
                  <p className="mb-1 text-xs font-semibold text-ink-500">{p.name}</p>
                  <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                    {p.likely.slice(0, 4).map((b) => (
                      <li key={b.name} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 px-3 py-1.5">
                        <span className="min-w-0 font-semibold">{b.name}</span>
                        {likelyCell(b, likelyText(b))}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              <p className="text-xs text-ink-300">이 공고는 맡는 업체가 서로 다른 업무를 함께 뽑아, 업무마다 과거 낙찰받았거나 개찰 1~5위에 든 업체를 따로 모았습니다.</p>
            </dd>
          </div>
        ) : checking && !fc.likely?.length ? (
          <div>
            <dt className="text-ink-500">참가 예상 기업</dt>
            <dd className="mt-1"><LoadingBar label="분석 중입니다. 참가 예상 기업과 업체별 예상 투찰금액을 확인하고 있습니다(30초 안팎)." /></dd>
          </div>
        ) : fc.likely && fc.likely.length > 0 && (
          <div>
            <dt className="text-ink-500">참가 예상 기업</dt>
            <dd className="mt-1">
              {checking && <div className="mb-2"><LoadingBar label="분석 중입니다. 나머지 참가 예상 기업과 업체별 예상 투찰금액을 확인하고 있습니다(30초 안팎)." /></div>}
              <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                {fc.likely.slice(0, fc.likely.some((b) => b.prob !== undefined) ? 12 : 6).map((b) => (
                  <li key={b.name} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 px-3 py-1.5">
                    <span className="min-w-0 font-semibold">{b.name}{b.kind && <span className="ml-1.5 whitespace-nowrap rounded bg-ink-50 px-1.5 py-0.5 text-[11px] font-medium text-ink-500">{b.kind}</span>}</span>
                    {likelyCell(b, likelyText(b))}
                  </li>
                ))}
              </ul>
              {rivalsLink && <a href="#rivals" className="mt-2 inline-block text-xs font-semibold text-mint-700 hover:underline">기업별 예상 점수·투찰금액 보기</a>}
              {likelyRates && fc.likely.some((b) => likelyRates[b.name]) && <p className="mt-1 text-xs text-ink-300">예상 투찰금액은 그 업체가 과거 같은 사업 개찰에서 쓴 투찰률을 이번 기초금액에 적용한 값입니다. 기록이 없는 업체는 비워 둡니다.</p>}
              {fc.likely.some((b) => b.prob !== undefined) ? (
                <p className="mt-1 text-xs text-ink-300">과거 같은 사업에서 낙찰받았거나 개찰 1~5위에 든 업체를 먼저 두고,<br />비슷한 공고의 개찰 참가 기록으로 계산한 참가 확률이 높은 업체로 채웁니다.<br />보여 주는 업체 수는 공고마다 참가 확률 합만큼(1~12곳) 정합니다.</p>
              ) : (
                <p className="mt-1 text-xs text-ink-300">과거 같은 사업에서 낙찰받았거나 개찰 1~5위에 든 업체 순서입니다.<br />모자라면 공고명이 비슷한 다른 낙찰에서 자주 낙찰·상위에 든 업체로 채웁니다.<br />개찰 순위는 1~5위까지만 모읍니다.</p>
              )}
            </dd>
          </div>
        )}
        {fc.likelyLots && fc.likelyLots.length > 0 && (
          <div>
            <dt className="text-ink-500">참가 예상 기업 (품목별)</dt>
            <dd className="mt-1 space-y-2">
              {fc.likelyLots.slice(0, 6).map((p) => (
                <div key={p.name}>
                  <p className="mb-1 text-xs font-semibold text-ink-500">{p.name}</p>
                  <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                    {p.likely.map((b) => (
                      <li key={b.name} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 px-3 py-1.5">
                        <span className="min-w-0 font-semibold">{b.name}</span>
                        <span className="ml-auto text-right text-xs text-ink-500">{[b.wins ? `같은 품목 낙찰 ${b.wins}회` : "", b.top ? `개찰 1~5위 ${b.top}회` : ""].filter(Boolean).join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {fc.likelyLots.length > 6 && <p className="text-xs text-ink-300">외 {fc.likelyLots.length - 6}개 품목</p>}
              <p className="text-xs text-ink-300">이 공고는 품목마다 낙찰 업체를 따로 정합니다.<br />품목별로 최근 3년에 같은 품목을 낙찰받았거나 개찰 1~5위에 든 업체를 모았습니다.</p>
            </dd>
          </div>
        )}
        {recentGroups.map((g) => g.rows.length > 0 && (
          <div key={g.label}>
            <dt className="text-ink-500">{g.label}</dt>
            <dd className="mt-1">
              <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                {g.rows.map((r) => (
                  <li key={r.key} className="min-w-0 px-3 py-1.5">
                    <div className="flex min-w-0 items-baseline justify-between gap-2">
                      <span className="min-w-0 font-semibold">{r.winner}</span>
                      <span className="shrink-0 text-right">{r.amount > 100 ? <AmountRate amount={r.amount} rate={r.rate} label="낙찰률" stack /> : "금액 없음"}</span>
                    </div>
                    <p className="text-xs text-ink-500">
                      {[r.date, r.wr ? `개찰 ${r.wr}위` : "순위 확인 중", r.rate && !(r.amount > 100) ? `낙찰률 ${pct(r.rate)}` : "", `${r.bidders}곳`].filter(Boolean).join(" · ")}
                    </p>
                    {r.title && <p className="text-xs text-ink-300">{r.title}</p>}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ))}
        {chance && (
          <div>
            <dt className="flex items-center justify-between gap-2">
              <span className="text-ink-500">낙찰 가능성</span>
              <span className="text-right font-bold tabular-nums">
                {chance.low === chance.high ? `${chance.low}%` : `${chance.low}% ~ ${chance.high}%`}
                {chance.ifPassed && chance.ifPassed.high > 0 && <span className="block text-xs font-normal text-ink-500">통과 시 {chance.ifPassed.low === chance.ifPassed.high ? `${chance.ifPassed.low}%` : `${chance.ifPassed.low}~${chance.ifPassed.high}%`}</span>}
              </span>
            </dt>
            <dd className="mt-0.5 space-y-0.5 text-xs text-ink-500">{chance.basis.map((b) => <p key={b}>{b}</p>)}</dd>
          </div>
        )}
        {prePrice > 0 && (
          <div className="rounded-xl border border-mint/40 bg-mint-50/60 px-3 py-3">
            <dt className="text-xs font-semibold text-mint-700">예상 예정가격</dt>
            <dd className="mt-1 text-xl font-extrabold leading-tight tabular-nums text-mint-700 [overflow-wrap:anywhere]">{won(prePrice)}</dd>
            <dd className="mt-1 text-xs text-ink-500">기초금액의 {pct(fc.pre!.value)} · {fc.pre!.basis}</dd>
            <dd className="mt-0.5 text-xs text-ink-500 [overflow-wrap:anywhere]">투찰률 {bidRate}%로 넣으면 투찰금액 <b className="tabular-nums text-ink">{won(Math.round((prePrice * bidRate) / 100))}</b></dd>
          </div>
        )}
      </dl>
      {analysis?.rateBand && kind && methodCode(kind.contractMethod) === "S" && <BidChanceTable band={analysis.rateBand} priceBase={prePrice || baseAmount} fromPre={prePrice > 0} />}
      {analysis && kind && <AccuracyNote bizType={kind.bizType} contractMethod={kind.contractMethod} />}
    </section>
  );
}

let scorecardMemo: Promise<Scorecard | null> | undefined;
const loadScorecard = () => (scorecardMemo ??= fetch(`${STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : ""}/scorecard.json`).then((r) => (r.ok ? (r.json() as Promise<Scorecard>) : null)).catch(() => null));

/** 이 공고와 같은 구분(업무 + 낙찰방법)의 지난 공고에서 낙찰금액 예측이 실제와 얼마나 맞았는지 (예측 성적표 /accuracy 값) */
function AccuracyNote({ bizType, contractMethod }: { bizType?: string; contractMethod: string }) {
  const [row, setRow] = useState<{ key: string; n: number; in3: number; from: string; to: string } | null>(null);
  useEffect(() => {
    let live = true;
    const key = `${bizType === "공사" || bizType === "물품" ? bizType : "용역"} ${METHOD_NAME[methodCode(contractMethod)]}`;
    loadScorecard().then((sc) => {
      const k = sc?.kinds.find((x) => x.key === key);
      if (live && sc && k && k.amount.n >= 30) setRow({ key, n: k.amount.n, in3: k.amount.in[1], from: sc.window.from, to: sc.window.to });
    });
    return () => { live = false; };
  }, [bizType, contractMethod]);
  if (!row) return null;
  const p = Math.round((row.in3 / row.n) * 100);
  return (
    <p className="mt-4 border-t border-ink-100 pt-3 text-xs text-ink-500">
      이 예측의 지난 적중률: {row.key} 공고 {row.n.toLocaleString()}건({row.from.slice(5).replace("-", ".")}~{row.to.slice(5).replace("-", ".")} 개찰) 중 <b className="text-ink">{p}%</b>가 예상 낙찰금액 ±3% 안에 들었습니다.{" "}
      <a href={`${STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : ""}/accuracy`} className="text-mint-700 underline underline-offset-2">예측 성적표</a>
    </p>
  );
}

/** 평가 기준 아래: 이 공고의 직전 낙찰, 과거 같은 사업 추이, 비슷한 공고의 낙찰 결과 */
export function AwardAnalysisSection({ analysis, loading, fc, bidRate, floor, isNego, baseAmount, step }: { analysis: AwardAnalysis | null; loading: boolean; fc: Forecast; bidRate: number; floor?: number; isNego: boolean; baseAmount?: number; step?: number | string }) {
  return (
    <section className="card min-w-0 p-6">
      <StepTitle n={step}>낙찰 결과 분석</StepTitle>
      <p className="mt-1 text-sm text-ink-500">
        나라장터 낙찰 10년치에서 같은 수요기관의 같은 사업과 비슷한 공고의 낙찰 결과를 찾았습니다.<br />권역·노선·학년 같은 대상이나 사업 종류(유지관리·구축·감리 등)가 다르거나 금액이 3배 넘게 차이 나는 공고는 같은 사업에서 뺐습니다.<br />아래 값은 위 예상 점수의 가격점수 기본값과 경쟁 강도·낙찰 가능성에 반영됩니다.{baseAmount ? " 비율 옆 금액은 이 공고 기초금액에 그 비율을 곱한 값입니다." : ""}
      </p>
      {loading ? (
        <div className="mt-4"><LoadingBar label="분석 중입니다. 낙찰 결과를 불러오고 있습니다." /></div>
      ) : !analysis ? (
        <p className="mt-4 rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">이 공고는 아직 낙찰 결과 분석이 없습니다.<br />사이트가 다시 만들어질 때(영업일 하루 세 번) 채워집니다.</p>
      ) : (
        <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <PriorCard prior={priorOf(analysis)} />
          <HistoryCard history={analysis.history} fc={fc} />
          {analysis.parts ? (
            <div className="min-w-0 space-y-4 lg:col-span-2">
              <p className="rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">
                이 공고는 {analysis.parts.map((p) => p.name).join(", ")} 업무를 함께 뽑는 공고라, 맡는 업체가 서로 다릅니다.<br />과거 낙찰을 업무별로 나누어 보여 줍니다.<br />여러 업무를 묶어 뽑았던 과거 공고는 실제 낙찰업체가 하는 업무 쪽에 넣었습니다.
              </p>
              <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
                {analysis.parts.map((p) => <PartCard key={p.name} part={p} base={baseAmount} />)}
              </div>
            </div>
          ) : analysis.related && (
            <div className="min-w-0 lg:col-span-2">
              <RelatedCard related={analysis.related} base={baseAmount} />
            </div>
          )}
          {/* '비슷한 공고 낙찰 결과' 카드는 사용자 요청으로 화면에서 숨김(2026-12-08). analysis.similar는 예측 계산에 그대로 쓴다 */}
        </div>
      )}
    </section>
  );
}

function Box({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-ink-100 p-4">
      <p className="font-bold">{title}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-500">{sub}</p>}
      <div className="mt-3">{children}</div>
    </div>
  );
}

/** wide: 원 단위 전체 금액이 한 줄에 들어가게 두 칸을 쓴다 */
function Fact({ label, value, note, wide }: { label: string; value: React.ReactNode; note?: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 rounded-xl bg-paper px-3 py-2${wide ? " col-span-2" : ""}`}>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="mt-0.5 font-bold tabular-nums [overflow-wrap:anywhere]">{value}</p>
      {note && <p className="text-xs text-ink-300">{note}</p>}
    </div>
  );
}

export function likelyText(b: LikelyBidder) {
  if (b.prob !== undefined) {
    const own = b.from === "same" ? [b.wins ? `같은 사업 낙찰 ${b.wins}회` : "", b.top ? `같은 사업 상위 5위 ${b.top}회` : ""] : [];
    return [`참가 확률 ${b.prob}%`, ...own, b.simParts ? `비슷한 공고 참가 ${b.simParts}회` : "", b.from !== "same" && b.simWins ? `낙찰 ${b.simWins}회` : ""].filter(Boolean).join(" · ");
  }
  if (b.from === "same") return [b.wins ? `낙찰 ${b.wins}회` : "", b.top ? `상위 5위 ${b.top}회` : ""].filter(Boolean).join(" · ") + " (같은 사업)";
  return [b.simWins ? `낙찰 ${b.simWins}회` : "", b.simTop ? `상위 5위 ${b.simTop}회` : ""].filter(Boolean).join(" · ") + (b.from === "class" ? " (같은 분류 공고)" : " (비슷한 공고)");
}

/** 개찰 순위 한 줄: [순위(0 = 순위 없음), 업체명, 투찰률, 투찰금액, 비고] */
type RankLine = [rank: number, name: string, rate: number, amount: number, note: string];

function RankList({ rows, winner, plnprc }: { rows: RankLine[]; winner?: string; plnprc?: number }) {
  if (!rows.length) return <p className="text-xs text-ink-300">개찰 순위는 아직 받는 중입니다.</p>;
  return (
    <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
      {rows.map(([rank, name, rate, amount, note], i) => (
        <li key={`${i}-${name}`} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-1.5">
          <span className="flex min-w-[9rem] flex-1 flex-wrap items-center gap-x-2">
            <span className="w-8 shrink-0 text-xs text-ink-300 tabular-nums">{rank ? `${rank}위` : "-"}</span>
            <span className={`min-w-0 ${name === winner ? "font-bold" : ""}`}>{name}</span>
            {name === winner && <span className="shrink-0 rounded bg-mint-50 px-1.5 text-xs font-semibold text-mint-700">낙찰</span>}
            {note && <span className="shrink-0 text-xs text-ink-400">{note}</span>}
          </span>
          <span className="ml-auto shrink-0 text-right">
            {amount || (plnprc && rate) ? <AmountRate amount={amount || Math.round((plnprc! * rate) / 100)} rate={rate} label={amount ? "투찰률" : "투찰률, 금액 추정"} stack /> : <span className="text-xs text-ink-300">투찰금액 없음</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * 저장된 개찰 순위가 참가업체 수보다 적으면(협상 계약에서 순위 없이 남은 업체 등) 중계 서버에서
 * 그 공고의 개찰 결과 전체를 받아 1~5위(순위 없는 업체는 뒤에)를 채운다. 실패하면 저장된 순위만.
 */
function usePriorRanks(prior?: PastAward): { rows: RankLine[]; open?: OpeningDetail | null } {
  const stored: RankLine[] = (prior?.top ?? []).map(([name, rate, amount], i) => [i + 1, name, rate, amount ?? 0, ""]);
  const need = !!prior && !!OPENING_API && (prior.bidders || 0) > stored.length && stored.length < 5;
  const [open, setOpen] = useState<OpeningDetail | null | undefined>();
  const no = prior?.no;
  const biz = prior?.biz ?? "";
  useEffect(() => {
    if (!need || !no) { setOpen(undefined); return; }
    let alive = true;
    fetch(`${OPENING_API}?opening=${encodeURIComponent(no)}&biz=${encodeURIComponent(biz)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: OpeningDetail | null) => alive && setOpen(d && Array.isArray(d.rows) ? d : null))
      .catch(() => alive && setOpen(null));
    return () => { alive = false; };
  }, [need, no, biz]);
  if (!open?.rows.length || open.rows.length <= stored.length) return { rows: stored, open };
  return { rows: open.rows.slice(0, 5).map(([rank, name, , amount, rate, note]) => [rank, name, rate, amount, note]), open };
}

function PriorCard({ prior }: { prior?: PastAward }) {
  const title = "이 공고의 직전 낙찰";
  const { rows, open } = usePriorRanks(prior);
  if (!prior) {
    return (
      <Box title={title} sub="같은 수요기관의 같은 사업 중 가장 최근 낙찰">
        <p className="text-sm text-ink-500">같은 수요기관이 낸 같은 사업의 낙찰 기록을 찾지 못했습니다.<br />처음 발주했거나 이름이 크게 바뀐 사업일 수 있습니다.</p>
      </Box>
    );
  }
  const base = prior.base || open?.base || 0;
  const plnprc = prior.plnprc || open?.plnprc || 0;
  const pre = plnprc && base ? (plnprc / base) * 100 : 0;
  const bidders = Math.max(prior.bidders || 0, open?.total || 0);
  return (
    <Box title={title} sub={`${prior.date} 낙찰 · 공고번호 ${prior.no} · 공고명 유사도 ${Math.round(prior.similarity * 100)}%`}>
      <p className="text-sm font-semibold leading-snug">{prior.title}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Fact wide label="낙찰금액" value={prior.amount > 100 ? won(prior.amount) : "-"} note={[prior.rate ? `낙찰률 ${pct(prior.rate)}${prior.derived ? " (낙찰금액 ÷ 예정가격)" : ""}` : "", prior.lwlt ? `하한율 ${pct(prior.lwlt)}` : METHOD_NAME[prior.method]].filter(Boolean).join(" · ")} />
        <Fact label="낙찰업체" value={prior.winner} note={prior.wr ? `개찰 ${prior.wr}위` : undefined} />
        <Fact label="참가업체" value={bidders ? `${bidders.toLocaleString()}곳` : "-"} />
        <Fact wide label="기초금액" value={base ? won(base) : "-"} />
        {pre > 0 && <Fact wide label="예정가격" value={won(plnprc)} note={`기초금액의 ${pct(pre)}`} />}
      </div>
      <p className="mb-2 mt-4 text-xs font-semibold text-ink-500">개찰 순위 1~5위{bidders > rows.length && rows.length > 0 ? ` (참가 ${bidders.toLocaleString()}곳 중 ${rows.length}곳)` : ""}</p>
      <RankList rows={rows} winner={prior.winner} plnprc={plnprc} />
      {rows.some((r) => !r[0]) && <p className="mt-1.5 text-xs text-ink-300">순위가 - 인 업체는 개찰 결과에 순위가 매겨지지 않은 업체입니다(협상 계약의 평가 미달 등). 비고는 개찰 결과 원문 그대로입니다.</p>}
    </Box>
  );
}

function HistoryCard({ history, fc }: { history: PastAward[]; fc: Forecast }) {
  // 최근 3건만 먼저, 나머지는 더 보기 (사용자 요청 2026-12-09, 네 출처 공통)
  const more = useShowMore([...history].sort((a, b) => b.date.localeCompare(a.date)));
  if (history.length < 2) {
    return (
      <Box title="과거 같은 사업 낙찰 추이" sub="같은 수요기관이 해마다 낸 같은 사업">
        <p className="text-sm text-ink-500">{history.length ? "같은 사업 낙찰이 1건뿐이라 추이 대신 직전 낙찰과 비슷한 공고 통계를 씁니다." : "같은 수요기관의 같은 사업 낙찰을 찾지 못해 비슷한 공고 통계를 씁니다."}</p>
      </Box>
    );
  }
  const rows = [...history].sort((a, b) => a.date.localeCompare(b.date));
  const hasFloor = rows.some((r) => r.lwlt > 0);
  return (
    <Box title="과거 같은 사업 낙찰 추이" sub={`같은 수요기관의 같은 사업 ${history.length}건 (${short(rows[0].date)} ~ ${short(rows[rows.length - 1].date)})`}>
      <div className="flex flex-wrap gap-2 text-xs">
        {fc.trend && <span className="chip">{fc.trend.text} ({pct(fc.trend.first, 2)} → {pct(fc.trend.last, 2)})</span>}
        {fc.incumbent && <span className="chip">{fc.incumbent.name} {fc.incumbent.total}건 중 {fc.incumbent.count}건 낙찰</span>}
      </div>
      {rows.filter((r) => r.rate > 0).length >= 2 && (
        <LineChart
          ariaLabel="같은 사업 낙찰률 추이" height={170} pad={0.4}
          xs={rows.map((r) => short(r.date))}
          fmt={(v) => `${v.toFixed(1)}%`}
          series={[
            { name: "낙찰률", color: CHART.line, values: rows.map((r) => (r.rate > 0 ? r.rate : null)) },
            ...(hasFloor ? [{ name: "그 공고 낙찰하한율", color: CHART.ref, dash: true, values: rows.map((r) => (r.lwlt > 0 ? r.lwlt : null)) }] : []),
          ]}
          tips={rows.map((r) => [`${r.date} · ${r.winner || "업체명 없음"}`, r.amount > 100 ? `낙찰금액 ${wonRate(r.amount, r.rate, "낙찰률")}` : r.rate ? `낙찰률 ${pct(r.rate)}` : "낙찰률 없음", ...(r.lwlt ? [`하한율 ${pct(r.lwlt)}`] : []), `${r.bidders.toLocaleString()}곳 참가`])}
        />
      )}
      <ul className="mt-3 space-y-2.5">
        {more.visible.map((r) => (
          <li key={r.no} className="min-w-0 text-sm">
            <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2">
              <span className="min-w-0 max-w-full"><span className="mr-1.5 text-xs text-ink-300 tabular-nums">{short(r.date)}</span>{r.winner}</span>
              <span className="ml-auto shrink-0 text-right text-xs tabular-nums text-ink-500">{r.amount > 100 ? <AmountRate amount={r.amount} rate={r.rate} className="text-sm text-ink" /> : <b className="text-ink">{r.rate ? pct(r.rate) : "-"}</b>} · {r.bidders}곳</span>
            </div>
          </li>
        ))}
      </ul>
      {more.button}
      <p className="mt-3 text-xs text-ink-300">점에 마우스를 올리거나 누르면 그 해 낙찰업체·금액이 나옵니다.</p>
    </Box>
  );
}

function SimilarCard({ similar, bidRate, floor, isNego, related, base }: { similar?: AwardAnalysis["similar"]; bidRate: number; floor?: number; isNego: boolean; related?: boolean; base?: number }) {
  if (!similar) {
    return (
      <Box title="비슷한 공고 낙찰 결과" sub="최근 3년, 같은 업무·계약방법·금액대·분류">
        <p className="text-sm text-ink-500">조건이 같은 낙찰이 10건 미만이라 통계를 내지 않았습니다.</p>
      </Box>
    );
  }
  const s: SimilarStat = similar.stat;
  return (
    <Box title="비슷한 공고 낙찰 결과" sub={`최근 3년 ${s.n.toLocaleString()}건 · ${similar.label}`}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Fact wide={!!base} label={base ? "낙찰률 중앙값 기준 금액" : "낙찰률 중앙값"} value={s.rate ? (base ? won(atBaseN(base, s.rate.q[2])) : pct(s.rate.q[2])) : "-"} note={s.rate ? [base ? `낙찰률 중앙값 ${pct(s.rate.q[2])} · 이 공고 기초금액 기준` : "", `가운데 절반 ${base ? `${won(atBaseN(base, s.rate.q[1]))} ~ ${won(atBaseN(base, s.rate.q[3]))} (` : ""}${pct(s.rate.q[1], 2)} ~ ${pct(s.rate.q[3], 2)}${base ? ")" : ""}`].filter(Boolean).join(" · ") : undefined} />
        <Fact label="참가업체 수" value={`${Math.round(s.bidders.q[1]).toLocaleString()}곳`} note={`보통 ${Math.round(s.bidders.q[0])} ~ ${Math.round(s.bidders.q[2])}곳`} />
        <Fact label="하한율 대비" value={s.gap ? `+${s.gap.q[1].toFixed(3)}%p` : "-"} note={s.gap ? "낙찰자가 하한율보다 높게 쓴 폭" : "하한율 자료 없음"} />
        <Fact label="낙찰자가 개찰 1위" value={s.ranks?.winnerFirst ? `${Math.round(s.ranks.winnerFirst * 100)}%` : "-"} note={s.ranks ? `순위 자료 ${s.ranks.n.toLocaleString()}건` : "순위 받는 중"} />
      </div>
      {s.rate && <RateDist q={s.rate.q} bidRate={bidRate} floor={floor} isNego={isNego} base={base} />}
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        {s.ranks && s.ranks.mean.some((v) => v > 0) && (
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold text-ink-500">개찰 순위별 평균 투찰률</p>
            <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
              {s.ranks.mean.map((v, i) => v > 0 && (
                <li key={i} className="flex justify-between px-3 py-1.5"><span className="text-ink-500">{i + 1}위</span><span className="min-w-0 text-right"><AmountRate amount={atBaseN(base, v)} rate={v} /></span></li>
              ))}
            </ol>
          </div>
        )}
        {!related && s.winners.length > 0 && (
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold text-ink-500">낙찰받은 업체 순위</p>
            <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
              {s.winners.map(([name, c]) => (
                <li key={name} className="flex min-w-0 justify-between gap-3 px-3 py-1.5"><span className="min-w-0">{name}</span><span className="shrink-0 tabular-nums text-ink-500">{c}건</span></li>
              ))}
            </ol>
          </div>
        )}
        {!related && s.ranked && s.ranked.length > 0 && (
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold text-ink-500">개찰 1~5위에 자주 든 업체</p>
            <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
              {s.ranked.map(([name, c]) => (
                <li key={name} className="flex min-w-0 justify-between gap-3 px-3 py-1.5"><span className="min-w-0">{name}</span><span className="shrink-0 tabular-nums text-ink-500">{c}회</span></li>
              ))}
            </ol>
          </div>
        )}
      </div>
      {!related && s.ex && s.ex.length > 0 && <ExList ex={s.ex} />}
    </Box>
  );
}

function ExList({ ex, title = "최근 낙찰 예" }: { ex: NonNullable<SimilarStat["ex"]>; title?: string }) {
  const more = useShowMore(ex);
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-semibold text-ink-500">{title}</p>
      <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
        {more.visible.map(([no, title, agency, date, amount, rate, bidders, winner, wr, top]) => (
          <li key={no} className="min-w-0 px-3 py-2">
            <p className="font-semibold leading-snug">{title}</p>
            <p className="mt-0.5 text-xs text-ink-500">{[date, agency, amount > 100 ? `낙찰금액 ${wonRate(amount, rate, "낙찰률")}` : rate ? `낙찰률 ${pct(rate)}` : "", `${bidders}곳`, `${winner}${wr ? ` (개찰 ${wr}위)` : ""}`].filter(Boolean).join(" · ")}</p>
            {top && top.length > 0 && <p className="mt-0.5 text-xs text-ink-300">1~{top.length}위: {top.map(([n, r, a], i) => `${i + 1}위 ${n} ${a ? `${won(a)}${r ? ` (투찰률 ${pct(r)})` : ""}` : r ? `투찰률 ${pct(r)}` : ""}`).join(" · ")}</p>}
          </li>
        ))}
      </ul>
      {more.button}
    </div>
  );
}

function NameCounts({ title, rows, unit }: { title: string; rows: [string, number][]; unit: string }) {
  if (!rows.length) return null;
  return (
    <div className="min-w-0">
      <p className="mb-2 text-xs font-semibold text-ink-500">{title}</p>
      <ol className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-sm">
        {rows.slice(0, 6).map(([name, c]) => (
          <li key={name} className="flex min-w-0 justify-between gap-3 px-3 py-1.5"><span className="min-w-0">{name}</span><span className="shrink-0 tabular-nums text-ink-500">{c}{unit}</span></li>
        ))}
      </ol>
    </div>
  );
}

/** 공고명 핵심어가 같은 다른 낙찰 (기관 무관, 최근 3년) */
function RelatedCard({ related: r, base }: { related: Related; base?: number }) {
  return (
    <Box title="공고명이 비슷한 낙찰 결과" sub={`최근 3년, 다른 기관 포함 ${r.n.toLocaleString()}건 · 핵심어 ${r.terms.join(", ")}`}>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Fact wide={!!base} label={base ? "낙찰률 중앙값 기준 금액" : "낙찰률 중앙값"} value={r.rate ? (base ? won(atBaseN(base, r.rate.q[1])) : pct(r.rate.q[1])) : "-"} note={r.rate ? [base ? `낙찰률 중앙값 ${pct(r.rate.q[1])} · 이 공고 기초금액 기준` : "", `가운데 절반 ${base ? `${won(atBaseN(base, r.rate.q[0]))} ~ ${won(atBaseN(base, r.rate.q[2]))} (` : ""}${pct(r.rate.q[0], 2)} ~ ${pct(r.rate.q[2], 2)}${base ? ")" : ""}`].filter(Boolean).join(" · ") : "낙찰률 자료 부족"} />
        <Fact label="참가업체 수" value={r.bidders ? `${Math.round(r.bidders.q[1])}곳` : "-"} note={r.bidders ? `보통 ${Math.round(r.bidders.q[0])} ~ ${Math.round(r.bidders.q[2])}곳` : undefined} />
      </div>
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        <NameCounts title="낙찰받은 업체 순위" rows={r.winners} unit="건" />
        <NameCounts title="개찰 1~5위에 자주 든 업체" rows={r.ranked} unit="회" />
      </div>
      <ExList ex={r.ex} title="공고명이 가장 비슷한 낙찰" />
    </Box>
  );
}

/** 같은 기관 과거 낙찰을 최근 낙찰 예와 같은 꼴로 */
const ownEx = (h: PastAward[]): NonNullable<SimilarStat["ex"]> => h.map((x) => [x.no, x.title, "같은 수요기관", x.date, x.amount, x.rate, x.bidders, x.winner, x.wr, x.top]);

/** 묶음 공고의 업무 하나: 같은 기관이 그 업무만 따로 뽑았던 낙찰과 다른 기관의 같은 업무 낙찰 */
function PartCard({ part: p, base }: { part: PartGroup; base?: number }) {
  const r = p.related;
  const n = p.own.length + (r?.rows?.length ?? 0);
  return (
    <Box title={`${p.name} 낙찰 결과`} sub={n ? [p.own.length ? `같은 수요기관 ${p.own.length}건` : "", r ? `최근 3년 다른 기관 포함 ${r.rows?.length ?? r.n}건` : ""].filter(Boolean).join(" · ") : undefined}>
      {!n ? (
        <p className="text-sm text-ink-500">이 업무만 따로 본 과거 낙찰을 찾지 못했습니다.</p>
      ) : (
        <>
          {r && (r.rate || r.bidders) && (
            <div className="grid grid-cols-2 gap-2">
              <Fact wide={!!base} label={base ? "낙찰률 중앙값 기준 금액" : "낙찰률 중앙값"} value={r.rate ? (base ? won(atBaseN(base, r.rate.q[1])) : pct(r.rate.q[1])) : "-"} note={r.rate ? [base ? `낙찰률 중앙값 ${pct(r.rate.q[1])} · 이 공고 기초금액 기준` : "", `가운데 절반 ${base ? `${won(atBaseN(base, r.rate.q[0]))} ~ ${won(atBaseN(base, r.rate.q[2]))} (` : ""}${pct(r.rate.q[0], 2)} ~ ${pct(r.rate.q[2], 2)}${base ? ")" : ""}`].filter(Boolean).join(" · ") : "낙찰률 자료 부족"} />
              <Fact label="참가업체 수" value={r.bidders ? `${Math.round(r.bidders.q[1])}곳` : "-"} note={r.bidders ? `보통 ${Math.round(r.bidders.q[0])} ~ ${Math.round(r.bidders.q[2])}곳` : undefined} />
            </div>
          )}
          {r && (
            <div className="mt-4 grid min-w-0 grid-cols-1 gap-4">
              <NameCounts title="낙찰받은 업체 순위" rows={r.winners} unit="건" />
              <NameCounts title="개찰 1~5위에 자주 든 업체" rows={r.ranked} unit="회" />
            </div>
          )}
          {p.own.length > 0 && <ExList ex={ownEx(p.own)} title="같은 수요기관이 이 업무만 따로 뽑은 낙찰" />}
          {r && r.ex.length > 0 && <ExList ex={r.ex} title="다른 기관의 같은 업무 낙찰" />}
        </>
      )}
    </Box>
  );
}

/** 낙찰률 분포 막대: 10~90% 구간, 가운데 절반, 중앙값과 지금 투찰률 */
function RateDist({ q, bidRate, floor, isNego, base }: { q: [number, number, number, number, number]; bidRate: number; floor?: number; isNego: boolean; base?: number }) {
  const lo = Math.min(q[0], floor ?? q[0], bidRate) - 0.3;
  const hi = Math.max(q[4], bidRate) + 0.3;
  const x = (v: number) => Math.max(0, Math.min(100, ((v - lo) / Math.max(0.1, hi - lo)) * 100));
  return (
    <div className="mt-4">
      <p className="text-xs font-semibold text-ink-500">낙찰률 분포</p>
      <div className="relative mt-6 h-3 rounded-full bg-ink-100">
        <span className="absolute inset-y-0 rounded-full bg-ink-300/50" style={{ left: `${x(q[0])}%`, width: `${x(q[4]) - x(q[0])}%` }} />
        <span className="absolute inset-y-0 rounded-full bg-mint/60" style={{ left: `${x(q[1])}%`, width: `${x(q[3]) - x(q[1])}%` }} />
        <span className="absolute -top-1 h-5 w-0.5 bg-ink" style={{ left: `${x(q[2])}%` }} />
        {floor ? <span className="absolute -top-1 h-5 w-0.5 bg-coral" style={{ left: `${x(floor)}%` }} /> : null}
        <span className="absolute -top-6 -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 text-[11px] font-semibold text-white" style={{ left: `${x(bidRate)}%` }}>내 투찰 {bidRate}%</span>
        <span className="absolute top-[-3px] h-[18px] w-[18px] -translate-x-1/2 rounded-full border-2 border-white bg-ink" style={{ left: `${x(bidRate)}%` }} />
      </div>
      <div className="mt-2 flex justify-between text-xs tabular-nums text-ink-500">
        <span>{pct(q[0], 2)}</span>
        <span>중앙값 {pct(q[2], 2)}</span>
        <span>{pct(q[4], 2)}</span>
      </div>
      {atBaseN(base, q[2]) > 0 && (
        <div className="mt-2 grid min-w-0 grid-cols-1 gap-1 rounded-xl bg-paper px-3 py-2 text-sm tabular-nums sm:grid-cols-3">
          <p className="min-w-0"><span className="block text-xs text-ink-500">중앙값 금액</span><b className="[overflow-wrap:anywhere]">{won(atBaseN(base, q[2]))}</b></p>
          <p className="min-w-0"><span className="block text-xs text-ink-500">내 투찰금액</span><b className="[overflow-wrap:anywhere]">{won(atBaseN(base, bidRate))}</b></p>
          <p className="min-w-0"><span className="block text-xs text-ink-500">10~90% 구간 금액</span><span className="[overflow-wrap:anywhere]">{won(atBaseN(base, q[0]))} ~ {won(atBaseN(base, q[4]))}</span></p>
          <p className="text-xs text-ink-300 sm:col-span-3">금액 = 이 공고 기초금액 × 비율 (예정가격은 개찰 때 정해지므로 기초금액 기준)</p>
        </div>
      )}
      <p className="mt-1 text-xs text-ink-300">
        회색은 낙찰률 10~90% 구간, 초록은 가운데 절반, 검은 선은 중앙값{floor ? ", 빨간 선은 이 공고의 낙찰하한율" : ""}입니다.
        {isNego ? " 협상계약은 기술점수가 순위를 정해 낙찰률이 넓게 퍼집니다." : ""}
      </p>
    </div>
  );
}

/**
 * 규격가격동시입찰: 투찰 금액별 낙찰 가능성. 참가가 보통 2곳이라 낙찰금액 하나를 맞히기 어려워, 과거 낙찰률 분포를 그대로 센 표를 보여 준다.
 * 가능성 = 과거 같은 방식 공고에서 낙찰자가 그 비율보다 높게 쓴 공고의 비율 (그 금액이면 낙찰자보다 낮았다)
 */
function BidChanceTable({ band, priceBase, fromPre }: { band: NonNullable<AwardAnalysis["rateBand"]>; priceBase: number; fromPre: boolean }) {
  const rows = [
    { rate: band.q[3], chance: 25 },
    { rate: band.q[2], chance: 50 },
    { rate: band.q[1], chance: 75 },
    { rate: band.q[0], chance: 90 },
  ].filter((r, i, v) => r.rate > 0 && (i === 0 || r.rate < v[i - 1].rate));
  if (rows.length < 2) return null;
  return (
    <div className="mt-4 border-t border-ink-100 pt-4">
      <h4 className="text-sm font-bold text-ink">투찰 금액별 낙찰 가능성</h4>
      <p className="mt-1 text-xs leading-relaxed text-ink-500">
        {band.scope === "agency" ? "이 기관의" : "같은 업무의"} 규격가격동시입찰 최근 {band.n.toLocaleString()}건에서, 낙찰자가 아래 금액보다 높게 쓴 공고의 비율입니다. 규격 평가를 통과했을 때 기준입니다.
      </p>
      <ul className="mt-3 divide-y divide-ink-100 text-sm">
        {rows.map((r) => (
          <li key={r.chance} className="flex items-baseline justify-between gap-3 py-2">
            <span className="min-w-0">
              {priceBase > 0 ? <b className="tabular-nums [overflow-wrap:anywhere]">{won(Math.floor((priceBase * r.rate) / 100))}</b> : <b className="tabular-nums">{pct(r.rate)}</b>} 이하
              {priceBase > 0 && <span className="block text-xs text-ink-400">{fromPre ? "예상 예정가격" : "기초금액"}의 {pct(r.rate)}</span>}
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-ink-700">10건 중 약 <b className="text-mint-700">{r.chance === 25 ? "2~3" : r.chance === 75 ? "7~8" : r.chance / 10}건</b></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
