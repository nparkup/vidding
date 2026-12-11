/**
 * 나라장터 낙찰 10년치 저장소(Cloudflare R2 버킷 bidmate-awards)의 파일 형식.
 * 수집(scripts/awards/collect.ts), 중계 서버(worker/corp-lookup), 화면이 같이 쓴다. Node 전용 모듈은 쓰지 않는다.
 *
 * R2 안의 파일
 * - raw/{kind}/{op}/{YYYYMMDD}.json.gz : 한 주(월~일) 치 원자료에서 필요한 열만. kind = award(낙찰) · notice(공고) · rgn(참가가능지역) · lic(업종제한)
 *                                          · base(기초금액) · plan(예정가격·복수예비가격) · open(개찰결과: 유찰·재입찰 포함)
 * - shards/{0000~9999}.json.gz          : 낙찰 건을 공고 정보와 합친 행. 낙찰자 사업자번호 6~9번째 자리(일련번호 부분)로 나눠 크기를 고르게 했다.
 *                                          파일 하나를 작게(약 200건) 해 중계 서버가 무료 CPU 한도(요청당 10ms) 안에서 읽게 한다
 * - stats/rates.json                     : 업무·계약방법·금액대·업종별 낙찰률 통계 (최근 1년, 전체 기간)
 * - stats/agency.json.gz                 : 수요기관별 적격심사·협상계약 낙찰률 목록 (같은 기관의 과거 유사 공고 찾기용)
 * - raw/rank/{op}/{YYYYMMDD}.json.gz     : 그 주 낙찰 공고의 개찰 순위 1~5위 (공고마다 따로 불러 받는다. 참가 1곳인 공고는 부르지 않는다)
 * - idx/fail/{00~63}.json.gz           : 수요기관별 개찰·유찰 건수와 최근 유찰 공고 (src/lib/awards/fail.ts)
 * - stats/meta.json                      : 수집 범위·완료 여부·용량
 * - manifest.json                        : 수집 상태 (어떤 주를 언제 받았는지, 파일별 크기)
 * - rank-state.json                      : 개찰 순위 수집 상태 (따로 도는 실행이 쓴다. 주별 받은 공고 수, 날짜별 호출 수)
 */

/** 저장 기간(년). 2026-11-15 사용자 요청으로 3년 → 5년, 2026-11-17 5년 → 10년 */
export const AWARD_YEARS = 10;
/** 평가표에 실적 인정 기간이 없을 때 보는 기간(년): 공고일 기준 최근 5년 */
export const PERF_DEFAULT_YEARS = 5;
/** 유사 실적 자동 조회의 최대 기간(년). 평가표 기간을 따르되 최대 10년 (2026-11-17 사용자 요청, 저장 기간과 같다) */
export const PERF_MAX_YEARS = 10;
/** 공고는 낙찰보다 먼저 나오므로 낙찰 기간보다 이만큼 앞선 주부터 받는다 */
export const NOTICE_LEAD_WEEKS = 13;
export const BUCKET = "bidmate-awards";

/** 업무 구분. 외자(해외 조달 물품)는 2026-11-29부터 받는다 (주에 몇 건뿐이라 통계 묶음은 따로 두지 않는다) */
export type AwardBiz = "용역" | "공사" | "물품" | "외자";
/** 기초금액·낙찰률 통계를 내는 국내 업무 */
export type DomesticBiz = "용역" | "공사" | "물품";
export const OPS: Record<DomesticBiz, string> = { 용역: "Servc", 공사: "Cnstwk", 물품: "Thng" };
/** 낙찰·개찰결과·예비가격·공고를 받는 오퍼레이션 접미어 (국내 + 외자) */
export const FRGN_OP = "Frgcpt";
export const AWARD_OPS = [...Object.values(OPS), FRGN_OP];
export const BIZ_OF_OP: Record<string, AwardBiz> = { Servc: "용역", Cnstwk: "공사", Thng: "물품", Frgcpt: "외자" };

/**
 * 주소 → "시·도 시·군·구" (예: "서울특별시 강남구 역삼로 172" → "서울 강남구"). 도로명·번지는 남기지 않는다.
 * 낙찰자 소재지 분포에만 쓴다 (대표자명·전화번호는 받지 않는다, 2026-11-29 사용자 요청)
 */
export function regionOfAddress(addr: string | undefined): string {
  const t = (addr ?? "").replace(/\s+/g, " ").trim().split(" ");
  const sido = sidoShort(t[0] ?? "");
  if (!sido) return "";
  if (sido === "세종") return "세종";
  const gu = t[1] && /(시|군|구)$/.test(t[1]) ? t[1] : "";
  // "경기도 성남시 분당구"처럼 시 아래 구가 있으면 시까지만 (구까지 가면 표본이 너무 잘게 나뉜다)
  return gu ? `${sido} ${gu}` : sido;
}

const SIDO: [RegExp, string][] = [
  [/^서울/, "서울"], [/^부산/, "부산"], [/^대구/, "대구"], [/^인천/, "인천"], [/^광주/, "광주"], [/^대전/, "대전"], [/^울산/, "울산"], [/^세종/, "세종"],
  [/^경기/, "경기"], [/^강원/, "강원"], [/^충(청)?북/, "충북"], [/^충(청)?남/, "충남"], [/^전(라)?북|^전북/, "전북"], [/^전(라)?남/, "전남"],
  [/^경(상)?북/, "경북"], [/^경(상)?남/, "경남"], [/^제주/, "제주"],
];
/** 시·도 이름을 두 글자로 (서울특별시 → 서울, 전북특별자치도 → 전북). 모르면 "" */
export function sidoShort(name: string): string {
  for (const [re, v] of SIDO) if (re.test(name)) return v;
  return "";
}

/** 샤드 파일의 열 순서 */
export const SHARD_COLS = [
  "bizno", "winner", "no", "ord", "biz", "title", "agency", "amount", "rate", "date", "bidders",
  "method", "price", "clsNo", "clsNm", "mid", "lrg", "work", "region", "lic", "base", "plnprc",
  "lwlt", "rng", "basis", "top", "wrg", "lot",
] as const;
/** 개찰 순위 몇 위까지 저장하는지 (2026-11-18 사용자 요청) */
export const RANK_TOP = 5;
/** 개찰 순위 한 줄: [순위, 사업자번호, 업체명, 투찰금액(원), 투찰률(%)] */
export type TopBidder = [rank: number, bizno: string, name: string, amount: number, rate: number];
export type ShardRow = [
  bizno: string, winner: string, no: string, ord: string, biz: AwardBiz, title: string, agency: string,
  /** 낙찰금액(원) */ amount: number, /** 낙찰률(%), 없으면 0 */ rate: number, /** 최종낙찰일 YYYY-MM-DD */ date: string,
  /** 참가업체 수 */ bidders: number, /** 계약방법 (일반경쟁 등 + 낙찰방법) */ method: string, /** 추정가격(원) */ price: number,
  clsNo: string, clsNm: string, mid: string, lrg: string, /** 공사 주공종 */ work: string,
  /** 참가가능지역 (여러 곳이면 쉼표) */ region: string, /** 업종제한 (여러 곳이면 쉼표) */ lic: string,
  /** 기초금액(원), 없으면 0 */ base: number, /** 예정가격(원), 없으면 0 */ plnprc: number,
  /** 낙찰하한율(%), 없으면 0 */ lwlt: number, /** 예비가격 범위 (예: "-2~+2"), 없으면 "" */ rng: string,
  /** 적격심사 기준 (행자부·조달청 등), 없으면 "" */ basis: string,
  /** 개찰 순위 1~5위, 아직 안 받았거나 참가 1곳이면 [] */ top: TopBidder[],
  /** 낙찰자 소재지 "시·도 시·군·구" (regionOfAddress). 2026-11-29 이전 낙찰 원자료에는 없다 */ wrg?: string,
  /** 물품 공고의 분류(몫)가 둘 이상일 때 이 낙찰 줄의 품목 이름. 2026-12-11 이후 */ lot?: string,
];

/** 개찰 순위 원자료 형식 버전. 2: 비고(낙찰하한선 미달·협상평가부적격자 등)·투찰 일시·협상 평가점수, 참가업체 전체의 비고별 수 (2026-11-29) */
export const RANK_V = 2;
/**
 * 개찰 순위 원자료 한 줄 (raw/rank). 순위가 0이면 순위 없이 끝난 업체(협상평가부적격자 등, 협상 공고만 싣는다).
 * [분류, 재입찰, 순위, 사업자번호, 업체명, 투찰금액, 투찰률, 추첨번호1, 추첨번호2, 비고, 투찰 일시, 가격 평가점수, 기술 평가점수, 종합 평가점수]
 */
export type RankRawRow = [
  clsfc: string, rbid: string, rank: number, bizno: string, name: string, amount: number, rate: number, drw1: number, drw2: number,
  note?: string, bidAt?: string, priceScore?: number, techScore?: number, totalScore?: number,
];
/** 개찰 순위 원자료 한 공고: [공고번호, 차수, 줄, 비고별 업체 수 (참가업체 전체, RANK_V 2부터. 있으면 v2)] */
export type RankRawEntry = [no: string, ord: string, rows: RankRawRow[], notes?: Record<string, number>];

/** 개찰 결과 진행 구분 (raw/open): 0 개찰완료, 1 유찰, 2 그 밖 (재입찰 진행 등) */
export type OpenState = 0 | 1 | 2;
/**
 * 개찰결과 목록 원자료 한 줄 (raw/open, 낙찰정보서비스 getOpengResultListInfo{op}, 2026-11-29부터)
 * [공고번호, 차수, 분류, 재입찰 번호, 공고명, 수요기관, 개찰일 YYYY-MM-DD, 참가업체 수, 진행 구분, 개찰 결과 내용(유찰 사유 등)]
 */
export type OpenRawRow = [no: string, ord: string, clsfc: string, rbid: string, title: string, agency: string, date: string, bidders: number, state: OpenState, reason: string];

export interface ShardFile { v: 1; cols: readonly string[]; rows: ShardRow[] }

/** 사업자번호 → 샤드 번호 (0000~9999). 앞 3자리(세무서)는 지역에 몰려 크기가 고르지 않아 일련번호 부분을 쓴다 */
export const shardOf = (bizno: string) => bizno.replace(/\D/g, "").padStart(10, "0").slice(5, 9);

export interface AwardMeta {
  builtAt: string;
  /** 낙찰 자료 범위 YYYY-MM-DD (최종낙찰 등록일 기준 주) */
  from: string;
  to: string;
  /** 업무마다 받은 낙찰 주 수 / 받아야 할 주 수 (가장 적은 업무 기준) */
  weeks: number;
  totalWeeks: number;
  /** 낙찰·공고·지역·업종 자료를 저장 기간을 모두 받았는지 */
  complete: boolean;
  rows: number;
  /** 저장소에 쌓인 나라장터 공고 수 (공고번호 기준, 낙찰 기간보다 몇 주 앞선 공고까지) */
  notices?: number;
  /** 아파트(K-apt) 공고 중 이 나라장터 공고와 번호가 겹치는 수 (누적입찰공고에서 한 번만 센다) */
  aptDup?: number;
  /** 개찰 순위(1~5위)를 받은 낙찰 주 수 (업무별 주 합 / 3), 없으면 0 */
  rankWeeks?: number;
  /** R2에 올린 파일 크기 합 (바이트) */
  bytes: number;
}

/** 이 기간(YYYY-MM-DD 이후)의 자료가 다 있으면 true: 마지막으로 받은 범위가 그 날짜를 덮는지 본다 */
export const metaCovers = (m: AwardMeta | null | undefined, since: string) =>
  !!m && (m.complete || (m.from <= since && m.weeks > 0));

/* ---------- 주 단위 ---------- */

export const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
export const iso = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const parse = (s: string) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));

/** 그 날이 속한 주의 월요일 (YYYYMMDD) */
export function mondayOf(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return ymd(t);
}

export const addDays = (s: string, n: number) => ymd(new Date(parse(s).getTime() + n * 86400e3));

/** from 주부터 to 주까지 월요일 목록 (YYYYMMDD) */
export function weeksBetween(fromMonday: string, toMonday: string): string[] {
  const out: string[] = [];
  for (let w = fromMonday; w <= toMonday; w = addDays(w, 7)) out.push(w);
  return out;
}

/** 오늘(KST) 기준 낙찰 수집 첫 주: AWARD_YEARS년 전 같은 날이 속한 주 */
export function awardStartWeek(todayKst: Date, years = AWARD_YEARS): string {
  const d = new Date(todayKst);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return mondayOf(d);
}

export const kstNow = () => new Date(Date.now() + 9 * 3600e3);

/* ---------- 계약방법 ---------- */

export type RateMethod = "적격심사" | "협상에 의한 계약";
export function rateMethodOf(method?: string): RateMethod | undefined {
  if (!method) return undefined;
  if (/협상/.test(method)) return "협상에 의한 계약";
  if (/적격/.test(method)) return "적격심사";
  return undefined;
}

/** 업종제한 문자열의 첫 업종명 ("의료기기판매업/5312, ..." → "의료기기판매업") */
export const firstLicense = (lic?: string) => (lic ?? "").split(/\s*,\s*/)[0]?.replace(/\/\d+$/, "").trim() ?? "";

/** 메인 현황 줄 누적 건수 (빌드 때 bids.json 에 담는다) */
export interface AwardCount {
  /** 나라장터 낙찰 누적 */
  rows: number;
  builtAt: string;
  /** 나라장터 공고 누적, 공동주택 입찰공고와 겹치는 번호 수 */
  notices?: number;
  aptDup?: number;
  /** 아파트(K-apt) 공고·낙찰 누적 */
  aptNotices?: number;
  aptAwards?: number;
}
