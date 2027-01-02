"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ACCOUNT_API, accountCall } from "@/lib/account";
import { TurnstileCancelled, useTurnstileGate } from "@/components/Turnstile";
import { takeLinkToken } from "@/components/account/linkToken";
import { PW_HINT, pwProblem } from "@/lib/password";

/** 비밀번호 재설정: 이메일을 넣으면 메일을 보내고, 메일의 링크(#t=)로 들어오면 새 비밀번호를 정한다 */
export function ResetForm({ email }: { email: string }) {
  const [token, setToken] = useState("");
  const [done, setDone] = useState<"" | "sent" | "changed">("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const gate = useTurnstileGate();
  const read = useRef(false);
  useEffect(() => {
    const take = () => { const t = takeLinkToken(); if (t) { setToken(t); setDone(""); setMsg(""); } };
    if (!read.current) { read.current = true; take(); }
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);

  async function start(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const addr = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setMsg("");
    let t = "";
    try { t = await gate.ask(); } catch (err) { if (err instanceof TurnstileCancelled) return; throw err; }
    setBusy(true);
    try { await accountCall("reset-start", { email: addr, turnstile: t }); setDone("sent"); }
    catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  }
  async function change(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pw = String(f.get("next") ?? "");
    const bad = pwProblem(pw) || (pw !== String(f.get("again") ?? "") ? "비밀번호 확인이 다릅니다. 같은 비밀번호를 두 번 입력해 주세요." : "");
    if (bad) { setMsg(bad); return; }
    setBusy(true);
    setMsg("");
    try { await accountCall("reset", { token, next: pw }); setToken(""); setDone("changed"); }
    catch (err) {
      setMsg((err as Error).message);
      if ((err as { code?: string }).code === "expired") setToken("");
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <div className="card p-6 sm:p-8">
        <h1 className="text-xl font-extrabold">{done === "sent" ? "메일을 확인해 주세요" : "비밀번호를 바꿨습니다"}</h1>
        <p className="mt-2 text-sm text-ink-500">{done === "sent" ? "가입된 이메일이면 몇 분 안에 재설정 메일이 도착합니다. 메일에 있는 버튼은 30분 동안 쓸 수 있습니다. 보이지 않으면 스팸함도 확인해 주세요." : "로그인되어 있던 기기는 모두 로그아웃했습니다. 새 비밀번호로 로그인해 주세요."}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/login" className={done === "sent" ? "btn-ghost" : "btn-primary"}>로그인</Link>
          {done === "sent" && <button type="button" onClick={() => setDone("")} className="btn-ghost">다시 보내기</button>}
        </div>
        {done === "sent" && <p className="mt-4 text-xs text-ink-400">메일이 오지 않으면 {email}로 문의해 주세요.</p>}
      </div>
    );
  }
  return (
    <>
      <form key={token ? "new" : "ask"} onSubmit={token ? change : start} className="card space-y-5 p-6 sm:p-8">
        <div>
          <h1 className="text-xl font-extrabold">{token ? "새 비밀번호 정하기" : "비밀번호 재설정"}</h1>
          <p className="mt-1 text-sm text-ink-500">{token ? PW_HINT : "가입하신 이메일로 재설정 메일을 보내 드립니다."}</p>
        </div>
        {!ACCOUNT_API && <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral">로그인 서버에 연결할 수 없는 환경입니다.</p>}
        {msg && <p role="alert" className="rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
        {token ? (
          <div className="space-y-4">
            <div><label className="label" htmlFor="next">새 비밀번호</label><input id="next" name="next" type="password" required autoComplete="new-password" maxLength={64} className="input" /></div>
            <div><label className="label" htmlFor="again">새 비밀번호 확인</label><input id="again" name="again" type="password" required autoComplete="new-password" maxLength={64} className="input" /></div>
          </div>
        ) : (
          <div><label className="label" htmlFor="email">이메일</label><input id="email" name="email" type="email" required autoComplete="username" maxLength={120} className="input" placeholder="you@company.co.kr" /></div>
        )}
        <button className="btn-mint w-full text-base" disabled={busy || gate.open || !ACCOUNT_API}>{busy || gate.open ? "확인하는 중…" : token ? "비밀번호 바꾸기" : "재설정 메일 받기"}</button>
        <p className="border-t border-ink-100 pt-4 text-sm text-ink-500"><Link href="/login" className="font-semibold text-mint-600 hover:underline">로그인으로 돌아가기</Link></p>
      </form>
      {gate.panel}
    </>
  );
}
