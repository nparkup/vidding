/**
 * 관리자 시험 가입 (사용자 요청 2026-12-13). 신규 회원가입을 꺼 둔 동안에도 관리자 화면(/admin)에 로그인한 브라우저만
 * 이메일·간편 가입을 시험할 수 있다. 화면만 숨긴 게 아니라 중계 서버가 signup·oauth-signup 에서 관리자 토큰을 확인한다.
 */
import type { Metadata } from "next";
import { ApplyForm } from "@/components/ApplyForm";
import { ApplyLayout } from "@/components/ApplyLayout";
import { CONTACT_EMAIL } from "@/lib/privacy";

export const metadata: Metadata = { title: "관리자 시험 가입", robots: { index: false, follow: false } };

export default function ApplyTest() {
  return (
    <ApplyLayout>
      <ApplyForm adminTest email={CONTACT_EMAIL} />
    </ApplyLayout>
  );
}
