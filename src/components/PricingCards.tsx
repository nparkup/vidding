"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import { FEATURES, PLANS } from "@/lib/plans";
import { plansOf, useSiteConfig } from "@/lib/siteConfig";

const won = (n: number) => Math.round(n).toLocaleString("ko-KR");

/** 무료 체험 카드에 적는 내용 (src/lib/trial.ts 정책: 네 출처 합산, 분석한 공고 재열람 무차감) */
const FREE_FEATURES = [
  "나라장터·공동주택·누리장터·국방전자조달 입찰공고 입찰점수 예측",
  "배점표 판독과 낙찰 결과 분석 포함",
  "이미 분석한 공고는 다시 열어도 차감 없음",
  "입찰 분석 1건 = 기관·공고·낙찰 업체 조회 1건",
  "입찰공고 찾기 메뉴 이용",
];

/** 공고 예측·입찰 분석 건수 두 줄 */
function QuotaBox({ predict, analysis, month }: { predict: number; analysis: number; month?: boolean }) {
  return (
    <div className="mt-3 space-y-1 rounded-xl bg-mint-50 px-3 py-2 text-sm font-bold text-mint-700">
      <p>공고 예측 {month ? "월 " : ""}<span className="tabular-nums">{won(predict)}</span>건</p>
      <p>입찰 분석 {month ? "월 " : ""}<span className="tabular-nums">{won(analysis)}</span>건</p>
    </div>
  );
}

/** 무료 체험(FREE) 카드와 월간 이용권 카드 두 장. 모두 같은 디자인이고 추천 표시는 없다. 금액·건수는 관리자 화면의 페이지 설정 값 */
export function PricingCards() {
  const site = useSiteConfig();
  const cfg = plansOf(site);
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col rounded-3xl border border-ink-100 bg-white p-7 shadow-card lg:p-6 xl:p-7">
        <p className="text-lg font-bold">FREE</p>
        <p className="mt-1 text-sm text-ink-500">가입하고 먼저 써 보는 무료 체험</p>
        <p className="mt-6 text-4xl font-extrabold tracking-tight tabular-nums sm:text-5xl lg:text-4xl xl:text-5xl">
          0<span className="text-lg font-bold">원</span>
        </p>
        <QuotaBox predict={site.trialLimit} analysis={site.trialAnalysis} />
        <p className="mt-2 text-xs text-ink-400">카드 등록 없음 · 자동 결제 없음</p>
        <ul className="mt-6 flex-1 space-y-3 border-t border-ink-100 pt-6 text-sm">
          {FREE_FEATURES.map((f) => (
            <li key={f} className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-mint" strokeWidth={3} />{f}</li>
          ))}
        </ul>
        <Link href="/apply" className="btn-mint mt-8">무료 체험으로 시작</Link>
      </div>
      {PLANS.map((p) => {
        const c = cfg.find((x) => x.id === p.id)!;
        return (
          <div key={p.id} className="flex min-w-0 flex-col rounded-3xl border border-ink-100 bg-white p-7 shadow-card lg:p-6 xl:p-7">
            <p className="text-lg font-bold">{p.name}</p>
            <p className="mt-1 text-sm text-ink-500">{p.tagline}</p>
            <p className="mt-6 text-4xl font-extrabold tracking-tight tabular-nums sm:text-5xl lg:text-4xl xl:text-5xl">
              {won(c.price)}<span className="text-lg font-bold">원</span>
              <span className="ml-1 text-sm font-medium text-ink-400">/ 월</span>
            </p>
            <QuotaBox predict={c.quota ?? 0} analysis={c.analysis} month />
            <p className="mt-2 text-xs text-ink-400">VAT 포함 · 매월 정기결제 · 언제든 해지 · 낙찰 성공보수 없음</p>
            <ul className="mt-6 flex-1 space-y-3 border-t border-ink-100 pt-6 text-sm">
              {FEATURES.map((f) => (
                <li key={f} className="flex gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-mint" strokeWidth={3} /><span className="whitespace-pre-line">{f}</span></li>
              ))}
            </ul>
            <Link href={`/checkout?plan=${p.id}`} className="btn-mint mt-8">플랜 이용하기</Link>
          </div>
        );
      })}
    </div>
  );
}
