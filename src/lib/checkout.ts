"use client";

/**
 * 이용권 구매 (토스페이먼츠 결제창, 중계 서버 ?account=checkout·confirm).
 * 순서: 구매 화면 /checkout 에서 이용권 고르기 → 서버가 주문(금액은 서버 설정 값)을 만든다 → 토스페이먼츠 결제창
 * → 결제 성공 시 /checkout/success?paymentKey=&orderId=&amount= 로 돌아와 서버에 승인 요청 → 이용권이 바로 이용 중이 된다.
 * 실패·취소 시 /checkout/fail?code=&message=&orderId=.
 * 결제 키는 저장소 Secrets(TOSS_CLIENT_KEY·TOSS_SECRET_KEY) → Worker 비밀값으로만 둔다. 키가 없으면 구매 화면이 '준비 중'을 보여 준다.
 */
import { kstToday } from "./usagePeriod";
import { TRIAL_LIMIT_ENABLED } from "./trialLimit";
import type { AccountState } from "./account";
import type { BuyPlanId, PurchasePlan } from "./purchase";

export interface CheckoutInfo {
  ready: boolean;
  test: boolean;
  suspended?: boolean;
  plans: Record<BuyPlanId, PurchasePlan & { price: number }>;
}

export interface Order { orderId: string; amount: number; orderName: string; customerKey: string; clientKey: string; test: boolean; customerName: string; customerEmail: string }

export interface ConfirmedOrder { orderId: string; plan: BuyPlanId; amount: number; start: string; end: string; method?: string; receipt?: string; approvedAt?: string }

const SDK = "https://js.tosspayments.com/v2/standard";

type TossPayment = { requestPayment: (o: Record<string, unknown>) => Promise<void> };
type TossFn = (clientKey: string) => { payment: (o: { customerKey: string }) => TossPayment };

let loading: Promise<TossFn> | null = null;
/** 토스페이먼츠 SDK 스크립트를 한 번만 불러온다 */
export function loadToss(): Promise<TossFn> {
  const w = window as unknown as { TossPayments?: TossFn };
  if (w.TossPayments) return Promise.resolve(w.TossPayments);
  loading ??= new Promise<TossFn>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.async = true;
    s.onload = () => (w.TossPayments ? resolve(w.TossPayments) : reject(new Error("결제창을 불러오지 못했습니다.")));
    s.onerror = () => { loading = null; reject(new Error("결제창을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.")); };
    document.head.appendChild(s);
  });
  return loading;
}

/** 이 사이트 안 절대 주소 (GitHub Pages 하위 경로 포함) */
export const siteUrl = (path: string) => `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}${path}`;

/** 구매 화면 주소 */
export const checkoutHref = (plan?: BuyPlanId) => (plan ? `/checkout?plan=${plan}` : "/checkout");

/**
 * 구매 안내가 필요한 회원 상태. 사이트 곳곳(상단 띠, 마이페이지, 예측·분석 화면)이 같은 판정을 쓴다.
 * - trial-done: 무료 체험 건수(공고 예측 또는 입찰 분석)를 모두 씀 (무료 체험 제한이 켜져 있을 때만)
 * - pass-ended: 산 이용권이 끝나 무료 체험으로 돌아옴
 * - pass-ending: 이용권 종료일이 7일 안
 * - quota-done: 이용권 이번 달 건수를 모두 씀
 */
export type BuyReason = "trial-done" | "pass-ended" | "pass-ending" | "quota-done";

export function buyReason(acc: AccountState, today = kstToday()): { reason: BuyReason; end?: string; plan?: string } | null {
  if (acc.status !== "in" || !acc.usage) return null;
  const u = acc.usage;
  const a = acc.usageAnalysis;
  if (u.admin || acc.member?.status === "suspended") return null;
  const full = (x?: typeof u) => !!x && x.quota !== null && x.quota !== undefined && (x.count ?? x.used.length) >= x.quota;
  if (u.mode === "paid") {
    if (u.end && u.end >= today && daysLeft(today, u.end) <= 7) return { reason: "pass-ending", end: u.end, plan: u.plan };
    if (full(u) || (a?.mode === "paid" && full(a))) return { reason: "quota-done", plan: u.plan };
    return null;
  }
  const p = acc.pass;
  if (p && p.end && p.end < today && ["active", "expired", "cancelled"].includes(p.status)) return { reason: "pass-ended", end: p.end, plan: p.plan };
  if (TRIAL_LIMIT_ENABLED && (full(u) || full(a))) return { reason: "trial-done" };
  return null;
}

const daysLeft = (today: string, end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000);

/** 2026-03-15 → 3월 15일 */
export const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
/** 2026-03-15 → 2026.03.15 */
export const dot = (d: string) => (d ? `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : "");
