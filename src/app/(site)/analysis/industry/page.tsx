import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { AnalysisTabs } from "@/components/analysis/AnalysisTabs";
import { SrcLead } from "@/components/analysis/SrcLead";
import { SourceSwitch } from "@/components/analysis/SourcePicker";
import { IndustryExplorer } from "@/components/analysis/IndustryExplorer";

export const metadata: Metadata = {
  title: "업종별 분석",
  description: "업종마다 나라장터 10년치 낙찰로 발주 규모, 낙찰률·참가업체 수 추이, 계약방법별 낙찰률, 낙찰받은 업체 순위, 주요 발주기관, 사정율 분포를 봅니다.",
};

export default function IndustryPage() {
  return (
    <>
      <PageHero
        title={<>우리 업종의 발주 흐름과<br className="lg:hidden" /> 낙찰 업체를 확인하세요.</>}
        lead={<SrcLead leads={{
          g2b: "공고 검색과 같은 21개 업종으로 나라장터 10년치 낙찰을 나눠 연도별 발주 규모, 낙찰률과 참가업체 수 추이, 계약방법별 낙찰률, 낙찰받은 업체 순위와 주요 발주기관, 사정율 분포를 정리했습니다.",
          apt: "공고 검색과 같은 21개 업종으로 공동주택 낙찰을 나눠 연도별 발주 규모, 참가업체 수 추이, 낙찰방법별 현황, 낙찰받은 업체 순위와 주요 단지를 정리했습니다.",
          d2b: "공고 검색과 같은 21개 업종으로 국방전자조달 낙찰을 나눠 연도별 발주 규모, 투찰률과 참가업체 수 추이, 계약방법별 현황, 낙찰받은 업체 순위와 주요 발주기관을 정리했습니다.",
          nuri: "공고 검색과 같은 21개 업종으로 누리장터 낙찰을 나눠 연도별 발주 규모, 투찰률과 참가업체 수 추이, 계약방법별 현황, 낙찰받은 업체 순위와 주요 발주기관을 정리했습니다.",
        }} />}
      />
      <AnalysisTabs active="industry" />
      <SourceSwitch mode="industry">
        <Suspense fallback={<div className="container-x py-10 text-sm text-ink-400">불러오는 중…</div>}>
          <IndustryExplorer />
        </Suspense>
      </SourceSwitch>
    </>
  );
}
