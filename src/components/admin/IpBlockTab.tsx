"use client";

/**
 * 접속 차단: 특정 IP·대역에서 오는 접속을 막는다 (중계 서버 ?admin=ipblock, worker/corp-lookup/ipblock.ts).
 * 막힌 곳에서는 사이트를 열면 차단 안내만 보이고, 로그인·조회·예측 같은 서버 요청도 모두 거절된다.
 * 관리자 화면은 막지 않는다 (자기 IP를 잘못 넣어도 여기서 풀 수 있게).
 */
import { useCallback, useEffect, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { dt } from "./adminApi";
import { BotBlocks } from "./BotBlocks";

interface Rule { ip: string; memo: string; at: string }
interface Res { rules: Rule[]; myIp: string; mine: string | null; max: number }

export function IpBlockTab({ call, guard }: TabProps) {
  const [d, setD] = useState<Res | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [ip, setIp] = useState("");
  const [memo, setMemo] = useState("");
  const [edit, setEdit] = useState<string | null>(null);
  const [editMemo, setEditMemo] = useState("");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    setErr("");
    try { const r = await guard(call<Res>("ipblock")); if (r) setD(r); } catch (e) { setErr((e as Error).message); }
  }, [call, guard]);
  useEffect(() => { load(); }, [load]);

  async function save(rules: { ip: string; memo: string }[], msg: string) {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const r = await guard(call<Res>("ipblock", { body: { rules } }));
      if (r) { setD(r); setNote(msg); }
      return !!r;
    } catch (e) { setErr((e as Error).message); return false; } finally { setBusy(false); }
  }

  const rules = d?.rules ?? [];
  const shown = rules.filter((r) => !q || `${r.ip} ${r.memo}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">접속 차단</h1>
          <p className="mt-1 text-sm text-ink-500">넣은 IP나 대역에서는 사이트를 열면 접속 차단 안내만 보이고, 로그인·조회·입찰점수 예측 같은 요청도 모두 거절됩니다. 저장하면 1분 안에 모든 곳에 적용됩니다.</p>
        </div>
        <button type="button" onClick={load} className="btn-ghost btn-sm" disabled={busy}>새로 불러오기</button>
      </div>

      {d && (
        <div className="card mt-5 p-4 text-sm sm:p-5">
          <p>지금 관리자 접속 IP <span className="font-mono font-semibold">{d.myIp || "-"}</span></p>
          {d.mine && <p className="mt-2 rounded-xl bg-coral-100 p-3 text-coral">지금 이 IP가 차단 규칙 {d.mine}에 걸립니다. 관리자 화면은 열리지만 사이트의 다른 화면은 이 곳에서 열리지 않습니다.</p>}
        </div>
      )}

      <form className="card mt-4 grid gap-3 p-4 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-end sm:p-5" onSubmit={async (e) => {
        e.preventDefault();
        if (!ip.trim()) return;
        const ok = await save([...rules, { ip: ip.trim(), memo: memo.trim() }], `${ip.trim()} 차단을 추가했습니다.`);
        if (ok) { setIp(""); setMemo(""); }
      }}>
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-semibold text-ink-500">IP 또는 대역</span>
          <input className="input font-mono" value={ip} onChange={(e) => setIp(e.target.value)} placeholder="203.0.113.7" />
        </label>
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-semibold text-ink-500">메모 (차단 사유)</span>
          <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} placeholder="예: 반복 무단 수집" />
        </label>
        <button className="btn-primary btn-sm" disabled={busy || !ip.trim()}>{busy ? "저장 중…" : "차단 추가"}</button>
        <p className="text-xs text-ink-400 sm:col-span-3">한 주소(203.0.113.7), 대역(203.0.113.0/24), 별표(203.0.113.* 는 /24, 203.0.* 는 /16), IPv6 주소·대역을 넣을 수 있습니다. 시스템 정보의 요청 기록은 IP 앞 세 자리만 남기므로(예: 203.0.113.*), 그 값을 그대로 넣으면 그 대역 전체가 막힙니다. 너무 넓은 대역(/8 보다 넓음)은 받지 않습니다. 최대 {d?.max ?? 500}개.</p>
      </form>

      {err && <p className="mt-3 rounded-xl bg-coral-100 p-3 text-sm text-coral">{err}</p>}
      {note && <p className="mt-3 text-sm text-mint-700">{note}</p>}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <p className="font-bold">직접 넣은 차단 목록 <span className="text-sm font-semibold text-ink-400">{rules.length.toLocaleString()}개</span></p>
        {rules.length > 5 && <input className="input sm:max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="IP·메모 검색" aria-label="차단 목록 검색" />}
      </div>
      <ul className="mt-2 divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-100 bg-white text-sm">
        {shown.map((r) => (
          <li key={r.ip} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            {edit === r.ip ? (
              <form className="flex w-full flex-col gap-2 sm:flex-row sm:items-center" onSubmit={async (e) => {
                e.preventDefault();
                if (await save(rules.map((x) => (x.ip === r.ip ? { ...x, memo: editMemo } : x)), `${r.ip} 메모를 고쳤습니다.`)) setEdit(null);
              }}>
                <span className="shrink-0 font-mono font-semibold">{r.ip}</span>
                <input className="input" value={editMemo} onChange={(e) => setEditMemo(e.target.value)} maxLength={200} aria-label="메모" />
                <div className="flex shrink-0 gap-2">
                  <button className="btn-primary btn-sm" disabled={busy}>저장</button>
                  <button type="button" className="btn-ghost btn-sm" onClick={() => setEdit(null)}>취소</button>
                </div>
              </form>
            ) : (
              <>
                <div className="min-w-0">
                  <p className="font-mono font-semibold [overflow-wrap:anywhere]">{r.ip}</p>
                  <p className="text-xs text-ink-500 [overflow-wrap:anywhere]">{r.memo || "메모 없음"} <span className="tabular-nums text-ink-400">· 추가 {dt(r.at)}</span></p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => { setEdit(r.ip); setEditMemo(r.memo); }}>메모 수정</button>
                  <button type="button" className="btn-ghost btn-sm text-coral" disabled={busy} onClick={() => save(rules.filter((x) => x.ip !== r.ip), `${r.ip} 차단을 풀었습니다.`)}>차단 해제</button>
                </div>
              </>
            )}
          </li>
        ))}
        {!shown.length && <li className="p-6 text-center text-ink-400">{d ? (rules.length ? "검색에 맞는 항목이 없습니다." : "차단한 IP가 없습니다.") : err ? "" : "불러오는 중…"}</li>}
      </ul>
      <BotBlocks call={call} guard={guard} />
    </>
  );
}
