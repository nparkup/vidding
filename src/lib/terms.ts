/**
 * 이용약관 판 정보 (src/app/(site)/terms/page.tsx).
 * 문구를 바꾸면 TERMS_VERSION 을 그날 날짜로 올린다. 회원가입 때 동의한 판이 members/{회원 ID}.json consent.terms 에 남는다 (worker account.ts).
 */
export const TERMS_VERSION = "2026-12-30";
/** 결제 후 이 날짜 안에, 이용권 건수를 하나도 쓰지 않았으면 청약을 철회(전액 환불)할 수 있다 (전자상거래법 제17조) */
export const WITHDRAW_DAYS = 7;
