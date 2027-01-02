"use client";

import { useState } from "react";
import { accountCall, refreshAccount } from "@/lib/account";

/** 마이페이지 회원정보 위: 로그인 이메일을 아직 확인하지 않은 회원에게 확인 메일 보내기. 확인하지 않아도 이용은 그대로 된다 */
export function EmailVerifyNotice({ email }: { email: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await accountCall<{ member?: unknown }>("mail-send", {});
      if (r.member) { refreshAccount(); return; }
      setMsg({ ok: true, t: "확인 메일을 보냈습니다. 메일에 있는 버튼을 눌러 주세요. 보이지 않으면 스팸함도 확인해 주세요." });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">이메일을 확인해 주세요</p>
          <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{email} 주소로 확인 메일을 보내 드립니다. 비밀번호를 잊었을 때 이 주소로 재설정 메일을 받습니다.</p>
        </div>
        <button type="button" onClick={send} disabled={busy} className="btn-ghost btn-sm">{busy ? "보내는 중…" : msg?.ok ? "다시 보내기" : "확인 메일 받기"}</button>
      </div>
      {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
    </section>
  );
}
