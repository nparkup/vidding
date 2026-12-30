import { SentenceBreak } from "@/components/Sentences";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageHero } from "@/components/PageHero";
import { EngineName } from "@/components/EngineName";
import { D2bPredictFlow } from "@/components/premium/D2bPredictFlow";
import { TRIAL_LIMIT_ENABLED } from "@/lib/trialLimit";
import { TrialN } from "@/components/Cfg";

export const metadata: Metadata = {
  title: "국방전자조달 입찰 예측",
  description: "국방전자조달(방위사업청·각 군) 경쟁입찰 공고의 낙찰하한율·추정가격과 기업 정보로 적격심사 예상 점수와 투찰률을 계산합니다.",
};

export default function D2bPredictPage() {
  return (
    <>
      <PageHero
        title={<>기업을 조회하고 국방전자조달 공고를 고르면,<br className="lg:hidden" /> 입찰 점수가 나옵니다.</>}
        lead="방위사업청과 각 군이 국방전자조달시스템에 올린 물품·용역·시설공사 경쟁입찰 공고의 낙찰하한율·추정가격·면허·지역 제한을 읽고, 국세청·나라장터·금융위원회 기업 정보와 결합해 예상 평가점수와 투찰률을 계산합니다."
      >
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <a href="#predict" className="btn-mint">지금 예측해 보기</a>
          <Link href="/d2b-bids" className="btn-ghost">국방전자조달 공고 보기</Link>
        </div>
      </PageHero>

      <section id="predict" className="container-x scroll-mt-20 pt-12">
        <h2 className="h-section"><EngineName id="insight" />이 정밀하게 입찰 점수를 예측합니다</h2>
        <p className="lead mt-3 max-w-4xl">회원가입 때 등록한 기업으로 입찰 기업을 조회하고, 그 기업이 참가할 수 있는 마감 전 국방전자조달 경쟁입찰 공고 중 하나를 고르면 참가자격, 낙찰 결과 분석, 예상 투찰금액, 예상 평가점수를 계산합니다.<SentenceBreak />공개수의협상(가격만 겨루는 견적)은 평가점수가 없어 예측 대상이 아닙니다.{TRIAL_LIMIT_ENABLED && <><SentenceBreak />무료 체험으로 입찰공고 <TrialN />건까지 분석할 수 있습니다(다른 입찰 예측과 합산).</>}</p>
        <p className="mt-2 text-sm text-ink-500">지난 공고로 예측해 실제 개찰 결과와 비교한 숫자는 <Link href="/accuracy" className="font-semibold text-mint-600 underline-offset-4 hover:underline">입찰 적중률</Link>에 매주 공개합니다.</p>
        <div className="mt-8">
          <Suspense fallback={<p className="card p-6 text-sm text-ink-300">불러오는 중…</p>}>
            <D2bPredictFlow />
          </Suspense>
        </div>
      </section>

      <section className="container-x pt-12">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="card p-7">
            <p className="text-lg font-bold">읽는 자료</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">방위사업청 군수품조달정보의 입찰공고·입찰결과·계약정보를 하루 세 번 모으고, 공고 상세에서 낙찰하한율·추정가격·사정률 범위·면허·지역 제한을 읽습니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">예측 구조</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">국방전자조달은 공고 첨부(공고서·평가 기준)를 공공데이터로 주지 않습니다. 그래서 평가표는 공고의 낙찰하한율·추정가격에 맞는 조달청 기준표로 추정하고, 화면에 추정이라고 표시합니다.</p>
          </div>
          <div className="card p-7">
            <p className="text-lg font-bold">낙찰 결과 분석</p>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">같은 기관(자료가 적으면 같은 구분) 국방전자조달 공고의 개찰 1순위 투찰률과, 같은 기관 지난 개찰의 1~3위 업체·투찰금액을 보여 줍니다.</p>
          </div>
        </div>
      </section>
    </>
  );
}
