import type { ReactNode } from "react";
import { MyPageNav } from "@/components/account/MyPage";
import { BuyCallout } from "@/components/checkout/BuyNudge";

/** 마이페이지: 회원정보 · 사업자정보설정 · 우리 회사 진단 · 이용권 구매내역 · 이용권 이용내역 · 입찰점수예측 이용내역 · 즐겨찾기 */
export default function MyPageLayout({ children }: { children: ReactNode }) {
  return (
    <div className="container-x max-w-5xl py-10 sm:py-14">
      <h1 className="text-2xl font-extrabold sm:text-3xl">마이페이지</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:items-start">
        <MyPageNav />
        <div className="min-w-0"><BuyCallout always className="mb-5" />{children}</div>
      </div>
    </div>
  );
}
