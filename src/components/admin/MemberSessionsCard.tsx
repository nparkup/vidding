"use client";

import { useState } from "react";
import type { makeCall } from "./adminApi";

/** 회원 전체 로그아웃 (중계 서버 ?admin=sessions-end). 계정 정보가 새어 나간 것으로 의심될 때 쓴다. 한 명만이면 회원 정보 화면에서 */
export function MemberSessionsCard({ call }: { call: ReturnType<typeof makeCall> }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  async function run() {
    setBusy(true);
    setMsg("");
    try {
      const r = await call<{ n: number }>("sessions-end", { body: { all: true } });
      setMsg(`로그인 ${r.n.toLocaleString()}개를 끊었습니다.`);
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); setAsk(false); }
  }
  return (
    <section className="card mb-5 p-5">
      <h2 className="text-lg font-extrabold">회원 전체 로그아웃</h2>
      <p className="mt-1 text-sm text-ink-500">계정 정보가 새어 나간 것 같을 때 모든 회원의 로그인을 한 번에 끊습니다. 회원은 다시 로그인하면 되고, 가입 정보와 비밀번호는 그대로입니다.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {ask ? (
          <>
            <span className="text-sm">모든 회원을 로그아웃시킬까요?</span>
            <button type="button" onClick={run} disabled={busy} className="btn-primary btn-sm">{busy ? "끊는 중…" : "로그아웃시키기"}</button>
            <button type="button" onClick={() => setAsk(false)} disabled={busy} className="btn-ghost btn-sm">취소</button>
          </>
        ) : <button type="button" onClick={() => { setMsg(""); setAsk(true); }} className="btn-ghost btn-sm">회원 전체 로그아웃</button>}
      </div>
      {msg && <p className="mt-3 text-sm">{msg}</p>}
    </section>
  );
}
