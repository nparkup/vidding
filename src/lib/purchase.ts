/**
 * 이용권 구매(온라인 결제) 기간 계산. 중계 서버(worker/corp-lookup/account.ts ?account=checkout·confirm)와 구매 화면이 같이 쓴다. React를 쓰지 않는다.
 *
 * (2026-12-30부터 화면은 매월 정기결제(worker subscription.ts)만 쓴다. 아래 한 달 구매 규칙은 예전 주문 처리와 웹훅 복구에만 남아 있다)
 * 이용권은 한 번 결제할 때 한 달씩이다 (자동 결제 없음). 결제하면 바로 이용 중이 된다.
 * - 이용권이 없거나 끝났으면: 오늘부터 한 달 (예: 3월 15일 결제 → 4월 14일까지)
 * - 같은 이용권을 이용 중에 다시 사면(연장): 시작일은 그대로 두고 종료일만 한 달 뒤로 (한 달 건수가 새로 시작하는 날짜도 그대로)
 * - 다른 이용권으로 바꾸면(변경): 오늘부터 새 이용권 한 달 + 남은 기간을 금액 비율로 바꾼 날 수를 더한다
 *   (예: 라이트 29,000원을 10일 남기고 스탠다드 49,000원으로 바꾸면 10 × 29,000 ÷ 49,000 = 5일을 더 준다)
 */
import { activePlan, kstToday, nextDay, passLastDay, type BillingLike } from "./usagePeriod";

export type BuyPlanId = "lite" | "standard";
export const BUY_PLANS: BuyPlanId[] = ["lite", "standard"];
export const isBuyPlan = (v: unknown): v is BuyPlanId => v === "lite" || v === "standard";

const pad = (n: number) => String(n).padStart(2, "0");
const lastDayOf = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** n달 뒤 같은 날짜 (그달에 그 날짜가 없으면 그달 마지막 날) */
export function monthsLater(d: string, n: number): string {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12 + 1;
  return `${yy}-${pad(mm)}-${pad(Math.min(Number(d.slice(8, 10)), lastDayOf(yy, mm)))}`;
}

export function addDays(d: string, n: number): string {
  return new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
}

/** 시작일부터 n달 쓰는 이용권의 마지막 날 */
export const passEnd = (start: string, months: number) => addDays(monthsLater(start, months), -1);

export interface PurchasePlan {
  mode: "new" | "extend" | "switch";
  plan: BuyPlanId;
  start: string;
  end: string;
  /** 바꿀 때 이전 이용권 남은 기간을 바꿔 더한 날 수 */
  bonusDays: number;
  /** 지금 이용 중인 이용권 (없으면 null) */
  current: { plan: string; end: string } | null;
}

/**
 * 결제하면 바뀔 이용 기간. prices = 이용권 월 금액(VAT 포함, 관리자 페이지 설정 값).
 * 예전 이용권(무제한·월간·연간 결제)에서 바꾸면 금액 비율을 알 수 없어 남은 기간을 더하지 않는다.
 */
export function purchasePlan(billing: BillingLike | null | undefined, plan: BuyPlanId, prices: Record<BuyPlanId, number>, today = kstToday()): PurchasePlan {
  const cur = activePlan(billing, today);
  const last = cur ? passLastDay(billing, today) : null;
  if (!cur || !last) return { mode: "new", plan, start: today, end: passEnd(today, 1), bonusDays: 0, current: null };
  const current = { plan: cur, end: last };
  if (cur === plan) {
    const start = billing?.start && /^\d{4}-\d{2}-\d{2}$/.test(billing.start) ? billing.start : today;
    // 지금 종료일이 몇 달째 끝인지 찾아 한 달을 더한다 (시작일 날짜 기준이라 한 달 건수가 새로 시작하는 날이 바뀌지 않는다)
    // 종료일이 시작일 날짜 기준 달 끝과 맞지 않으면(관리자가 따로 정한 경우) 종료일 다음 날부터 한 달
    let k = 1;
    while (passEnd(start, k) < last && k < 600) k++;
    const end = passEnd(start, k) === last ? passEnd(start, k + 1) : passEnd(nextDay(last), 1);
    return { mode: "extend", plan, start, end, bonusDays: 0, current };
  }
  const left = last > today ? Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${nextDay(today)}T00:00:00Z`)) / 86400_000) + 1 : 0;
  const oldPrice = isBuyPlan(cur) ? prices[cur] : 0;
  const bonusDays = oldPrice > 0 && prices[plan] > 0 ? Math.floor((left * oldPrice) / prices[plan]) : 0;
  return { mode: "switch", plan, start: today, end: addDays(passEnd(today, 1), bonusDays), bonusDays, current };
}

/** 주문 번호(포트원 paymentId): 영문 소문자·숫자만, 대행사 주문번호 길이 한도(64자) 안 */
export const ORDER_ID = /^bm[0-9a-z]{8,40}$/;
