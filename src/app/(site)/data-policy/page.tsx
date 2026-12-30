import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/PageHero";
import { TermsBody, termsDate } from "@/components/legal/TermsBody";

export const metadata: Metadata = { title: "데이터 이용 정책" };

/**
 * 데이터 이용 정책 (무단 수집 금지 근거 주소, public/robots.txt 와 같은 내용). 이용약관 제11조·제14조를 그대로 보여 준다(사용자 요청 2026-12-30: 약관에 합침).
 * 문구는 src/components/legal/TermsBody.tsx 에서만 고친다.
 */
export default function DataPolicyPage() {
  return (
    <>
      <PageHero title="데이터 이용 정책" lead={<>분석 정보를 이용할 때 지켜야 할 사항입니다.<SentenceBreak /><Link href="/terms" className="underline">이용약관</Link> 제11조와 제14조의 내용입니다.<SentenceBreak />시행일 {termsDate()}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <TermsBody only={[11, 14]} />
      </div>
    </>
  );
}
