import type { Metadata } from "next";
import { MyBoxRedirect } from "@/components/account/MyBoxRedirect";

export const metadata: Metadata = {
  title: "내 공고 보관함",
  description: "내 공고 보관함은 마이페이지로 옮겼습니다.",
  robots: { index: false },
};

/** 예전 주소: 내 공고 보관함은 2026-12-30 입찰 분석 메뉴에서 마이페이지(/account/favorites)로 옮김 */
export default function MyBoxPage() {
  return <MyBoxRedirect />;
}
