/**
 * 이용권 온라인 결제 처리 (포트원 V2). account.ts(?account=checkout·confirm)와 index.ts(?pg-webhook=portone)가 쓴다.
 *
 * 비정상 결제 방어 원칙
 * 1. 이용권은 브라우저가 보낸 값으로 켜지 않는다. 언제나 서버가 포트원 결제 단건 조회로 '결제 완료(PAID)'와 금액·통화를 확인한 뒤에만 켠다.
 *    (뒤로가기·결제창 이탈·주소 조작으로 성공 화면에 와도, 실제 결제가 없으면 이용권은 켜지지 않는다)
 * 2. 주문은 서버가 만든다(금액도 서버 설정 값). 회원마다 진행 중 주문은 하나: 새 주문을 만들면 이전 '결제 전' 주문은 대체(replaced)된다.
 * 3. 한 주문은 한 번만 처리한다: 처리 중(confirming) 잠금, 처리 완료(done)면 같은 결과만 돌려준다.
 * 4. 실제로 돈이 나갔는데 이용권을 켤 수 없는 결제(대체·만료된 주문, 금액·통화 불일치, 탈퇴·정지 회원)는 포트원 결제 취소로 바로 전액 돌려준다.
 * 5. 결제는 됐는데 브라우저가 성공 화면에 오지 못한 경우(결제 직후 창 닫기·뒤로가기·통신 끊김)는
 *    포트원 웹훅(?pg-webhook=portone)과, 회원이 다음에 구매 화면·마이페이지를 열 때 진행 중 주문을 다시 확인해 이용권을 켠다.
 *
 * R2: orders/{주문 번호}.json (주문), orders-m/{회원 ID}/{주문 번호} (회원별 주문 색인, 내용 없음)
 * 주문 상태: ready(결제 전) · confirming(확인 중) · done(이용권 켬) · failed(결제 안 됨) · expired(시간 지남) · replaced(새 주문으로 대체)
 *           · refunded(결제됐지만 켤 수 없어 자동 취소) · refund-failed(자동 취소 실패, 관리자 확인 필요)
 */
import { kstToday, type BillingLike } from "../../src/lib/usagePeriod";
import { ORDER_ID, purchasePlan, type BuyPlanId } from "../../src/lib/purchase";
import { planName } from "../../src/lib/plans";
import { readSiteConfig, type AdminBucket } from "./admin";
import { clearTry, takeTry } from "./security";
import type { MetricsNs } from "./metrics";

export interface PayEnv { PORTONE_STORE_ID?: string; PORTONE_CHANNEL_KEY?: string; PORTONE_API_SECRET?: string; PORTONE_TEST?: string; METRICS?: MetricsNs }

type O = Record<string, unknown>;
const readJson = async <T = O>(bucket: AdminBucket, key: string): Promise<T | null> => {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T; } catch { return null; }
};
const putJson = (bucket: AdminBucket, key: string, v: unknown) => bucket.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });
const nowIso = () => new Date().toISOString();

/** 결제 전 주문의 유효 시간. 결제창 제한 시간보다 넉넉하게 */
export const ORDER_TTL_MS = 60 * 60_000;
/** 확인 중 잠금 시간 */
const LOCK_MS = 120_000;

export const payReady = (env: PayEnv) => !!(env.PORTONE_STORE_ID && env.PORTONE_CHANNEL_KEY && env.PORTONE_API_SECRET);
export const orderKey = (id: string) => `orders/${id}.json`;
const indexKey = (mid: string, id: string) => `orders-m/${mid}/${id}`;

/** 새 주문 저장. 이 회원의 결제 전 주문은 대체(replaced)로 바꾼다 (두 창에서 각각 결제해 두 번 나가는 일을 막는다) */
export async function createOrder(bucket: AdminBucket, mid: string, order: O): Promise<void> {
  for (const id of await orderIdsOf(bucket, mid)) {
    const o = await readJson(bucket, orderKey(id));
    if (o && o.status === "ready") await putJson(bucket, orderKey(id), { ...o, status: "replaced", replacedBy: order.orderId, at: nowIso() });
  }
  await putJson(bucket, orderKey(String(order.orderId)), order);
  await bucket.put(indexKey(mid, String(order.orderId)), "", {});
}

/** 회원의 주문 번호 (최근 것 먼저, 최대 50) */
async function orderIdsOf(bucket: AdminBucket, mid: string): Promise<string[]> {
  const r = await bucket.list({ prefix: `orders-m/${mid}/`, limit: 1000 });
  return r.objects.map((o) => o.key.slice(`orders-m/${mid}/`.length)).filter((id) => ORDER_ID.test(id)).sort().reverse().slice(0, 50);
}

async function portone(env: PayEnv, path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: O }> {
  const r = await fetch(`https://api.portone.io${path}`, { ...init, headers: { Authorization: `PortOne ${env.PORTONE_API_SECRET}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  return { ok: r.ok, status: r.status, body: (await r.json().catch(() => ({}))) as O };
}

/** 결제 전액 취소 (이용권을 켤 수 없는 결제). 성공 여부를 돌려준다 */
async function refund(env: PayEnv, paymentId: string, reason: string): Promise<boolean> {
  const r = await portone(env, `/payments/${encodeURIComponent(paymentId)}/cancel`, { method: "POST", body: JSON.stringify({ reason: reason.slice(0, 100) }) });
  return r.ok;
}

export interface SettleResult { status: "done" | "not-paid" | "busy" | "refunded" | "refund-failed" | "missing"; order?: O; error?: string }

/**
 * 주문 하나를 포트원 기록과 맞춘다. mid 를 주면 그 회원 주문일 때만. 회원 탈퇴·정지 여부는 members 기록으로 본다.
 * 결제 완료면 이용권을 켜고, 켤 수 없는 결제면 취소한다. 결제가 아직 없으면 그대로 두고(시간이 지났으면 만료) not-paid.
 */
export async function settleOrder(bucket: AdminBucket, env: PayEnv, orderId: string, mid?: string): Promise<SettleResult> {
  if (!ORDER_ID.test(orderId) || !env.PORTONE_API_SECRET) return { status: "missing" };
  const first = await readJson(bucket, orderKey(orderId));
  if (!first || (mid && first.mid !== mid)) return { status: "missing" };
  // 화면 확인과 웹훅이 동시에 와도 회원마다 하나씩만 처리한다: 이용권이 두 번 늘거나, 두 번째 결제 기록이 첫 번째를 덮어쓰지 않게
  const lock = `pay:${String(first.mid)}`;
  if (env.METRICS && !(await takeTry(env.METRICS, bucket, lock, 1, LOCK_MS))) return { status: "busy", order: first };
  try { return await settleLocked(bucket, env, orderId, mid); } finally { if (env.METRICS) await clearTry(env.METRICS, bucket, lock).catch(() => undefined); }
}

async function settleLocked(bucket: AdminBucket, env: PayEnv, orderId: string, mid?: string): Promise<SettleResult> {
  const okey = orderKey(orderId);
  const order = await readJson(bucket, okey);
  if (!order || (mid && order.mid !== mid)) return { status: "missing" };
  // 정기결제 청구(subscription.ts chargeSub)는 그쪽이 결제와 이용권을 함께 처리한다. 웹훅은 결과만 본다
  if (order.kind === "sub") return { status: order.status === "done" ? "done" : order.status === "confirming" ? "busy" : "not-paid", order };
  if (order.status === "done") return { status: "done", order };
  if (order.status === "refunded") return { status: "refunded", order };
  if (order.status === "confirming" && Date.now() - Date.parse(String(order.at ?? "")) < LOCK_MS) return { status: "busy", order };
  const prev = String(order.status);
  await putJson(bucket, okey, { ...order, status: "confirming", prev, at: nowIso() });

  const r = await portone(env, `/payments/${encodeURIComponent(orderId)}`);
  const p = r.body;
  const back = async (status: string, extra: O = {}) => { const o = { ...order, status, ...extra, at: nowIso() }; await putJson(bucket, okey, o); return o; };

  if (!r.ok || p.status !== "PAID") {
    // 결제가 없거나 아직 끝나지 않았다(결제창 이탈·취소·실패). 시간이 지난 결제 전 주문은 만료한다
    const old = Date.now() - Date.parse(String(order.createdAt ?? "")) > ORDER_TTL_MS;
    const status = prev === "ready" || prev === "confirming" ? (old ? "expired" : "ready") : prev;
    const o = await back(status, { last: !r.ok ? `조회 ${r.status}` : `상태 ${String(p.status ?? "")}` });
    return { status: "not-paid", order: o };
  }

  // 결제 완료. 이용권을 켜도 되는 결제인지 본다
  const total = Number((p.amount as O | undefined)?.total);
  const currency = String(p.currency ?? "");
  const member = await readJson(bucket, `members/${String(order.mid)}.json`);
  const channel = (p.channel ?? {}) as O;
  let why = "";
  // 돈이 나가지 않는 시험 채널 결제나 다른 상점의 결제로 이용권을 켜지 못하게 한다
  if (channel.type === "TEST" && env.PORTONE_TEST !== "1") why = "시험 결제";
  else if (p.storeId && p.storeId !== env.PORTONE_STORE_ID) why = "다른 상점의 결제";
  else if (total !== order.amount) why = `금액 불일치(주문 ${order.amount}, 결제 ${total})`;
  else if (currency && currency !== "KRW" && currency !== "CURRENCY_KRW") why = `통화 불일치 ${currency}`;
  else if (prev === "replaced") why = "새 주문으로 대체된 주문의 결제(중복 결제)";
  else if (prev === "expired" || Date.now() - Date.parse(String(order.createdAt ?? "")) > ORDER_TTL_MS * 3) why = "유효 시간이 지난 주문의 결제";
  else if (!member) why = "탈퇴한 회원의 결제";
  else if (member.status === "suspended") why = "이용 정지 회원의 결제";
  if (why) {
    const ok = await refund(env, orderId, `비드매트릭스 자동 취소: ${why}`);
    const o = await back(ok ? "refunded" : "refund-failed", { refundReason: why, paidAmount: total });
    return { status: ok ? "refunded" : "refund-failed", order: o, error: why };
  }

  // 이용권 켜기: 이용 기간을 정하고 결제 기록을 이용 중으로 (기존 관리자 메모·결제 내역은 그대로)
  const cfg = await readSiteConfig(bucket);
  const prices: Record<BuyPlanId, number> = { lite: cfg.pricing.lite, standard: cfg.pricing.standard };
  const plan = order.plan as BuyPlanId;
  const bkey = `billing/${String(order.mid)}.json`;
  const billing = (await readJson(bucket, bkey)) ?? {};
  const pays = Array.isArray(billing.payments) ? (billing.payments as O[]) : [];
  // 같은 주문이 이미 결제 내역에 있으면 다시 넣지 않는다 (잠금이 풀린 뒤 다시 오는 경우)
  if (pays.some((x) => x.id === orderId)) { const o = await back("done"); return { status: "done", order: o }; }
  const pp = purchasePlan(billing as BillingLike, plan, prices);
  const m = (p.method ?? {}) as O;
  const mt = String(m.type ?? "");
  const kind = /Card/i.test(mt) ? "카드" : /Transfer/i.test(mt) ? "계좌이체" : /Easy/i.test(mt) ? "간편결제" : /Mobile/i.test(mt) ? "휴대폰" : /Virtual/i.test(mt) ? "가상계좌" : "온라인 결제";
  const pg = String(((p.channel ?? {}) as O).pgProvider ?? "");
  const pgName = /NICE/i.test(pg) ? "나이스페이먼츠" : /KCP/i.test(pg) ? "KCP" : pg;
  const method = `${kind}${pgName ? ` (${pgName})` : ""}`.slice(0, 30);
  const note = pp.mode === "extend" ? "연장" : pp.mode === "switch" ? `변경${pp.bonusDays ? `, 이전 이용권 남은 기간 ${pp.bonusDays}일 더함` : ""}` : "구매";
  const txId = String(p.transactionId ?? p.pgTxId ?? "");
  const pay = { id: orderId, date: kstToday(), kind: "pay", amount: total, method, memo: `${planName(plan)} ${note} ${pp.start}~${pp.end} · 온라인 결제 ${orderId}${txId ? ` · 거래 ${txId}` : ""}`.slice(0, 200) };
  await putJson(bucket, bkey, { ...billing, plan, status: "active", start: pp.start, end: pp.end, memo: typeof billing.memo === "string" ? billing.memo : "", payments: [...pays, pay], updatedAt: nowIso() });
  const receipt = typeof p.receiptUrl === "string" && /^https:\/\//.test(p.receiptUrl) ? p.receiptUrl : "";
  const o = await back("done", { method, pg, txId, receipt, approvedAt: String(p.paidAt ?? nowIso()), start: pp.start, end: pp.end, mode: pp.mode, bonusDays: pp.bonusDays });
  return { status: "done", order: o };
}

/**
 * 회원의 끝나지 않은 주문을 다시 확인한다 (구매 화면·마이페이지를 열 때). 결제는 됐는데 성공 화면에 오지 못한 주문을 살린다.
 * 하루 안에 만든 ready·confirming·expired 주문만 본다. 처리된 결과(done·refunded) 목록을 돌려준다.
 */
export async function settlePending(bucket: AdminBucket, env: PayEnv, mid: string): Promise<SettleResult[]> {
  if (!env.PORTONE_API_SECRET) return [];
  const out: SettleResult[] = [];
  for (const id of (await orderIdsOf(bucket, mid)).slice(0, 10)) {
    const o = await readJson(bucket, orderKey(id));
    if (!o || o.kind === "sub" || !["ready", "confirming", "expired", "replaced"].includes(String(o.status))) continue;
    if (Date.now() - Date.parse(String(o.createdAt ?? "")) > 24 * 3600_000) continue;
    const r = await settleOrder(bucket, env, id, mid);
    if (r.status === "done" || r.status === "refunded" || r.status === "refund-failed") out.push(r);
  }
  return out;
}

/** 화면에 보내는 주문 (회원 ID·결제 키 같은 내부 값은 빼고) */
export const orderView = (o: O) => ({ orderId: o.orderId, kind: o.kind === "sub" ? "sub" : "once", status: o.status, plan: o.plan, amount: o.amount, start: o.start, end: o.end, method: o.method, receipt: o.receipt, approvedAt: o.approvedAt, refundReason: o.refundReason, createdAt: o.createdAt });

/**
 * 포트원 웹훅. 본문은 믿지 않고 결제 번호만 꺼내 포트원 조회로 다시 확인한다 (위조된 웹훅이 와도 실제 결제가 없으면 아무 일도 없다).
 * 포트원 콘솔 결제알림(웹훅) 주소: {중계 서버 주소}/?pg-webhook=portone
 */
export async function handlePayWebhook(req: Request, env: PayEnv & { AWARDS?: AdminBucket }): Promise<Response> {
  const ok = (s = 200) => new Response(null, { status: s });
  if (req.method !== "POST" || !env.AWARDS || !env.PORTONE_API_SECRET) return ok(req.method === "POST" ? 503 : 405);
  const raw = await req.text();
  if (raw.length > 20_000) return ok(413);
  let b: O = {};
  try { b = JSON.parse(raw) as O; } catch { return ok(400); }
  const data = (b.data ?? {}) as O;
  const id = String(data.paymentId ?? b.payment_id ?? b.paymentId ?? "");
  if (!ORDER_ID.test(id)) return ok(200);
  const r = await settleOrder(env.AWARDS, env, id);
  // 다른 결제를 처리하는 중이면 포트원이 다시 보내게 한다
  return ok(r.status === "busy" ? 503 : 200);
}
