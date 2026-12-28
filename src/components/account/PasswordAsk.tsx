"use client";

import { useId, useState } from "react";

/** 로그인한 뒤에도 비밀번호를 한 번 더 확인하는 칸 (로그인 기기 끊기, 간편 로그인 연결·해제) */
export function PasswordAsk({ label, busy, onSubmit, onClose }: { label: string; busy: boolean; onSubmit: (pw: string) => void; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const id = useId();
  return (
    <form className="mt-4 rounded-xl bg-paper p-4" onSubmit={(e) => { e.preventDefault(); if (pw) onSubmit(pw); }}>
      <label className="label" htmlFor={id}>지금 비밀번호를 한 번 더 입력해 주세요</label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input id={id} type="password" required autoFocus autoComplete="current-password" maxLength={64} className="input sm:max-w-xs" value={pw} onChange={(e) => setPw(e.target.value)} />
        <div className="flex gap-2">
          <button className="btn-primary btn-sm" disabled={busy || !pw}>{busy ? "확인하는 중…" : label}</button>
          <button type="button" onClick={onClose} disabled={busy} className="btn-ghost btn-sm">취소</button>
        </div>
      </div>
    </form>
  );
}
