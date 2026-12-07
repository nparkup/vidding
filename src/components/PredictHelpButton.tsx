"use client";

import { useRouter } from "next/navigation";

/** 공고 카드(링크) 안의 '입찰점수 예측 도움받기' 버튼: 카드 링크 대신 그 공고로 나라장터 입찰 예측을 연다 */
export function PredictHelpButton({ bidId }: { bidId: string }) {
  const router = useRouter();
  return (
    <span
      role="button"
      tabIndex={0}
      className="btn-primary btn-sm shrink-0 whitespace-nowrap"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/premium?bid=${encodeURIComponent(bidId)}#predict`); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); router.push(`/premium?bid=${encodeURIComponent(bidId)}#predict`); } }}
    >
      입찰점수 예측 도움받기
    </span>
  );
}
