/**
 * 최근 낙찰 결과 목록 (/awards). 빌드(scripts/awards/forBuild.ts recentAwardsFromR2)가 낙찰 저장소(R2)의
 * 최근 원자료(낙찰·공고·기초금액·예정가격·개찰 순위)를 합쳐 /recent-awards.json 으로 낸다.
 * 브라우저에서도 쓰므로 서버 전용 모듈을 쓰지 않는다.
 */
import type { AwardBiz } from "./awards/format";

/** 목록에 담는 기간(일) */
export const RECENT_AWARD_DAYS = 31;
/** 개찰 순위 몇 위까지 싣는지 (파일 크기 때문에 3위까지) */
export const RECENT_TOP = 3;

/**
 * 개찰 순위 한 줄: [순위, 업체명, 투찰금액(원), 투찰률(%), 비고(정상이면 ""), 추첨번호1, 추첨번호2, 기술 평가점수, 가격 평가점수].
 * 비고부터는 2026-11-29 이후 새 형식으로 받은 공고만 있다. 순위 0은 순위 없이 끝난 협상 업체(협상평가부적격자 등)
 */
export type RecentTop = [rank: number, name: string, amount: number, rate: number, note?: string, drw1?: number, drw2?: number, tech?: number, price?: number];

/** 협상 공고에서 평가점수를 싣는 업체 수 (순위 없는 부적격 업체 포함) */
export const RECENT_SCORED = 8;

/** 낙찰 한 건. 파일 크기를 줄이려고 배열로 싣는다 */
export type RecentAwardRow = [
  /** 공고번호 */ no: string,
  /** 차수 */ ord: string,
  biz: AwardBiz,
  title: string,
  /** 수요기관 */ agency: string,
  /** 최종낙찰일 YYYY-MM-DD */ date: string,
  /** 참가업체 수 */ bidders: number,
  /** 낙찰업체 */ winner: string,
  /** 낙찰업체 사업자번호 */ bizno: string,
  /** 낙찰금액(원) */ amount: number,
  /** 낙찰률(%, 예정가격 대비), 없으면 0 */ rate: number,
  /** 기초금액(원), 없으면 0 */ base: number,
  /** 예정가격(원), 없으면 0 */ plnprc: number,
  /** 계약방법 (일반경쟁 / 적격심사 등), 없으면 "" */ method: string,
  /** 낙찰하한율(%), 없으면 0 */ lwlt: number,
  /** 개찰 순위 1~3위 (협상은 평가점수 있는 업체 최대 RECENT_SCORED곳), 없으면 [] */ top: RecentTop[],
  // 아래는 2026-11-29부터
  /** 낙찰자 소재지 "시·도 시·군·구", 모르면 "" */ wrg?: string,
  /** 적격심사 기준 (낙찰자 선정 기준), 모르면 "" */ basis?: string,
  /** 복수예비가격: 기초금액 대비 비율에서 100%를 뺀 값 × 1000 (예: 99.123% → -877), 번호 순. 모르면 [] */ prices?: number[],
  /** 추첨된 예비가격 번호 (1부터), 모르면 [] */ drawn?: number[],
  /** 개찰 비고별 업체 수 [전체, 낙찰하한선 미달, 부적격, 그 밖], 모르면 0 */ notes?: [number, number, number, number] | 0,
  /** 공동주택 응찰 업체별 응찰금액 (K-apt 공개 화면에서 모은 공고만) */ bd?: import("./apt").AptBidLine[],
  /** 다른 출처(공동주택·국방전자조달·누리장터)의 발주처 id: 낙찰 상세 /awards/view?src=&agency= 주소용 (공동주택은 단지코드) */ aid?: string,
];

/** 유찰 공고 한 줄: [공고번호, 차수, 업무, 공고명, 수요기관, 개찰일, 참가업체 수, 유찰 사유(묶음), 개찰 결과 내용 원문, 재입찰 번호] */
export type RecentFailRow = [no: string, ord: string, biz: AwardBiz, title: string, agency: string, date: string, bidders: number, reason: string, text: string, rbid: string];

export interface RecentAwardsFile {
  /** 목록 기간 YYYY-MM-DD */
  from: string;
  to: string;
  builtAt: string;
  rows: RecentAwardRow[];
  /** 같은 기간 유찰로 끝난 개찰 (2026-11-29부터) */
  fails?: RecentFailRow[];
  /** 같은 기간 개찰한 공고 수 (유찰 포함, 유찰률 계산용) */
  opened?: number;
}

/** 예비가격 저장값 → 기초금액 대비 비율(%) */
export const priceRatio = (v: number) => 100 + v / 1000;

/** 사정율(예정가격 ÷ 기초금액 × 100). 둘 중 하나라도 없으면 undefined */
export function assessRate(r: RecentAwardRow): number | undefined {
  const [, , , , , , , , , , , base, plnprc] = r;
  if (!(base > 0 && plnprc > 0)) return undefined;
  const v = (plnprc / base) * 100;
  return v > 80 && v < 120 ? Math.round(v * 10000) / 10000 : undefined;
}

/** 계약방법 문자열을 목록 필터 묶음으로 */
export function methodGroup(method: string): "적격심사" | "협상" | "최저가" | "수의" | "기타" {
  if (/협상/.test(method)) return "협상";
  if (/적격/.test(method)) return "적격심사";
  if (/수의/.test(method)) return "수의";
  if (/최저/.test(method)) return "최저가";
  return "기타";
}
