import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { PrivacyBody, privacyDate } from "@/components/legal/PrivacyBody";

export const metadata: Metadata = { title: "개인정보처리방침" };

export default function PrivacyPage() {
  return (
    <>
      <PageHero title="개인정보처리방침" lead={<>비드매트릭스(이하 &lsquo;서비스&rsquo;)가 어떤 개인정보를 왜 받고, 얼마나 두며, 어떻게 지키는지 적었습니다.<SentenceBreak />시행일 {privacyDate()}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <PrivacyBody />
      </div>
    </>
  );
}
