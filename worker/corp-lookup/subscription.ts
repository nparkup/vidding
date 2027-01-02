/**
 * 이용권 매월 정기결제(자동결제) — 스마트로 빌링 직접 연동 (smartro.ts) (사용자 결정 2026-12-30: 요금제는 매월 정기결제, PG는 스마트로만).
 * account.ts(?account=sub·sub-start·sub-cancel·sub-resume·sub-plan), index.ts(?smartro-return, 매일 예약 작업 chargeDueSubs), mailing.ts(?mailing=billing) 가 쓴다.
 *
 * 흐름
 * 1. 구매 화면에서 이용권을 고르고 정기결제에 동의 → sub-start 가 발급 번호(Moid)를 만들고 스마트로 결제창 폼 값을 준다
 * 2. 스마트로 카드 등록 결제창(SmartroPAY 스크립트)에서 카드 등록
 * 3. 결제창이 결과를 이 서버 ?smartro-return 으로 POST 한다. 상점키로 빌링키를 풀고 스마트로 검증값·발급 번호·회원 ID 가 맞을 때만 쓴다
 * 4. 이용 중인 이용권이 없으면 바로 첫 달을 청구하고, 있으면(예전 한 달 구매·관리자 지정) 그 이용권이 끝난 다음 날 첫 청구
 * 5. 매일 0시 10분(한국) 예약 작업이 결제일이 된 회원을 청구한다. 실패하면 다음 날·그다음 날 다시 시도(모두 3번), 그래도 안 되면 정기결제를 끝낸다
 *    결제가 안 된 동안 이용권은 결제일 전날로 끝나 무료 체험으로 돌아가고, 카드를 바꾸면 바로 다시 청구한다
 * 6. 해지(sub-cancel)는 다음 결제부터 멈춘다. 이미 결제한 달은 끝까지 쓰고, 결제일 전에는 해지를 되돌릴 수 있다(sub-resume). 결제일이 지나면 빌링키를 지운다
 * 7. 이용권 변경(sub-plan)은 다음 결제일부터 새 이용권·금액
 *
 * 이용 기간: 첫 결제일(anchor) 날짜 기준 한 달씩. n번째 결제 → anchor + n달 ~ anchor + n+1달 전날. billing.start 는 anchor 로 두어
 * 한 달 건수가 새로 시작하는 날짜(usagePeriod)가 결제일과 같다.
 *
 * R2: subs/{회원 ID}.json (암호화 경로, sealed.ts), subs-issue/{발급 번호}.json(결제창 결과 → 회원, 1시간). 결제 한 번마다 orders/{결제 번호}.json(kind: sub)·orders-m/ 색인.
 * 결제 결과를 모르는 청구(통신 오류)는 orders 상태 unknown, 정기결제 paying 이 남아 다시 청구하지 않는다 — 관리자 결제정보에서 결과를 정한다(payops.ts)
 *
 * 안전 장치
 * - 정기결제 상태를 바꾸는 일은 모두 회원별 잠금(withSubLock) 안에서, 잠근 뒤 다시 읽은 값으로 한다
 * - 금액은 회원이 동의한 금액(price)보다 많이 청구하지 않는다. 요금을 올려도 기존 정기결제는 동의한 금액 그대로 (전자상거래법 제13조 제6항: 증액은 동의 필요)
 * - 테스트 MID 로 만든 정기결제(test)는 운영 MID 로 바뀌면 청구하지 않고 끝낸다
 * - 지우지 못한 빌링키는 subs-del/ 에 두고 매일 다시 지운다
 */
import { kstToday, nextDay, passLastDay, type BillingLike } from "../../src/lib/usagePeriod";
import { isBuyPlan, monthsLater, passEnd, type BuyPlanId } from "../../src/lib/purchase";
import { planName } from "../../src/lib/plans";
import { readSiteConfig, type AdminBucket } from "./admin";
import { metricsStub } from "./metrics";
import { clearTry, takeTry } from "./security";
import { deleteBill, issueForm, payBill, readIssueResult, OK_ISSUE, smartroReady, smartroTest, type SmartroEnv } from "./smartro";

export type SubEnv = SmartroEnv;

type O = Record<string, unknown>;
const readJson = async <T = O>(bucket: AdminBucket, key: string): Promise<T | null> => {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T; } catch { return null; }
};
const putJson = (bucket: AdminBucket, key: string, v: unknown) => bucket.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });
const nowIso = () => new Date().toISOString();
const rand = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, "0")).join("");

/** 결제일에 청구를 시도하는 횟수 (결제일·다음 날·그다음 날) */
export const SUB_TRIES = 3;
/** 카드 등록창 발급 번호 유효 시간 */
const ISSUE_TTL_MS = 60 * 60_000;

export type SubStatus = "active" | "canceled" | "past_due" | "ended";
export interface Sub {
  mid: string;
  plan: BuyPlanId;
  /** 다음 결제부터 바뀔 이용권 */
  nextPlan?: BuyPlanId;
  /** 회원이 동의한 한 달 금액 (지금 이용권·바꿀 이용권). 이보다 많이 청구하지 않는다 */
  price?: number;
  nextPrice?: number;
  /** 테스트 MID 로 만든 정기결제 */
  test?: boolean;
  /** 카드 등록이 안 된 까닭 (결과 화면이 한 시간 안에 읽는다) */
  issueMsg?: { at: string; text: string };
  status: SubStatus;
  billingKey?: string;
  card?: string;
  /** 첫 결제일 (이용 기간 기준 날짜) */
  anchor?: string;
  /** 다음 결제 차례 (anchor 부터 몇 번째 달) */
  cycle?: number;
  /** 다음 결제일 (한국 날짜) */
  nextPay?: string;
  /** 이번 결제일 실패 횟수 */
  fails?: number;
  lastTry?: string;
  lastError?: string;
  /** 청구 중인 결제 번호 (작업이 중간에 끊겼을 때 다시 청구하기 전에 이 결제부터 확인) */
  paying?: string;
  /** 카드 등록창에 넘긴 발급 번호 */
  issue?: { id: string; plan: BuyPlanId; at: string; mode: "new" | "card"; price?: number };
  startedAt?: string;
  canceledAt?: string;
  endedAt?: string;
  endReason?: string;
  /** 결제 예정 안내 메일을 보낸 결제일, 결제 실패 안내를 보낸 시도 시각 */
  noticeFor?: string;
  failMailFor?: string;
  updatedAt?: string;
}

export const subKey = (mid: string) => `subs/${mid}.json`;
export const readSub = (bucket: AdminBucket, mid: string) => readJson<Sub>(bucket, subKey(mid));
export const saveSub = (bucket: AdminBucket, s: Sub) => putJson(bucket, subKey(s.mid), { ...s, updatedAt: nowIso() });

/** 회원별 결제 잠금 시간: 결제·취소·카드 삭제를 잇달아 해도(한 번에 최대 30초) 풀리지 않게 */
const SUB_LOCK_MS = 180_000;
export class SubBusy extends Error { constructor() { super("결제를 처리하고 있습니다. 잠시 뒤 다시 시도해 주세요."); } }
/** 정기결제 상태를 읽고 고치는 일을 회원마다 한 번에 하나씩. 잠깐 기다려도 안 풀리면 SubBusy */
export async function withSubLock<T>(bucket: AdminBucket, env: SubEnv, mid: string, run: () => Promise<T>, tries = 4): Promise<T> {
  const lock = `sub:${mid}`;
  for (let i = 0; ; i++) {
    if (await takeTry(env.METRICS, bucket, lock, 1, SUB_LOCK_MS)) break;
    if (i + 1 >= tries) throw new SubBusy();
    await new Promise((r) => setTimeout(r, 600));
  }
  try { return await run(); } finally { await clearTry(env.METRICS, bucket, lock).catch(() => undefined); }
}

/** 결제 처리 기록 (관리자 접속기록과 같은 표, 400일·매일 사본). 카드 정보는 적지 않는다 */
export async function payLog(env: SubEnv, action: string, detail: string, who = "시스템"): Promise<void> {
  if (!env.METRICS) return;
  await metricsStub(env.METRICS).fetch("https://metrics/rec", { method: "POST", body: JSON.stringify({ audit: [{ ts: Date.now(), action, detail: detail.slice(0, 300), ip: "", who }] }) }).catch(() => undefined);
}

/** 다음 결제에 청구할 이용권과 금액: 지금 요금과 동의한 금액 중 적은 쪽 */
export function nextCharge(sub: Sub, pricing: { lite: number; standard: number }): { plan: BuyPlanId; amount: number } {
  const change = !!sub.nextPlan && isBuyPlan(sub.nextPlan);
  const plan: BuyPlanId = change ? sub.nextPlan! : sub.plan;
  const now = plan === "lite" ? pricing.lite : pricing.standard;
  const agreed = change ? sub.nextPrice : sub.price;
  return { plan, amount: agreed && agreed > 0 ? Math.min(now, agreed) : now };
}

/** 빌링키 삭제. 안 되면 subs-del/ 에 두고 매일 다시 지운다 */
async function killBill(bucket: AdminBucket, env: SubEnv, billKey: string | undefined, mallUserId: string, test?: boolean): Promise<void> {
  if (!billKey) return;
  if (test === undefined || test === smartroTest(env)) { if (await deleteBill(env, billKey, mallUserId).catch(() => false)) return; }
  await queueBillDelete(bucket, billKey, mallUserId, test ?? smartroTest(env));
}
export const queueBillDelete = (bucket: AdminBucket, billKey: string, mallUserId: string, test?: boolean) =>
  putJson(bucket, `subs-del/${Date.now().toString(36)}${rand(6)}.json`, { billKey, mallUserId, test, at: nowIso(), tries: 0 });

/** 매일: 지우지 못한 빌링키 다시 지우기(14번까지), 하루 지난 카드 등록 번호 지우기 */
export async function sweepSubs(bucket: AdminBucket, env: SubEnv): Promise<{ deleted: number; left: number }> {
  const out = { deleted: 0, left: 0 };
  for (const k of smartroReady(env) ? await listKeys(bucket, "subs-del/") : []) {
    const v = await readJson<{ billKey: string; mallUserId: string; test?: boolean; tries?: number }>(bucket, k).catch(() => null);
    if (!v) continue;
    // 테스트 카드 키는 운영 MID 로 지울 수 없고 쓸 수도 없다
    if (v.test && !smartroTest(env)) { await bucket.delete(k); continue; }
    if (await deleteBill(env, v.billKey, v.mallUserId).catch(() => false)) { await bucket.delete(k); out.deleted++; continue; }
    const tries = (v.tries ?? 0) + 1;
    if (tries >= 14) { await bucket.delete(k); await payLog(env, "pay-key-left", "빌링키를 14번 지우지 못해 보관하던 값을 버림 (스마트로 관리자에서 확인)"); continue; }
    await putJson(bucket, k, { ...v, tries });
    out.left++;
  }
  for (const k of await listKeys(bucket, "subs-issue/")) {
    const v = await readJson<{ at?: string }>(bucket, k).catch(() => null);
    if (!v?.at || Date.now() - Date.parse(v.at) > 86400_000) await bucket.delete(k);
  }
  return out;
}

export async function listKeys(bucket: AdminBucket, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix, cursor, limit: 1000 });
    keys.push(...r.objects.map((o) => o.key));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return keys;
}

/** 결제 한 번의 기록(orders/). 상태가 바뀔 때마다 log 에 시각·상태·처리한 쪽을 덧붙인다 */
export type OrderStatus = "confirming" | "unknown" | "done" | "failed" | "refunding" | "refund-unknown" | "refunded";
export interface Order {
  orderId: string; kind: "sub"; mid: string; bizno: string; plan: BuyPlanId; amount: number; orderName: string; createdAt: string; status: OrderStatus;
  /** 이 결제로 쓰는 기간과 결제 차례 */
  start: string; end: string; anchor: string; cycle: number; first?: boolean; restart?: boolean; test?: boolean;
  txId?: string; authCode?: string; approvedAt?: string; method?: string; last?: string; noVerify?: boolean; at?: string;
  log?: { at: string; status: OrderStatus; who: string; msg?: string }[];
}
export const orderKey = (id: string) => `orders/${id}.json`;
export const ORDER_ID = /^bs[0-9a-z]{8,38}$/;
export const readOrder = (bucket: AdminBucket, id: string) => (ORDER_ID.test(id) ? readJson<Order>(bucket, orderKey(id)) : Promise.resolve(null));
export async function saveOrder(bucket: AdminBucket, o: Order, patch: Partial<Order> & { status: OrderStatus }, who = "시스템"): Promise<Order> {
  const at = nowIso();
  const next: Order = { ...o, ...patch, at, log: [...(o.log ?? []), { at, status: patch.status, who, ...(patch.last ? { msg: patch.last } : {}) }].slice(-30) };
  await putJson(bucket, orderKey(o.orderId), next);
  return next;
}

/** 화면에 보내는 정기결제 상태 (빌링키는 보내지 않는다) */
export const subView = (s: Sub | null) => s && s.status !== "ended" && s.billingKey
  ? { status: s.status, plan: s.plan, nextPlan: s.nextPlan ?? null, nextPay: s.nextPay ?? "", card: s.card ?? "", fails: s.fails ?? 0, lastError: s.status === "past_due" ? s.lastError ?? "" : "", canceledAt: s.canceledAt ?? "", price: s.price ?? null, nextPrice: s.nextPlan ? s.nextPrice ?? null : null, checking: !!s.paying }
  : null;

/** 스마트로 MallUserId: 영문·숫자 20자 안. 회원 ID '사업자번호-8자리'에서 '-'만 뺀다 */
export const customerIdOf = (mid: string) => mid.replace(/[^0-9a-zA-Z]/g, "").slice(0, 20);

interface Member { id?: string; bizno?: string; name?: string; email?: string; phone?: string; company?: string; status?: string; withdraw?: unknown; auth?: { email?: string } }
const emailOf = (m: Member) => String(m.auth?.email || m.email || "");

const issueKey = (moid: string) => `subs-issue/${moid}.json`;
export const ISSUE_ID = /^bk[0-9a-z]{8,36}$/;

/**
 * sub-start: 스마트로 카드 등록(빌링키 발급) 결제창 폼 값. mode card = 카드만 바꾸기.
 * returnUrl = 이 중계 서버 ?smartro-return (결제창이 결과를 POST), siteUrl = 결과를 보여 줄 사이트 주소
 */
export async function startIssue(bucket: AdminBucket, env: SubEnv, mid: string, m: Member, plan: BuyPlanId, mode: "new" | "card", price: number, returnUrl: string, siteUrl: string) {
  const id = `bk${Date.now().toString(36)}${rand(8)}`; // 영문·숫자 40자 안 (특수문자 불가)
  await withSubLock(bucket, env, mid, async () => {
    const prev = (await readSub(bucket, mid)) ?? { mid, plan, status: "ended" as SubStatus };
    await saveSub(bucket, { ...prev, issueMsg: undefined, issue: { id, plan, at: nowIso(), mode, price } });
  });
  await putJson(bucket, issueKey(id), { mid, at: nowIso(), site: siteUrl });
  const form = await issueForm(env, {
    // 결제창 닫기(StopUrl)도 POST 로 와서 정적 사이트(GitHub Pages)는 받지 못한다 → 이 서버가 받아 사이트로 돌려보낸다
    moid: id, mallUserId: customerIdOf(mid), returnUrl, stopUrl: `${returnUrl}&stop=${mode}`,
    goodsName: `${planName(plan)} 이용권 정기결제`, buyerName: m.name ? String(m.name) : undefined, buyerTel: m.phone ? String(m.phone) : undefined,
  });
  return { ...form, issueId: id };
}

export interface SubResult { ok: boolean; error?: string; code?: string; sub?: ReturnType<typeof subView>; charged?: { amount: number; start: string; end: string; paymentId: string; method: string }; mode?: "new" | "card" }

/**
 * 스마트로 결제창이 ReturnUrl(?smartro-return)로 POST 한 발급 결과를 처리하고, 사이트 결과 화면으로 돌려보낸다.
 * 브라우저 값만으로는 아무것도 켜지 않는다: 상점키로 빌링키를 풀고 스마트로 검증값을 맞춘 뒤, 우리가 만든 발급 번호(Moid)·회원 ID 와 맞는지 본다
 */
export async function handleSmartroReturn(req: Request, env: SubEnv & { AWARDS?: AdminBucket; SITE_URL?: string }): Promise<Response> {
  const fallback = (env.SITE_URL ?? "https://bidmatrix.co.kr").replace(/\/$/, "");
  const go = (site: string, path: string) => new Response(null, { status: 303, headers: { Location: `${site}${path}`, "Cache-Control": "no-store" } });
  // 까닭은 주소에 글로 싣지 않는다(아무 글이나 적은 가짜 안내 링크를 만들 수 없게). 정해 둔 코드만 보내고 자세한 글은 로그인한 회원이 서버에서 읽는다(issueMsg)
  const fail = (site: string, code: "READ" | "EXPIRED" | "BUSY" | "FAIL", mode?: string) => go(site, `/checkout/success?sub=${mode === "card" ? "card" : "new"}&code=${code}`);
  const stop = new URL(req.url).searchParams.get("stop");
  if (stop) {
    // 결제창에서 닫기·취소: 아무것도 청구하지 않고 신청 화면(카드 변경이면 구매내역)으로
    let moid = "";
    try { if (req.method === "POST") moid = String((await req.formData()).get("Moid") ?? ""); } catch { /* 본문 없음 */ }
    const idx = env.AWARDS && ISSUE_ID.test(moid) ? await readJson<{ site?: string }>(env.AWARDS, issueKey(moid)) : null;
    if (idx && env.AWARDS) await env.AWARDS.delete(issueKey(moid)).catch(() => undefined);
    const site = (idx?.site && /^https:\/\//.test(idx.site) ? idx.site : fallback).replace(/\/$/, "");
    return go(site, stop === "card" ? "/account/purchases" : "/checkout");
  }
  if (req.method !== "POST" || !env.AWARDS || !smartroReady(env)) return go(fallback, "/checkout");
  const bucket = env.AWARDS;
  const f: Record<string, string> = {};
  try {
    const ct = req.headers.get("Content-Type") ?? "";
    if (ct.includes("json")) Object.assign(f, await req.json());
    else for (const [k, v] of (await req.formData()).entries()) if (typeof v === "string") f[k] = v;
  } catch { return fail(fallback, "READ"); }
  if (f.RtnUrlEncUse === "Y") for (const k of Object.keys(f)) { try { f[k] = decodeURIComponent(f[k]); } catch { /* 그대로 */ } }
  const moid = String(f.Moid ?? "");
  const idx = ISSUE_ID.test(moid) ? await readJson<{ mid: string; at: string; site?: string }>(bucket, issueKey(moid)) : null;
  const site = (idx?.site && /^https:\/\//.test(idx.site) ? idx.site : fallback).replace(/\/$/, "");
  if (!idx) return fail(site, "EXPIRED");
  // 같은 결과가 두 번 와도(새로고침·되돌려 보내기) 한 번만 처리한다
  if (!(await takeTry(env.METRICS, bucket, `issue:${moid}`, 1, 2 * ISSUE_TTL_MS))) return fail(site, "BUSY");
  await bucket.delete(issueKey(moid)).catch(() => undefined);
  const mid = idx.mid;
  const r = await readIssueResult(env, f);
  const sub = await readSub(bucket, mid);
  const mode = sub?.issue?.mode;
  /** 까닭을 회원 기록에 적고 결과 화면으로 */
  const failMsg = async (text: string, m = mode) => {
    await withSubLock(bucket, env, mid, async () => {
      const cur = await readSub(bucket, mid);
      if (cur) await saveSub(bucket, { ...cur, issueMsg: { at: nowIso(), text: text.slice(0, 160) } });
    }).catch(() => undefined);
    return fail(site, "FAIL", m);
  };
  if (!r.ok) {
    await payLog(env, r.code === OK_ISSUE ? "pay-bad-result" : "pay-card-fail", `${mid} 카드 등록 ${r.why ?? r.code}`);
    return failMsg(r.code !== OK_ISSUE && r.msg ? `카드 등록이 되지 않았습니다: ${r.msg}` : `카드 등록 결과를 확인하지 못했습니다 (${r.why}). 금액은 청구되지 않았습니다.`);
  }
  if (!sub?.issue || sub.issue.id !== moid || r.mallUserId !== customerIdOf(mid)) {
    await payLog(env, "pay-bad-result", `${mid} 카드 등록 요청과 결과가 맞지 않음`);
    // 같은 카드면 스마트로가 같은 빌링키를 줄 수 있어, 지금 쓰는 키면 지우지 않는다
    if (r.billKey !== sub?.billingKey) await killBill(bucket, env, r.billKey, r.mallUserId);
    return failMsg("카드 등록 요청과 결과가 맞지 않습니다. 처음부터 다시 진행해 주세요.");
  }
  await payLog(env, "pay-card", `${mid} ${mode === "card" ? "카드 변경" : "카드 등록"} ${r.card ?? ""}`, "회원");
  const done = await finishIssue(bucket, env, mid, r.billKey!, r.card ?? "");
  if (!done.ok) return done.code === "busy" ? fail(site, "BUSY", mode) : failMsg(done.error ?? "정기결제를 시작하지 못했습니다.", done.mode ?? mode);
  return go(site, done.mode === "card" ? "/account/purchases?card=done" : "/checkout/success?sub=done");
}

/**
 * 확인된 빌링키로 정기결제를 시작(첫 달 결제)하거나 카드를 바꾼다. 회원마다 한 번에 하나씩(잠금)
 */
export async function finishIssue(bucket: AdminBucket, env: SubEnv, mid: string, billingKey: string, card: string): Promise<SubResult> {
  return withSubLock<SubResult>(bucket, env, mid, async () => {
    const sub = await readSub(bucket, mid);
    const issue = sub?.issue;
    const mallUserId = customerIdOf(mid);
    if (!sub || !issue || Date.now() - Date.parse(issue.at) > ISSUE_TTL_MS) { if (billingKey !== sub?.billingKey) await killBill(bucket, env, billingKey, mallUserId); return { ok: false, error: "카드 등록 시간이 지났습니다. 처음부터 다시 진행해 주세요.", code: "expired" }; }
    const old = sub.billingKey && sub.billingKey !== billingKey && sub.status !== "ended" ? sub.billingKey : "";

    // 카드만 바꾸기: 결제가 밀려 있으면 바로 청구한다
    if (issue.mode === "card" && sub.status !== "ended" && sub.billingKey) {
      const next: Sub = { ...sub, billingKey, card, issue: undefined, issueMsg: undefined, test: smartroTest(env) };
      await saveSub(bucket, next);
      if (old) await killBill(bucket, env, old, mallUserId, sub.test);
      if (next.status === "past_due") {
        const c = await chargeSub(bucket, env, next, { restart: true });
        return { ok: c.ok, error: c.error, sub: subView(await readSub(bucket, mid)), charged: c.charged, mode: "card" };
      }
      return { ok: true, sub: subView(next), mode: "card" };
    }

    // 카드 등록창을 두 개 열어 둘 다 마친 경우: 이미 시작한 정기결제를 그대로 두고 또 청구하지 않는다
    if (sub.status !== "ended" && sub.billingKey) {
      await saveSub(bucket, { ...sub, issue: undefined });
      if (old) await killBill(bucket, env, billingKey, mallUserId);
      return { ok: false, error: "이미 정기결제를 이용하고 있습니다. 새로 청구하지 않았습니다.", code: "has-sub" };
    }

    // 새 정기결제
    const today = kstToday();
    const billing = await readJson<BillingLike & O>(bucket, `billing/${mid}.json`);
    const last = passLastDay(billing, today);
    const fresh: Sub = { mid, plan: issue.plan, status: "active", billingKey, card, startedAt: nowIso(), fails: 0, price: issue.price, test: smartroTest(env) };
    if (last && last >= today) {
      // 이용 중인 이용권이 끝난 다음 날 첫 청구 (같은 기간을 두 번 결제하지 않게)
      const first = nextDay(last);
      const s2: Sub = { ...fresh, anchor: first, cycle: 0, nextPay: first };
      await saveSub(bucket, s2);
      return { ok: true, sub: subView(s2), mode: "new" };
    }
    const s1: Sub = { ...fresh, anchor: today, cycle: 0, nextPay: today };
    await saveSub(bucket, s1);
    const c = await chargeSub(bucket, env, s1, { first: true });
    if (!c.ok) {
      // 첫 결제가 안 되면 정기결제를 시작하지 않는다 (빌링키도 지운다). 결과를 모르는 결제는 빌링키를 남겨 확인한다
      const latest = (await readSub(bucket, mid)) ?? s1;
      if (!latest.paying) {
        await saveSub(bucket, { ...latest, status: "ended", billingKey: undefined, endedAt: nowIso(), endReason: `첫 결제 실패: ${c.error ?? ""}`.slice(0, 120) });
        await killBill(bucket, env, billingKey, mallUserId);
      }
      return { ok: false, error: c.error ? `첫 결제가 승인되지 않았습니다: ${c.error}` : "첫 결제가 승인되지 않았습니다.", code: "charge-failed", mode: "new" };
    }
    return { ok: true, sub: subView(await readSub(bucket, mid)), charged: c.charged, mode: "new" };
  }).catch((e) => { if (e instanceof SubBusy) return { ok: false, error: e.message, code: "busy" }; throw e; });
}

/**
 * 결제일이 된 정기결제 한 건 청구. 성공하면 이용권을 다음 한 달로 늘리고 다음 결제일을 정한다.
 * restart: 결제가 밀린 뒤 카드를 바꿔 다시 청구 — 오늘부터 새 기간(anchor 를 오늘로)
 * 통신 오류로 결과를 모르면 결제 번호를 paying 에 남기고 더 청구하지 않는다(두 번 청구 방지). 운영자가 스마트로 관리자에서 확인한 뒤 처리한다
 */
export async function chargeSub(bucket: AdminBucket, env: SubEnv, sub: Sub, opt: { first?: boolean; restart?: boolean } = {}): Promise<{ ok: boolean; error?: string; charged?: SubResult["charged"] }> {
  const mid = sub.mid;
  if (!sub.billingKey) return { ok: false, error: "등록된 카드가 없습니다." };
  if (sub.paying) return { ok: false, error: "앞선 결제 결과를 확인하고 있습니다." };
  const member = await readJson<Member>(bucket, `members/${mid}.json`);
  if (!member || member.withdraw || member.status === "suspended") {
    await endSub(bucket, env, sub, !member ? "탈퇴" : member.withdraw ? "탈퇴 예약" : "이용 정지");
    return { ok: false, error: "탈퇴(예약)·이용 정지 회원은 결제하지 않습니다." };
  }
  const test = smartroTest(env);
  if (sub.test && !test) { await endSub(bucket, env, sub, "테스트 정기결제 종료"); return { ok: false, error: "테스트로 등록한 카드입니다. 정기결제를 새로 신청해 주세요." }; }
  const today = kstToday();
  const { plan, amount } = nextCharge(sub, (await readSiteConfig(bucket)).pricing);
  if (!(amount >= 100)) return { ok: false, error: "이용권 금액을 확인할 수 없습니다." };
  const anchor = opt.restart ? today : sub.anchor ?? today;
  const cycle = opt.restart ? 0 : sub.cycle ?? 0;
  const start = monthsLater(anchor, cycle);
  const end = passEnd(anchor, cycle + 1);
  const paymentId = `bs${Date.now().toString(36)}${rand(8)}`; // 주문번호: 영문·숫자 40자 안
  const orderName = `${planName(plan)} 이용권 1개월`;
  let order: Order = { orderId: paymentId, kind: "sub", mid, bizno: String(member.bizno ?? ""), plan, amount, orderName, createdAt: nowIso(), status: "confirming", start, end, anchor, cycle, ...(opt.first ? { first: true } : {}), ...(opt.restart ? { restart: true } : {}), ...(test ? { test } : {}) };
  await saveSub(bucket, { ...sub, paying: paymentId, lastTry: nowIso(), test });
  order = await saveOrder(bucket, order, { status: "confirming" });
  await bucket.put(`orders-m/${mid}/${paymentId}`, "", {});
  const r = await payBill(env, { billKey: sub.billingKey, moid: paymentId, amt: amount, goodsName: orderName, mallUserId: customerIdOf(mid), buyerName: String(member.name ?? ""), buyerTel: String(member.phone ?? ""), buyerEmail: emailOf(member) });

  if (r.unknown) {
    await saveOrder(bucket, order, { status: "unknown", last: r.msg, txId: r.tid });
    await payLog(env, "pay-unknown", `${mid} ${paymentId} ${amount}원 결과 모름: ${r.msg}`);
    return { ok: false, error: "결제 결과를 확인하지 못했습니다. 확인 후 안내드리겠습니다." };
  }
  if (!r.ok) {
    await payLog(env, r.tid ? "pay-bad-result" : "pay-fail", `${mid} ${paymentId} ${amount}원 ${r.msg}`);
    await applyFailed(bucket, env, order, r.msg);
    return { ok: false, error: r.msg };
  }
  const method = await applyPaid(bucket, order, { tid: r.tid, authCode: r.authCode, authDate: r.authDate, noVerify: r.noVerify });
  await payLog(env, "pay-ok", `${mid} ${paymentId} ${amount}원 승인${r.noVerify ? " (응답에 검증값 없음)" : ""}`);
  return { ok: true, charged: { amount, start, end, paymentId, method } };
}

/**
 * 승인된 결제를 이용권·결제 내역·주문·정기결제에 적는다. 결과를 몰랐던 결제를 운영자가 승인으로 정할 때도 쓴다(payops.ts).
 * 회원 잠금 안에서 부른다. 같은 결제를 두 번 적지 않는다
 */
export async function applyPaid(bucket: AdminBucket, order: Order, r: { tid?: string; authCode?: string; authDate?: string; noVerify?: boolean }, who = "시스템"): Promise<string> {
  const { mid, plan, amount, orderId, anchor, cycle, start, end } = order;
  const sub = await readSub(bucket, mid);
  const method = `카드 자동결제${sub?.card ? ` (${sub.card})` : ""}`.slice(0, 40);
  // 탈퇴한 회원이면 이용권은 켜지 않고 주문 기록만 남긴다
  if (await readJson(bucket, `members/${mid}.json`)) {
    const bkey = `billing/${mid}.json`;
    const billing = (await readJson<O>(bucket, bkey)) ?? {};
    const pays = Array.isArray(billing.payments) ? (billing.payments as O[]) : [];
    if (!pays.some((x) => x.id === orderId)) {
      const pay = { id: orderId, date: kstToday(Date.parse(order.createdAt)), kind: "pay", amount, method, memo: `${order.test ? "[테스트] " : ""}${planName(plan)} 정기결제 ${start}~${end} · ${orderId} · 거래 ${r.tid ?? ""} · 승인 ${r.authCode ?? ""}`.slice(0, 200) };
      await putJson(bucket, bkey, { ...billing, plan, status: "active", start: anchor, end, auto: true, memo: typeof billing.memo === "string" ? billing.memo : "", payments: [...pays, pay], updatedAt: nowIso() });
    }
  }
  await saveOrder(bucket, order, { status: "done", method, txId: r.tid ?? order.txId, authCode: r.authCode, approvedAt: r.authDate, last: undefined, ...(r.noVerify ? { noVerify: true } : {}) }, who);
  if (sub && sub.status !== "ended" && sub.paying === orderId) {
    const changed = sub.nextPlan === plan && plan !== sub.plan;
    await saveSub(bucket, { ...sub, plan, price: changed ? sub.nextPrice : sub.price ?? amount, ...(changed ? { nextPlan: undefined, nextPrice: undefined } : {}), status: sub.status === "canceled" ? "canceled" : "active", anchor, cycle: cycle + 1, nextPay: monthsLater(anchor, cycle + 1), fails: 0, paying: undefined, lastError: undefined });
  }
  return method;
}

/** 승인되지 않은 결제: 첫 결제는 부른 쪽(또는 운영자 처리)에서 끝내고, 이후 결제는 세 번째 실패면 끝낸다. 회원 잠금 안에서 부른다 */
export async function applyFailed(bucket: AdminBucket, env: SubEnv, order: Order, msg: string, who = "시스템"): Promise<void> {
  await saveOrder(bucket, order, { status: "failed", last: msg }, who);
  const sub = await readSub(bucket, order.mid);
  if (!sub || sub.status === "ended" || sub.paying !== order.orderId) return;
  const fails = (sub.fails ?? 0) + 1;
  if (order.first) await saveSub(bucket, { ...sub, paying: undefined, lastError: msg });
  else if (sub.status === "canceled") await endSub(bucket, env, { ...sub, paying: undefined }, "회원 해지");
  // 실패: 이용권은 결제일 전날로 끝나 있다(무료 체험). 세 번째 실패면 정기결제를 끝낸다
  else if (fails >= SUB_TRIES && !order.restart) await endSub(bucket, env, { ...sub, paying: undefined, fails, lastError: msg }, `결제 ${SUB_TRIES}번 실패`);
  else await saveSub(bucket, { ...sub, status: "past_due", paying: undefined, fails, lastError: msg });
}

/** 정기결제 끝내기: 빌링키를 지우고 상태만 남긴다 */
export async function endSub(bucket: AdminBucket, env: SubEnv, sub: Sub, reason: string) {
  await killBill(bucket, env, sub.billingKey, customerIdOf(sub.mid), sub.test);
  await saveSub(bucket, { ...sub, status: "ended", billingKey: undefined, paying: undefined, endedAt: nowIso(), endReason: reason.slice(0, 120) });
}

/** 회원 해지 (다음 결제부터 멈춤). 탈퇴할 때도 부른다 */
export async function cancelSub(bucket: AdminBucket, env: SubEnv, mid: string, now = false): Promise<Sub | null> {
  const before = await readSub(bucket, mid);
  if (!before || before.status === "ended") return before;
  const r = await withSubLock(bucket, env, mid, async () => {
    const sub = await readSub(bucket, mid);
    if (!sub || sub.status === "ended") return sub;
    // 결제가 밀린 상태에서 해지하면 더 청구할 일이 없으니 바로 끝낸다
    if (now || sub.status === "past_due") { await endSub(bucket, env, sub, now ? "탈퇴" : "회원 해지"); return readSub(bucket, mid); }
    const next: Sub = { ...sub, status: "canceled", canceledAt: nowIso() };
    await saveSub(bucket, next);
    return next;
  });
  await payLog(env, "pay-stop", `${mid} ${now ? "탈퇴로 정기결제 종료" : "정기결제 해지"}`, "회원");
  return r;
}

/** 해지 되돌리기 (결제일 전까지) */
export async function resumeSub(bucket: AdminBucket, env: SubEnv, mid: string): Promise<Sub | null> {
  return withSubLock(bucket, env, mid, async () => {
    const sub = await readSub(bucket, mid);
    if (!sub || sub.status !== "canceled" || !sub.billingKey) return null;
    const next: Sub = { ...sub, status: "active", canceledAt: undefined };
    await saveSub(bucket, next);
    return next;
  });
}

/** 다음 결제부터 바꿀 이용권. price = 회원이 화면에서 보고 고른 금액 */
export async function setNextPlan(bucket: AdminBucket, env: SubEnv, mid: string, plan: BuyPlanId, price: number): Promise<Sub | null> {
  return withSubLock(bucket, env, mid, async () => {
    const sub = await readSub(bucket, mid);
    if (!sub || sub.status === "ended" || !sub.billingKey) return null;
    const back = plan === sub.plan;
    const next: Sub = { ...sub, nextPlan: back ? undefined : plan, nextPrice: back ? undefined : price };
    await saveSub(bucket, next);
    return next;
  });
}

/**
 * 매일 0시 10분(한국) 예약 작업: 결제일이 된 정기결제 청구, 해지한 정기결제 끝내기.
 * 결제가 밀린(past_due) 건은 하루에 한 번 다시 시도한다
 */
export async function chargeDueSubs(bucket: AdminBucket, env: SubEnv): Promise<{ charged: number; failed: number; ended: number }> {
  const out = { charged: 0, failed: 0, ended: 0 };
  if (!smartroReady(env)) return out;
  const today = kstToday(), test = smartroTest(env);
  const due = (s: Sub | null): s is Sub => !!s && s.status !== "ended" && !s.paying && ((!!s.test && !test) || (!!s.nextPay && s.nextPay <= today
    // 같은 날 이미 시도했으면 넘어간다 (예약 작업이 두 번 돌아도 하루 한 번)
    && !(s.status === "past_due" && !!s.lastTry && kstToday(Date.parse(s.lastTry)) === today)));
  for (const k of (await listKeys(bucket, "subs/")).filter((x) => x.endsWith(".json"))) {
    const seen = await readJson<Sub>(bucket, k).catch(() => null);
    // 표시가 생기기 전에 테스트 MID 로 만든 정기결제
    if (seen && seen.status !== "ended" && test && seen.test === undefined) await withSubLock(bucket, env, seen.mid, async () => { const s = await readSub(bucket, seen.mid); if (s) await saveSub(bucket, { ...s, test: true }); }).catch(() => undefined);
    if (!due(seen)) continue;
    try {
      await withSubLock(bucket, env, seen.mid, async () => {
        // 잠근 뒤 다시 읽는다: 그사이 회원이 해지했거나 카드를 바꿔 결제했을 수 있다
        const sub = await readSub(bucket, seen.mid);
        if (!due(sub)) return;
        if (sub.test && !test) { await endSub(bucket, env, sub, "테스트 정기결제 종료"); out.ended++; return; }
        if (sub.status === "canceled") { await endSub(bucket, env, sub, "회원 해지"); out.ended++; return; }
        const r = await chargeSub(bucket, env, sub);
        if (r.ok) out.charged++; else out.failed++;
      });
    } catch (e) { if (!(e instanceof SubBusy)) { out.failed++; await payLog(env, "pay-fail", `${seen.mid} 청구 작업 오류`); } }
  }
  return out;
}

/**
 * 메일 작업(scripts/mail/billing.ts)에 넘길 대상: 결제 예정 안내(결제일 3일 전부터, 결제일마다 한 번), 결제 실패 안내(시도마다 한 번)
 */
export async function billingMailTargets(bucket: AdminBucket): Promise<{ id: string; type: "due" | "failed"; for: string; plan: string; amount: number; nextPay: string; card: string; email: string; name: string; error?: string; final?: boolean }[]> {
  const today = kstToday();
  const cfg = await readSiteConfig(bucket);
  const out: Awaited<ReturnType<typeof billingMailTargets>> = [];
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "subs/", cursor, limit: 1000 });
    for (const o of r.objects) {
      const sub = await readJson<Sub>(bucket, o.key).catch(() => null);
      if (!sub) continue;
      const m = await readJson<Member>(bucket, `members/${sub.mid}.json`);
      const email = String(m?.auth?.email || m?.email || "").trim();
      if (!m || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
      const { plan, amount } = nextCharge(sub, cfg.pricing);
      const base = { id: sub.mid, plan: planName(plan), amount, nextPay: sub.nextPay ?? "", card: sub.card ?? "", email, name: String(m.name ?? "") };
      if (sub.status === "active" && sub.nextPay && sub.nextPay > today && sub.nextPay <= addDaysIso(today, 3) && sub.noticeFor !== sub.nextPay) out.push({ ...base, type: "due", for: sub.nextPay });
      if ((sub.status === "past_due" || (sub.status === "ended" && sub.endReason?.startsWith("결제"))) && sub.lastTry && sub.failMailFor !== sub.lastTry && Date.now() - Date.parse(sub.lastTry) < 3 * 86400_000) out.push({ ...base, type: "failed", for: sub.lastTry, error: sub.lastError, final: sub.status === "ended" });
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out;
}

const addDaysIso = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** 메일을 보냈다고 표시 (같은 안내를 두 번 보내지 않게) */
export async function markBillingMail(bucket: AdminBucket, env: SubEnv, mid: string, type: "due" | "failed", forKey: string): Promise<boolean> {
  return withSubLock(bucket, env, mid, async () => {
    const sub = await readSub(bucket, mid);
    if (!sub) return false;
    await saveSub(bucket, type === "due" ? { ...sub, noticeFor: forKey } : { ...sub, failMailFor: forKey });
    return true;
  }, 10);
}
