import type { Metadata } from "next";
import { PageTitle } from "@/components/account/MyPage";
import { MailSettings } from "@/components/account/MailSettings";

export const metadata: Metadata = { title: "마이페이지 · 맞춤 공고 메일" };

export default function Page() {
  return (
    <>
      <PageTitle title="맞춤 공고 메일" lead="관심 키워드와 관심 업종을 정해 두면 새로 올라온 나라장터·공동주택·누리장터 공고 중 맞는 공고만 영업일 아침 메일로 보내 드립니다." />
      <MailSettings />
    </>
  );
}
