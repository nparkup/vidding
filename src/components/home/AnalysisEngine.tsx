import { Brand } from "@/components/BrandText";
import type { Bid } from "@/lib/types";
import { EngineName } from "@/components/EngineName";
import type { MatchResult } from "@/lib/analysis";
import { AssessMockup } from "@/components/home/AssessMockup";

/** 비드아틀라스(입찰 분석 엔진): 평가 항목과 대표 공고의 평가 결과를 보여준다. 배점·계산식·수집 방법은 경쟁사가 따라 할 수 있어 밝히지 않는다 (사용자 요청 2026-12-09) */

/** 평가 항목 (배점·계산 방법은 밝히지 않는다) */
const ITEMS = [
  { k: "면허 요건", hard: true, d: "귀사 면허로 참가할 수 있는지" },
  { k: "참가 지역", hard: true, d: "공고 지역 조건에 맞는지" },
  { k: "사업 규모", hard: true, d: "귀사가 수행할 수 있는 규모인지" },
  { k: "경쟁 강도", hard: false, d: "얼마나 많은 업체가 몰릴지" },
  { k: "실적·신용", hard: false, d: "귀사 실적이 공고에 맞는지" },
  { k: "준비 기간", hard: false, d: "마감까지 준비할 시간이 충분한지" },
];

const PIPELINE = [
  ["수집", "여러 출처의 입찰공고를 매일 자동으로 모읍니다."],
  ["정리", "공고마다 참가 조건과 일정, 금액을 한눈에 보이게 정리합니다."],
  ["참가 조건 확인", "귀사 조건으로 참가할 수 있는 공고인지 확인합니다."],
  ["항목별 평가", "항목별로 평가해 100점 만점으로 정리합니다."],
  ["정리·투찰 가이드", "참가 가능한 공고를 먼저 추리고, 공고 상세에 투찰 금액 가이드를 함께 보여 드립니다."],
];

export function AnalysisEngine() {
  return (
    <section className="px-2 pt-24 sm:px-3">
      <div className="relative overflow-hidden rounded-[28px] bg-ink-950 py-20 text-white sm:rounded-[36px] sm:py-24">
        <div className="bg-grid mask-fade pointer-events-none absolute inset-0" />
        <div className="pointer-events-none absolute -left-24 top-10 h-72 w-72 rounded-full bg-mint/20 blur-[110px]" />
        <div className="pointer-events-none absolute -right-24 bottom-0 h-72 w-72 rounded-full bg-sky/20 blur-[110px]" />
        <div className="container-x relative">
          <div className="max-w-3xl">
            <p className="text-sm font-bold tracking-wide text-gold">비드아틀라스 엔진으로 입찰 특화 분석</p>
            <h2 className="h-section mt-3"><EngineName id="atlas" dark /> 엔진으로<br />모든 입찰 공고를<br className="sm:hidden" /> 정밀 분석합니다.</h2>
            <p className="mt-5 text-base leading-relaxed text-ink-300 sm:text-lg">
              <Brand tail="아틀라스" dark />는 참가 조건부터 경쟁 상황, 귀사 실적까지 공고를 여러 항목으로 평가해 100점 만점으로 정리합니다.
              평가 결과로 참가 가능한 공고를 먼저 추리고, 항목별 근거를 함께 남깁니다.
            </p>
          </div>

          {/* 제품 화면 예시(발주처 분석·한눈에 보기). 2026-12-29 사용자 요청으로 히어로 아래에서 이 자리로 옮기고 어두운 색으로 맞춤 */}
          <div className="mt-14"><AssessMockup dark /></div>

          {/* 처리 단계 */}
          <ol className="mt-5 grid gap-px overflow-hidden rounded-3xl bg-white/10 sm:grid-cols-2 lg:grid-cols-5">
            {PIPELINE.map(([t, d], i) => (
              <li key={t} className="bg-ink-950 p-5">
                <p className="font-mono text-xs font-bold text-gold">STEP 0{i + 1}</p>
                <p className="mt-2 font-bold">{t}</p>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-300">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

/**
 * 평가 항목 + 대표 공고 평가 과정 카드. 원래 이 섹션(어두운 바탕)에 있던 것을 2026-12-29 사용자 요청으로
 * 히어로 아래 제품 화면 자리와 맞바꿨다. light: 흰 바탕(히어로)용 색, 총 배점 합계 줄은 남색 바탕·노란 숫자.
 */
export function AtlasEvalCards({ bid, ev, total, light = false }: { bid: Bid; ev: MatchResult; total: number; light?: boolean }) {
  const c = (l: string, d: string) => (light ? l : d);
  return (
    <div className="grid gap-3 text-left sm:gap-4 lg:grid-cols-[1fr_1.15fr]">
      {/* 평가 항목 */}
      <div className={`rounded-3xl p-6 sm:p-7 ${c("bg-white shadow-card", "glass")}`}>
        <p className="font-bold">평가 항목</p>
        <ul className={`mt-5 divide-y ${c("divide-ink-100", "divide-white/10")}`}>
          {ITEMS.map((x) => (
            <li key={x.k} className="py-3">
              <span className="flex items-center gap-2 text-sm font-semibold">
                {x.k}
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${x.hard ? c("bg-coral-100 text-coral", "bg-coral/20 text-coral-100") : c("bg-ink-50 text-ink-500", "bg-white/10 text-ink-200")}`}>{x.hard ? "참가 조건" : "평가"}</span>
              </span>
              <p className={`mt-1 text-xs ${c("text-ink-500", "text-ink-300")}`}>{x.d}</p>
            </li>
          ))}
        </ul>
        <p className={`mt-4 text-xs leading-relaxed ${c("text-ink-500", "text-ink-300")}`}>참가 조건이 맞지 않는 공고는 참가 가능 공고에서 제외됩니다.</p>
      </div>

      {/* 대표 공고 평가 과정 */}
      <div className={`flex flex-col overflow-hidden rounded-3xl border ${c("border-ink-100 bg-white shadow-card", "border-white/10 bg-ink-900")}`}>
        <div className={`flex items-center justify-between gap-3 border-b px-5 py-3.5 ${c("border-ink-100", "border-white/10")}`}>
          <p className={`text-xs font-semibold ${c("text-ink-400", "text-ink-300")}`}>평가 과정 · 오늘 공고 {total.toLocaleString()}건 중 1건</p>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${c("bg-gold text-ink", "bg-gold/15 text-gold")}`}>평가 완료</span>
        </div>
        <div className="px-5 pt-5">
          <p className={`text-xs ${c("text-ink-500", "text-ink-300")}`}>{bid.demandAgency} · {bid.contractMethod}</p>
          <p className="mt-1 font-bold">{bid.title}</p>
        </div>
        <ol className={`mt-4 flex-1 divide-y font-mono text-[13px] ${c("divide-ink-100", "divide-white/5")}`}>
          {ev.factors.map((f, i) => (
            <li key={f.label} className="grid grid-cols-[28px_1fr_auto] items-start gap-x-3 px-5 py-2.5">
              <span className="tabular-nums text-ink-400">0{i + 1}</span>
              <span className="min-w-0">
                <span className="block font-sans font-semibold">{f.label}</span>
                {i < 3 && <span className={`block font-sans text-xs ${c("text-ink-500", "text-ink-300")}`}>{f.note}</span>}
              </span>
              <span className={`text-right font-sans text-[11px] font-bold ${f.ok ? c("text-mint-700", "text-gold") : "text-coral"}`}>{i < 3 ? (f.ok ? "통과" : "미달") : f.ok ? "양호" : "주의"}</span>
            </li>
          ))}
        </ol>
        <div className={`flex items-center justify-between gap-4 border-t px-5 py-4 ${c("border-ink-100 bg-ink", "border-white/10 bg-white/[0.03]")}`}>
          <p className={`text-sm font-semibold ${c("text-white", "text-ink-200")}`}>총 배점 합계</p>
          <p className="text-right">
            <span className="text-4xl font-extrabold tabular-nums text-gold">{ev.score}</span>
            <span className={`text-sm ${c("text-ink-300", "text-ink-400")}`}>/100</span>
          </p>
        </div>
      </div>
    </div>
  );
}
