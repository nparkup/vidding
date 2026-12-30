import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHero } from "@/components/PageHero";
import { TermsBody, termsDate } from "@/components/legal/TermsBody";
import { OPERATOR } from "@/lib/privacy";

export const metadata: Metadata = { title: "환불·취소 정책" };

/**
 * 환불·취소 정책 (결제 대행사·카드사 심사, 소비자 고지용 주소). 내용은 이용약관 제8조·제9조를 그대로 보여 준다(사용자 요청 2026-12-30: 약관에 합침).
 * 문구는 src/components/legal/TermsBody.tsx 에서만 고친다.
 */
export default function RefundPage() {
  return (
    <>
      <PageHero title="환불·취소 정책" lead={<>이용권 매월 정기결제의 결제·해지·환불 기준입니다.<SentenceBreak /><Link href="/terms" className="underline">이용약관</Link> 제8조와 제9조의 내용입니다.<SentenceBreak />시행일 {termsDate()}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <TermsBody only={[8, 9]} />
        <section className="border-t border-ink-100 py-8">
          <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">판매자 정보</h2>
          <ul className="mt-3 list-disc space-y-1 pl-5 text-[15px] leading-relaxed text-ink-700">
            <li>상호 {OPERATOR.company} · 대표자 {OPERATOR.ceo} · 사업자등록번호 {OPERATOR.bizNo}</li>
            <li>주소 {OPERATOR.address}</li>
            {OPERATOR.mailOrder && <li>통신판매업 신고번호 {OPERATOR.mailOrder}</li>}
            <li>문의 {OPERATOR.email}</li>
          </ul>
        </section>
      </div>
    </>
  );
}
