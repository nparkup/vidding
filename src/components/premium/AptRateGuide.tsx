"use client";

import type { AptBid, AptPastDeal } from "@/lib/apt";
import { contractMonths, type AptPriceCheck, type AptPriceForecast, type MonthsFrom } from "@/lib/aptPrice";
import { wonFull } from "@/lib/format";
import { Block, Tile, type TileProps } from "./BidRateGuide";

const signed = (r: number) => `${r >= 1 ? "+" : ""}${((r - 1) * 100).toFixed(1)}%`;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const round = (x: number) => Math.round(x / 1000) * 1000;
const digits = (v: string) => Number(v.replace(/[^\d]/g, "")) || 0;
const METHOD: Record<string, string> = {
  최빈: "과거 낙찰이 가장 많이 맞던 변화율",
  가운데값: "과거 낙찰 변화율의 가운데 값",
  반: "가장 많이 맞던 변화율의 절반만 적용",
  "직전 그대로": "직전 금액 그대로 (이 업종은 변화율을 적용하면 오히려 덜 맞았습니다)",
  최저임금: "직전 계약 해에서 이번 계약 해까지의 최저임금 인상률 (인건비가 대부분인 업종이라 가장 잘 맞았습니다)",
};

export interface AptPeriodView {
  prior?: number;
  priorFrom?: MonthsFrom;
  now?: number;
  nowFrom?: MonthsFrom;
}

/**
 * 공동주택 입찰 예측 3-3 '투찰금액 정하기'. 나라장터 입찰 예측과 같은 네 영역 틀 (사용자 요청 2026-12-18).
 * 1 이 공고의 가격 기준(낙찰 방법·직전 계약·계약기간) → 2 직전 계약 대비 변화율과 계약기간 보정(나라장터의 사정율 자리)
 * → 3 낙찰 기준 금액(세 칸 고정) → 4 투찰금액(추천 금액 하나 + 조절바).
 * K-apt 입찰결과에는 예정가격·기초금액·업체별 투찰금액이 없어 사정율 대신 같은 단지 직전 계약 대비 다음 낙찰의 변화율을 쓴다.
 */
export function AptRateGuide({
  bid, f, prior, priorLabel, priorSub, period, priorMonths, setPriorMonths, nowMonths, setNowMonths, manualAmount, setManualAmount,
  amount, onAmount, check, cutoff, checkBasis,
}: {
  bid: AptBid;
  f?: AptPriceForecast;
  prior?: { amount: number };
  priorLabel: string;
  priorSub?: string;
  /** 자료로 안 계약기간 (직전·이번) */
  period: AptPeriodView;
  /** 회원이 고친 계약기간 (빈 값이면 자료 값) */
  priorMonths: string;
  setPriorMonths: (v: string) => void;
  nowMonths: string;
  setNowMonths: (v: string) => void;
  manualAmount: string;
  setManualAmount: (v: string) => void;
  amount: number;
  onAmount: (v: number) => void;
  check?: AptPriceCheck;
  cutoff?: string;
  checkBasis?: string;
}) {
  const pm = digits(priorMonths) || period.prior;
  const nm = digits(nowMonths) || period.now;
  const scaled = prior && f ? prior.amount * f.scale : 0;
  const rec = f ? round(f.mid) : 0;
  const lo = f ? round(f.low) : 0, hi = f ? round(f.high) : 0;
  const st = f?.stat;
  const fromText = (m?: number, from?: MonthsFrom) => (m ? `${m}개월${from ? ` · ${from === "입찰 간격" ? "직전 입찰에서 이번 입찰까지 간격으로 추정" : from === "직전과 같다고 봄" ? "공고에 기간이 없어 직전과 같다고 봄" : `${from}에서 읽음`}` : ""}` : "모름");

  // 3 낙찰 기준 금액 세 칸
  const tiles: TileProps[] = [
    prior && f
      ? { label: `직전 계약 (이번 계약기간으로 맞춤)`, value: wonFull(round(scaled)), rate: f.scale !== 1 ? `${wonFull(prior.amount)} × ${Math.round(f.scale * 1000) / 1000}배 (${pm}개월 → ${nm}개월)` : `${priorLabel} 그대로 (기간 같음)`, note: "같은 단지 직전 계약을 이번 계약기간 기준으로 바꾼 금액입니다." }
      : { label: "직전 계약 (이번 계약기간으로 맞춤)", empty: "자료 없음", note: "같은 단지·같은 업종 직전 계약이 없습니다. 아래 1에 직전 계약금액을 넣으면 계산합니다." },
    f
      ? { label: "예상 낙찰금액", value: wonFull(rec), rate: `직전 계약(기간 맞춤) 대비 ${signed(f.rate)}`, note: st?.method === "최저임금" ? `${f.basis}는 용역비 대부분이 인건비라 최저임금 인상률을 적용합니다.` : `${f.basis} 낙찰 ${f.stat.n.toLocaleString("ko-KR")}건의 변화율로 낸 값입니다.` }
      : { label: "예상 낙찰금액", empty: "계산 전", note: "직전 계약금액이 있어야 계산합니다." },
    f
      ? { label: "과거 낙찰 구간 (10~90%)", value: `${wonFull(lo)} ~ ${wonFull(hi)}`, rate: `${signed(f.band[0])} ~ ${signed(f.band[1])}`, note: "비슷한 계약의 다음 낙찰이 대부분 들어온 범위입니다." }
      : { label: "과거 낙찰 구간 (10~90%)", empty: "자료 없음", note: "직전 계약금액이 있어야 계산합니다." },
  ];

  // 조절바: 구간이 모두 보이게, 1,000원 단위
  const min = f ? round(Math.min(lo, amount || lo) * 0.9) : 0;
  const max = f ? round(Math.max(hi, amount || hi) * 1.1) : 0;
  const x = (v: number) => `${Math.min(100, Math.max(0, ((v - min) / Math.max(1, max - min)) * 100))}%`;
  const status = !f || !amount ? undefined
    : amount < lo ? { tone: "text-coral", text: `과거 낙찰 구간보다 ${wonFull(lo - amount)} 낮습니다. 적격심사라면 가격 외 점수와 과업 수행 가능 여부를 함께 확인하세요.` }
    : amount > hi ? { tone: "text-coral", text: `과거 낙찰 구간보다 ${wonFull(amount - hi)} 높아 낙찰 가능성이 크게 떨어집니다.` }
    : { tone: "text-mint-700", text: `과거 낙찰 구간 안입니다. ${amount === rec ? "예상 낙찰금액과 같습니다" : `예상 낙찰금액보다 ${amount > rec ? `${wonFull(amount - rec)} 높습니다` : `${wonFull(rec - amount)} 낮습니다`}`}.` };

  const flow = (bid.history?.same ?? []).filter((d) => d.amount > 0).slice(0, 5);

  return (
    <div className="mt-4 space-y-6">
      {/* 1 이 공고의 가격 기준 */}
      <Block n={1} title="이 공고의 가격 기준">
        <dl className="grid gap-px overflow-hidden rounded-xl bg-ink-100 sm:grid-cols-3">
          <div className="min-w-0 bg-ink-50 p-3"><dt className="text-xs font-semibold text-ink-500">낙찰 방법</dt><dd className={`mt-0.5 font-bold ${bid.award ? "" : "text-ink-500"}`}>{bid.award ?? "공고에 없음"}</dd></div>
          <div className="min-w-0 bg-ink-50 p-3"><dt className="text-xs font-semibold text-ink-500">{priorLabel}</dt><dd className={`mt-0.5 font-bold tabular-nums ${prior ? "" : "text-ink-500"}`}>{prior ? wonFull(prior.amount) : "자료 없음"}</dd>{priorSub && <p className="text-xs text-ink-500 [overflow-wrap:anywhere]">{priorSub}</p>}</div>
          <div className="min-w-0 bg-ink-50 p-3"><dt className="text-xs font-semibold text-ink-500">계약기간 (직전 → 이번)</dt><dd className="mt-0.5 font-bold tabular-nums">{pm ? `${pm}개월` : "모름"} → {nm ? `${nm}개월` : "모름"}</dd></div>
        </dl>
        <div className="mt-3 grid grid-cols-1 gap-x-3 gap-y-3 sm:grid-cols-3">
          <label className="min-w-0">
            <span className="label">{prior && !digits(manualAmount) ? "다른 직전 계약금액 (선택)" : "직전 계약금액 (원)"}</span>
            <input inputMode="numeric" value={manualAmount ? digits(manualAmount).toLocaleString() : ""} onChange={(e) => setManualAmount(e.target.value)} placeholder="예: 36,000,000" className="input" />
          </label>
          <label className="min-w-0">
            <span className="label">직전 계약기간 (개월)</span>
            <input inputMode="numeric" value={priorMonths} onChange={(e) => setPriorMonths(e.target.value.replace(/[^\d]/g, "").slice(0, 2))} placeholder={period.prior ? `${period.prior}` : "예: 12"} className="input" />
            <span className="mt-1 block text-xs text-ink-500">{fromText(period.prior, period.priorFrom)}</span>
          </label>
          <label className="min-w-0">
            <span className="label">이번 계약기간 (개월)</span>
            <input inputMode="numeric" value={nowMonths} onChange={(e) => setNowMonths(e.target.value.replace(/[^\d]/g, "").slice(0, 2))} placeholder={period.now ? `${period.now}` : "예: 24"} className="input" />
            <span className="mt-1 block text-xs text-ink-500">{fromText(period.now, period.nowFrom)}</span>
          </label>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-500">공고문의 계약기간이 직전과 다르면 금액을 기간 비율로 맞춥니다. 1년 계약이 2년 계약으로 바뀌면 직전 금액의 두 배를 기준으로 계산합니다.</p>
      </Block>

      {/* 2 직전 계약 대비 변화율과 계약기간 보정 (나라장터의 사정율 자리) */}
      <Block n={2} title="직전 계약 대비 변화율과 계약기간 보정">
        <div className="rounded-2xl bg-ink-50 p-4">
          <p className="text-sm text-ink-500">공동주택 입찰결과에는 예정가격·기초금액이 공개되지 않아 사정율을 계산할 수 없습니다. 대신 같은 단지 직전 계약에서 다음 낙찰까지 금액이 얼마나 바뀌었는지(변화율)를 같은 업종 낙찰에서 모아 씁니다.</p>
          {st && f ? (
            <>
              <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat k="계약기간 보정" v={f.scale !== 1 ? `× ${Math.round(f.scale * 1000) / 1000}` : "보정 없음"} sub={pm && nm ? `${pm}개월 → ${nm}개월` : "기간 모름"} />
                <Stat k="적용 변화율" v={signed(f.rate)} sub={st.method === "최저임금" ? `직전 계약 해 → 이번 계약 해 최저임금 인상률${st.mw && st.mw !== 1 ? ` × ${st.mw}` : ""}` : st.method === "직전 그대로" ? "직전 금액 그대로" : st.method === "반" ? "변화율 절반" : st.method ?? "최빈"} />
                <Stat k="변화율 가운데 값" v={signed(st.median)} sub={`${f.basis} ${st.n.toLocaleString("ko-KR")}건`} />
                <Stat k="10~90% 구간" v={`${signed(f.band[0])} ~ ${signed(f.band[1])}`} sub={`기간·범위가 바뀐 짝 ${pct(1 - st.same)} 제외`} />
              </dl>
              <p className="mt-3 rounded-xl bg-white px-3 py-2 text-sm [overflow-wrap:anywhere]">
                예상 낙찰금액 <b className="tabular-nums">{wonFull(rec)}</b>
                <span className="text-xs text-ink-500"> = 직전 계약 {wonFull(prior!.amount)}{f.scale !== 1 ? ` × 계약기간 ${Math.round(f.scale * 1000) / 1000}배` : ""} × (1 {f.rate >= 1 ? "+" : "−"} {Math.abs((f.rate - 1) * 100).toFixed(1)}%) · {METHOD[st.method ?? "최빈"]}</span>
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-ink-500">직전 계약금액이 없어 변화율을 적용할 수 없습니다.</p>
          )}
          {flow.length > 0 && (
            <div className="mt-4">
              <p className="text-sm font-bold">같은 단지 지난 계약 금액 흐름 <span className="text-xs font-normal text-ink-500">기간을 아는 계약은 한 달 금액도 함께</span></p>
              <ul className="mt-2 divide-y divide-ink-100 overflow-hidden rounded-xl bg-white text-sm">
                {flow.map((d) => <FlowRow key={`${d.via}${d.no}`} d={d} />)}
              </ul>
            </div>
          )}
        </div>
      </Block>

      {/* 3 낙찰 기준 금액 */}
      <Block n={3} title="낙찰 기준 금액">
        <dl className="grid gap-3 rounded-2xl bg-ink-50 p-4 sm:grid-cols-3">
          {tiles.map((t) => <Tile key={t.label} {...t} />)}
        </dl>
      </Block>

      {/* 4 투찰금액 */}
      <Block n={4} title="투찰금액">
        <div className="rounded-2xl border border-mint/40 bg-mint-50 p-4">
          <div className="rounded-xl bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-sm font-bold">추천 투찰금액</p>
              <b className="min-w-0 text-right text-2xl font-extrabold tabular-nums [overflow-wrap:anywhere]">{f ? wonFull(rec) : "계산 전"}</b>
            </div>
            <p className="mt-1 text-sm text-ink-700">{f ? `직전 계약${f.scale !== 1 ? "을 이번 계약기간으로 맞춘 금액" : ""}에 ${st?.method === "직전 그대로" ? `${f.basis} 낙찰 결과대로 직전 금액을 그대로` : st?.method === "최저임금" ? `이번 계약 해 최저임금 인상률 ${signed(f.rate)}를` : `${f.basis} 낙찰의 변화율 ${signed(f.rate)}을`} 적용한 예상 낙찰금액입니다.` : "직전 계약금액을 넣으면 추천 금액이 나옵니다."}</p>
            {f && (
              <div className="mt-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="label">내 투찰금액</span>
                  <b className="min-w-0 text-right text-base tabular-nums [overflow-wrap:anywhere]">{wonFull(amount)}</b>
                </div>
                <div className="relative mt-6">
                  <div className="pointer-events-none absolute inset-x-0 top-1/2 h-0">
                    <span className="absolute -top-1.5 h-3 rounded bg-mint/25" style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />
                    {scaled > 0 && (
                      <span className="absolute -top-4 h-8 w-0.5 -translate-x-1/2 bg-ink" style={{ left: x(scaled) }}>
                        <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 whitespace-nowrap text-[10px] font-semibold text-ink">직전{f.scale !== 1 ? "(기간 맞춤)" : ""}</span>
                      </span>
                    )}
                  </div>
                  <input type="range" min={min} max={max} step={1000} value={amount} onChange={(e) => onAmount(Number(e.target.value))} className="relative w-full accent-[#2372D9]" aria-label="내 투찰금액" />
                </div>
                <div className="flex justify-between gap-2 text-[11px] tabular-nums text-ink-300">
                  <span>{wonFull(min)}</span>
                  <span className="text-mint-700">파랑 = 과거 낙찰 구간</span>
                  <span>{wonFull(max)}</span>
                </div>
                {status && <p className={`mt-1 text-sm font-semibold ${status.tone}`}>{status.text}</p>}
              </div>
            )}
          </div>
          <p className="mt-3 text-xs leading-relaxed text-ink-500">조절바를 움직이면 금액이 바로 바뀝니다. 맨 위 초기화를 누르면 추천 금액과 자료의 계약기간으로 돌아갑니다.</p>
        </div>
        {check && check.n > 0 && cutoff && <CheckTable c={check} cutoff={cutoff} cat={checkBasis ?? "전체 분야"} />}
      </Block>
    </div>
  );
}

function Stat({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl bg-white p-3">
      <dt className="text-xs font-semibold text-ink-500">{k}</dt>
      <dd className="mt-0.5 text-base font-extrabold tabular-nums">{v}</dd>
      {sub && <p className="text-xs text-ink-500 [overflow-wrap:anywhere]">{sub}</p>}
    </div>
  );
}

function FlowRow({ d }: { d: AptPastDeal }) {
  const m = contractMonths(d.start, d.end);
  return (
    <li className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
      <span className="min-w-0 text-xs text-ink-500">{d.date} · {d.via}{d.winner ? ` · ${d.winner}` : ""}{m ? ` · ${m}개월` : ""}</span>
      <span className="shrink-0 text-right tabular-nums"><b>{wonFull(d.amount)}</b>{m ? <span className="ml-1.5 text-xs text-ink-500">(한 달 {wonFull(round(d.amount / m))})</span> : null}</span>
    </li>
  );
}

/** 예측 정확도: 지난해까지 자료로 만든 같은 계산을 올해 실제 낙찰에 맞춰 본 결과 */
function CheckTable({ c, cutoff, cat }: { c: AptPriceCheck; cutoff: string; cat: string }) {
  const y = cutoff.slice(0, 4);
  const rows: [string, string, string][] = [
    ...(c.within3 != null && c.naive3 != null ? [["예상 금액과 3% 안", pct(c.within3), pct(c.naive3)] as [string, string, string]] : []),
    ["예상 금액과 5% 안", pct(c.within5), pct(c.naive5)],
    ["예상 금액과 10% 안", pct(c.within10), pct(c.naive10)],
    ["과거 낙찰 구간 안", pct(c.inRange), "-"],
  ];
  return (
    <div className="mt-4 rounded-2xl border border-ink-100 p-4">
      <p className="text-sm font-bold">이 계산의 정확도</p>
      <p className="mt-1 text-xs leading-relaxed text-ink-500">{y}년 이전 자료로 만든 같은 계산을 {y}년 {cat} 낙찰 중 계약 규모(기간·범위)가 직전과 비슷했던 {c.n.toLocaleString("ko-KR")}건에 맞춰 본 결과입니다. 과업 범위가 크게 바뀐 계약(금액이 직전의 0.75배 미만·1.33배 초과)은 이 표에서 빠집니다.</p>
      <div className="mt-3 overflow-hidden rounded-xl border border-ink-100 text-sm">
        <div className="grid grid-cols-[1fr_auto_auto] gap-3 bg-ink-50 px-4 py-2 text-xs font-semibold text-ink-500">
          <span>실제 낙찰금액</span><span className="w-16 text-right">이 계산</span><span className="w-20 text-right">직전 금액 그대로</span>
        </div>
        {rows.map(([k, a, b]) => (
          <div key={k} className="grid grid-cols-[1fr_auto_auto] gap-3 border-t border-ink-100 px-4 py-2 tabular-nums">
            <span className="min-w-0">{k}</span><b className="w-16 text-right">{a}</b><span className="w-20 text-right text-ink-500">{b}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
