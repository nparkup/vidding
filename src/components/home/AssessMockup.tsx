"use client";

import { TrendChart } from "@/components/BidPriceAnalysis";
import { AtlasExample, InsightExample, SAMPLE_ASSESS, SAMPLE_STATS } from "@/components/SampleExamples";

/**
 * 히어로 아래 큰 제품 화면 미리보기: 왼쪽 발주처 분석(사정율 분포 + 사정율 흐름), 오른쪽 한눈에 보기.
 * 흐림 없이 모두 보이고, 추천 투찰금액 상자는 남색 바탕·노란 금액(사용자 지정). 모두 예시 값이다.
 * 사정율 흐름은 분포 막대·숫자와 같은 표본(SAMPLE_ASSESS)을 쓴다.
 */
export function AssessMockup() {
  return (
    <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white text-left shadow-lift sm:rounded-3xl">
      {/* 왼쪽 발주처 분석(사정율 분포 옆에 사정율 흐름), 오른쪽 한눈에 보기. 좁은 화면은 위아래로 */}
      <div className="grid gap-3 bg-paper p-3 sm:gap-4 sm:p-5 lg:grid-cols-2">
        <AtlasExample
          bare
          trend={(
            <>
              <p className="text-xs font-semibold text-ink-500">사정율 흐름 <span className="font-normal text-ink-400">낙찰일 순</span></p>
              <TrendChart st={SAMPLE_STATS} samples={SAMPLE_ASSESS.samples} />
            </>
          )}
        />
        <InsightExample bare navyPrice likely />
      </div>
    </div>
  );
}
