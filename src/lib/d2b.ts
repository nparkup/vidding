/**
 * 국방전자조달(D2B, 방위사업청) 입찰. 공공데이터포털 방위사업청 군수품조달정보 서비스(_GW):
 * 입찰공고(BidPblancInfoService)·입찰결과(BidResultInfoService)·계약정보(CntrctInfoService)·발주기관코드(CodeInqireService).
 * 수집: src/lib/nara/d2b.ts, 화면: /d2b-bids. 브라우저에서도 쓰므로 서버 전용 모듈을 쓰지 않는다.
 * 나라장터에도 올라온 공고(G2B 공고번호가 있고 나라장터 진행 공고에 있는 것)는 나라장터 쪽에서 보이므로 뺀다.
 * 업체 대표자 이름, 담당자 이름·연락처는 받아도 저장하지 않는다.
 */

/** 국내 경쟁입찰(물품·용역) · 시설 경쟁입찰(공사) · 공개수의협상 */
export const D2B_KINDS = ["물품", "용역", "시설공사", "공개수의"] as const;
export type D2bKind = (typeof D2B_KINDS)[number];

export interface D2bBid {
  /** 화면 주소용 고유 키 (구분-공고번호-차수-판단번호 또는 공사번호) */
  id: string;
  kind: D2bKind;
  /** 국내(물품·용역) 또는 시설 */
  side: "국내" | "시설";
  /** 공고번호 */
  no: string;
  ord?: string;
  /** 나라장터(G2B) 공고번호 (함께 올라온 공고) */
  g2bNo?: string;
  /** 판단번호 (국내) */
  dcsNo?: string;
  /** 공사번호 (시설) */
  workNo?: string;
  demandYear?: string;
  title: string;
  agency: string;
  agencyCode?: string;
  /** 정상공고·긴급공고·정정공고·연기공고 등 */
  state?: string;
  postedAt?: string;
  /** 입찰참가등록 마감 */
  regCloseAt?: string;
  /** 입찰서 제출 마감 (공개수의는 견적서 제출 마감) */
  closeAt: string;
  openAt?: string;
  /** 계약방법 (일반경쟁·제한경쟁 등) */
  contract?: string;
  /** 입찰형태·입찰방법 */
  bidForm?: string;
  /** 낙찰자 결정 방법 */
  award?: string;
  /** 집행유형 */
  exec?: string;
  /** 기초예비가격 (공개한 공고만) */
  base?: number;
  /** 예산금액 (공개수의·시설) */
  budget?: number;
  /** 업종 분류 (공고명 기준, 나라장터 공고 검색과 같은 분류) */
  category: string;
  /** 공고 상세에서 읽은 값 (경쟁입찰만): 낙찰하한율(%), 추정가격, 사정률 범위(%), 면허 제한, 참가 지역 */
  lowerLimit?: number;
  estPrice?: number;
  assess?: [number, number];
  licenses?: string[];
  regions?: string[];
  /** 공고 담당 부서 전화 지역번호로 본 발주기관 시·도 ("" = 모름). 번호 자체는 저장하지 않는다 */
  agencyRg?: string;
  /** 품목 (국내 품목명세서 앞 몇 줄) */
  items?: { name: string; qty?: string; unit?: string }[];
}

/** 개찰 결과 한 건 (상위 순위만, 업체는 이름·사업자번호만) */
export interface D2bResult {
  id: string;
  kind: D2bKind;
  no: string;
  ord?: string;
  title: string;
  agency: string;
  /** 개찰 ISO */
  openedAt: string;
  contract?: string;
  award?: string;
  /** 낙찰·유찰 등 입찰결과 원문 */
  result?: string;
  /** 참가 업체 수 (순위를 받은 공고만) */
  bidders?: number;
  /** 개찰 순위. 화면 파일(d2b-bids-data.json)엔 상위 5위, 수집 캐시·입찰 분석엔 전원 */
  ranks: { rank: number; name: string; bizno?: string; amount?: number; rate?: number; note?: string }[];
  /** 판단번호 (국내) · 공사번호 (시설): 지난 공고와 잇는 키 */
  dcsNo?: string;
  workNo?: string;
  /** 기초예비가격 (같은 공고의 공고 목록 값) */
  base?: number;
  /** 예정가격 = 복수예비가격 중 추첨된 것의 평균 (개찰 결과 복수예비가격 목록) */
  planned?: number;
}

export interface D2bContract {
  no: string;
  name: string;
  agency: string;
  side: "국내" | "시설";
  date?: string;
  method?: string;
  corp?: string;
  amount?: number;
  /** 예정가격 */
  planned?: number;
  /** 낙찰률 % */
  rate?: number;
}

export interface D2bBidsFile {
  builtAt: string;
  items: D2bBid[];
  results: D2bResult[];
  contracts: D2bContract[];
  /** 결과·계약 수집 시작일 (YYYY-MM-DD) */
  from?: string;
  /** 나라장터와 겹쳐 뺀 공고 수 */
  dupG2b?: number;
  /**
   * 사정율 표본 (입찰점수 예측 3-3): 발주기관(d2bAgencyKey)별 최근 4년 경쟁 계약의 예정가격 ÷ 공고 기초예비가격 × 100.
   * [개찰일 YYYY-MM-DD, 사정율 %, 0 국내·1 시설], 최근 순. 진행 중 공고의 발주기관만
   */
  assess?: Record<string, D2bAssessRow[]>;
  /** 국내·시설 전체 사정율 [25%, 50%, 75%]와 표본 수 (같은 기관 표본이 없을 때 참고) */
  assessAll?: Partial<Record<"국내" | "시설", { q: [number, number, number]; n: number }>>;
}

export type D2bAssessRow = [date: string, ratio: number, side: 0 | 1];

export const emptyD2b = (): D2bBidsFile => ({ builtAt: new Date().toISOString(), items: [], results: [], contracts: [] });

/** 기관명 비교용 (공백 제거) */
export const d2bAgencyKey = (s: string) => s.replace(/\s+/g, "");

/** 국방전자조달 사이트 */
export const D2B_HOME = "https://www.d2b.go.kr";

/** 입찰점수 예측(/premium/d2b) 공고 키: 영문·숫자만 (이용 건수·저장 결과 키 규칙) */
export const d2bPredId = (b: Pick<D2bBid, "no" | "ord" | "dcsNo" | "workNo">) => [b.no, b.ord ?? "1", b.dcsNo ?? b.workNo ?? ""].filter(Boolean).join("-").replace(/[^A-Za-z0-9._-]/g, "");
