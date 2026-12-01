import type { Metadata } from "next";
import { PageTitle } from "@/components/account/MyPage";
import { BusinessSettings } from "@/components/account/BusinessSettings";

export const metadata: Metadata = { title: "마이페이지 · 사업자정보설정" };

export default function Page() {
  return (
    <>
      <PageTitle title="사업자정보설정" lead="회원가입 때 등록한 사업자정보로 기업을 조회하고, 입찰점수 예측에 쓰는 값을 고쳐 저장합니다." />
      <BusinessSettings />
    </>
  );
}
