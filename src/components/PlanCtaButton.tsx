"use client";

import Link from "next/link";
import { useAccount } from "@/lib/account";

/** 공고 상세 위쪽 버튼 줄의 요금제 안내 (예전 오른쪽 '이 공고, 함께 준비할까요?' 카드) */
export function PlanCtaButton() {
  return (
    <Link
      href="/pricing"
      title="요금제를 이용하시면 같은 조건의 새 공고를 매일 아침 메일로 받고, 입찰점수 예측을 쓰실 수 있습니다."
      className="btn btn-sm bg-gradient-to-br from-mint to-mint-700 text-white shadow-glow hover:opacity-95"
    >
      이 공고, 함께 준비할까요?<span className="font-medium opacity-80">요금제 보기</span>
    </Link>
  );
}

/**
 * 공고 상세 버튼 줄의 입찰점수(가격) 예측·'이 공고 준비 도움받기'·'이 공고, 함께 준비할까요?' 버튼 (마감 전 공고만).
 * - 로그인 안 함: 세 버튼 대신 '입찰점수 예측 도움받기' 하나, 누르면 요금제 페이지로
 * - 무료 체험 회원: 예측 버튼 + '이 공고 준비 도움받기'(누르면 요금제 페이지로)
 * - 그 밖의 로그인 회원(이용권 등, 등급을 아직 못 받은 경우 포함): 예측 버튼만
 */
export function DetailCtaButtons({ predictHref, predictLabel = "입찰점수 예측" }: { predictHref: string; predictLabel?: string }) {
  const acc = useAccount();
  if (acc.status === "loading") return null;
  if (acc.status === "out") return <Link href="/pricing" className="btn-primary btn-sm">입찰점수 예측 도움받기</Link>;
  return (
    <>
      <Link href={predictHref} className="btn-primary btn-sm">{predictLabel}</Link>
      {acc.usage?.mode === "trial" && <Link href="/pricing" className="btn-mint btn-sm">이 공고 준비 도움받기</Link>}
    </>
  );
}
