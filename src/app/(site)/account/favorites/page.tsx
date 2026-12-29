import type { Metadata } from "next";
import { PageTitle, Favorites } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 내 공고 보관함" };

export default function Page() {
  return (
    <>
      <PageTitle title="내 공고 보관함" lead="즐겨찾기한 나라장터·공동주택·누리장터·국방전자조달 공고를 마감 순으로 모았습니다. 마감 후 3개월이 지나면 자동으로 지워집니다." />
      <Favorites />
    </>
  );
}
