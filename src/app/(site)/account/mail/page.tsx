import type { Metadata } from "next";
import { PageTitle } from "@/components/account/MyPage";
import { MailSettings } from "@/components/account/MailSettings";
import { MailFrame } from "@/components/MailFrame";
import { sampleMailHtml } from "@/lib/mailSample";

export const metadata: Metadata = { title: "마이페이지 · 맞춤 공고 메일" };

export default async function Page() {
  const html = await sampleMailHtml(3);
  return (
    <>
      <PageTitle title="맞춤 공고 메일" lead="새로 올라온 나라장터·공동주택·누리장터·국방전자조달 공고를 낙찰받은 공고와 비슷한 공고, 관심 키워드, 관심 업종, 관심 지역으로 나누고, 오늘 올라온 공고와 D-1·D-7 마감 공고를 함께 영업일 아침 메일로 보내 드립니다. 공고마다 직전 낙찰금액과 예상 참가 업체 수를 함께 적습니다." />
      <MailSettings />
      <section className="mt-8">
        <h2 className="text-lg font-bold">메일 미리보기</h2>
        <p className="mt-1 text-sm text-ink-500">예시 조건(관심 키워드 청소·경비, 관심 업종 시설관리·방역·소독, 관심 지역 경기)으로 오늘 진행 중인 실제 공고를 골랐습니다. 받는 메일에는 묶음마다 10건까지 실립니다.</p>
        <div className="mt-4"><MailFrame html={html} height={720} /></div>
      </section>
    </>
  );
}
