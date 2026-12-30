/**
 * 개찰 전 예측 기록: 배포 때 사이트에 보이는 예측값을 개찰 전에 R2 에 남겨 두고, 나중에 실제 개찰 결과와 비교한다.
 * 성적표(scorecard.ts)의 되짚어 보기는 지난 공고를 다시 계산한 값이라 '그때 화면에 보였던 값'과 다를 수 있다. 이 기록은 그 차이 없이 센다.
 *
 * 저장: R2 pred/{공고일 YYYY-MM-DD}.json.gz (공고번호마다 처음 기록한 값만 남긴다)
 * 쓰기: scripts/awards/forBuild.ts logPredictions (배포 빌드), 읽기: scripts/awards/collect.ts 성적표 단계
 */

/** [기록일, 기초금액(공개 전이면 0, 2026-12-30 전 기록은 배정예산·추정가격이 섞임), 예상 사정율(%) 0=없음, 예상 낙찰률(%) 0=없음, 예상 참가 수 0=없음, 참가 예상 기업명(최대 8)] */
export type PredRec = [day: string, base: number, pre: number, rate: number, bidders: number, likely: string[]];

export interface PredLogFile {
  v: 1;
  /** 공고번호 → 기록 */
  rows: Record<string, PredRec>;
}

export const predLogKey = (postedDay: string) => `pred/${postedDay}.json.gz`;

/** 기록이 쌓인 공고를 개찰 결과와 비교한 값 (성적표 live) */
export interface LiveScore {
  /** 비교한 개찰 기간 (끝 포함) */
  from: string;
  to: string;
  /** 기록이 있던 낙찰 공고 수 */
  n: number;
  /** 예상 낙찰금액: 비교 건수, ±3% 안 건수, 상대 오차(%) 중앙값 */
  amount: { n: number; in3: number; med: number };
  /** 참가 예상 기업 목록에 실제 낙찰업체가 있었던 건수 */
  likely: { n: number; in: number };
}
