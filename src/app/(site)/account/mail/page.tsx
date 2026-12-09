import type { Metadata } from "next";
import { PageTitle } from "@/components/account/MyPage";
import { MailSettings } from "@/components/account/MailSettings";

export const metadata: Metadata = { title: "마이페이지 · 맞춤 공고 메일" };

export default function Page() {
  return (
    <>
      <PageTitle title="맞춤 공고 메일" lead="새로 올라온 나라장터·공동주택·누리장터 공고를 낙찰받은 공고와 비슷한 공고, 관심 키워드, 관심 업종, 관심 지역으로 나누고, 오늘 올라온 공고와 D-1·D-7 마감 공고를 함께 영업일 아침 메일로 보내 드립니다." />
      <MailSettings />
    </>
  );
}
