import type { ReactNode } from "react";
import { MyPageNav } from "@/components/account/MyPage";

/** 마이페이지: 회원정보 · 사업자정보설정 · 우리 회사 진단 · 이용권 구매내역 · 이용권 이용내역 · 입찰점수예측 이용내역 · 내 공고 보관함 */
export default function MyPageLayout({ children }: { children: ReactNode }) {
  return (
    <div className="container-x max-w-5xl py-10 sm:py-14">
      {/* 넓은 화면: 왼쪽 칸에 '마이페이지' 제목과 메뉴, 오른쪽 칸은 맨 위부터 하위 메뉴 제목(같은 높이) */}
      <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold sm:text-3xl">마이페이지</h1>
          <div className="mt-6"><MyPageNav /></div>
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
