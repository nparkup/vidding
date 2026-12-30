"use client";

/**
 * 이용권 매월 정기결제 (스마트로 빌링 직접 연동, 중계 서버 ?account=checkout·sub-start, 결과는 서버 ?smartro-return).
 * 순서: 구매 화면 /checkout 에서 이용권 고르기·동의 → 서버가 발급 번호와 결제창 폼 값(금액은 서버 설정 값)을 준다
 * → 스마트로 카드 등록 결제창(SmartroPAY 스크립트) → 결제창이 결과를 중계 서버로 POST → 서버가 빌링키를 확인하고 첫 달 결제
 * → /checkout/success?sub=done 으로 돌아온다. 실패·취소면 ?sub=new&code=&message= 또는 결제창 중단 주소(StopUrl).
 * 결제 키는 저장소 Secrets(SMARTRO_MID·SMARTRO_MERCHANT_KEY·SMARTRO_SSP_MALL_ID) → Worker 비밀값으로만 둔다. 없으면 구매 화면이 '준비 중'.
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
}

/** 정기결제 첫 결제 결과 (이용권을 쓰는 중이면 첫 결제는 다음 결제일이라 없다) */
export interface SubCharge { amount: number; start: string; end: string; paymentId: string; method: string }

/** 서버 sub-start 응답: 스마트로 결제창 스크립트 주소와 폼 값 */
interface IssueForm { mode: "STG" | "REAL"; scriptPc: string; scriptMobile: string; fields: Record<string, string>; issueId: string }

type SmartroPay = { init: (o: { mode: string; actionUri: string }) => void; payment: (o: { FormId: string }) => void };

/** 휴대폰·태블릿이면 모바일 결제창 스크립트 */
const isMobile = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

let loading: { src: string; p: Promise<SmartroPay> } | null = null;
/** 스마트로 결제창 스크립트를 한 번만 불러온다 */
function loadSmartro(src: string): Promise<SmartroPay> {
  const w = window as unknown as { smartropay?: SmartroPay };
  if (loading?.src === src) return loading.p;
  const p = new Promise<SmartroPay>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => (w.smartropay ? resolve(w.smartropay) : reject(new Error("결제창을 불러오지 못했습니다.")));
    s.onerror = () => { loading = null; reject(new Error("결제창을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.")); };
    document.head.appendChild(s);
  });
  loading = { src, p };
  return p;
}

/**
 * 매월 정기결제 카드 등록 결제창 열기. mode card = 카드만 바꾸기.
 * 결제창이 결과를 중계 서버로 보내고, 서버가 빌링키 확인·첫 달 결제를 마친 뒤 이 사이트 결과 화면으로 돌려보낸다
 */
export async function registerCard(call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>, opt: { plan?: BuyPlanId; amount?: number; mode: "new" | "card" }): Promise<void> {
  const o = await call<IssueForm>("sub-start", { plan: opt.plan, amount: opt.amount, agree: opt.mode === "new" ? true : undefined, mode: opt.mode });
  const sp = await loadSmartro(isMobile() ? o.scriptMobile : o.scriptPc);
  document.getElementById("tranMgr")?.remove();
  const form = document.createElement("form");
  form.id = "tranMgr";
  form.name = "tranMgr";
  form.method = "post";
  form.style.display = "none";
  for (const [k, v] of Object.entries(o.fields)) {
    const i = document.createElement("input");
    i.type = "hidden";
    i.name = k;
    i.value = v;
    form.appendChild(i);
  }
  document.body.appendChild(form);
  sp.init({ mode: o.mode, actionUri: "/ssb/interface.do" });
  sp.payment({ FormId: "tranMgr" });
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
