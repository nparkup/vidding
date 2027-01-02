"use client";

import { useCallback, useEffect, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { Field } from "./MembersTab";
import { dt, won } from "./adminApi";
import { planName } from "@/lib/plans";

interface PayRow { id: string; mid: string; company: string; plan: string; amount: number; status: string; at: string; start: string; end: string; tid: string; authCode: string; msg: string; test: boolean; check: boolean; log: { at: string; status: string; who: string; msg?: string }[] }
interface PayRes { rows: PayRow[]; check: { at: string; seen: number; issues: { kind: string; id: string; mid: string; text: string }[] } | null; ready: boolean; test: boolean }

const STATUS: Record<string, string> = { confirming: "결제 중", unknown: "결과 확인 필요", done: "결제 완료", failed: "승인 안 됨", refunding: "취소 중", "refund-unknown": "취소 확인 필요", refunded: "취소 완료" };
const tone = (r: PayRow) => (r.check ? "bg-amber-100 text-ink-700" : r.status === "done" ? "bg-mint-50 text-mint-700" : r.status === "refunded" || r.status === "failed" ? "bg-coral-100 text-coral" : "bg-ink-50 text-ink-500");

/** 자동결제 처리 내역 (중계 서버 ?admin=payments, worker payops.ts): 결과를 모르는 결제 정하기, 전액 취소, 매일 대조 결과 */
export function PaymentsCard({ call, guard, reload }: Pick<TabProps, "call" | "guard" | "reload">) {
  const [res, setRes] = useState<PayRes | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [only, setOnly] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    guard(call<PayRes>("payments")).then((r) => r && setRes(r)).catch((e) => setMsg((e as Error).message));
  }, [call, guard]);
  useEffect(load, [load]);

  async function checkNow() {
    setBusy(true);
    setMsg("");
    try {
      const r = await guard(call<{ check: PayRes["check"] }>("payments", { body: { step: "check" } }));
      if (r) setRes((x) => (x ? { ...x, check: r.check } : x));
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }

  const rows = (res?.rows ?? []).filter((r) => !only || r.check);
  const issues = res?.check?.issues ?? [];
  const waiting = (res?.rows ?? []).filter((r) => r.check).length;

  return (
    <section className="card mt-5 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold">자동결제 처리 내역</h2>
          <p className="mt-1 text-sm text-ink-500">스마트로로 청구한 결제입니다. 결과 정하기와 취소는 인증 앱 코드를 한 번 더 확인합니다.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost btn-sm" onClick={load}>새로 불러오기</button>
          <button type="button" className="btn-ghost btn-sm" onClick={checkNow} disabled={busy}>{busy ? "대조 중…" : "지금 대조"}</button>
        </div>
      </div>

      {res?.check && (
        <div className={`mt-4 rounded-xl p-3 text-sm ${issues.length ? "border border-amber/40 bg-amber-100/60" : "bg-paper"}`}>
          <p>{dt(res.check.at)} 대조: 최근 70일 결제 {res.check.seen.toLocaleString()}건 {issues.length ? <b>중 확인할 것 {issues.length}건</b> : "이상 없음"}</p>
          {!!issues.length && <ul className="mt-2 space-y-1">{issues.slice(0, 20).map((i, n) => <li key={n} className="[overflow-wrap:anywhere]">{i.text} <span className="text-xs tabular-nums text-ink-500">{i.mid} · {i.id}</span></li>)}</ul>}
        </div>
      )}
      <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />확인이 필요한 결제만 ({waiting}건)</label>
      {msg && <p className="mt-3 text-sm text-ink-700" role="status">{msg}</p>}

      <ul className="mt-3 divide-y divide-ink-100">
        {rows.map((r) => (
          <li key={r.id} className="py-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-semibold [overflow-wrap:anywhere]">{r.company}{r.test && <span className="ml-2 rounded-lg bg-ink-50 px-2 py-0.5 text-xs font-bold text-ink-500">테스트</span>}</p>
                <p className="text-xs tabular-nums text-ink-500">{dt(r.at)} · {planName(r.plan)}{r.start && ` · ${r.start} ~ ${r.end}`}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${tone(r)}`}>{STATUS[r.status] ?? r.status}</span>
                <span className="font-semibold tabular-nums">{won(r.amount)}</span>
                <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "닫기" : "자세히"}</button>
              </div>
            </div>
            {open === r.id && <PayDetail r={r} call={call} guard={guard} onDone={(x, m) => { setRes(x); setMsg(m); setOpen(null); reload(); }} />}
          </li>
        ))}
        {res && !rows.length && <li className="py-6 text-center text-sm text-ink-400">{only ? "확인이 필요한 결제가 없습니다." : "자동결제 내역이 없습니다."}</li>}
      </ul>
    </section>
  );
}

function PayDetail({ r, call, guard, onDone }: { r: PayRow; call: TabProps["call"]; guard: TabProps["guard"]; onDone: (res: PayRes, msg: string) => void }) {
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [tid, setTid] = useState(r.tid);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const refund = r.status === "refund-unknown" || r.status === "refunding";

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    setErr("");
    try {
      const x = await guard(call<PayRes>("payments", { body: { id: r.id, code, ...body } }));
      if (x) onDone(x, done);
    } catch (e) { setErr((e as Error).message); setCode(""); } finally { setBusy(false); }
  }
  const ready = code.length === 6 && !busy;

  return (
    <div className="mt-3 rounded-2xl border border-ink-100 bg-paper p-4 text-sm">
      <dl className="grid gap-2 sm:grid-cols-2">
        <Info k="주문번호" v={r.id} /><Info k="거래번호(TID)" v={r.tid || "없음"} /><Info k="승인번호" v={r.authCode || "없음"} /><Info k="회원 ID" v={r.mid} />
      </dl>
      {!!r.log.length && (
        <ol className="mt-3 space-y-1 border-t border-ink-100 pt-3 text-xs text-ink-500">
          {r.log.map((l, i) => <li key={i} className="[overflow-wrap:anywhere]"><span className="tabular-nums">{dt(l.at)}</span> · {STATUS[l.status] ?? l.status} · {l.who}{l.msg ? ` · ${l.msg}` : ""}</li>)}
        </ol>
      )}
      {(r.check || r.status === "done") && (
        <div className="mt-3 space-y-3 border-t border-ink-100 pt-3">
          {r.check ? (
            <p>스마트로 가맹점 관리자에서 이 주문번호를 찾아 {refund ? "취소됐는지" : "승인됐는지"} 확인한 뒤 결과를 골라 주세요.{!refund && " 승인됨을 고르면 이용권이 켜지고, 승인 안 됨을 고르면 청구하지 않은 것으로 둡니다."}</p>
          ) : <p>카드 결제를 전액 취소합니다. 이 결제로 쓰는 이용권과 정기결제도 함께 끝나며 되돌릴 수 없습니다.</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {r.check && !refund && <Field label="거래번호(TID), 승인됨일 때"><input className="input" value={tid} onChange={(e) => setTid(e.target.value.trim())} maxLength={40} /></Field>}
            {!r.check && <Field label="취소 사유"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={50} placeholder="7일 안 미사용 환불 요청 등" /></Field>}
            <Field label="인증 앱 코드"><input className="input font-mono tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6자리" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
          </div>
          {err && <p className="rounded-xl bg-coral-100 p-3 text-coral" role="alert">{err}</p>}
          <div className="flex flex-wrap gap-2">
            {r.check ? (
              <>
                <button type="button" className="btn-primary btn-sm" disabled={!ready} onClick={() => send({ step: "resolve", paid: !refund, tid }, refund ? "취소된 결제로 정했습니다." : "승인된 결제로 정했습니다.")}>{refund ? "취소됨" : "승인됨"}</button>
                <button type="button" className="btn-ghost btn-sm" disabled={!ready} onClick={() => send({ step: "resolve", paid: refund }, refund ? "취소되지 않은 결제로 정했습니다." : "승인되지 않은 결제로 정했습니다.")}>{refund ? "취소 안 됨" : "승인 안 됨"}</button>
              </>
            ) : <button type="button" className="btn-ghost btn-sm text-coral" disabled={!ready || reason.trim().length < 2} onClick={() => send({ step: "refund", amount: r.amount, reason: reason.trim() }, `${r.company} ${won(r.amount)} 결제를 취소했습니다.`)}>{busy ? "취소하는 중…" : `${won(r.amount)} 전액 취소`}</button>}
          </div>
        </div>
      )}
    </div>
  );
}

const Info = ({ k, v }: { k: string; v: string }) => <div className="min-w-0"><dt className="text-xs text-ink-400">{k}</dt><dd className="font-semibold tabular-nums [overflow-wrap:anywhere]">{v}</dd></div>;
