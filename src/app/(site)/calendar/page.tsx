import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { BidCalendar } from "@/components/BidCalendar";

export const metadata: Metadata = {
  title: "입찰 달력",
  description: "나라장터·공동주택(K-apt)·누리장터 공고의 입찰 마감·개찰·현장설명 일정을 달력으로 보고, 즐겨찾기 공고 일정을 캘린더 파일(.ics)로 받습니다.",
};

export default function CalendarPage() {
  return (
    <>
      <PageHero
        title={<>마감·개찰·현장설명 일정을<br />달력으로 확인하세요.</>}
        lead="나라장터·공동주택·누리장터 공고의 일정을 날짜별 건수로 모았습니다. 날짜를 누르면 그날 일정이 시간 순으로 나오고, 즐겨찾기한 공고만 골라 휴대폰 캘린더에 넣을 수 있습니다."
      />
      <BidCalendar />
    </>
  );
}
