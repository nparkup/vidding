import type { Metadata } from "next";
import { PageTitle, PurchaseHistory } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 이용권 구매내역" };

export default function Page() {
  return (
    <>
      <PageTitle title="이용권 구매내역" lead="구매한 이용권과 결제·환불 내역입니다." />
      <PurchaseHistory />
    </>
  );
}
