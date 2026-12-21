"use client";

import Link from "next/link";
import { Brand } from "@/components/BrandText";
import { PriceAnalysisBody, fakeAssess } from "@/components/BidPriceAnalysis";
import type { AwardAnalysis } from "@/lib/awards/analysis";
import { wonFull } from "@/lib/format";
import { bidHref } from "@/lib/links";
import type { Bid } from "@/lib/types";

/**
 * 히어로 아래 큰 제품 화면 미리보기: 공고 상세의 '사정율 분석 · 투찰금액'을 로그인 전 화면처럼 흐리게 보여 주고
 * 가운데 '비드매트릭스로 분석 확인' 버튼으로 그 공고 상세로 보낸다.
 * 사정율 표본은 공개 파일에 없으므로 공고 번호로 만든 예시 표본(fakeAssess)을 쓴다. 그래서 숫자는 늘 흐리게 둔다.
 */
export function AssessMockup({ bid }: { bid: Bid }) {
  const analysis = { assess: fakeAssess(bid) } as unknown as AwardAnalysis;
  return (
    <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white text-left shadow-lift sm:rounded-3xl">
      {/* 브라우저 바 */}
      <div className="flex items-center gap-2 border-b border-ink-100 bg-paper px-4 py-3">
        <span className="h-3 w-3 rounded-full bg-[#FF5F57]" />
        <span className="h-3 w-3 rounded-full bg-[#FEBC2E]" />
        <span className="h-3 w-3 rounded-full bg-[#28C840]" />
        <span className="mx-auto hidden w-1/2 truncate rounded-lg bg-white px-3 py-1 text-center text-xs text-ink-400 ring-1 ring-ink-100 sm:block">
          <Brand tail="매트릭스" /> · 공고 상세 · 사정율 분석
        </span>
      </div>

      {/* 공고 머리: 어떤 공고의 분석인지 */}
      <div className="border-b border-ink-100 px-4 py-3 sm:px-6 sm:py-4">
        <p className="text-xs text-ink-400">{bid.demandAgency}</p>
        <p className="mt-0.5 font-bold leading-snug">{bid.title}</p>
        <p className="mt-1.5 flex flex-wrap gap-1 text-[11px]">
          <span className="rounded-md bg-ink-100/70 px-1.5 py-0.5 font-semibold text-ink-500">{bid.contractMethod}</span>
          <span className="rounded-md bg-ink-100/70 px-1.5 py-0.5 tabular-nums text-ink-500">기초금액 {wonFull(bid.baseAmount)}</span>
          {bid.lowerLimitRate ? <span className="rounded-md bg-ink-100/70 px-1.5 py-0.5 tabular-nums text-ink-500">낙찰하한율 {bid.lowerLimitRate.toFixed(3)}%</span> : null}
        </p>
      </div>

      {/* 모바일은 길어지므로 높이를 잘라 아래를 흐리게 끝낸다 */}
      <div className="relative max-h-[760px] overflow-hidden p-3 sm:max-h-none sm:p-5 [&>section]:border-0 [&>section]:shadow-none [&>section]:p-1 sm:[&>section]:p-2">
        <PriceAnalysisBody
          bid={bid}
          analysis={analysis}
          locked
          wrapRest={(rest) => (
            <div className="relative" aria-label="사정율 분석 결과 예시">
              <div aria-hidden inert className="lock-nums pointer-events-none select-none blur-[1.5px]">{rest}</div>
              <div className="absolute inset-0 flex items-start justify-center bg-white/30 p-4 pt-[min(38%,300px)] sm:items-center sm:pt-4">
                <Link href={bidHref(bid.id)} className="btn-mint max-w-full whitespace-nowrap px-[22px] py-[11px] text-base sm:px-8 sm:py-4 sm:text-[22px]">
                  비드매트릭스로 분석 확인
                </Link>
              </div>
            </div>
          )}
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-white to-transparent sm:hidden" />
      </div>
    </div>
  );
}
