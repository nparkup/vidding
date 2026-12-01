import type { Metadata } from "next";
import { PageTitle, PredictHistory } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 입찰점수예측 이용내역" };

export default function Page() {
  return (
    <>
      <PageTitle title="입찰점수예측 이용내역" lead="입찰점수 예측으로 분석한 공고를 최근 순으로 모았습니다." />
      <PredictHistory />
    </>
  );
}
