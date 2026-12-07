"use client";

import type { KeyboardEvent, MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "@/lib/account";

/**
 * 공고 카드(링크) 안의 '입찰점수 예측 도움받기' 버튼. 로그인하지 않았을 때만 보이고, 누르면 요금제 페이지로 간다.
 * 로그인한 회원에게는 보이지 않는다 (나라장터·공동주택·누리장터 공고 목록 모두 같은 규칙, 사용자 요청 2026-12-07).
 * 카드의 다른 곳을 누르면 공고 상세로 간다.
 */
export function PredictHelpButton() {
  const router = useRouter();
  const acc = useAccount();
  if (acc.status !== "out") return null;
  const go = (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
    router.push("/pricing");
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
