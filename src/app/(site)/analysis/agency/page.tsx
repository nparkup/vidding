import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { AnalysisTabs } from "@/components/analysis/AnalysisTabs";
import { SrcLead } from "@/components/analysis/SrcLead";
import { SourceSwitch } from "@/components/analysis/SourcePicker";
import { AgencyExplorer } from "@/components/analysis/AgencyExplorer";

export const metadata: Metadata = {
  title: "발주처 분석",
  description: "수요기관별 10년치 나라장터 낙찰로 발주 규모, 계약방법별 낙찰률·참가업체 수, 낙찰받은 업체 순위, 사정율 분포를 봅니다.",
};

export default function AgencyPage() {
  return (
    <>
      <PageHero
        title={<>이 기관의 발주 방식과<br className="lg:hidden" /> 낙찰 업체를 확인하세요.</>}
        lead={<SrcLead leads={{
          g2b: "지금 공고를 낸 수요기관마다 나라장터 10년치 낙찰을 모아 연도별 발주 규모, 계약방법별 낙찰률과 참가업체 수, 낙찰받은 업체 순위, 사정율 분포를 정리했습니다.",
          apt: "공동주택 단지마다 모아 둔 낙찰로 연도별 발주 규모, 낙찰방법별 낙찰금액과 참가업체 수, 낙찰받은 업체 순위를 정리했습니다.",
          d2b: "발주기관마다 국방전자조달 낙찰을 모아 연도별 발주 규모, 계약방법별 투찰률과 참가업체 수, 낙찰받은 업체 순위를 정리했습니다.",
          nuri: "발주기관마다 누리장터 낙찰을 모아 연도별 발주 규모, 계약방법별 투찰률과 참가업체 수, 낙찰받은 업체 순위를 정리했습니다.",
        }} />}
      />
      <AnalysisTabs active="agency" />
      <SourceSwitch mode="agency">
        <Suspense fallback={<div className="container-x py-10 text-sm text-ink-400">불러오는 중…</div>}>
          <AgencyExplorer />
        </Suspense>
      </SourceSwitch>
    </>
  );
}
