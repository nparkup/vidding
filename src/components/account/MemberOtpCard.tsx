"use client";

import { useState } from "react";
import { accountCall, refreshAccount, type AccountMember } from "@/lib/account";
import { PasswordAsk } from "@/components/account/PasswordAsk";
import { QrCode } from "@/components/admin/QrCode";

/** 마이페이지 회원정보: 회원 2단계 인증 켜기·끄기 (선택, 중계 서버 ?account=otp-start·otp-on·otp-off) */
export function MemberOtpCard({ m }: { m: AccountMember }) {
  const on = !!m.login?.otp;
  const hasPw = m.login?.hasPassword !== false;
  const [step, setStep] = useState<"" | "start" | "off">("");
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(f: () => Promise<void>) {
    setBusy(true);
    setMsg(null);
    try { await f(); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }
  const start = (password = "") => run(async () => { setSetup(await accountCall<{ secret: string; uri: string }>("otp-start", { password })); setStep(""); setCode(""); });
  const turnOn = () => run(async () => {
    const r = await accountCall<{ codes: string[] }>("otp-on", { code });
    setCodes(r.codes);
    setSetup(null);
    setCode("");
    refreshAccount();
  });
  const turnOff = () => run(async () => {
    await accountCall("otp-off", { password: pw, code });
    setStep("");
    setCode("");
    setPw("");
    setCodes(null);
    setMsg({ ok: true, t: "2단계 인증을 껐습니다." });
    refreshAccount();
  });

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">2단계 인증 <span className={`ml-1 rounded-lg px-2 py-1 text-xs font-semibold ${on ? "bg-mint-50 text-mint-700" : "bg-ink-100/60 text-ink-500"}`}>{on ? "켜짐" : "꺼짐"}</span></p>
          <p className="mt-1 text-xs text-ink-400">켜면 로그인할 때 휴대폰 인증 앱의 6자리 숫자를 한 번 더 넣습니다.{on ? ` 남은 복구 코드 ${m.login?.otpCodes ?? 0}개` : " 원하실 때만 켜시면 됩니다."}</p>
        </div>
        {!setup && !step && (on
          ? <button type="button" onClick={() => { setMsg(null); setStep("off"); }} className="btn-ghost btn-sm">끄기</button>
          : <button type="button" onClick={() => { setMsg(null); if (hasPw) setStep("start"); else start(); }} disabled={busy} className="btn-ghost btn-sm">켜기</button>)}
      </div>

      {step === "start" && <PasswordAsk label="다음" busy={busy} onSubmit={start} onClose={() => setStep("")} />}

      {setup && (
        <form className="mt-4 space-y-3 rounded-xl bg-paper p-4 text-sm" onSubmit={(e) => { e.preventDefault(); if (code.length === 6) turnOn(); }}>
          <p>1. 휴대폰 인증 앱(Google Authenticator, Microsoft Authenticator 등)에서 QR 코드를 찍어 주세요.</p>
          <QrCode value={setup.uri} size={180} label="2단계 인증 등록 QR 코드" />
          <p>QR 코드를 쓸 수 없으면 앱에 아래 키를 넣어 주세요. 휴대폰으로 보고 계시면 <a href={setup.uri} className="font-semibold text-mint-600 underline">인증 앱에 바로 추가</a>를 눌러도 됩니다.</p>
          <p className="break-all rounded-xl bg-white px-3 py-2 font-mono font-bold tracking-wider">{setup.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
          <label className="block" htmlFor="otp-new">2. 앱에 나온 6자리 숫자를 넣어 주세요.</label>
          <div className="flex flex-wrap items-center gap-2">
            <input id="otp-new" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="input w-32" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
            <button className="btn-primary btn-sm" disabled={busy || code.length !== 6}>{busy ? "확인하는 중…" : "켜기"}</button>
            <button type="button" onClick={() => { setSetup(null); setCode(""); setMsg(null); }} disabled={busy} className="btn-ghost btn-sm">취소</button>
          </div>
        </form>
      )}

      {codes && (
        <div className="mt-4 rounded-xl bg-mint-50 p-4 text-sm">
          <p className="font-semibold">2단계 인증을 켰습니다. 복구 코드를 꼭 적어 두세요.</p>
          <p className="mt-1 text-ink-500">휴대폰을 잃어버렸을 때 숫자 대신 쓰는 코드입니다. 하나에 한 번씩 쓸 수 있고, 이 화면에서만 보입니다.</p>
          <ul className="mt-3 grid grid-cols-2 gap-2 font-mono font-bold sm:grid-cols-4">{codes.map((c) => <li key={c} className="select-all rounded-lg bg-white px-2 py-1.5 text-center">{c}</li>)}</ul>
          <button type="button" onClick={() => setCodes(null)} className="btn-primary btn-sm mt-3">적어 두었습니다</button>
        </div>
      )}

      {step === "off" && (
        <form className="mt-4 space-y-3 rounded-xl bg-paper p-4" onSubmit={(e) => { e.preventDefault(); turnOff(); }}>
          {hasPw && <div><label className="label" htmlFor="otp-pw">지금 비밀번호</label><input id="otp-pw" type="password" required autoComplete="current-password" maxLength={64} className="input sm:max-w-xs" value={pw} onChange={(e) => setPw(e.target.value)} /></div>}
          <div><label className="label" htmlFor="otp-off">인증 앱 6자리 또는 복구 코드</label><input id="otp-off" required autoComplete="one-time-code" autoCapitalize="none" maxLength={14} className="input sm:max-w-xs" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="flex gap-2">
            <button className="btn-primary btn-sm" disabled={busy || !code}>{busy ? "확인하는 중…" : "끄기"}</button>
            <button type="button" onClick={() => { setStep(""); setCode(""); setPw(""); setMsg(null); }} disabled={busy} className="btn-ghost btn-sm">취소</button>
          </div>
        </form>
      )}
      {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
    </section>
  );
}
