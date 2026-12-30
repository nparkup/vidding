import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { AnalysisTabs } from "@/components/analysis/AnalysisTabs";
import { SrcLead } from "@/components/analysis/SrcLead";
import { SourceSwitch } from "@/components/analysis/SourcePicker";
import { RivalExplorer } from "@/components/analysis/RivalExplorer";

export const metadata: Metadata = {
  title: "경쟁사 투찰 성향",
  description: "경쟁사 사업자번호나 기업명으로 10년치 나라장터 낙찰을 모아 사정율, 낙찰하한율 위 폭, 주요 발주처, 함께 상위에 든 업체를 봅니다.",
};

export default function RivalPage() {
  return (
    <>
      <PageHero
        title={<>경쟁사의 투찰 성향과<br className="lg:hidden" /> 낙찰 실적을 확인하세요.</>}
        lead={<SrcLead leads={{
          g2b: "경쟁사 사업자번호나 기업명을 넣으면 그 업체가 나라장터에서 낙찰받은 공고로 자주 쓰는 사정율, 낙찰하한율 위 폭, 주요 발주처, 함께 상위에 든 업체를 정리합니다.",
          apt: "경쟁사 기업명을 넣으면 그 업체가 공동주택에서 낙찰받은 공고로 낙찰 실적, 주요 단지, 함께 응찰한 업체를 정리합니다.",
          d2b: "경쟁사 기업명을 넣으면 그 업체가 국방전자조달에서 낙찰받은 공고로 투찰률, 주요 발주처, 함께 상위에 든 업체를 정리합니다.",
          nuri: "경쟁사 기업명을 넣으면 그 업체가 누리장터에서 낙찰받은 공고로 투찰률, 주요 발주처, 함께 상위에 든 업체를 정리합니다.",
        }} />}
      />
      <AnalysisTabs active="rival" />
      <SourceSwitch mode="rival">
        <RivalExplorer />
      </SourceSwitch>
    </>
  );
}
