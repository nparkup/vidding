import type { Metadata } from "next";
import { AnalysisHistory, PageTitle } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 입찰분석 이용내역" };

export default function Page() {
  return (
    <>
      <PageTitle title="입찰분석 이용내역" lead="입찰 분석에서 조회한 기관·공고·낙찰 업체를 최근 순으로 모았습니다." />
      <AnalysisHistory />
    </>
  );
}
