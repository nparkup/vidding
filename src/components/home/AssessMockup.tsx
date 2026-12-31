"use client";

import { TrendChart } from "@/components/BidPriceAnalysis";
import { AtlasExample, InsightExample, SAMPLE_ASSESS, SAMPLE_STATS } from "@/components/SampleExamples";

/**
 * 히어로 아래 큰 제품 화면 미리보기: 왼쪽 발주처 분석(사정율 분포 + 사정율 흐름), 오른쪽 한눈에 보기.
 * 흐림 없이 모두 보이고, 추천 투찰금액 상자는 남색 바탕·노란 금액(사용자 지정). 모두 예시 값이다.
 * 사정율 흐름은 분포 막대·숫자와 같은 표본(SAMPLE_ASSESS)을 쓴다.
 * dark: 메인 비드아틀라스 어두운 섹션 안(2026-12-29 사용자 요청으로 히어로 아래에서 옮김) 색.
 */
export function AssessMockup({ dark = false }: { dark?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-2xl text-left sm:rounded-3xl ${dark ? "sm:glass" : "border border-ink-100 bg-white shadow-lift"}`}>
      {/* 어두운 섹션 휴대폰: 바깥 유리 틀을 빼고 카드 한 겹만 (사용자 요청 2026-12-31) */}
      {/* 왼쪽 발주처 분석(사정율 분포 옆에 사정율 흐름), 오른쪽 한눈에 보기. 좁은 화면은 위아래로 */}
      <div className={`grid gap-3 sm:gap-4 sm:p-5 lg:grid-cols-2 ${dark ? "" : "bg-paper p-3"}`}>
        <AtlasExample
          bare
          dark={dark}
          trend={(
            <>
              <p className={`text-xs font-semibold ${dark ? "text-ink-300" : "text-ink-500"}`}>사정율 흐름 <span className="font-normal text-ink-400">낙찰일 순</span></p>
              <TrendChart st={SAMPLE_STATS} samples={SAMPLE_ASSESS.samples} dark={dark} />
            </>
          )}
        />
        <InsightExample bare navyPrice likely dark={dark} />
      </div>
    </div>
  );
}
