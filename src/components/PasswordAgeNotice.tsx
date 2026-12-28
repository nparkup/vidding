"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { extendPassword, useAccount } from "@/lib/account";
import { seenHere } from "./WelcomeGuide";

/**
 * 비밀번호 변경 안내 (사용자 요청 2026-12-28).
 * - 비밀번호를 정한(바꾼) 지 60일이 지난 회원에게 창을 띄워 '60일 연장' 또는 '지금 변경'을 고르게 한다. 기존 회원도 같다.
 * - 판단은 서버가 한다 (worker account.ts pwDue → member.login.pwDue). 간편 로그인으로만 가입해 비밀번호가 없는 회원,
 *   임시 비밀번호 회원(따로 안내)에게는 뜨지 않는다.
 * - 연장: ?account=pw-later 로 지금부터 60일 뒤에 다시 묻는다. 변경: 회원정보 화면 비밀번호 변경 칸(/account#password)으로 간다.
 * - 첫 로그인 이용 가이드(WelcomeGuide)를 아직 안 닫았으면 기다렸다가 띄운다. 회원정보·관리자·로그인·가입·결제 화면에서는 띄우지 않는다.
 */

const SKIP = /^\/(admin|login|apply|checkout|oauth)(\/|$)|^\/account\/?$/;
/** '지금 변경'을 누르고 바꾸지 않은 채 다른 화면으로 가도 이 탭에서는 다시 묻지 않는다 (다음 접속 때 다시 묻는다) */
const LATER_KEY = "bm-pw-age.v1";

const kstDay = (iso: string) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
  return `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}`;
};

export function PasswordAgeNotice() {
  const acc = useAccount();
  const path = usePathname() ?? "/";
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const m = acc.status === "in" ? acc.member : undefined;
  const memberId = m ? m.id ?? m.bizno : "";
  const due = !!m?.login?.pwDue;
  const guideDone = !!m?.guideSeen || (!!memberId && seenHere(memberId));

  useEffect(() => {
    let skipped = false;
    try { skipped = sessionStorage.getItem(LATER_KEY) === memberId; } catch { /* 무시 */ }
    setHidden(!due || !guideDone || SKIP.test(path) || skipped);
  }, [due, guideDone, path, memberId]);

  const open = !hidden;
  useEffect(() => {
    if (!open) return;
    boxRef.current?.focus();
    const body = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = body; };
  }, [open]);

  if (!open || !m?.login) return null;
  const at = m.login.pwAt;
  const days = at ? Math.floor((Date.now() - Date.parse(at)) / 86_400_000) : 0;

  async function extend() {
    setBusy(true);
    setErr("");
    try {
      await extendPassword();
      setHidden(true);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  function change() {
    try { sessionStorage.setItem(LATER_KEY, memberId); } catch { /* 무시 */ }
    setHidden(true);
  }

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-ink-950/60 p-4">
      <div ref={boxRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="pw-age-title" aria-describedby="pw-age-desc" className="w-full max-w-md rounded-3xl bg-white p-6 shadow-lift outline-none sm:p-8">
        <h2 id="pw-age-title" className="text-xl font-extrabold tracking-tight text-ink sm:text-2xl">비밀번호 변경 안내</h2>
        <div id="pw-age-desc" className="mt-3 space-y-2 text-sm leading-relaxed text-ink-600 [word-break:keep-all]">
          <p>
            {at && days >= 60
              ? <>비밀번호를 마지막으로 바꾼 지 <b className="text-ink">{days}일</b>이 지났습니다.</>
              : <>비밀번호를 바꾼 지 60일이 지났습니다.</>}
            {" "}개인정보를 안전하게 지키기 위해 비밀번호를 바꿔 주세요.
          </p>
          {at && <p className="text-xs text-ink-400">마지막 변경일 {kstDay(at)}</p>}
          <p className="text-xs text-ink-400">지금 바꾸지 않으시려면 60일 연장을 누르세요. 60일 뒤에 다시 안내합니다.</p>
        </div>
        {err && <p className="mt-3 text-sm text-coral">{err}</p>}
        <div className="mt-6 grid grid-cols-2 gap-2">
          <button type="button" onClick={extend} disabled={busy} className="btn-ghost">{busy ? "저장하는 중…" : "60일 연장"}</button>
          <Link href="/account#password" onClick={change} className="btn-primary text-center">지금 변경</Link>
        </div>
      </div>
    </div>
  );
}
