"use client";

import { NaraPredictFlow } from "./NaraPredictFlow";
import { useD2bPredict } from "@/lib/d2bPredict";

/** 국방전자조달 입찰 예측: 나라장터 입찰 예측과 같은 3단계 흐름 (기업 조회 → 공고 선택 → 점수 예측) */
export function D2bPredictFlow() {
  const { data, error } = useD2bPredict(true);
  if (error) return <p className="card p-6 text-sm text-ink-500">국방전자조달 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</p>;
  return (
    <NaraPredictFlow
      src={{
        key: "d2b",
        bids: data?.bids ?? null,
        label: "국방전자조달",
        // 국방전자조달은 나라장터와 별도로 업체 등록을 받으므로 나라장터 조달업체 미등록으로 막지 않는다
        requireNara: false,
        loginNext: "/premium/d2b",
        goneHref: () => "/d2b-bids",
        pickNote: <>조회한 기업이 참가할 수 있는 마감 전 국방전자조달 경쟁입찰 공고만 보여 줍니다. 공고 상세의 면허 제한과 참가 지역을 나라장터 등록 업종·본사 소재지와 대조했습니다(공개수의협상 제외).<br />공고를 누르면 그 공고로 입찰 점수를 예측합니다. 국방전자조달 업체 등록 여부는 국방전자조달에서 따로 확인하세요.</>,
      }}
    />
  );
}
