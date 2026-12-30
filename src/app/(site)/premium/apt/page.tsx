import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { EngineName } from "@/components/EngineName";
import { AptPredictFlow } from "@/components/premium/AptPredictFlow";
import { TRIAL_LIMIT_ENABLED } from "@/lib/trialLimit";
import { TrialN } from "@/components/Cfg";

export const metadata: Metadata = {
  title: "공동주택 입찰 예측",
  description: "K-apt 아파트 청소·경비·소독 공고의 예상 낙찰금액을 같은 단지 직전 계약과 과거 낙찰 변화율로 계산합니다.",
};

export default function AptPredictPage() {
  return (
    <>
      <PageHero
        title={<>기업을 조회하고 공동주택 공고를 고르면,<br className="lg:hidden" /> 예상 낙찰금액이 나옵니다.</>}
        lead="공동주택관리정보시스템(K-apt)의 입찰결과·수의계약 공지에서 같은 단지·같은 업종의 직전 계약금액을 찾고, 과거에 직전 계약 다음 낙찰이 얼마나 달라졌는지로 이번 공고의 예상 낙찰금액과 구간을 계산합니다."
      >
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <a href="#predict" className="btn-mint">지금 예측해 보기</a>
          <Link href="/apt-bids" className="btn-ghost">공동주택 입찰공고 보기</Link>
        </div>
      </PageHero>

      <section id="predict" className="container-x scroll-mt-20 pt-12">
        <h2 className="h-section"><EngineName id="insight" />이 정밀하게 입찰가격을 예측합니다</h2>
        <p className="lead mt-3 max-w-4xl">회원가입 때 등록한 기업으로 입찰 기업을 조회하고, 그 기업이 참가할 수 있는 공동주택 입찰공고 중 하나를 고르면 같은 단지의 직전 계약으로 낙찰 결과 분석, 예상 낙찰금액과 구간, 예상 투찰금액을 계산합니다.<SentenceBreak />계약기간이나 규모가 직전과 다르면 3단계에서 바꿔 보세요.{TRIAL_LIMIT_ENABLED && <><SentenceBreak />무료 체험으로 입찰공고 <TrialN />건까지 분석할 수 있습니다(다른 입찰 예측과 합산).</>}</p>
        <p className="mt-2 text-sm text-ink-500">지난 공고로 예측해 실제 낙찰금액과 비교한 숫자는 <Link href="/accuracy" className="font-semibold text-mint-600 underline-offset-4 hover:underline">입찰 적중률</Link>에 매주 공개합니다.</p>
        <div className="mt-8">
          <Suspense fallback={<p className="card p-6 text-sm text-ink-300">불러오는 중…</p>}>
            <AptPredictFlow />
          </Suspense>
        </div>
      </section>

      <section className="container-x pt-12">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="card p-7">
            <p className="text-lg font-bold">읽는 자료</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">국토교통부 공동주택 입찰공고·입찰결과·수의계약 공지를 하루 세 번 모아, 같은 단지·같은 업종의 직전 낙찰과 수의계약 금액을 공고마다 붙입니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">예측 구조</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">K-apt 결과에는 예정가격이 없어 투찰률 대신 직전 계약 대비 다음 낙찰의 변화율을 업종·낙찰방법별로 모으고, 규모가 비슷했던 계약만으로 가운데값과 구간을 냅니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">낙찰 결과 분석</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">같은 단지·같은 업종의 지난 계약 추이와 비슷한 단지의 최근 낙찰, 응찰 업체 수로 경쟁 강도와 참가 예상 기업을 보여 줍니다.</p>
          </div>
        </div>
      </section>
    </>
  );
}
