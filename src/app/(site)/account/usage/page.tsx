import type { Metadata } from "next";
import { PageTitle, PassUsageHistory } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 이용권 이용내역" };

export default function Page() {
  return (
    <>
      <PageTitle title="이용권 이용내역" lead="이번 달 남은 건수와 지난 달별 입찰점수 예측 사용 건수입니다." />
      <PassUsageHistory />
    </>
  );
}
