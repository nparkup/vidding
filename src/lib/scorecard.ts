/**
 * 예측 성적표: 지난 공고를 '개찰 2주 전' 시점의 자료만으로 예측해 실제 개찰 결과와 비교한 결과.
 * 계산: scripts/awards/scorecard.ts (매일 낙찰 수집 뒤, 되짚어 보는 기간이 바뀌는 주에 한 번) → R2 stats/scorecard.json.gz
 * → 배포 때 scripts/awards/scorecardFile.ts 가 public/scorecard.json 으로 내려받는다. 화면: /accuracy
 *
 * 숫자는 고르지 않고 기간 안 공고 전체로 센다. 비율은 화면에서 n 으로 나눈다.
 */

/** 오차가 기준 안에 든 건수 */
export interface Hits { n: number; in: number[] }

export interface KindRow {
  /** "공사 적격심사" 처럼 업무 + 계약방법, 전체는 "전체" */
  key: string;
  /** 기간 안 낙찰 공고 수 (1곳 수의계약 등 비교할 수 없는 공고 제외) */
  n: number;
  /** 예상 낙찰금액 vs 실제 낙찰금액: 상대 오차(%) 중앙값, ±1%·±3%·±5% 안 건수 */
  amount: { n: number; med: number; in: [number, number, number] };
  /** 예상 낙찰률 vs 실제 낙찰률: 오차(%p) 중앙값, 0.5%p·1%p 안 건수 */
  rate: { n: number; med: number; in: [number, number] };
  /** 적격심사: 추천 투찰률 범위(낮게~높게) 안에 실제 낙찰률이 든 건수 */
  band?: { n: number; in: number };
  /** 예상 참가업체 범위 안에 실제 참가 수가 든 건수, 가운데 값 상대 오차(%) 중앙값 */
  bidders: { n: number; in: number; med: number };
  /**
   * 참가 예상 기업 목록에 실제 낙찰업체가 있었던 건수.
   * rnd: 참가 업체 중 목록 수만큼 아무나 골랐을 때 기대 건수 합(참가 업체를 미리 알아야 하는 값이라 화면 비교 기준으로 쓰지 않는다), few: 참가 업체 30곳 이하 공고만 (2026-12-30부터)
   * top: 개찰 1~5위 자료가 있는 공고 중 1~5위 업체가 한 곳 이상 목록에 있었던 건수 (2026-12-30부터)
   */
  likely: { n: number; in: number; rnd?: number; few?: { n: number; in: number }; top?: { n: number; in: number } };
}

export interface WeekRow {
  /** 그 주 월요일 (개찰일 기준) */
  from: string;
  n: number;
  /** 예상 낙찰금액 상대 오차(%) 중앙값, ±3% 안 건수 */
  med: number;
  in3: number;
}

export interface ExampleRow {
  no: string;
  title: string;
  agency: string;
  /** 개찰(낙찰)일 */
  date: string;
  kind: string;
  base: number;
  predAmount: number;
  amount: number;
  predRate: number;
  rate: number;
  /** 예상 참가업체 [적게, 보통, 많게], 실제 */
  predBidders?: [number, number, number];
  bidders: number;
  /** 참가 예상 기업 목록에 낙찰업체가 있었는지 (목록이 없으면 생략) */
  winnerLikely?: boolean;
}

export interface Scorecard {
  v: 1;
  builtAt: string;
  /** 되짚어 본 기간 (개찰일 기준, 끝 포함) */
  window: { from: string; to: string };
  /** 예측에 쓴 자료의 끝: 개찰일보다 이만큼 앞선 낙찰까지만 쓴다 */
  cutoffDays: number;
  kinds: KindRow[];
  weeks: WeekRow[];
  /** 예정가격 예측: 기초금액 대비 예정가격(%) 예상과 실제 차이 */
  pre: { n: number; med: number; in: [number, number] };
  /** 사정율 '낙찰이 많이 몰린 구간': 1순위 구간·3개 구간 적중, 아무 구간 1개 골랐을 때 기대 적중(합) */
  assess: { n: number; top1: number; top3: number; base: number };
  /**
   * 입찰점수 예측의 기준표 확인 (적격심사):
   * 기준표로 계산한 낙찰하한율이 공고 하한율과 같은지, 실제 낙찰자 투찰률이 기준표로 계산한 통과 구간 안인지
   */
  table: {
    compared: number; matched: number; winners: number; inside: number;
    byKind: { kind: string; compared: number; matched: number }[];
  };
  /** 기간 안 공고를 고르지 않고 일정 간격으로 뽑은 예 */
  examples: ExampleRow[];
  /** 개찰 전에 기록해 둔 예측과 실제 결과 비교 (2026-12-10부터 기록, 없으면 생략) */
  live?: import("./awards/predLog").LiveScore;
}

export const pct = (x: number, n: number, digits = 1) => (n > 0 ? `${((x / n) * 100).toFixed(digits)}%` : "-");
