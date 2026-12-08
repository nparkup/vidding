/**
 * 공동주택(K-apt) 공고를 나라장터 공고 모양(Bid)으로 바꾼다.
 * 공동주택 입찰 예측의 3단계 흐름(NaraPredictFlow)과 공고 상세(BidDetailView)가 나라장터와 같은 화면을 쓰도록 하기 위한 것.
 * K-apt 자료에는 기초금액·면허·계약기간이 없어 0·빈 값으로 두고, 화면은 그 자리를 공동주택 값으로 덮어쓴다.
 */
import type { AptBid } from "./apt";
import { REGIONS, type Bid, type BizType, type ContractMethod, type Region, type ServiceCategory } from "./types";

/** 공동주택 업종 → 나라장터 업종 (업종별 분석·참가자격 판정에 쓰는 대략 분류) */
const CAT: Record<string, ServiceCategory> = {
  청소: "청소",
  경비: "경비",
  소독: "방역·소독",
  승강기유지: "시설관리",
  전기안전관리: "시설관리",
  "정화조·저수조": "시설관리",
  "주택관리(위탁)": "통합관리",
  "기타 용역": "기타 용역",
  공사: "건축·토목공사",
  "물품·기타": "기타 물품",
};

function aptRegions(r: string): Region[] {
  if (r === "전남광주") return ["전남", "광주"];
  return (REGIONS as string[]).includes(r) ? [r as Region] : [];
}

function methodOf(award?: string): ContractMethod {
  if (award?.startsWith("적격심사")) return "적격심사";
  return "최저가";
}

export function aptToBid(b: AptBid): Bid {
  const regions = aptRegions(b.region);
  const biz: BizType = b.category === "공사" ? "공사" : b.category === "물품·기타" ? "물품" : "용역";
  const closeAt = b.closeAt;
  return {
    id: b.no,
    bidNtceNo: b.no,
    bidNtceOrd: "000",
    title: b.title,
    category: CAT[b.category] ?? "기타 용역",
    bizType: biz,
    agency: b.apt,
    demandAgency: b.apt,
    // 공동주택 공고의 시·도는 단지 소재지다 (참가 지역 제한이 아님)
    region: "전국",
    regions: regions.length ? regions : undefined,
    licenses: [],
    cls: {},
    baseAmount: 0,
    contractMethod: methodOf(b.award),
    awardRaw: b.award,
    contractType: b.kind,
    jointContract: false,
    smallBizOnly: false,
    periodMonths: 0,
    postedAt: `${b.postedAt}T00:00:00+09:00`,
    closeAt,
    openAt: closeAt,
    briefingAt: b.briefingAt,
    detailUrl: "https://www.k-apt.go.kr",
    source: "g2b",
    methodLabel: b.award ?? "낙찰방법 공고서 확인",
  };
}
