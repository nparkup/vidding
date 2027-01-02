"use client";

import { useState } from "react";
import { accountCall, type AccountMember } from "@/lib/account";

type Session = { token: string; exp: number; member: AccountMember; cookie?: boolean };

/** 로그인 둘째 단계: 2단계 인증을 켠 회원이 인증 앱 6자리나 복구 코드를 넣는다 (중계 서버 ?account=login-code) */
export function LoginCodeForm({ ticket, email, onDone, onRestart }: { ticket: string; email: string; onDone: (r: Session) => void; onRestart: (msg: string) => void }) {
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = recovery ? code.replace(/[^a-zA-Z0-9]/g, "").length === 10 : code.length === 6;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setMsg("");
    try { onDone(await accountCall<Session>("login-code", { ticket, code })); }
    catch (err) {
      const x = err as Error & { code?: string };
      if (x.code === "expired") { onRestart(x.message); return; }
      setMsg(x.message);
      setCode("");
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="card space-y-5 p-6 sm:p-8">
      <div>
        <h2 className="text-xl font-extrabold">2단계 인증</h2>
        <p className="mt-1 text-sm text-ink-500">{recovery ? "보관해 두신 복구 코드 하나를 넣어 주세요. 한 번 쓴 코드는 다시 쓸 수 없습니다." : "휴대폰 인증 앱에 지금 보이는 6자리 숫자를 넣어 주세요."}</p>
      </div>
      {msg && <p role="alert" className="rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
      <div>
        <label className="label" htmlFor="otp-code">{recovery ? "복구 코드" : "인증 코드"}</label>
        {recovery
          ? <input key="r" id="otp-code" autoFocus autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={14} className="input" value={code} onChange={(e) => setCode(e.target.value)} />
          : <input key="c" id="otp-code" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />}
      </div>
      <button className="btn-mint w-full text-base" disabled={busy || !ready}>{busy ? "확인하는 중…" : "로그인"}</button>
      <div className="space-y-2 border-t border-ink-100 pt-4 text-sm text-ink-500">
        <button type="button" onClick={() => { setRecovery(!recovery); setCode(""); setMsg(""); }} className="font-semibold text-mint-600 hover:underline">{recovery ? "인증 앱 숫자로 로그인" : "휴대폰이 없으면 복구 코드로 로그인"}</button>
        <p className="text-xs text-ink-400">복구 코드도 없으시면 가입하신 이메일로 {email}에 문의해 주세요.</p>
      </div>
    </form>
  );
}
