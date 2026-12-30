import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { TermsBody, termsDate } from "@/components/legal/TermsBody";

export const metadata: Metadata = { title: "이용약관" };

export default function TermsPage() {
  return (
    <>
      <PageHero title="이용약관" lead={<>비드매트릭스(이하 &lsquo;서비스&rsquo;)를 이용하실 때 서비스와 회원이 함께 지킬 내용입니다.<SentenceBreak />환불·취소 정책과 데이터 이용 정책도 이 약관에 담았습니다.<SentenceBreak />시행일 {termsDate()}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <TermsBody />
      </div>
    </>
  );
}
