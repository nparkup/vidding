"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { NaraPredictFlow } from "./NaraPredictFlow";
import { AptPredictor } from "./AptPredictor";
import { AptBidsExplorer } from "@/components/AptBidsExplorer";
import type { AptBid, AptBidsFile } from "@/lib/apt";
import { aptToBid } from "@/lib/aptBid";
import { aptBidHref } from "@/lib/links";
import { aptClosedLabel } from "@/lib/openBid";
import type { ListVerdict } from "@/lib/listEligibility";
import { loadSiteJson } from "@/lib/useSiteJson";
import type { CorpLookup } from "@/lib/corpLookup";

/** 직전 계약과 비교해 예측하는 업종 (AptPredictor 와 같은 기준) */
const PRICEABLE = new Set<string>(["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"]);

/** 공동주택 공고의 목록 판정: 지명경쟁은 참가 불가, 금액을 예측하지 않는 업종(공사·물품·기타 용역)은 고를 수 없다 */
function aptJudge(b: AptBid): ListVerdict {
  const closed = aptClosedLabel(b);
  if (closed) return { verdict: "불가", reasons: [closed] };
  if (!PRICEABLE.has(b.category)) return { verdict: "불가", reasons: [`${b.category} 공고는 금액을 예측하지 않습니다`] };
  return { verdict: "가능", reasons: [] };
}

/** 공동주택은 국가계약 입찰이 아니어서 나라장터 등록·부정당제재로 막지 않고, 사업자 상태만 본다 */
function aptBlocker(corp: CorpLookup): string | null {
  if (corp.nts && !corp.nts.registered) return "국세청에 등록되지 않은 사업자등록번호입니다.";
  if (corp.nts?.state === "폐업자") return "폐업한 사업자는 입찰에 참가할 수 없습니다.";
  return null;
}

/** 공동주택 입찰 예측: 나라장터 입찰 예측과 같은 3단계 흐름 (기업 조회 → 공고 선택 → 입찰가격 예측) */
export function AptPredictFlow() {
  const [data, setData] = useState<AptBidsFile | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    loadSiteJson<AptBidsFile>("apt-bids-data.json").then(setData).catch(() => setError(true));
  }, []);
  // 예전 주소 /premium/apt?apt=입찰번호 는 나라장터와 같은 ?bid= 로 바꿔 연다
  const sp = useSearchParams();
  const router = useRouter();
  const oldNo = sp.get("apt");
  useEffect(() => {
    if (oldNo && !sp.get("bid")) router.replace(`/premium/apt?bid=${encodeURIComponent(oldNo)}#predict`);
  }, [oldNo, sp, router]);
  const bids = useMemo(() => (data ? data.items.map(aptToBid) : null), [data]);
  const byNo = useMemo(() => new Map((data?.items ?? []).map((b) => [b.no, b])), [data]);
  if (error) return <p className="card p-6 text-sm text-ink-500">공동주택 입찰공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</p>;
  return (
    <NaraPredictFlow
      src={{
        key: "apt",
        bids,
        label: "공동주택",
        requireNara: false,
        blocker: aptBlocker,
        judge: () => (b) => { const a = byNo.get(b.id); return a ? aptJudge(a) : { verdict: "가능", reasons: [] }; },
        explorer: (picker) => <AptBidsExplorer picker={{ judge: aptJudge, onPick: (a) => picker.onPick(aptToBid(a)) }} />,
        renderStep3: (flow) => <AptPredictor flow={{ bidNo: flow.bidId, onRepick: flow.onRepick, pickSlot: flow.pickSlot }} />,
        loginNext: "/premium/apt",
        goneHref: (id) => aptBidHref(id),
        hideBasics: true,
        pickNote: <>마감 전 공동주택 입찰공고 가운데 금액을 예측할 수 있는 청소·경비·소독·승강기유지·전기안전관리·정화조·저수조·위탁관리 공고만 보여 줍니다. 지명경쟁 공고는 뺐습니다.<br />공고를 누르면 그 공고로 입찰가격을 예측합니다. 공동주택 입찰은 K-apt 또는 각 단지 입찰 시스템에서 따로 참가 신청합니다.</>,
        step3: {
          title: "입찰가격 예측",
          note: () => <>선택한 공고와 같은 단지의 직전 계약, 과거 낙찰 변화율로 예상 낙찰금액과 구간, 경쟁 강도를 계산했습니다. K-apt 자료에는 평가 배점표와 업체별 투찰금액이 없어 평가점수 대신 입찰가격을 예측합니다.</>,
          idle: "공고를 고르면 같은 단지 직전 계약, 예상 낙찰금액과 구간, 경쟁 강도, 낙찰 결과로 본 예측을 보여 줍니다.",
        },
        pickedLine: (b) => {
          const a = byNo.get(b.id);
          if (!a) return b.agency;
          return [a.apt, a.region, a.category, a.award, a.prior ? `직전 ${a.prior.via === "수의계약" ? "수의계약" : "낙찰"} ${a.prior.amount.toLocaleString()}원` : "직전 계약 자료 없음"].filter(Boolean).join(" · ");
        },
      }}
    />
  );
}
