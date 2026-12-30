"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { srcOf, type Src } from "@/lib/srcAnalysis";
import { Sentences } from "@/components/Sentences";

function Pick({ leads }: { leads: Record<Src, string> }) {
  return <Sentences>{leads[srcOf(useSearchParams().get("src"))]}</Sentences>;
}

/**
 * 입찰 분석 머리말 설명. 고른 자료 출처(?src=)에 맞는 문장을 보여 준다
 * (네 출처 공통 적용 규칙: 공동주택·국방전자조달·누리장터를 골랐는데 나라장터 설명이 나오지 않게).
 */
export function SrcLead({ leads }: { leads: Record<Src, string> }) {
  return (
    <Suspense fallback={<Sentences>{leads.g2b}</Sentences>}>
      <Pick leads={leads} />
    </Suspense>
  );
}
