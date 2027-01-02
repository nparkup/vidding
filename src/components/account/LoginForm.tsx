"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ACCOUNT_API, accountCall, saveSession, useAccount, type AccountMember } from "@/lib/account";
import { TurnstileCancelled, useTurnstileGate } from "@/components/Turnstile";
import { SocialButtons } from "@/components/account/SocialButtons";
import { SocialSignupForm, type SocialProfileView } from "@/components/account/SocialSignupForm";
import { LoginCodeForm } from "@/components/account/LoginCodeForm";
import { PROVIDER_NAME, socialError } from "@/lib/social";

type Session = { token: string; exp: number; member: AccountMember; cookie?: boolean };
/** 간편 로그인에서 돌아온 뒤 상태 (?social=코드) */
type SocialStep =
  | { kind: "loading" }
  | { kind: "signup"; code: string; prof: SocialProfileView }
  | { kind: "link"; code: string; prof: SocialProfileView };
/** 2단계 인증을 켠 회원은 첫 단계 뒤에 코드를 묻는다 */
type CodeAsk = { step?: "code"; ticket?: string };

/** 로그인 화면 */
export function LoginForm({ email }: { email: string }) {
  const router = useRouter();
  const acc = useAccount();
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("/account/business");
  const gate = useTurnstileGate();
  const [social, setSocial] = useState<SocialStep | null>(null);
  const [idValue, setIdValue] = useState("");
  const [ticket, setTicket] = useState("");
  useEffect(() => {
    // 로그인 뒤 돌아갈 화면 (사이트 안 주소만)
    const q = new URLSearchParams(window.location.search);
    const n = q.get("next") ?? "";
    const go = /^\/(?!\/)[\w\-/]*(\?[\w\-=&%.]*)?$/.test(n) ? n : "/account/business";
    setNext(go);
    // 간편 로그인에서 돌아온 경우: 코드는 한 번만 쓰므로 주소에서 바로 지운다
    const err = q.get("social_error");
    const code = q.get("social") ?? "";
    if (err || code) window.history.replaceState(null, "", window.location.pathname);
    if (err) setMsg(socialError(err));
    if (!/^[0-9a-f]{48}$/.test(code)) return;
    setSocial({ kind: "loading" });
    accountCall<Partial<Session> & { need?: "signup" | "link" | "taken" | "choose" | "other"; linked?: string; has?: string } & CodeAsk & Partial<SocialProfileView>>("oauth-redeem", { code })
      .then((r) => {
        if (r.step === "code" && r.ticket) { setSocial(null); setTicket(r.ticket); return; }
        if ((r.token || r.cookie) && r.exp && r.member) {
          saveSession(r as Session);
          // 이름·휴대폰·이메일이 맞는 기존 회원에 자동으로 연결된 경우: 회원정보에서 연결된 간편 로그인을 바로 보여 준다
          router.push(r.linked ? `/account?social=auto-${r.linked}` : go);
          return;
        }
        const prof: SocialProfileView = { provider: r.provider!, email: r.email ?? "", name: r.name ?? "", phone: r.phone ?? "" };
        const who = PROVIDER_NAME[prof.provider] ?? "간편 로그인";
        if (r.need === "signup") { setSocial({ kind: "signup", code, prof }); return; }
        if (r.need === "link") {
          setSocial({ kind: "link", code, prof });
          setIdValue(prof.email);
          setMsg("");
          return;
        }
        setSocial(null);
        if (r.need === "other") {
          const has = PROVIDER_NAME[r.has as keyof typeof PROVIDER_NAME] ?? "다른 간편 로그인";
          setMsg(`이미 ${has}로 연결된 회원 계정이 있습니다. 간편 로그인은 하나만 쓸 수 있으니 ${has}로 로그인해 주세요. ${who}로 바꾸려면 ${has}로 로그인한 뒤 마이페이지 회원정보에서 ${has} 연결을 해제하고 ${who}를 연결해 주세요.`);
          return;
        }
        if (r.need === "choose") { setMsg(`이 ${who} 계정과 정보가 맞는 회원 계정이 여러 개 있어 자동으로 연결하지 않았습니다. 쓰시려는 계정으로 로그인한 뒤 마이페이지 회원정보에서 ${who} 계정을 연결해 주세요.`); return; }
        setMsg(`${prof.email} 이메일로 이미 가입한 회원이 있습니다. 그 계정으로 로그인한 뒤 마이페이지 회원정보에서 ${who} 계정을 연결해 주세요.`);
      })
      .catch((e) => { setSocial(null); setMsg((e as Error).message); });
  }, [router]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    setMsg("");
    const body = { id: v("id"), password: String(f.get("password") ?? ""), ...(social?.kind === "link" ? { social: social.code } : {}) };
    // 로그인 버튼을 누르면 자동 입력 방지 확인 창을 띄우고, 통과하면 바로 로그인한다
    let token = "";
    try { token = await gate.ask(); } catch (err) { if (err instanceof TurnstileCancelled) return; throw err; }
    setBusy(true);
    try {
      const r = await accountCall<Session & CodeAsk>("login", { ...body, turnstile: token });
      if (r.step === "code" && r.ticket) { setTicket(r.ticket); return; }
      saveSession(r);
      router.push(next);
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (social?.kind === "loading") {
    return <div className="card p-6 text-center text-sm text-ink-500 sm:p-8">간편 로그인을 확인하는 중입니다…</div>;
  }
  if (ticket) {
    return <LoginCodeForm ticket={ticket} email={email} onDone={(r) => { saveSession(r); router.push(next); }} onRestart={(t) => { setTicket(""); setMsg(t); }} />;
  }
  if (social?.kind === "signup") {
    return <SocialSignupForm code={social.code} prof={social.prof} onCancel={() => setSocial(null)} onDone={(r) => { saveSession(r); router.push(next); }} />;
  }

  if (acc.status === "in") {
    return (
      <div className="card p-6 sm:p-8">
        <p className="text-xl font-extrabold">{acc.company}(으)로 로그인되어 있습니다</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href="/account" className="btn-primary">마이페이지</Link>
          <Link href="/premium#predict" className="btn-ghost">공고 분석하기</Link>
        </div>
      </div>
    );
  }

  return (
    <>
    <form onSubmit={submit} className="card space-y-5 p-6 sm:p-8">
      <div>
        <h2 className="text-xl font-extrabold">로그인</h2>
        <p className="mt-1 text-sm text-ink-500">
          가입하신 이메일 또는 사업자등록번호로 로그인합니다.
        </p>
      </div>
      {social?.kind === "link" && (
        <p className="rounded-xl bg-mint-50 p-3 text-sm text-mint-700">
          이 {PROVIDER_NAME[social.prof.provider]} 계정과 이름·휴대폰번호·이메일이 맞는 회원 계정이 있습니다.<br />비밀번호로 한 번 로그인하면 {PROVIDER_NAME[social.prof.provider]} 계정이 연결되고, 다음부터는 {PROVIDER_NAME[social.prof.provider]}로 바로 로그인할 수 있습니다.
        </p>
      )}
      {!ACCOUNT_API && <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral">로그인 서버에 연결할 수 없는 환경입니다.</p>}
      {msg && <p role="alert" className="rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}

      <div className="space-y-4">
        <div><label className="label" htmlFor="id">이메일 또는 사업자등록번호</label><input id="id" name="id" required autoComplete="username" maxLength={120} className="input" placeholder="you@company.co.kr" value={idValue} onChange={(e) => setIdValue(e.target.value)} /></div>
        <div><label className="label" htmlFor="password">비밀번호</label><input id="password" name="password" type="password" required autoComplete="current-password" maxLength={64} className="input" /></div>
      </div>

      <button className="btn-mint w-full text-base" disabled={busy || gate.open || !ACCOUNT_API}>{busy || gate.open ? "확인하는 중…" : social?.kind === "link" ? "로그인하고 연결하기" : "로그인"}</button>

      {social?.kind !== "link" && <SocialButtons next={next === "/account/business" ? "" : next} onError={setMsg} />}

      <div className="space-y-2 border-t border-ink-100 pt-4 text-sm text-ink-500">
        <p>아직 회원이 아니신가요? <Link href="/apply" className="font-semibold text-mint-600 hover:underline">회원가입하고 무료 체험</Link></p>
        <p>비밀번호를 잊으셨나요? <Link href="/login/reset" className="font-semibold text-mint-600 hover:underline">비밀번호 재설정</Link></p>
      </div>
    </form>
    {gate.panel}
    </>
  );
}
