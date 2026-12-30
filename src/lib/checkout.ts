"use client";

/**
 * 이용권 구매 (포트원 V2 결제창, 중계 서버 ?account=checkout·confirm).
 * 결제대행사(나이스페이먼츠·NHN KCP 등)는 포트원 콘솔의 '채널'로 고른다. 대행사를 바꿔도 이 코드는 그대로이고 채널 키만 바꾼다.
 * 순서: 구매 화면 /checkout 에서 이용권 고르기 → 서버가 주문(금액은 서버 설정 값)을 만든다 → 포트원 결제창
 * → 결제가 끝나면 /checkout/success?paymentId= 로 와서(PC는 바로, 휴대폰은 결제창이 돌려보냄) 서버가 포트원에 결제 상태·금액을 확인
 * → 이용권이 바로 이용 중이 된다. 실패·취소면 결제창이 code·message 를 함께 준다.
 * 결제 키는 저장소 Secrets(PORTONE_STORE_ID·PORTONE_CHANNEL_KEY·PORTONE_API_SECRET) → Worker 비밀값으로만 둔다. 없으면 구매 화면이 '준비 중'.
 */
import { kstToday } from "./usagePeriod";
import { TRIAL_LIMIT_ENABLED } from "./trialLimit";
import type { AccountState } from "./account";
import type { BuyPlanId, PurchasePlan } from "./purchase";

export interface CheckoutInfo {
  ready: boolean;
  /** 이용 중인 매월 정기결제 (없으면 null) */
  sub?: import("./account").SubInfo | null;
  withdraw?: boolean;
  test: boolean;
  suspended?: boolean;
  plans: Record<BuyPlanId, PurchasePlan & { price: number }>;
  /** 결제는 됐는데 성공 화면에 오지 못해 이번에 처리한 주문 (done = 이용권 적용, refunded = 자동 취소) */
  settled?: SettledOrder[];
  /** 30분 안에 결제를 마친 이용권 (같은 결제 반복 방지 안내) */
  recent?: { plan: string; at: string; end: string } | null;
}

/** 정기결제 첫 결제 결과 (이용권을 쓰는 중이면 첫 결제는 다음 결제일이라 없다) */
export interface SubCharge { amount: number; start: string; end: string; paymentId: string; method: string }

/**
 * 매월 정기결제 카드 등록 → 서버 확인(첫 달 결제). mode card = 카드만 바꾸기.
 * PC는 결제창이 닫히면 결과가 오고, 휴대폰은 결제창이 /checkout/success?sub=1&billingKey= 로 돌려보낸다 (CheckoutSuccess 가 마무리).
 * 결과: done(끝남, charged = 첫 결제) · moved(휴대폰, 다른 화면으로 이동) · 오류는 throw
 */
export async function registerCard(call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>, opt: { plan?: BuyPlanId; amount?: number; mode: "new" | "card" }): Promise<{ state: "done"; charged: SubCharge | null } | { state: "moved" } | { state: "closed"; message: string }> {
  const o = await call<{ storeId: string; channelKey: string; issueId: string; issueName: string; customer: Record<string, string> }>("sub-start", { plan: opt.plan, amount: opt.amount, agree: opt.mode === "new" ? true : undefined, mode: opt.mode });
  const PortOne = await loadPortOne();
  const r = await PortOne.requestIssueBillingKey({
    storeId: o.storeId,
    channelKey: o.channelKey,
    billingKeyMethod: "CARD",
    issueId: o.issueId,
    issueName: o.issueName,
    customer: o.customer,
    redirectUrl: siteUrl(`/checkout/success?sub=${opt.mode}`),
  });
  if (!r) return { state: "moved" };
  if (r.code || !r.billingKey) return { state: "closed", message: r.message || r.pgMessage || "카드 등록을 마치지 못했습니다. 금액은 청구되지 않았습니다." };
  const j = await call<{ charged: SubCharge | null }>("sub", { billingKey: r.billingKey });
  return { state: "done", charged: j.charged ?? null };
}

export interface SettledOrder { orderId: string; status: "done" | "refunded" | "refund-failed"; plan: string; amount: number; start?: string; end?: string; refundReason?: string }

export interface Order { orderId: string; amount: number; orderName: string; storeId: string; channelKey: string; test: boolean; customerName: string; customerEmail: string }

export interface ConfirmedOrder { orderId: string; plan: BuyPlanId; amount: number; start: string; end: string; method?: string; receipt?: string; approvedAt?: string }

const SDK = "https://cdn.portone.io/v2/browser-sdk.js";

/** 결제창 결과 (PC). code 가 있으면 실패·취소 */
export interface PayResult { paymentId?: string; txId?: string; code?: string; message?: string; pgMessage?: string }
/** 카드 등록창 결과 (PC). code 가 있으면 실패·취소 */
export interface IssueResult { billingKey?: string; code?: string; message?: string; pgMessage?: string }
type PortOneSdk = { requestPayment: (o: Record<string, unknown>) => Promise<PayResult | undefined>; requestIssueBillingKey: (o: Record<string, unknown>) => Promise<IssueResult | undefined> };

let loading: Promise<PortOneSdk> | null = null;
/** 포트원 SDK 스크립트를 한 번만 불러온다 */
export function loadPortOne(): Promise<PortOneSdk> {
  const w = window as unknown as { PortOne?: PortOneSdk };
  if (w.PortOne) return Promise.resolve(w.PortOne);
  loading ??= new Promise<PortOneSdk>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SDK;
    s.async = true;
    s.onload = () => (w.PortOne ? resolve(w.PortOne) : reject(new Error("결제창을 불러오지 못했습니다.")));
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
 * - pay-failed: 매월 정기결제 결제일 청구 실패 (카드 변경 안내)
 * 정기결제가 이용 중이면 이용권이 곧 끝난다는 안내는 하지 않는다 (자동으로 이어진다)
 */
export type BuyReason = "trial-done" | "pass-ended" | "pass-ending" | "quota-done" | "pay-failed";

export function buyReason(acc: AccountState, today = kstToday()): { reason: BuyReason; end?: string; plan?: string } | null {
  if (acc.status !== "in" || !acc.usage) return null;
  const u = acc.usage;
  const a = acc.usageAnalysis;
  if (u.admin || acc.member?.status === "suspended") return null;
  const sub = acc.sub;
  if (sub?.status === "past_due") return { reason: "pay-failed", plan: sub.plan, end: sub.nextPay };
  const full = (x?: typeof u) => !!x && x.quota !== null && x.quota !== undefined && (x.count ?? x.used.length) >= x.quota;
  if (u.mode === "paid") {
    if (sub?.status !== "active" && u.end && u.end >= today && daysLeft(today, u.end) <= 7) return { reason: "pass-ending", end: u.end, plan: u.plan };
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
