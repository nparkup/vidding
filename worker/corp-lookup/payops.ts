/**
 * 결제 운영: 관리자 결제 처리 내역·결과 모르는 결제 정하기·전액 취소(환불), 매일 대조.
 * admin.ts(?admin=payments), index.ts(매일 예약 작업 reconcile) 가 쓴다. 청구는 subscription.ts.
 *
 * - 돈과 이용권이 움직이는 처리(정하기·취소)는 관리자 인증 앱 코드를 다시 확인한 뒤에만 부른다(admin.ts)
 * - 두 번 취소 방지: 회원 잠금 안에서 주문을 다시 읽어 '결제 완료'일 때만 '취소 중'으로 바꾸고 스마트로를 부른다. 답을 못 받으면 '취소 확인 필요'로 두고 더 부르지 않는다
 * - 대조: 주문(orders/) ↔ 회원 결제 내역(billing/) ↔ 정기결제(subs/)가 서로 맞는지 매일 보고, 어긋나면 기록(pay-check)을 남겨 알림(alerts.yml)이 울린다
 */
import { kstToday } from "../../src/lib/usagePeriod";
import type { AdminBucket } from "./admin";
import { applyFailed, applyPaid, endSub, listKeys, ORDER_ID, payLog, readOrder, readSub, saveOrder, saveSub, withSubLock, type Order, type Sub, type SubEnv } from "./subscription";
import { cancelPay, smartroReady, smartroTest } from "./smartro";

type O = Record<string, unknown>;
const readJson = async <T = O>(bucket: AdminBucket, key: string): Promise<T | null> => {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T; } catch { return null; }
};
const putJson = (bucket: AdminBucket, key: string, v: unknown) => bucket.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });

/** 운영자가 정해야 하는 상태. '결제 중'은 작업이 끊긴 것으로 볼 만큼 지났을 때만 */
const STUCK_MS = 15 * 60_000;
export const needsCheck = (o: Order, now = Date.now()) => o.status === "unknown" || o.status === "refund-unknown"
  || ((o.status === "confirming" || o.status === "refunding") && now - Date.parse(o.at ?? o.createdAt) > STUCK_MS);

/** 주문 번호에 든 만든 시각 (bs + 36진수 시각 8자리 + 무작위 16자리) */
const timeOf = (id: string) => parseInt(id.slice(2, 10), 36);
const CHECK_KEY = "config/pay-check.json";
export interface PayCheck { at: string; seen: number; issues: { kind: string; id: string; mid: string; text: string }[] }

async function recentOrders(bucket: AdminBucket, days: number, max = 2000): Promise<Order[]> {
  const since = Date.now() - days * 86400_000;
  const ids = (await listKeys(bucket, "orders/bs")).map((k) => k.slice(7, -5)).filter((id) => ORDER_ID.test(id) && timeOf(id) >= since).sort().reverse().slice(0, max);
  const out: Order[] = [];
  for (let i = 0; i < ids.length; i += 20) out.push(...(await Promise.all(ids.slice(i, i + 20).map((id) => readOrder(bucket, id).catch(() => null)))).filter((o): o is Order => !!o));
  return out;
}

/** 관리자 화면 목록: 최근 1년 결제 처리 내역(새것부터 300건)과 마지막 대조 결과 */
export async function listPayments(bucket: AdminBucket, env: SubEnv) {
  const orders = await recentOrders(bucket, 366, 300);
  const names = new Map<string, string>();
  for (const mid of new Set(orders.map((o) => o.mid))) names.set(mid, String((await readJson(bucket, `members/${mid}.json`))?.company ?? "탈퇴한 회원"));
  return {
    rows: orders.map((o) => ({
      id: o.orderId, mid: o.mid, company: names.get(o.mid) ?? "", plan: o.plan, amount: o.amount, status: o.status, at: o.createdAt, start: o.start ?? "", end: o.end ?? "",
      tid: o.txId ?? "", authCode: o.authCode ?? "", msg: o.last ?? "", test: !!o.test, check: needsCheck(o), log: o.log ?? [],
    })),
    check: await readJson<PayCheck>(bucket, CHECK_KEY), ready: smartroReady(env), test: smartroTest(env), now: new Date().toISOString(),
  };
}

export type OpResult = { ok: true; status: string } | { ok: false; error: string };
const no = (error: string): OpResult => ({ ok: false, error });

/** 예전 주문에는 기간이 없을 수 있어 정기결제에서 채운다 */
const whole = (o: Order, sub: Sub | null): Order | null => (o.start && o.end && o.anchor ? o : sub?.anchor ? { ...o, anchor: sub.anchor, cycle: sub.cycle ?? 0, start: o.start ?? sub.nextPay ?? sub.anchor, end: o.end ?? "" } : null);

/** 결과를 모르는 결제·취소를 스마트로 관리자에서 확인한 대로 정한다. paid = 결제가 살아 있음(승인됐거나 취소되지 않음) */
export async function resolvePayment(bucket: AdminBucket, env: SubEnv, id: string, paid: boolean, tid: string, who: string): Promise<OpResult> {
  const first = await readOrder(bucket, id);
  if (!first) return no("결제 기록을 찾지 못했습니다.");
  return withSubLock<OpResult>(bucket, env, first.mid, async () => {
    const o = await readOrder(bucket, id);
    if (!o || !needsCheck(o)) return no("이미 처리된 결제입니다. 목록을 새로 불러와 주세요.");
    const refund = o.status === "refund-unknown" || o.status === "refunding";
    if (refund) {
      if (paid) await saveOrder(bucket, o, { status: "done", last: "취소되지 않은 것을 확인" }, who);
      else await applyRefund(bucket, env, o, "취소된 것을 확인", who);
      await payLog(env, "pay-resolve", `${o.mid} ${id} ${o.amount}원 ${paid ? "취소 안 됨" : "취소됨"}으로 정함`, who);
      return { ok: true, status: paid ? "done" : "refunded" };
    }
    if (paid) {
      const t = tid || o.txId || "";
      if (!/^[0-9A-Za-z]{10,40}$/.test(t)) return no("스마트로 관리자에 나온 거래번호(TID)를 넣어 주세요.");
      const w = whole(o, await readSub(bucket, o.mid));
      if (!w || !w.end) return no("이 결제의 이용 기간을 알 수 없습니다. 회원 결제 관리에서 직접 적어 주세요.");
      await applyPaid(bucket, w, { tid: t, authCode: o.authCode, authDate: o.approvedAt }, who);
    } else {
      await applyFailed(bucket, env, o, "승인되지 않은 것을 확인", who);
      // 첫 결제가 안 된 정기결제는 시작하지 않는다
      const sub = await readSub(bucket, o.mid);
      if (o.first && sub && sub.status !== "ended" && !sub.paying) await endSub(bucket, env, sub, "첫 결제 실패");
    }
    await payLog(env, "pay-resolve", `${o.mid} ${id} ${o.amount}원 ${paid ? "승인됨" : "승인 안 됨"}으로 정함`, who);
    return { ok: true, status: paid ? "done" : "failed" };
  });
}

/** 결제 전액 취소. 취소하면 그 결제로 쓰던 이용권과 정기결제를 끝낸다 */
export async function refundPayment(bucket: AdminBucket, env: SubEnv, id: string, amount: number, reason: string, who: string): Promise<OpResult> {
  if (!smartroReady(env)) return no("스마트로 결제 설정이 없습니다.");
  const first = await readOrder(bucket, id);
  if (!first) return no("결제 기록을 찾지 못했습니다.");
  return withSubLock<OpResult>(bucket, env, first.mid, async () => {
    let o = await readOrder(bucket, id);
    if (!o || o.status !== "done") return no(o?.status === "refunded" ? "이미 취소한 결제입니다." : "결제 완료 상태에서만 취소할 수 있습니다.");
    if (Math.round(amount) !== o.amount) return no("취소할 금액이 결제 금액과 다릅니다.");
    if (!o.txId) return no("거래번호가 없어 여기서 취소할 수 없습니다. 스마트로 관리자에서 취소해 주세요.");
    if (!!o.test !== smartroTest(env)) return no(o.test ? "테스트 결제라 취소할 금액이 없습니다." : "지금은 테스트 설정이라 실제 결제를 취소할 수 없습니다.");
    o = await saveOrder(bucket, o, { status: "refunding", last: reason }, who);
    const r = await cancelPay(env, o.txId!, o.amount, reason);
    if (r.unknown) {
      await saveOrder(bucket, o, { status: "refund-unknown", last: r.msg }, who);
      await payLog(env, "pay-unknown", `${o.mid} ${id} ${o.amount}원 취소 결과 모름: ${r.msg}`, who);
      return no("취소 결과를 받지 못했습니다. 스마트로 관리자에서 취소됐는지 확인한 뒤 결과를 정해 주세요.");
    }
    if (!r.ok) {
      await saveOrder(bucket, o, { status: "done", last: `취소 안 됨: ${r.msg}` }, who);
      await payLog(env, "pay-refund-fail", `${o.mid} ${id} ${o.amount}원 [${r.code}] ${r.msg}`, who);
      return no(`스마트로가 취소하지 않았습니다: ${r.msg}`);
    }
    await applyRefund(bucket, env, o, reason, who);
    await payLog(env, "pay-refund", `${o.mid} ${id} ${o.amount}원 전액 취소: ${reason}`, who);
    return { ok: true, status: "refunded" };
  });
}

/** 취소된 결제를 결제 내역에 적고, 그 결제로 쓰던 이용권과 정기결제를 끝낸다 */
async function applyRefund(bucket: AdminBucket, env: SubEnv, o: Order, reason: string, who: string) {
  const bkey = `billing/${o.mid}.json`;
  const billing = await readJson(bucket, bkey);
  const current = !!billing && billing.status === "active" && !!o.end && billing.end === o.end;
  if (billing) {
    const pays = Array.isArray(billing.payments) ? (billing.payments as O[]) : [];
    const rid = `${o.orderId}r`;
    const today = kstToday();
    const last = new Date(Date.parse(`${today}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
    const start = String(billing.start ?? "");
    await putJson(bucket, bkey, {
      ...billing, ...(current ? { status: "refunded", end: last >= start ? last : start } : {}),
      payments: pays.some((p) => p.id === rid) ? pays : [...pays, { id: rid, date: today, kind: "refund", amount: o.amount, method: o.method ?? "카드 자동결제", memo: `결제 취소 · ${o.orderId} · ${reason}`.slice(0, 200) }],
      updatedAt: new Date().toISOString(),
    });
  }
  await saveOrder(bucket, o, { status: "refunded", last: reason }, who);
  const sub = await readSub(bucket, o.mid);
  if (current && sub && sub.status !== "ended") await endSub(bucket, env, sub, "결제 취소");
}

/** 자동결제 번호 (청구 bs…, 취소 bs…r). 관리자 결제 기록 편집에서 고치거나 지우지 못한다 */
export const AUTO_PAY = /^bs[0-9a-z]{20,38}$/;

/** 관리자가 손으로 고친 결제 내역에 자동결제 줄을 서버 값 그대로 되돌려 넣는다 */
export function keepAutoPays<T extends { id: string; date: string }>(edited: T[], saved: unknown): T[] {
  const auto = (Array.isArray(saved) ? (saved as T[]) : []).filter((p) => AUTO_PAY.test(String(p?.id)));
  return [...edited.filter((p) => !AUTO_PAY.test(p.id)), ...auto].sort((a, z) => a.date.localeCompare(z.date));
}

/** 매일 대조. 어긋난 것을 config/pay-check.json 에 남기고, 있으면 pay-check 기록 */
export async function reconcile(bucket: AdminBucket, env: SubEnv): Promise<PayCheck> {
  const issues: PayCheck["issues"] = [];
  const orders = await recentOrders(bucket, 70);
  const byId = new Map(orders.map((o) => [o.orderId, o]));
  const mids = new Set(orders.map((o) => o.mid));
  const add = (kind: string, id: string, mid: string, text: string) => { if (issues.length < 200) issues.push({ kind, id, mid, text }); };
  for (const o of orders) if (needsCheck(o)) add("open", o.orderId, o.mid, o.status.startsWith("refund") ? "취소 결과를 확인해야 합니다" : "결제 결과를 확인해야 합니다");
  for (const mid of mids) {
    const pays = ((await readJson(bucket, `billing/${mid}.json`))?.payments ?? null) as { id: string; kind: string; amount: number }[] | null;
    const mine = orders.filter((o) => o.mid === mid);
    // 탈퇴한 회원은 결제 기록이 보존 자료(retain/)로 옮겨져 여기서 보지 않는다
    if (pays) {
      for (const o of mine) {
        const pay = pays.find((p) => p.id === o.orderId), back = pays.find((p) => p.id === `${o.orderId}r`);
        if ((o.status === "done" || o.status === "refunded") && (!pay || pay.amount !== o.amount)) add("billing", o.orderId, mid, pay ? "주문과 결제 내역의 금액이 다릅니다" : "결제했는데 결제 내역에 없습니다");
        if (o.status === "refunded" && back?.amount !== o.amount) add("billing", o.orderId, mid, "취소했는데 결제 내역에 환불이 없습니다");
        if (o.status === "failed" && pay) add("billing", o.orderId, mid, "승인되지 않은 결제가 결제 내역에 있습니다");
      }
      for (const p of pays) if (AUTO_PAY.test(p.id) && !p.id.endsWith("r") && p.id.length === 26 && timeOf(p.id) > Date.now() - 69 * 86400_000 && !byId.has(p.id)) add("billing", p.id, mid, "결제 내역에는 있는데 주문 기록이 없습니다");
    }
    const live = mine.filter((o) => o.status === "done" && o.start);
    for (const o of live) if (live.some((x) => x !== o && x.start === o.start && x.orderId < o.orderId)) add("double", o.orderId, mid, `같은 기간(${o.start}~${o.end})을 두 번 결제했습니다`);
  }
  for (const k of await listKeys(bucket, "subs/")) {
    const sub = await readJson<Sub>(bucket, k).catch(() => null);
    if (!sub?.paying) continue;
    const o = byId.get(sub.paying) ?? (await readOrder(bucket, sub.paying));
    if (o && (needsCheck(o) || o.status === "confirming")) continue;
    // 주문은 끝났는데 '결제 중' 표시만 남았다. 청구 전에 끊겨 주문이 없으면 표시만 지워 다음 날 다시 청구한다
    if (!o && Date.now() - Date.parse(sub.lastTry ?? "") > STUCK_MS) {
      await withSubLock(bucket, env, sub.mid, async () => { const s = await readSub(bucket, sub.mid); if (s && s.paying === sub.paying) await saveSub(bucket, { ...s, paying: undefined }); }).catch(() => undefined);
    } else if (o) add("sub", sub.paying, sub.mid, "주문은 끝났는데 정기결제가 '결제 중'에 멈춰 있습니다");
  }
  const out: PayCheck = { at: new Date().toISOString(), seen: orders.length, issues };
  await putJson(bucket, CHECK_KEY, out);
  if (issues.length) await payLog(env, "pay-check", `결제 대조 ${orders.length}건 중 확인할 것 ${issues.length}건`);
  return out;
}
