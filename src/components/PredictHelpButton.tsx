"use client";

import type { KeyboardEvent, MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "@/lib/account";

/**
 * 공고 카드(링크) 안의 '입찰점수 예측 도움받기' 버튼.
 * 로그인 안 함 → 요금제 페이지, 로그인 회원 → 그 공고로 나라장터 입찰 예측. 카드의 다른 곳을 누르면 공고 상세로 간다.
 */
export function PredictHelpButton({ bidId }: { bidId: string }) {
  const router = useRouter();
  const acc = useAccount();
  const go = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    router.push(acc.status === "out" ? "/pricing" : `/premium?bid=${encodeURIComponent(bidId)}#predict`);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      className="btn-primary btn-sm w-full justify-center whitespace-nowrap sm:w-auto sm:shrink-0"
      onClick={go}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") go(e); }}
    >
      입찰점수 예측 도움받기
    </span>
  );
}
