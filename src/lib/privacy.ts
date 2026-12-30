/**
 * 개인정보처리방침 판 정보 (src/app/(site)/privacy/page.tsx).
 * 문구를 바꾸면 PRIVACY_VERSION 을 그날 날짜로 올린다. 회원가입 때 동의한 판이 members/{사업자번호}.json consent 에 남는다 (worker account.ts).
 */
export const PRIVACY_VERSION = "2026-12-30";

/** 고객·개인정보 문의 메일. 사이트 곳곳과 약관·처리방침이 이 값 하나를 쓴다 (예전 저장소 변수 APPLY_EMAIL 은 쓰지 않음) */
export const CONTACT_EMAIL = "help@bidmatrix.co.kr";

/** 운영자 정보(사업자 등록 정보). 푸터와 개인정보처리방침이 같이 쓴다. 비어 있는 값은 개인정보처리방침에 "기재 예정"으로 나온다 */
export const OPERATOR = {
  /** 상호 */
  company: "비비디그라운드(Vivi:D ground)",
  /** 대표자 */
  ceo: "김지선",
  /** 사업자등록번호 */
  bizNo: "349-39-01700",
  /** 사업장 주소 */
  address: "서울특별시 성동구 아차산로 107, 4층 402호 (성수동2가)",
  /** 통신판매업 신고번호 (비어 있으면 표시하지 않음) */
  mailOrder: "",
  /** 개인정보 보호책임자 성명 (직책은 적지 않음, 사용자 요청 2026-12-30) */
  officer: "박영환",
  /** 개인정보 문의 메일 */
  email: CONTACT_EMAIL,
};

/** 결제 기록 법정 보존 기간 (전자상거래 등에서의 소비자보호에 관한 법률 시행령 제6조: 대금결제·재화 공급 기록 5년) */
export const BILLING_RETAIN_YEARS = 5;
/** 백업본 보관: 매일 백업 14개, 매달 1일 백업 3개 → 지운 자료도 백업본에서는 최대 약 90일 남는다 */
export const BACKUP_DAILY_KEEP = 14;
export const BACKUP_MONTHLY_KEEP = 3;
