import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { SyncPill } from "@/components/SyncPill";
import { getSyncInfo } from "@/lib/store";
import { BidCalendar } from "@/components/BidCalendar";

export const metadata: Metadata = {
  title: "입찰 달력",
  description: "나라장터·공동주택(K-apt)·누리장터·국방전자조달 공고의 입찰 마감·개찰·현장설명 일정을 달력으로 보고, 즐겨찾기 공고 일정만 골라 봅니다.",
};

export const revalidate = 600;

export default function CalendarPage() {
  const sync = getSyncInfo();
  return (
    <>
      <PageHero
        title={<>마감·개찰·현장설명 일정을<br className="lg:hidden" /> 달력으로 확인하세요.</>}
        lead="나라장터·공동주택·누리장터·국방전자조달 공고의 일정을 날짜별 건수로 모았습니다. 날짜를 누르면 그날 일정이 시간 순으로 나오고, 즐겨찾기한 공고 일정만 골라 볼 수도 있습니다."
      >
        <SyncPill ok={sync.source === "g2b"} at={sync.syncedAt} className="mt-6" />
      </PageHero>
      <BidCalendar />
    </>
  );
}
