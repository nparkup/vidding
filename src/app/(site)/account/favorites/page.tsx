import type { Metadata } from "next";
import { PageTitle, Favorites } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 즐겨찾기" };

export default function Page() {
  return (
    <>
      <PageTitle title="즐겨찾기" lead="공고 상세에서 서류함에 담은 공고를 마감 순으로 모았습니다." />
      <Favorites />
    </>
  );
}
