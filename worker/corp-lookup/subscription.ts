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
 * 결제 결과를 모르는 청구(통신 오류)는 orders 상태 unknown, 정기결제 paying 이 남아 다시 청구하지 않는다 — 스마트로 관리자에서 확인 후 처리
 */
import { kstToday, nextDay, passLastDay, type BillingLike } from "../../src/lib/usagePeriod";
import { isBuyPlan, monthsLater, passEnd, type BuyPlanId } from "../../src/lib/purchase";
import { planName } from "../../src/lib/plans";
import { readSiteConfig, type AdminBucket } from "./admin";
import { clearTry, takeTry } from "./security";
import { deleteBill, issueForm, payBill, readIssueResult, smartroReady, type SmartroEnv } from "./smartro";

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
  issue?: { id: string; plan: BuyPlanId; at: string; mode: "new" | "card" };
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
const saveSub = (bucket: AdminBucket, s: Sub) => putJson(bucket, subKey(s.mid), { ...s, updatedAt: nowIso() });

/** 화면에 보내는 정기결제 상태 (빌링키는 보내지 않는다) */
export const subView = (s: Sub | null) => s && s.status !== "ended" && s.billingKey
  ? { status: s.status, plan: s.plan, nextPlan: s.nextPlan ?? null, nextPay: s.nextPay ?? "", card: s.card ?? "", fails: s.fails ?? 0, lastError: s.status === "past_due" ? s.lastError ?? "" : "", canceledAt: s.canceledAt ?? "" }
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
export async function startIssue(bucket: AdminBucket, env: SubEnv, mid: string, m: Member, plan: BuyPlanId, mode: "new" | "card", returnUrl: string, siteUrl: string) {
  const prev = (await readSub(bucket, mid)) ?? { mid, plan, status: "ended" as SubStatus };
  const id = `bk${Date.now().toString(36)}${rand(8)}`; // 영문·숫자 40자 안 (특수문자 불가)
  await saveSub(bucket, { ...prev, issue: { id, plan, at: nowIso(), mode } });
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
  const fail = (site: string, msg: string, mode?: string) => go(site, `/checkout/success?sub=${mode === "card" ? "card" : "new"}&code=FAIL&message=${encodeURIComponent(msg.slice(0, 120))}`);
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
  } catch { return fail(fallback, "카드 등록 결과를 읽지 못했습니다. 금액은 청구되지 않았습니다."); }
  if (f.RtnUrlEncUse === "Y") for (const k of Object.keys(f)) { try { f[k] = decodeURIComponent(f[k]); } catch { /* 그대로 */ } }
  const moid = String(f.Moid ?? "");
  const idx = ISSUE_ID.test(moid) ? await readJson<{ mid: string; at: string; site?: string }>(bucket, issueKey(moid)) : null;
  const site = (idx?.site && /^https:\/\//.test(idx.site) ? idx.site : fallback).replace(/\/$/, "");
  if (!idx) return fail(site, "카드 등록 요청을 찾지 못했습니다. 처음부터 다시 진행해 주세요.");
  await bucket.delete(issueKey(moid)).catch(() => undefined);
  const r = await readIssueResult(env, f);
  const sub = await readSub(bucket, idx.mid);
  const mode = sub?.issue?.mode;
  if (!r.ok) return fail(site, r.code !== "3001" && r.msg ? `카드 등록이 되지 않았습니다: ${r.msg}` : `카드 등록 결과를 확인하지 못했습니다 (${r.why}). 금액은 청구되지 않았습니다.`, mode);
  if (!sub?.issue || sub.issue.id !== moid || r.mallUserId !== customerIdOf(idx.mid)) {
    await deleteBill(env, r.billKey, r.mallUserId).catch(() => false);
    return fail(site, "카드 등록 요청과 결과가 맞지 않습니다. 처음부터 다시 진행해 주세요.", mode);
  }
  const done = await finishIssue(bucket, env, idx.mid, r.billKey!, r.card ?? "");
  if (!done.ok) return fail(site, done.error ?? "정기결제를 시작하지 못했습니다.", done.mode ?? mode);
  return go(site, done.mode === "card" ? "/account/purchases?card=done" : "/checkout/success?sub=done");
}

/**
 * 확인된 빌링키로 정기결제를 시작(첫 달 결제)하거나 카드를 바꾼다. 회원마다 한 번에 하나씩(잠금)
 */
export async function finishIssue(bucket: AdminBucket, env: SubEnv, mid: string, billingKey: string, card: string): Promise<SubResult> {
  const lock = `sub:${mid}`;
  if (env.METRICS && !(await takeTry(env.METRICS, bucket, lock, 1, 120_000))) return { ok: false, error: "결제를 처리하고 있습니다. 잠시 뒤 마이페이지에서 확인해 주세요.", code: "busy" };
  try {
    const sub = await readSub(bucket, mid);
    const issue = sub?.issue;
    const mallUserId = customerIdOf(mid);
    if (!sub || !issue || Date.now() - Date.parse(issue.at) > ISSUE_TTL_MS) { await deleteBill(env, billingKey, mallUserId); return { ok: false, error: "카드 등록 시간이 지났습니다. 처음부터 다시 진행해 주세요.", code: "expired" }; }
    const old = sub.billingKey && sub.billingKey !== billingKey && sub.status !== "ended" ? sub.billingKey : "";

    // 카드만 바꾸기: 결제가 밀려 있으면 바로 청구한다
    if (issue.mode === "card" && sub.status !== "ended" && sub.billingKey) {
      const next: Sub = { ...sub, billingKey, card, issue: undefined };
      await saveSub(bucket, next);
      if (old) await deleteBill(env, old, mallUserId);
      if (next.status === "past_due") {
        const c = await chargeSub(bucket, env, next, { restart: true });
        return { ok: c.ok, error: c.error, sub: subView(await readSub(bucket, mid)), charged: c.charged, mode: "card" };
      }
      return { ok: true, sub: subView(next), mode: "card" };
    }

    // 새 정기결제
    const today = kstToday();
    const billing = await readJson<BillingLike & O>(bucket, `billing/${mid}.json`);
    const last = passLastDay(billing, today);
    const fresh: Sub = { mid, plan: issue.plan, status: "active", billingKey, card, startedAt: nowIso(), fails: 0 };
    if (old) await deleteBill(env, old, mallUserId);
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
        await deleteBill(env, billingKey, mallUserId);
      }
      return { ok: false, error: c.error ? `첫 결제가 승인되지 않았습니다: ${c.error}` : "첫 결제가 승인되지 않았습니다.", code: "charge-failed", mode: "new" };
    }
    return { ok: true, sub: subView(await readSub(bucket, mid)), charged: c.charged, mode: "new" };
  } finally {
    if (env.METRICS) await clearTry(env.METRICS, bucket, lock).catch(() => undefined);
  }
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
  const today = kstToday();
  const plan: BuyPlanId = sub.nextPlan && isBuyPlan(sub.nextPlan) ? sub.nextPlan : sub.plan;
  const cfg = await readSiteConfig(bucket);
  const amount = plan === "lite" ? cfg.pricing.lite : cfg.pricing.standard;
  const anchor = opt.restart ? today : sub.anchor ?? today;
  const cycle = opt.restart ? 0 : sub.cycle ?? 0;
  const start = monthsLater(anchor, cycle);
  const end = passEnd(anchor, cycle + 1);
  const paymentId = `bs${Date.now().toString(36)}${rand(8)}`; // 주문번호: 영문·숫자 40자 안
  const orderName = `${planName(plan)} 이용권 1개월`;
  const orderKey = `orders/${paymentId}.json`;
  const order = { orderId: paymentId, kind: "sub", mid, bizno: String(member.bizno ?? ""), plan, amount, orderName, createdAt: nowIso() };
  await saveSub(bucket, { ...sub, paying: paymentId, lastTry: nowIso() });
  await putJson(bucket, orderKey, { ...order, status: "confirming", at: nowIso() });
  await bucket.put(`orders-m/${mid}/${paymentId}`, "", {});
  const r = await payBill(env, { billKey: sub.billingKey, moid: paymentId, amt: amount, goodsName: orderName, mallUserId: customerIdOf(mid), buyerName: String(member.name ?? ""), buyerTel: String(member.phone ?? ""), buyerEmail: emailOf(member) });

  if (r.unknown) {
    await putJson(bucket, orderKey, { ...order, status: "unknown", last: r.msg, at: nowIso() });
    console.log(`정기결제 결과 확인 필요: ${paymentId}`);
    return { ok: false, error: "결제 결과를 확인하지 못했습니다. 확인 후 안내드리겠습니다." };
  }
  if (!r.ok) {
    await putJson(bucket, orderKey, { ...order, status: "failed", last: r.msg, at: nowIso() });
    const fails = (sub.fails ?? 0) + 1;
    if (opt.first) await saveSub(bucket, { ...sub, paying: undefined, lastError: r.msg });
    // 실패: 이용권은 결제일 전날로 끝나 있다(무료 체험). 세 번째 실패면 정기결제를 끝낸다
    else if (fails >= SUB_TRIES && !opt.restart) await endSub(bucket, env, { ...sub, paying: undefined, fails, lastError: r.msg }, `결제 ${SUB_TRIES}번 실패`);
    else await saveSub(bucket, { ...sub, status: "past_due", paying: undefined, fails, lastTry: nowIso(), lastError: r.msg });
    return { ok: false, error: r.msg };
  }

  // 결제 완료: 이용권을 늘리고 결제 내역에 적는다
  const method = `카드 자동결제${sub.card ? ` (${sub.card})` : ""}`.slice(0, 40);
  const bkey = `billing/${mid}.json`;
  const billing = (await readJson<O>(bucket, bkey)) ?? {};
  const pays = Array.isArray(billing.payments) ? (billing.payments as O[]) : [];
  if (!pays.some((x) => x.id === paymentId)) {
    const pay = { id: paymentId, date: today, kind: "pay", amount, method, memo: `${planName(plan)} 정기결제 ${start}~${end} · ${paymentId} · 거래 ${r.tid ?? ""} · 승인 ${r.authCode ?? ""}`.slice(0, 200) };
    await putJson(bucket, bkey, { ...billing, plan, status: "active", start: anchor, end, auto: true, memo: typeof billing.memo === "string" ? billing.memo : "", payments: [...pays, pay], updatedAt: nowIso() });
  }
  await putJson(bucket, orderKey, { ...order, status: "done", method, txId: r.tid, authCode: r.authCode, approvedAt: r.authDate, start, end, mode: "sub", at: nowIso() });
  const latest = (await readSub(bucket, mid)) ?? sub;
  const nextPay = monthsLater(anchor, cycle + 1);
  await saveSub(bucket, { ...latest, billingKey: latest.billingKey ?? sub.billingKey, plan, nextPlan: undefined, status: latest.status === "canceled" ? "canceled" : "active", anchor, cycle: cycle + 1, nextPay, fails: 0, paying: undefined, lastError: undefined });
  return { ok: true, charged: { amount, start, end, paymentId, method } };
}

/** 정기결제 끝내기: 빌링키를 지우고 상태만 남긴다 */
export async function endSub(bucket: AdminBucket, env: SubEnv, sub: Sub, reason: string) {
  await deleteBill(env, sub.billingKey, customerIdOf(sub.mid)).catch(() => false);
  await saveSub(bucket, { ...sub, status: "ended", billingKey: undefined, paying: undefined, endedAt: nowIso(), endReason: reason.slice(0, 120) });
}

/** 회원 해지 (다음 결제부터 멈춤). 탈퇴할 때도 부른다 */
export async function cancelSub(bucket: AdminBucket, env: SubEnv, mid: string, now = false): Promise<Sub | null> {
  const sub = await readSub(bucket, mid);
  if (!sub || sub.status === "ended") return sub;
  // 결제가 밀린 상태에서 해지하면 더 청구할 일이 없으니 바로 끝낸다
  if (now || sub.status === "past_due") { await endSub(bucket, env, sub, now ? "탈퇴" : "회원 해지"); return readSub(bucket, mid); }
  const next: Sub = { ...sub, status: "canceled", canceledAt: nowIso() };
  await saveSub(bucket, next);
  return next;
}

/** 해지 되돌리기 (결제일 전까지) */
export async function resumeSub(bucket: AdminBucket, mid: string): Promise<Sub | null> {
  const sub = await readSub(bucket, mid);
  if (!sub || sub.status !== "canceled" || !sub.billingKey) return null;
  const next: Sub = { ...sub, status: "active", canceledAt: undefined };
  await saveSub(bucket, next);
  return next;
}

/** 다음 결제부터 바꿀 이용권 */
export async function setNextPlan(bucket: AdminBucket, mid: string, plan: BuyPlanId): Promise<Sub | null> {
  const sub = await readSub(bucket, mid);
  if (!sub || sub.status === "ended" || !sub.billingKey) return null;
  const next: Sub = { ...sub, nextPlan: plan === sub.plan ? undefined : plan };
  await saveSub(bucket, next);
  return next;
}

/**
 * 매일 0시 10분(한국) 예약 작업: 결제일이 된 정기결제 청구, 해지한 정기결제 끝내기.
 * 결제가 밀린(past_due) 건은 하루에 한 번 다시 시도한다
 */
export async function chargeDueSubs(bucket: AdminBucket, env: SubEnv): Promise<{ charged: number; failed: number; ended: number }> {
  const out = { charged: 0, failed: 0, ended: 0 };
  if (!smartroReady(env)) return out;
  const today = kstToday();
  let cursor: string | undefined;
  const keys: string[] = [];
  do {
    const r = await bucket.list({ prefix: "subs/", cursor, limit: 1000 });
    keys.push(...r.objects.map((o) => o.key).filter((k) => k.endsWith(".json")));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  for (const k of keys) {
    const sub = await readJson<Sub>(bucket, k).catch(() => null);
    if (!sub || sub.status === "ended" || !sub.nextPay || sub.nextPay > today || sub.paying) continue;
    if (sub.status === "canceled") { await endSub(bucket, env, sub, "회원 해지"); out.ended++; continue; }
    // 같은 날 이미 시도했으면 넘어간다 (예약 작업이 두 번 돌아도 하루 한 번)
    if (sub.status === "past_due" && sub.lastTry && kstToday(Date.parse(sub.lastTry)) === today) continue;
    const lock = `sub:${sub.mid}`;
    if (env.METRICS && !(await takeTry(env.METRICS, bucket, lock, 1, 120_000))) continue;
    try {
      const r = await chargeSub(bucket, env, sub);
      if (r.ok) out.charged++; else out.failed++;
    } catch { out.failed++; } finally {
      if (env.METRICS) await clearTry(env.METRICS, bucket, lock).catch(() => undefined);
    }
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
      const plan: BuyPlanId = sub.nextPlan ?? sub.plan;
      const amount = plan === "lite" ? cfg.pricing.lite : cfg.pricing.standard;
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
export async function markBillingMail(bucket: AdminBucket, mid: string, type: "due" | "failed", forKey: string): Promise<boolean> {
  const sub = await readSub(bucket, mid);
  if (!sub) return false;
  await saveSub(bucket, type === "due" ? { ...sub, noticeFor: forKey } : { ...sub, failMailFor: forKey });
  return true;
}
