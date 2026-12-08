"use client";

import { NaraPredictFlow } from "./NaraPredictFlow";
import { nuriAmountLabel, useNuriPredict } from "@/lib/nuriPredict";
import { won } from "@/lib/format";
import { nuriBidHref } from "@/lib/links";

/** 누리장터 입찰 예측: 나라장터 입찰 예측과 같은 3단계 흐름 (기업 조회 → 공고 선택 → 점수 예측) */
export function NuriPredictFlow() {
  const { data, error } = useNuriPredict(true);
  if (error) return <p className="card p-6 text-sm text-ink-500">누리장터 공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</p>;
  return (
    <NaraPredictFlow
      src={{
        key: "nuri",
        bids: data?.bids ?? null,
        label: "누리장터",
        // 누리장터는 나라장터와 별도로 이용자 등록을 받으므로 나라장터 조달업체 미등록으로 막지 않는다
        requireNara: false,
        loginNext: "/premium/nuri",
        goneHref: (id) => nuriBidHref(id.replace(/-\d{3}$/, "")),
        pickedLine: (b) => {
          const raw = data?.raw[b.id];
          return [b.agency, b.bizType ?? "용역", b.methodLabel, `공고번호 ${b.bidNtceNo}-${b.bidNtceOrd}`, b.baseAmount ? `${nuriAmountLabel(raw)} ${won(b.baseAmount)}` : "금액 비공개"].filter(Boolean).join(" · ");
        },
        pickNote: <>조회한 기업이 참가할 수 있는 마감 전 누리장터 공고 가운데, 첨부에서 평가 배점표를 읽은 공고만 보여 줍니다. 공고의 면허 제한과 참가 지역을 나라장터 등록 업종·본사 소재지와 대조했습니다.<br />공고를 누르면 그 공고로 입찰 점수를 예측합니다. 누리장터 이용자 등록 여부는 누리장터에서 따로 확인하세요.</>,
      }}
    />
  );
}
