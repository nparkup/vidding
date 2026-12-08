import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { MyBox } from "@/components/MyBox";

export const metadata: Metadata = {
  title: "내 공고 보관함",
  description: "관심 공고를 담아 마감·개찰 일정을 달력으로 보고, 라벨·메모와 함께 한곳에서 관리합니다.",
};

export default function MyBoxPage() {
  return (
    <>
      <PageHero title={<>담아 둔 공고,<br />마감 순으로 챙기세요.</>} lead="공고 카드나 상세에서 즐겨찾기한 공고를 마감·개찰 일정과 함께 모았습니다. 라벨과 메모로 나눠 관리하세요." />
      <MyBox />
    </>
  );
}
