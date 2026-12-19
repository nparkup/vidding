/**
 * 공동주택(아파트) 입찰공고 한 건. 수집: src/lib/kapt/client.ts (국토교통부_공동주택 입찰공고·입찰결과공지 정보제공 서비스),
 * 화면: /apt-bids. 브라우저에서도 쓰므로 서버 전용 모듈을 쓰지 않는다.
 * 응찰업체 담당자 이름·전화는 받지도 저장하지도 않는다.
 */
import type { AptPriceModel } from "./aptPrice";

/** 화면에서 고르는 분야 (K-apt 입찰분류 기준) */
export const APT_CATEGORIES = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "기타 용역", "주택관리(위탁)", "공사", "물품·기타"] as const;
export type AptCategory = (typeof APT_CATEGORIES)[number];

export interface AptPrior {
  /** 낙찰(경쟁입찰) 또는 수의계약 */
  via?: "낙찰" | "수의계약";
  /** 직전 낙찰 공고명 / 수의계약 계약명 */
  title: string;
  /** 낙찰금액·계약금액(원) */
  amount: number;
  /** 수의계약 업체명 (대표자·주소·전화는 저장하지 않는다) */
  company?: string;
  /** 계약기간 YYYY-MM-DD */
  start?: string;
  end?: string;
  /** 그 공고의 입찰 마감일 또는 수의계약 계약일 (YYYY-MM-DD) */
  closedAt?: string;
}

/** 비슷한 단지 최근 낙찰로 정한 기준 금액 (직전 계약이 없을 때) */
export interface AptRefBase {
  /** 기준 금액(원) */
  amount: number;
  /** 어떤 묶음을 썼는지 한 줄 (예: "서울 강남구 · 청소 · 450~900세대 단지") */
  basis: string;
  /** 비교한 단지 수 */
  n: number;
  /** 계산 방법: 세대당 금액 가운데 값 × 이 단지 세대수 / 단지 낙찰금액 가운데 값 */
  how: "세대당" | "단지";
  /** 이 단지 세대수 (알 때) */
  households?: number;
  /** 세대당 금액 가운데 값 (how 가 세대당일 때) */
  perHousehold?: number;
  /** 비교한 낙찰 기간 YYYY-MM ~ YYYY-MM */
  from?: string;
  to?: string;
  /** 비교한 단지 예시 (최근순 최대 5곳) */
  examples?: { apt: string; amount: number; date: string; households?: number }[];
}

export interface AptBid {
  /** K-apt 입찰번호 */
  no: string;
  aptCode: string;
  /** 단지명 ("(입대의)"가 붙으면 입주자대표회의 명의) */
  apt: string;
  /** 시·도 (K-apt 표기, 예: 서울, 경기, 전남광주) */
  region: string;
  title: string;
  content?: string;
  /** 민간 전자입찰 공고면 그 시스템의 공고 주소 */
  link?: string;
  category: AptCategory;
  /** 입찰분류 원문 (예: 사업자 · 용역 · 청소) */
  classLabel: string;
  /** 공고일 YYYY-MM-DD */
  postedAt: string;
  /** 입찰 마감 ISO (KST) */
  closeAt: string;
  /** 신규공고·수정공고·재공고 */
  state: string;
  /** 일반경쟁·제한경쟁·지명경쟁 */
  kind?: string;
  /** 적격심사·최저낙찰 등 */
  award?: string;
  /** 전자입찰·직접입찰 */
  way?: string;
  /** 입찰 시스템 (K-APT, 조달청, 민간 전자입찰 이름) */
  system?: string;
  urgent?: boolean;
  briefingAt?: string;
  briefingPlace?: string;
  docs?: string;
  docsBy?: string;
  guarantee?: boolean;
  payTerms?: string;
  /** 첨부파일 번호 (aptFileUrl) */
  files?: string[];
  /** 첨부파일 이름 (files 와 같은 순서, 모르면 ""). 빌드 때 K-apt 내려받기 응답 머리의 파일명으로 채운다 (attachAptFileNames) */
  fileNames?: string[];
  /** 같은 단지·같은 분야의 직전 낙찰 (입찰결과공지) */
  prior?: AptPrior;
  /** 이번 계약기간(개월): 공고 내용 또는 공고문 첨부에서 읽은 값. 빌드 때 attachAptNoticeMonths 가 붙인다 */
  months?: number;
  monthsFrom?: "공고 내용" | "공고문 첨부";
  /**
   * 같은 단지 직전 계약(prior)이 없을 때 대신 쓰는 기준 금액: 같은 지역·비슷한 세대수·같은 업종 단지의 최근 낙찰.
   * 빌드 때 src/lib/kapt/refBase.ts 가 붙인다. 화면은 prior 가 있으면 prior 를 먼저 쓴다.
   */
  ref?: AptRefBase;
  /** 낙찰 결과로 본 예측 (아파트 예측 화면). 빌드 때 src/lib/kapt/history.ts 가 붙인다 */
  history?: AptHistory;
}

/**
 * K-apt 분류에서 '주택관리업자' 입찰에 광고물·재활용품·헌옷 수거 같은 잡수입 계약도 섞여 있다.
 * 이런 계약과 관리·용역 계약은 금액과 업체가 전혀 달라 서로 비교하지 않는다.
 */
const SIDE = /(광고|전단|재활용|헌옷|의류|폐지|수거|알뜰|게시판|현수막|중고|고철)/;
export const isSideDeal = (title: string) => SIDE.test(title);

/**
 * K-apt 공개 화면(입찰 결과 상세)에서 모은 응찰 업체 한 곳: [업체명, 응찰금액(가려졌으면 0), 평가점수(없으면 0), 낙찰 1/0, 낙찰무효 1/0].
 * 수집: scripts/awards/aptBidders.ts (R2 apt/bidders/{연도}.json.gz). 사업자번호·대표자·전화는 화면 자료에 싣지 않는다.
 */
export type AptBidLine = [name: string, amount: number, score: number, win: 0 | 1, invalid: 0 | 1];

/** 지난 낙찰·수의계약 한 건 (업체는 이름만, 담당자 이름·전화는 받지 않는다) */
export interface AptPastDeal {
  no: string;
  via: "낙찰" | "수의계약";
  /** 입찰 마감일 또는 계약일 YYYY-MM-DD */
  date: string;
  title: string;
  /** 단지명 (비슷한 낙찰에만) */
  apt?: string;
  amount: number;
  /** 낙찰 업체·수의계약 업체 */
  winner?: string;
  /** 응찰 업체 수 (낙찰만, 응찰업체 조회로 센다) */
  bidders?: number;
  /** 응찰 업체 이름 (같은 단지 낙찰만). K-apt는 투찰금액·순위를 공개하지 않아 이름만 있다 */
  entrants?: string[];
  /** 응찰 업체별 응찰금액 (K-apt 공개 화면에서 모은 것, 같은 단지 낙찰만) */
  bids?: AptBidLine[];
  start?: string;
  end?: string;
}

export interface AptHistory {
  /** 같은 단지·같은 업종 지난 계약 (최근순) */
  same: AptPastDeal[];
  /** 같은 지역·같은 업종에서 금액이 비슷한 최근 낙찰 (같은 단지 제외, 최근순) */
  similar: AptPastDeal[];
  /** 경쟁 강도: 같은 단지·비슷한 낙찰의 응찰 업체 수 */
  competition?: { level: "낮음" | "보통" | "높음"; median: number; avg: number; n: number; text: string };
  /** 참가 예상 기업: 같은 단지·비슷한 낙찰에 응찰·낙찰한 업체 */
  likely?: { name: string; sameWins: number; sameBids: number; wins: number; bids: number }[];
  /** 업체별 같은 업종 공고 가장 최근 낙찰 (같은 단지 먼저, 없으면 다른 단지). src/lib/kapt/lastWin.ts */
  wins?: Record<string, import("./kapt/lastWin").LastWin>;
}

export interface AptBidsFile {
  builtAt: string;
  items: AptBid[];
  /** 직전 낙찰을 찾아본 낙찰 건수 (입찰결과공지, 최근 3개 연도) */
  awards?: number;
  /** 함께 찾아본 수의계약 건수 (수의계약 공지) */
  privates?: number;
  /** 입찰가격 예측 비율·검증 (src/lib/aptPrice.ts) */
  pricing?: AptPriceModel;
}

/** K-apt 지역 순서 (화면 선택지) */
export const APT_REGIONS = ["서울", "경기", "인천", "부산", "대구", "대전", "울산", "세종", "강원", "충북", "충남", "전북", "전남광주", "경북", "경남", "제주"];

/** K-apt 첨부파일 내려받기 */
export const aptFileUrl = (seq: string) => `https://www.k-apt.go.kr/bid/bidFileDownload.do?file_type=bid&file_num=${encodeURIComponent(seq)}`;
/** K-apt 입찰공고 상세 */
export const aptDetailUrl = (no: string) => `https://www.k-apt.go.kr/bid/bidDetail.do?bidNum=${encodeURIComponent(no)}`;

/** 계약기간(개월)을 공고 내용에서 찾는다: "계약기간 2026.01.01 ~ 2027.12.31", "계약기간: 2년", "용역기간 24개월" */
export function aptNoticeMonths(text?: string): number | undefined {
  if (!text) return undefined;
  // 첨부 공고문의 표는 값이 다음 줄에 오는 일이 많아 한 줄 더 본다
  const re = /(계약\s*기간|용역\s*기간|과업\s*기간|위탁\s*기간|관리\s*기간)([^\n]{0,80}(?:\n[^\n]{0,60})?)/g;
  for (const m of text.matchAll(re)) {
    const t = m[2];
    const d = t.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})\s*일?\D{0,6}?(?:~|∼|부터|-)\s*(20\d{2})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
    if (d) {
      const a = Date.UTC(+d[1], +d[2] - 1, +d[3]), b = Date.UTC(+d[4], +d[5] - 1, +d[6]);
      const mo = Math.round((b - a + 86_400_000) / (30.437 * 86_400_000));
      if (mo >= 1 && mo <= 60) return mo;
    }
    const mo = t.match(/(?<![\d.])(\d{1,2})\s*개월/);
    if (mo && +mo[1] >= 1 && +mo[1] <= 60) return +mo[1];
    const y = t.match(/(?<![\d.])([1-5])\s*년(?!\s*\d|\s*도|\s*차)/);
    if (y && +y[1] >= 1 && +y[1] <= 5) return +y[1] * 12;
  }
  return undefined;
}

/** 공동주택 용역·위탁 계약의 보통 계약기간 범위(개월). 공동주택 관리 용역은 1~2년, 위탁관리는 2~3년 계약이 대부분이다 */
const TYPICAL: Partial<Record<AptCategory, [number, number]>> = { "주택관리(위탁)": [12, 36] };

/**
 * 계약기간 변경 팝업에서 넣을 수 있는 범위. 공고 내용에 계약기간이 있으면 그 값으로 고정하고,
 * 없으면 업종의 보통 범위(용역 6~36개월, 위탁관리 12~36개월)에 같은 단지 지난 계약기간을 더해 넓힌다.
 */
export function aptPeriodRange(b: Pick<AptBid, "category" | "title" | "content" | "history" | "prior" | "months" | "monthsFrom">, monthsOf: (s?: string, e?: string) => number | undefined): { min: number; max: number; now?: number; basis: string } {
  const now = b.months ?? aptNoticeMonths(`${b.title}\n${b.content ?? ""}`);
  if (now) return { min: now, max: now, now, basis: `${b.monthsFrom === "공고문 첨부" ? "공고문 첨부" : "공고 내용"}의 계약기간 ${now}개월` };
  let [min, max] = TYPICAL[b.category] ?? [6, 36];
  const past = [b.prior && monthsOf(b.prior.start, b.prior.end), ...(b.history?.same ?? []).map((d) => monthsOf(d.start, d.end))].filter((x): x is number => !!x);
  const [t0, t1] = [min, max];
  for (const m of past) { min = Math.min(min, m); max = Math.max(max, m); }
  const wide = min !== t0 || max !== t1;
  return { min, max, basis: `${b.category} 계약의 보통 기간 ${t0}~${t1}개월${wide ? `, 같은 단지 지난 계약기간을 더해 ${min}~${max}개월` : ""}` };
}
