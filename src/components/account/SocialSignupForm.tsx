"use client";

import Link from "next/link";
import { useState } from "react";
import { accountCall, type AccountMember } from "@/lib/account";
import { normalizeBizno, validBizno } from "@/lib/corpLookup";
import { PROVIDER_NAME, type Provider } from "@/lib/social";
import { SignupCompanyFields } from "@/components/account/SignupCompanyFields";
import { ProviderMark } from "@/components/account/SocialButtons";
import { SignupClosed } from "@/components/account/SignupClosed";
import { useSiteConfig } from "@/lib/siteConfig";
import { TrialN } from "@/components/Cfg";
import { savedAdminToken, useIsAdmin } from "@/lib/adminSession";

export interface SocialProfileView { provider: Provider; email: string; name: string; phone: string }
type Session = { token: string; exp: number; member: AccountMember; cookie?: boolean };

/**
 * 간편 로그인으로 처음 온 계정의 가입 정보. 사업자 기준 서비스라 사업자명·사업자등록번호·연락처·개인정보 동의는 꼭 받는다.
 * 제공자가 준 이름·이메일·휴대폰은 미리 채우고 고칠 수 있다. 비밀번호는 받지 않는다(마이페이지에서 정할 수 있다).
 */
export function SocialSignupForm({ code, prof, onDone, onCancel }: { code: string; prof: SocialProfileView; onDone: (r: Session) => void; onCancel: () => void }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const cfg = useSiteConfig();
  // 신규 가입을 꺼 둬도 관리자 화면에 로그인한 브라우저는 시험 가입할 수 있다 (서버가 관리자 토큰을 확인)
  const isAdmin = useIsAdmin();
  const adminTest = !cfg.features.signupOpen && isAdmin === true;
  const who = PROVIDER_NAME[prof.provider];

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    const bizno = normalizeBizno(v("bizno"));
    if (!v("company")) { setMsg("사업자명을 입력해 주세요."); return; }
    if (!validBizno(bizno)) { setMsg("올바른 사업자등록번호가 아닙니다. 숫자 10자리를 다시 확인해 주세요."); return; }
    if (!f.get("agreeTerms")) { setMsg("이용약관에 동의해 주세요."); return; }
    if (!f.get("agreePrivacy")) { setMsg("개인정보 수집·이용에 동의해 주세요."); return; }
    setMsg("");
    setBusy(true);
    try {
      const r = await accountCall<Session>("oauth-signup", {
        code, company: v("company"), bizno, name: v("contactName"), phone: v("phone"), email: v("email"),
        agreeTerms: true, agreePrivacy: true, agreeMail: !!f.get("agreeMail"),
        ...(adminTest ? { adminToken: savedAdminToken() } : {}),
      });
      onDone(r);
    } catch (err) {
      setMsg((err as Error).message);
      setBusy(false);
    }
  }

  if (!cfg.features.signupOpen && isAdmin === null) return <div className="card p-6 text-sm text-ink-500 sm:p-8">확인하고 있습니다.</div>;
  if (!cfg.features.signupOpen && !isAdmin) return <SignupClosed onCancel={onCancel} />;
  return (
    <form onSubmit={submit} className="card space-y-5 p-6 sm:p-8">
      <div>
        <p className="flex items-center gap-2 text-sm font-semibold text-ink-500"><ProviderMark p={prof.provider} className="h-4 w-4" />{who} 계정 확인 완료</p>
        <h2 className="mt-2 text-xl font-extrabold">가입 정보 입력</h2>
        <p className="mt-1 text-sm text-ink-500">처음 한 번만 회사 정보를 받습니다.<br />다음부터는 {who}로 바로 로그인합니다.</p>
      </div>
      {msg && <p role="alert" className="rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <SignupCompanyFields />
        <div><label className="label" htmlFor="contactName">회원명 *</label><input id="contactName" name="contactName" required maxLength={40} className="input" defaultValue={prof.name} placeholder="홍길동" /></div>
        <div><label className="label" htmlFor="phone">연락처 *</label><input id="phone" name="phone" required maxLength={30} className="input" defaultValue={prof.phone} placeholder="010-0000-0000" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="email">이메일 * <span className="font-normal text-ink-300">(안내 메일을 받을 주소)</span></label><input id="email" name="email" type="email" required maxLength={120} className="input" defaultValue={prof.email} /></div>
      </div>
      <p className="text-xs text-ink-400">무료 체험 <TrialN />건은 사업자등록번호 하나에 한 번 드립니다.</p>
      <fieldset className="space-y-4 border-t border-ink-100 pt-5">
        <legend className="sr-only">약관 동의</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="agreeTerms" value="1" required className="mt-1" />
          <span><b>[필수]</b> <Link href="/terms" target="_blank" className="font-semibold text-mint-600 underline">이용약관</Link>에 동의합니다.</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="agreePrivacy" value="1" required className="mt-1" />
          <span><b>[필수]</b> 개인정보 수집·이용에 동의합니다.</span>
        </label>
        <details className="rounded-xl bg-paper px-4 py-3 text-xs leading-relaxed text-ink-500">
          <summary className="cursor-pointer font-semibold text-ink-700">수집 항목과 이용 목적 보기</summary>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>수집 항목: 회사명, 사업자등록번호, 회원명, 이메일, 연락처, {who} 회원 식별값(로그인 확인용)</li>
            <li>이용 목적: 회원 확인과 로그인, 무료 체험·이용권 사용 건수 확인, 이용 안내와 요금제 상담</li>
            <li>보유 기간: 회원 탈퇴 때까지. 탈퇴는 로그인 후 마이페이지 회원정보에서 직접 하실 수 있습니다.</li>
            <li>자료는 해외 클라우드(Cloudflare, 미국)에 저장됩니다. 탈퇴 후에도 결제 기록은 법에 따라 5년 보관합니다.</li>
            <li>동의하지 않으실 수 있으며, 이 경우 회원가입과 무료 체험을 이용하실 수 없습니다.</li>
            <li>자세한 내용은 <Link href="/privacy" target="_blank" className="font-semibold text-mint-600 underline">개인정보처리방침</Link>을 확인해 주세요.</li>
          </ul>
        </details>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="agreeMail" value="1" className="mt-1" />
          <span><b className="text-ink-500">[선택]</b> 맞춤 공고와 서비스 소식을 이메일로 받겠습니다.</span>
        </label>
      </fieldset>
      <button className="btn-mint w-full text-base" disabled={busy}>{busy ? "가입하는 중…" : "가입하고 무료 체험 시작"}</button>
      <p className="text-center text-sm"><button type="button" onClick={onCancel} className="font-semibold text-ink-500 hover:underline">취소하고 로그인 화면으로</button></p>
    </form>
  );
}
