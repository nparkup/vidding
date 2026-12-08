import type { Metadata } from "next";
import { PageTitle } from "@/components/account/MyPage";
import { MyDiagnosis } from "@/components/account/MyDiagnosis";

export const metadata: Metadata = { title: "마이페이지 · 우리 회사 진단" };

export default function Page() {
  return (
    <>
      <PageTitle title="우리 회사 진단" lead="회원 사업자번호로 나라장터 10년치 낙찰을 발주처·지역·금액 구간·계약방법별로 나누고, 낙찰하한율 위 폭과 사정율 습관을 진단합니다." />
      <MyDiagnosis />
    </>
  );
}
