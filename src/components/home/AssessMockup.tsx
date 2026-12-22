"use client";

import { useMemo } from "react";
import { Brand } from "@/components/BrandText";
import { TrendChart, fakeAssess } from "@/components/BidPriceAnalysis";
import { AtlasExample, InsightExample } from "@/components/SampleExamples";
import { assessStats } from "@/lib/awards/assess";

/** 사정율 흐름 예시 표본용 가상 공고 (실제 공고 아님, 같은 모양이 늘 나오도록 고정) */
const SAMPLE = { id: "R26BK00000001", postedAt: "2026-12-01" };

/**
 * 히어로 아래 큰 제품 화면 미리보기: 왼쪽 발주처 분석(사정율 분포 + 사정율 흐름), 오른쪽 한눈에 보기.
 * 흐림 없이 모두 보이고, 예상 예정가격은 남색 바탕·노란 금액(사용자 지정). 모두 예시 값이다.
 */
export function AssessMockup() {
  const assess = useMemo(() => fakeAssess(SAMPLE), []);
  const st = useMemo(() => assessStats(assess, undefined, SAMPLE.postedAt, 1), [assess]);
  return (
    <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white text-left shadow-lift sm:rounded-3xl">
      {/* 브라우저 바 */}
      <div className="flex items-center gap-2 border-b border-ink-100 bg-paper px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-[#FF5F57]" />
        <span className="h-3 w-3 rounded-full bg-[#FEBC2E]" />
        <span className="h-3 w-3 rounded-full bg-[#28C840]" />
        <span className="mx-auto hidden w-1/2 truncate rounded-lg bg-white px-3 py-1 text-center text-xs text-ink-400 ring-1 ring-ink-100 sm:block">
          <Brand tail="매트릭스" /> · 발주처 분석 · 입찰 예측
        </span>
      </div>

      {/* 왼쪽 발주처 분석(사정율 분포 옆에 사정율 흐름), 오른쪽 한눈에 보기. 좁은 화면은 위아래로 */}
      <div className="grid gap-3 bg-paper p-3 sm:gap-4 sm:p-5 lg:grid-cols-2">
        <AtlasExample
          bare
          trend={st && (
            <>
              <p className="text-xs font-semibold text-ink-500">사정율 흐름 <span className="font-normal text-ink-400">낙찰일 순</span></p>
              <TrendChart st={st} samples={assess.samples} />
            </>
          )}
        />
        <InsightExample bare navyPrice />
      </div>
    </div>
  );
}
