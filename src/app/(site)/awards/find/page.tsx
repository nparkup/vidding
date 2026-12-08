import type { Metadata } from "next";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { AnalysisTabs } from "@/components/analysis/AnalysisTabs";
import { SourceSwitch } from "@/components/analysis/SourcePicker";
import { AwardFinder } from "@/components/analysis/AwardFinder";

export const metadata: Metadata = {
  title: "낙찰 공고 찾기",
  description: "나라장터 지난 공고를 공고번호·공고명·발주기관으로 찾아 낙찰업체, 낙찰금액, 참가 업체 개찰 순위와 투찰금액, 복수예비가격을 확인합니다.",
};

export default function AwardFindPage() {
  return (
    <>
      <PageHero
        title={<>지난 공고의 낙찰 결과를<br />찾아서 확인하세요.</>}
        lead="나라장터 10년치 낙찰·유찰 공고를 공고번호, 공고명, 발주기관으로 찾습니다. 공고를 누르면 낙찰업체와 낙찰금액, 참가 업체 개찰 순위와 투찰금액, 복수예비가격을 볼 수 있습니다."
      />
      <AnalysisTabs active="find" />
      <SourceSwitch mode="find">
        <Suspense fallback={<div className="container-x py-8"><div className="card h-40 animate-pulse" /></div>}>
          <AwardFinder />
        </Suspense>
      </SourceSwitch>
    </>
  );
}
