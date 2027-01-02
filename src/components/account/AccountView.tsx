"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { accountCall, logout, refreshAccount, saveSession, useAccount, useAccountRefresh, type AccountMember, type BiznoChangeInfo, type Usage } from "@/lib/account";
import { planName } from "@/lib/plans";
import { daysBetween, kstToday, nextDay } from "@/lib/usagePeriod";
import { useSiteConfig } from "@/lib/siteConfig";
import { normalizeBizno, validBizno } from "@/lib/corpLookup";
import { EmailVerifyNotice } from "@/components/account/EmailVerifyNotice";
import { MemberOtpCard } from "@/components/account/MemberOtpCard";
import { SessionsCard } from "@/components/account/SessionsCard";
import { SocialLinksCard } from "@/components/account/SocialLinksCard";
import { PW_HINT, pwProblem } from "@/lib/password";
import { OPERATOR } from "@/lib/privacy";

const bizFmt = (n: string) => `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}`;
const day = (d: string) => `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}`;
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
const when = (t: number) => new Date(t).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" });
const bidHref = (k: string) => (k.startsWith("apt:") ? `/premium/apt?bid=${encodeURIComponent(k.slice(4))}&from=history#predict` : k.startsWith("nuri:") ? `/premium/nuri?bid=${encodeURIComponent(k.slice(5))}&from=history#predict` : k.startsWith("d2b:") ? `/premium/d2b?bid=${encodeURIComponent(k.slice(4))}&from=history#predict` : `/premium?bid=${encodeURIComponent(k.slice(5))}&from=history#predict`);

/** 마이페이지 회원정보: 가입 정보 고치기, 비밀번호 바꾸기, 회원 탈퇴 (로그아웃은 상단 헤더 회원명 옆) (이용권 사용 건수는 이용권 이용내역 화면 UsageCard) */
export function AccountView({ email }: { email: string }) {
  const acc = useAccount();
  useAccountRefresh();
  const [left, setLeft] = useState("");
  if (left) {
    return (
      <div className="card p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">탈퇴했습니다</p>
        <p className="mt-2 text-sm text-ink-500">{left} 가입 정보와 로그인 계정, 공고 보관함을 지웠습니다.<br />그동안 이용해 주셔서 감사합니다.</p>
        <div className="mt-5 flex justify-center"><Link href="/" className="btn-ghost">처음 화면으로</Link></div>
      </div>
    );
  }
  if (acc.status === "loading") return <div className="h-64 animate-pulse rounded-2xl bg-ink-100/60" />;
  if (acc.status === "out") {
    return (
      <div className="card p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">로그인이 필요합니다</p>
        <p className="mt-2 text-sm text-ink-500">로그인하면 회원정보와 이용권, 입찰점수 예측 이용내역, 즐겨찾기를 볼 수 있습니다.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href="/login?next=/account" className="btn-primary">로그인</Link>
          <Link href="/apply" className="btn-ghost">회원가입</Link>
        </div>
      </div>
    );
  }
  const m = acc.member;
  return (
    <div className="space-y-5">
      <div className="card p-5 sm:p-6">
        <div className="min-w-0">
          <p className="text-xl font-extrabold [overflow-wrap:anywhere]">{acc.company}</p>
          <p className="mt-0.5 text-sm tabular-nums text-ink-400">{bizFmt(acc.bizno)}{m?.login?.email ? ` · ${m.login.email}` : ""}</p>
        </div>
      </div>
      {m?.login?.verified === false && <EmailVerifyNotice email={m.login.email} />}
      {m?.login?.temp && (
        <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral">임시 비밀번호로 로그인하셨습니다.<br />{m.login.tempUntil ? `${day(m.login.tempUntil)}이 지나면 이 비밀번호로 로그인할 수 없습니다. ` : ""}아래에서 비밀번호를 새로 정해 주세요.</p>
      )}
      {m?.login?.pwDue && (
        <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral">비밀번호를 정한 지 60일이 지났습니다.<br />안전을 위해 아래에서 새 비밀번호로 바꿔 주세요.</p>
      )}
      {m?.status === "suspended" && <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral">이용이 정지된 계정입니다.<br />새 공고를 분석할 수 없습니다. {email}로 문의해 주세요.</p>}
      {m ? <ProfileForm m={m} bc={acc.biznoChange} /> : <div className="h-40 animate-pulse rounded-2xl bg-ink-100/60" />}
      <PasswordForm hasPw={m?.login?.hasPassword !== false} />
      {m && <SocialLinksCard m={m} />}
      {m?.login && <MemberOtpCard m={m} />}
      {m && <SessionsCard m={m} />}
      {m && <WithdrawCard m={m} usage={acc.usage} onDone={() => setLeft(acc.company)} />}
    </div>
  );
}

export function UsageCard({ usage, list = true, kind = "predict" }: { usage?: Usage; list?: boolean; kind?: "predict" | "analysis" }) {
  const site = useSiteConfig();
  const A = kind === "analysis";
  const trialLimit = A ? site.trialAnalysis : site.trialLimit;
  const [all, setAll] = useState(false);
  if (!usage) return <div className="h-40 animate-pulse rounded-2xl bg-ink-100/60" />;
  const used = [...usage.used].sort((a, b) => b.t - a.t);
  // 서버가 회원별 개별 한도까지 반영한 값을 보낸다 (예전 응답이면 사이트 설정 값)
  const quota = usage.quota === undefined ? trialLimit : usage.quota;
  // 한도에 세는 건수. 분석한 공고 목록과 건수 모두 이 회원 ID 것
  const count = usage.count ?? used.length;
  const pct = quota ? Math.min(100, Math.round((count / quota) * 100)) : 0;
  const shown = all ? used : used.slice(0, 8);
  return (
    <section className="card p-5 sm:p-6">
      {!A && <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink-500">이용권</p>
          <p className="mt-1 text-lg font-extrabold">{usage.mode === "paid" ? `${planName(usage.plan)} 이용권` : "무료 체험"}</p>
          {usage.mode === "paid" && (
            <p className="mt-0.5 text-xs text-ink-500">
              이번 달 {day(usage.period.from)} ~ {day(dayBefore(usage.period.to))} · {day(usage.period.to)}에 새로 시작{usage.end ? ` · 이용 종료일 ${day(usage.end)}` : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/pricing" className="btn-ghost btn-sm">요금제 보기</Link>
          <Link href={usage.mode === "paid" && (usage.plan === "lite" || usage.plan === "standard") ? `/checkout?plan=${usage.plan}` : "/checkout"} className="btn-mint btn-sm">{usage.mode === "paid" ? "연장·변경" : "이용권 구매"}</Link>
        </div>
      </div>}
      <div className={A ? "" : "mt-4"}>
        <p className="flex items-baseline justify-between text-sm">
          <span className="font-semibold">{A ? (usage.mode === "paid" ? "이번 달 입찰 분석" : "무료 체험 입찰 분석") : usage.mode === "paid" ? "이번 달 공고 예측" : "무료 체험 공고"}</span>
          <span className="tabular-nums"><b className="text-lg">{count.toLocaleString()}</b>{quota !== null ? ` / ${quota.toLocaleString()}건` : "건 (무제한)"}</span>
        </p>
        {quota !== null && (
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={count} aria-valuemin={0} aria-valuemax={quota}>
            <div className={`h-full rounded-full ${pct >= 100 ? "bg-coral" : "bg-mint"}`} style={{ width: `${pct}%` }} />
          </div>
        )}
        {A ? (
          <p className="mt-2 text-xs text-ink-400">입찰 분석 1건은 기관(발주처 분석)·공고(낙찰 상세)·낙찰 업체(경쟁사 투찰 성향·마이페이지 우리 회사 진단) 하나를 조회한 것입니다.<br />이미 조회한 항목은 다시 열어도 차감되지 않습니다.</p>
        ) : (
          <p className="mt-2 text-xs text-ink-400">공고 예측 1건은 공고 하나의 입찰점수 예측·배점표 판독·낙찰 결과 분석입니다.<br />나라장터·공동주택·누리장터·국방전자조달 입찰공고를 합쳐 세고, 이미 분석한 공고는 다시 열어도 차감되지 않습니다.</p>
        )}
      </div>
      {!list ? null : used.length > 0 ? (
        <div className="mt-4 border-t border-ink-100 pt-4">
          <p className="text-xs font-semibold text-ink-500">내가 분석한 공고</p>
          <ul className="mt-2 divide-y divide-ink-100 text-sm">
            {shown.map((e) => (
              <li key={e.k} className="flex items-center justify-between gap-3 py-2">
                <Link href={bidHref(e.k)} className="min-w-0 font-semibold hover:text-mint-600 [overflow-wrap:anywhere]">
                  <span className="mr-1.5 text-xs font-medium text-ink-400">{e.k.startsWith("apt:") ? "공동주택" : e.k.startsWith("nuri:") ? "누리장터" : e.k.startsWith("d2b:") ? "국방전자조달" : "나라장터"}</span>
                  {e.title || e.k.replace(/^(nara|apt|nuri|d2b):/, "공고 ")}
                </Link>
                <span className="shrink-0 text-xs text-ink-400">{when(e.t)}</span>
              </li>
            ))}
          </ul>
          {used.length > shown.length && <button type="button" onClick={() => setAll(true)} className="mt-2 text-sm font-semibold text-mint-600 hover:underline">{used.length - shown.length}건 더 보기</button>}
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-100 pt-4">
          <Link href="/premium#predict" className="btn-mint btn-sm">나라장터 공고 분석하기</Link>
          <Link href="/premium/apt" className="btn-ghost btn-sm">공동주택 입찰공고 분석하기</Link>
        </div>
      )}
    </section>
  );
}

function ProfileForm({ m, bc }: { m: AccountMember; bc?: BiznoChangeInfo }) {
  const [f, setF] = useState({ name: m.name, phone: m.phone, email: m.email });
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [bizOpen, setBizOpen] = useState(false);
  useEffect(() => { setF({ name: m.name, phone: m.phone, email: m.email }); }, [m]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  // 로그인 이메일을 바꿀 때만 지금 비밀번호를 한 번 더 받는다 (간편 가입으로 비밀번호가 없으면 받지 않는다)
  const askPw = m.login?.hasPassword !== false && f.email.trim().toLowerCase() !== (m.login?.email ?? m.email ?? "").toLowerCase();
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await accountCall("me", askPw ? { ...f, password: pw } : f);
      setPw("");
      await refreshAccount();
      setMsg({ ok: true, t: "저장했습니다." });
    } catch (err) { setMsg({ ok: false, t: (err as Error).message }); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="card p-5 sm:p-6">
      <p className="font-bold">가입 정보</p>
      <p className="mt-1 text-xs text-ink-400">사업자명은 가입 후 바꿀 수 없습니다. 사업자등록번호는 이용권을 이용 중일 때만 한 달에 한 번 바꿀 수 있습니다.<br />이메일을 바꾸면 로그인 이메일도 같이 바뀝니다.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="min-w-0"><label className="label" htmlFor="a-company">사업자명 <span className="font-normal text-ink-300">(변경 불가)</span></label><input id="a-company" className="input cursor-not-allowed bg-ink-50 text-ink-500" readOnly disabled value={m.company ?? ""} /></div>
        <div className="min-w-0">
          <label className="label" htmlFor="a-bizno">사업자등록번호 <span className="font-normal text-ink-300">{bc?.paid && !bc.usedThisMonth ? "(이번 달 1회 변경 가능)" : "(변경 불가)"}</span></label>
          <div className="flex gap-2">
            <input id="a-bizno" className="input min-w-0 flex-1 cursor-not-allowed bg-ink-50 tabular-nums text-ink-500" readOnly disabled value={bizFmt(m.bizno ?? "")} />
            {bc?.paid && !bc.usedThisMonth && !bizOpen && <button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => setBizOpen(true)}>변경</button>}
          </div>
          {bc?.paid && bc.usedThisMonth && bc.nextFrom && <p className="mt-1 text-xs text-ink-400">이번 달에 이미 바꾸셨습니다. {day(bc.nextFrom)}부터 다시 바꿀 수 있습니다.</p>}
          {bc && !bc.paid && <p className="mt-1 text-xs text-ink-400">이용권을 구매해 이용 중일 때 한 달에 한 번 바꿀 수 있습니다.</p>}
        </div>
        {bizOpen && <BiznoChange onClose={() => setBizOpen(false)} />}
        <div><label className="label" htmlFor="a-name">회원명</label><input id="a-name" className="input" required maxLength={40} value={f.name} onChange={set("name")} /></div>
        <div><label className="label" htmlFor="a-phone">연락처</label><input id="a-phone" className="input" required maxLength={30} value={f.phone} onChange={set("phone")} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="a-email">이메일</label><input id="a-email" type="email" className="input" required maxLength={120} value={f.email} onChange={set("email")} /></div>
        {askPw && <div className="sm:col-span-2"><label className="label" htmlFor="a-email-pw">지금 비밀번호 <span className="font-normal text-ink-300">(이메일을 바꿀 때 확인)</span></label><input id="a-email-pw" type="password" autoComplete="current-password" className="input" required maxLength={100} value={pw} onChange={(e) => setPw(e.target.value)} /></div>}
        <p className="text-sm text-ink-500 sm:col-span-2">관심 키워드·관심 업종과 메일 수신 여부는 <Link href="/account/mail" className="font-semibold text-mint-600 hover:underline">맞춤 공고 메일</Link>에서 정합니다.</p>
      </div>
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
      <button className="btn-primary btn-sm mt-4" disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
    </form>
  );
}

/** 사업자등록번호 변경 (유료 이용권 회원, 한 달에 한 번). 가입 정보 폼 안이라 form 을 겹치지 않고 버튼으로 보낸다 */
function BiznoChange({ onClose }: { onClose: () => void }) {
  const acc = useAccount();
  // 간편 가입으로 비밀번호가 없는 회원은 비밀번호 확인 칸이 없다 (로그인 상태로 확인)
  const hasPw = acc.status !== "in" || acc.member?.login?.hasPassword !== false;
  const [no, setNo] = useState("");
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  async function send() {
    const digits = normalizeBizno(no);
    if (!validBizno(digits)) { setMsg("올바른 사업자등록번호가 아닙니다. 숫자 10자리를 다시 확인해 주세요."); return; }
    if (hasPw && !pw) { setMsg("비밀번호를 입력해 주세요."); return; }
    setBusy(true);
    setMsg("");
    try {
      const r = await accountCall<{ token: string; exp: number; member: AccountMember; cookie?: boolean }>("bizno", { bizno: digits, password: pw });
      saveSession(r);
      onClose();
    } catch (err) { setMsg((err as Error).message); } finally { setBusy(false); }
  }
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } };
  return (
    <div className="rounded-xl border border-ink-100 bg-ink-50/60 p-4 sm:col-span-2">
      <p className="text-sm font-bold">사업자등록번호 변경</p>
      <p className="mt-1 text-xs text-ink-500">바꾸면 이번 달에는 다시 바꿀 수 없습니다. 사업자번호로 로그인할 때는 새 번호를 쓰셔야 합니다.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0"><label className="label" htmlFor="b-no">새 사업자등록번호</label><input id="b-no" className="input tabular-nums" inputMode="numeric" maxLength={14} placeholder="000-00-00000" value={no} onChange={(e) => setNo(e.target.value)} onKeyDown={enter} /></div>
        {hasPw && <div className="min-w-0"><label className="label" htmlFor="b-pw">비밀번호 확인</label><input id="b-pw" type="password" autoComplete="current-password" maxLength={64} className="input" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={enter} /></div>}
      </div>
      {msg && <p className="mt-2 text-sm text-coral">{msg}</p>}
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={send}>{busy ? "바꾸는 중…" : "변경"}</button>
        <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={onClose}>취소</button>
      </div>
    </div>
  );
}

/** 비밀번호 바꾸기. 간편 가입으로 비밀번호가 없는 회원(hasPw false)은 지금 비밀번호 없이 처음 정한다 */
function PasswordForm({ hasPw }: { hasPw: boolean }) {
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const bad = pwProblem(String(f.get("next") ?? ""));
    if (bad) { setMsg({ ok: false, t: bad }); return; }
    if (f.get("next") !== f.get("next2")) { setMsg({ ok: false, t: "새 비밀번호 확인이 맞지 않습니다." }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const r = await accountCall<{ token: string; exp: number; member: AccountMember; cookie?: boolean }>("password", { current: f.get("current"), next: f.get("next") });
      saveSession(r);
      form.reset();
      setMsg({ ok: true, t: hasPw ? "비밀번호를 바꿨습니다. 다른 기기에서는 다시 로그인해야 합니다." : "비밀번호를 정했습니다. 이제 이메일과 비밀번호로도 로그인할 수 있습니다." });
    } catch (err) { setMsg({ ok: false, t: (err as Error).message }); } finally { setBusy(false); }
  }
  return (
    <form id="password" onSubmit={save} className="card scroll-mt-24 p-5 sm:p-6">
      <p className="font-bold">{hasPw ? "비밀번호 변경" : "비밀번호 정하기"}</p>
      {!hasPw && <p className="mt-1 text-xs text-ink-400">간편 로그인으로 가입하셨습니다.<br />비밀번호를 정하면 로그인 이메일과 비밀번호로도 로그인할 수 있습니다.</p>}
      <div className={`mt-4 grid gap-4 ${hasPw ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {hasPw && <div><label className="label" htmlFor="p-cur">지금 비밀번호</label><input id="p-cur" name="current" type="password" required autoComplete="current-password" maxLength={64} className="input" /></div>}
        <div><label className="label" htmlFor="p-new">새 비밀번호</label><input id="p-new" name="next" type="password" required minLength={8} maxLength={64} autoComplete="new-password" className="input" /></div>
        <div><label className="label" htmlFor="p-new2">새 비밀번호 확인</label><input id="p-new2" name="next2" type="password" required minLength={8} maxLength={64} autoComplete="new-password" className="input" /></div>
      </div>
      <p className="mt-2 text-xs text-ink-400">{PW_HINT}. 다른 사이트에서 유출된 비밀번호는 쓸 수 없습니다.</p>
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
      <button className="btn-primary btn-sm mt-4" disabled={busy}>{busy ? "저장하는 중…" : hasPw ? "비밀번호 변경" : "비밀번호 정하기"}</button>
    </form>
  );
}


/**
 * 회원 탈퇴. 남은 이용권이 있으면 두 가지 중에서 고른다.
 * - 이용권이 끝난 뒤 탈퇴: 마지막 이용일까지 그대로 쓰고, 다음 결제는 하지 않으며, 다음 날 가입 정보를 지운다 (중간에 취소할 수 있다)
 * - 바로 탈퇴: 지금 지운다. 남은 이용 기간은 사라지고 환불하지 않는다 (요금 FAQ: 일할 환불 없음)
 */
function WithdrawCard({ m, usage, onDone }: { m: AccountMember; usage?: Usage; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"scheduled" | "now">("scheduled");
  const [pw, setPw] = useState("");
  const [reason, setReason] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const today = kstToday();
  // 남은 이용권의 마지막 이용일 (종료일이 없으면 이번 달 기간의 마지막 날)
  const last = usage?.mode === "paid" ? (usage.end || dayBefore(usage.period.to)) : "";
  const hasPass = !!last && last >= today;
  const pick = hasPass ? mode : "now";
  const w = m.withdraw;
  const hasPw = m.login?.hasPassword !== false;

  async function cancel() {
    setBusy(true);
    setMsg(null);
    try {
      await accountCall("withdraw-cancel", {});
      await refreshAccount();
      setMsg({ ok: true, t: "탈퇴 예약을 취소했습니다. 계속 이용하실 수 있습니다." });
    } catch (err) { setMsg({ ok: false, t: (err as Error).message }); } finally { setBusy(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) { setMsg({ ok: false, t: "안내 내용을 확인하고 체크해 주세요." }); return; }
    setBusy(true);
    setMsg(null);
    try {
      const r = await accountCall<{ status: string }>("withdraw", { mode: pick, password: pw, reason });
      setPw("");
      if (r.status === "withdrawn") { logout(); onDone(); return; }
      await refreshAccount();
      setOpen(false);
      setOk(false);
      setMsg({ ok: true, t: `탈퇴를 예약했습니다. ${day(last)}까지 그대로 이용하실 수 있습니다.` });
    } catch (err) { setMsg({ ok: false, t: (err as Error).message }); } finally { setBusy(false); }
  }

  if (w) {
    return (
      <section className="card border-coral/30 p-5 sm:p-6">
        <p className="font-bold">탈퇴 예정</p>
        <p className="mt-2 text-sm text-ink-600">{day(w.on)}까지 이용권을 그대로 쓰실 수 있습니다.<br />다음 결제는 하지 않고, {day(nextDay(w.on))}에 가입 정보와 로그인 계정, 공고 보관함을 지웁니다.</p>
        {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={cancel} disabled={busy} className="btn-primary btn-sm">{busy ? "처리 중…" : "탈퇴 예약 취소"}</button>
          <button type="button" onClick={() => { setOpen((x) => !x); setMode("now"); }} className="btn-ghost btn-sm text-coral">지금 바로 탈퇴</button>
        </div>
        {open && <WithdrawForm hasPw={hasPw} pick="now" hasPass={hasPass} last={last} today={today} pw={pw} setPw={setPw} reason={reason} setReason={setReason} ok={ok} setOk={setOk} busy={busy} onSubmit={submit} onClose={() => setOpen(false)} />}
      </section>
    );
  }

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">회원 탈퇴</p>
          <p className="mt-1 text-xs text-ink-400">가입 정보와 로그인 계정, 공고 보관함을 지웁니다.</p>
        </div>
        {!open && <button type="button" onClick={() => { setOpen(true); setMsg(null); }} className="btn-ghost btn-sm text-coral">탈퇴하기</button>}
      </div>
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
      {open && (
        <>
          {hasPass && (
            <fieldset className="mt-4">
              <legend className="text-sm font-semibold">이용권이 {day(last)}까지 남아 있습니다. 언제 탈퇴할지 골라 주세요.</legend>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Choice on={mode === "scheduled"} onPick={() => setMode("scheduled")} title="이용권이 끝난 뒤 탈퇴">
                  {day(last)}까지 그대로 이용하고, 다음 결제는 하지 않습니다.<br />{day(nextDay(last))}에 가입 정보를 지웁니다. 그 전에는 예약을 취소할 수 있습니다.
                </Choice>
                <Choice on={mode === "now"} onPick={() => setMode("now")} title="지금 바로 탈퇴">
                  지금 바로 지웁니다. 남은 이용 기간({day(today)} ~ {day(last)}, {daysBetween(today, last)}일)은 사라지며 환불되지 않습니다.
                </Choice>
              </div>
              <p className="mt-2 text-xs text-ink-400">결제 후 7일 안에 그 이용권으로 공고 예측·입찰 분석을 한 건도 쓰지 않았다면, 탈퇴하기 전에 {OPERATOR.email}로 환불을 요청해 주세요 (<Link href="/terms#a9" className="underline">이용약관 제9조</Link>).</p>
            </fieldset>
          )}
          <WithdrawForm hasPw={hasPw} pick={pick} hasPass={hasPass} last={last} today={today} pw={pw} setPw={setPw} reason={reason} setReason={setReason} ok={ok} setOk={setOk} busy={busy} onSubmit={submit} onClose={() => { setOpen(false); setOk(false); setPw(""); }} />
        </>
      )}
    </section>
  );
}

function Choice({ on, onPick, title, children }: { on: boolean; onPick: () => void; title: string; children: React.ReactNode }) {
  return (
    <label className={`block cursor-pointer rounded-xl border p-3 text-sm transition ${on ? "border-ink-900 bg-ink-50" : "border-ink-100 hover:border-ink-300"}`}>
      <span className="flex items-center gap-2 font-semibold"><input type="radio" name="w-mode" checked={on} onChange={onPick} />{title}</span>
      <span className="mt-1 block text-xs leading-relaxed text-ink-500">{children}</span>
    </label>
  );
}

function WithdrawForm({ hasPw, pick, hasPass, last, today, pw, setPw, reason, setReason, ok, setOk, busy, onSubmit, onClose }: {
  hasPw: boolean; pick: "scheduled" | "now"; hasPass: boolean; last: string; today: string; pw: string; setPw: (v: string) => void; reason: string; setReason: (v: string) => void;
  ok: boolean; setOk: (v: boolean) => void; busy: boolean; onSubmit: (e: React.FormEvent) => void; onClose: () => void;
}) {
  const now = pick === "now";
  return (
    <form onSubmit={onSubmit} className="mt-4 space-y-4 border-t border-ink-100 pt-4">
      <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-500">
        <li>{now ? "지금 바로" : `${day(nextDay(last))}에`} 가입 정보, 로그인 계정, 내 공고 보관함, 결제 기록을 지우며 되돌릴 수 없습니다.</li>
        {now && hasPass && <li className="font-semibold text-coral">남은 이용권 기간({day(today)} ~ {day(last)})은 바로 끝나며, 남은 기간에 대한 환불은 없습니다.</li>}
        {!now && <li>{day(last)}까지는 지금처럼 공고 예측과 모든 기능을 쓰실 수 있고, 다음 결제는 하지 않습니다.</li>}
        <li>무료 체험으로 분석한 공고 기록은 남겨 두어, 다시 가입해도 무료 체험 건수가 새로 생기지 않습니다.</li>
      </ul>
      <div className="grid gap-4 sm:grid-cols-2">
        {hasPw && <div><label className="label" htmlFor="w-pw">비밀번호 확인</label><input id="w-pw" type="password" required autoComplete="current-password" maxLength={64} className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></div>}
        <div><label className="label" htmlFor="w-reason">탈퇴 사유 <span className="font-normal text-ink-300">(선택)</span></label><input id="w-reason" maxLength={300} className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} />위 내용을 확인했고 {now ? "지금 탈퇴합니다" : "이용권이 끝난 뒤 탈퇴합니다"}.</label>
      <div className="flex flex-wrap gap-2">
        <button className="rounded-full bg-coral px-4 py-1.5 text-sm font-bold text-white disabled:opacity-60" disabled={busy}>{busy ? "처리 중…" : now ? "지금 탈퇴" : "탈퇴 예약"}</button>
        <button type="button" onClick={onClose} className="btn-ghost btn-sm">닫기</button>
      </div>
    </form>
  );
}
