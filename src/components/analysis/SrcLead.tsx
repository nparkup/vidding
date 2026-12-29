"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { srcOf, type Src } from "@/lib/srcAnalysis";

function Pick({ leads }: { leads: Record<Src, string> }) {
  return <>{leads[srcOf(useSearchParams().get("src"))]}</>;
}

/**
 * 입찰 분석 머리말 설명. 고른 자료 출처(?src=)에 맞는 문장을 보여 준다
 * (네 출처 공통 적용 규칙: 공동주택·국방전자조달·누리장터를 골랐는데 나라장터 설명이 나오지 않게).
 */
export function SrcLead({ leads }: { leads: Record<Src, string> }) {
  return (
    <Suspense fallback={leads.g2b}>
      <Pick leads={leads} />
    </Suspense>
  );
}
