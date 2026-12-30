import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { EngineName } from "@/components/EngineName";
import { NaraPredictFlow } from "@/components/premium/NaraPredictFlow";
import { AptPriceRedirect } from "@/components/premium/AptPriceRedirect";
import { TRIAL_LIMIT_ENABLED } from "@/lib/trialLimit";
import { TrialN } from "@/components/Cfg";

export const metadata: Metadata = {
  title: "나라장터 입찰 예측",
  description: "공고 첨부파일의 평가기준과 나라장터 기업 정보로 적격심사·협상계약 예상 점수를 계산합니다.",
};

export default function PremiumPage() {
  return (
    <>
      <AptPriceRedirect />
      <PageHero
        title={<>기업을 조회하고 공고를 고르면,<br className="lg:hidden" /> 입찰 점수가 나옵니다.</>}
        lead="입찰공고에 첨부된 공고서·규격서에서 평가기준과 배점을 추출하고, 나라장터에 등록된 기업 정보와 신용평가 서류를 결합해 이 공고에서 받을 예상 점수와 통과 여부를 계산합니다."
      >
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <a href="#predict" className="btn-mint">지금 예측해 보기</a>
          <Link href="/bids" className="btn-ghost">나라장터 공고 보기</Link>
        </div>
      </PageHero>

      <section id="predict" className="container-x scroll-mt-20 pt-12">
        <h2 className="h-section"><EngineName id="insight" />이 정밀하게 입찰 점수를 예측합니다</h2>
        <p className="lead mt-3 max-w-4xl">회원가입 때 등록한 기업으로 입찰 기업을 조회하고, 그 기업이 참가할 수 있는 나라장터 공고 중 하나를 고르면 참가자격, 낙찰 결과 분석, 예상 투찰금액, 예상 평가점수를 계산합니다.{TRIAL_LIMIT_ENABLED && <><SentenceBreak />무료 체험으로 입찰공고 <TrialN />건까지 분석할 수 있습니다.</>}</p>
        <p className="mt-2 text-sm text-ink-500">지난 공고로 예측해 실제 개찰 결과와 비교한 숫자는 <Link href="/accuracy" className="font-semibold text-mint-600 underline-offset-4 hover:underline">입찰 적중률</Link>에 매주 공개합니다.</p>
        <div className="mt-8">
          <Suspense fallback={<p className="card p-6 text-sm text-ink-300">불러오는 중…</p>}>
            <NaraPredictFlow />
          </Suspense>
        </div>
      </section>

      <section className="container-x pt-12">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="card p-7">
            <p className="text-lg font-bold">읽는 자료</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">조달청 나라장터 입찰공고와 첨부 공고서·규격서를 하루 세 번 모아 평가항목·배점·통과 기준을 읽고, 국세청·나라장터·금융위원회 기업 정보를 조회합니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">예측 구조</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">공고서에서 읽은 평가표를 먼저 쓰고, 읽지 못한 부분은 공고의 계약방법·금액에 맞는 조달청 기준표로 채웁니다. 가격 점수는 낙찰하한율과 예상 예정가격으로 계산합니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">낙찰 결과 분석</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">이 공고의 직전 낙찰, 같은 수요기관의 같은 사업, 최근 3년 비슷한 공고의 낙찰률과 낙찰 업체로 경쟁 강도와 참가 예상 기업을 보여 줍니다.</p>
          </div>
        </div>
      </section>
    </>
  );
}
