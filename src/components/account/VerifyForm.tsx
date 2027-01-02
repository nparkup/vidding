"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { accountCall, hasSession, refreshAccount } from "@/lib/account";
import { takeLinkToken } from "@/components/account/linkToken";

/** 이메일 확인: 메일의 링크(#t=)로 들어와 버튼을 눌러야 끝난다 (메일 검사 프로그램이 링크를 먼저 열어도 쓰이지 않게) */
export function VerifyForm() {
  const [token, setToken] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const read = useRef(false);
  useEffect(() => { if (!read.current) { read.current = true; setToken(takeLinkToken()); } }, []);
  async function verify() {
    setBusy(true);
    setMsg("");
    try { await accountCall("mail-verify", { token }); setDone(true); if (hasSession()) refreshAccount(); }
    catch (e) { setMsg((e as Error).message); if ((e as { code?: string }).code === "expired") setToken(""); } finally { setBusy(false); }
  }
  if (token === null) return <div className="card h-40 animate-pulse" />;
  return (
    <div className="card p-6 sm:p-8">
      <h1 className="text-xl font-extrabold">{done ? "이메일을 확인했습니다" : "이메일 확인"}</h1>
      {msg && <p role="alert" className="mt-4 rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
      {done ? <p className="mt-2 text-sm text-ink-500">비밀번호를 잊으면 이 주소로 재설정 메일을 받을 수 있습니다.</p>
        : token ? <p className="mt-2 text-sm text-ink-500">직접 가입하신 계정이면 아래 버튼을 눌러 주세요. 가입하신 적이 없으면 이 화면을 닫아 주세요.</p>
          : !msg && <p className="mt-2 text-sm text-ink-500">메일에 있는 버튼으로 들어와 주세요. 확인 메일은 마이페이지 회원정보에서 다시 받을 수 있습니다.</p>}
      <div className="mt-5">
        {token && !done ? <button type="button" onClick={verify} disabled={busy} className="btn-mint w-full text-base">{busy ? "확인하는 중…" : "이메일 확인"}</button>
          : <Link href="/account" className="btn-primary">마이페이지</Link>}
      </div>
    </div>
  );
}
