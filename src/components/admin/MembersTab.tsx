"use client";

import { useMemo, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { bizFmt, downloadCsv, maskEmail, maskPhone, dt, SIZE_LABEL, type Member, type Withdrawn, memberKey } from "./adminApi";
import { planName } from "@/lib/plans";
import { MemberCreate } from "./MemberCreate";
import { MemberUsage } from "./MemberUsage";
import { fullOf, LimitEditor, QuotaBadge, tierName, useMemberQuota } from "./limits";
import { Panel } from "./Panel";

/** 회원 로그인 기록 한 줄 (worker loginlog.ts) */
interface LoginLogRow { ts: number; ok: number; how: string; dev: string; ip: string }
const LOGIN_HOW: Record<string, string> = { pw: "비밀번호", naver: "네이버", kakao: "카카오", google: "구글", code: "인증 코드", recovery: "복구 코드", reset: "비밀번호 재설정", signup: "가입" };
const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const bidLink = (k: string) => (k.startsWith("d2b:") ? `/premium/d2b?bid=${encodeURIComponent(k.slice(4))}#predict` : k.startsWith("apt:") ? `/apt-bids/view?no=${encodeURIComponent(k.slice(4))}` : k.startsWith("nuri:") ? `/nuri-bids/view?no=${encodeURIComponent(k.slice(5).replace(/-\d+$/, ""))}` : `/bids/view?id=${encodeURIComponent(k.slice(5))}`);

type Use = "all" | "none" | "some" | "full" | "custom";
type St = "all" | "active" | "suspended" | "paid" | "login" | "nologin" | "withdraw";

const day = (d: string) => `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
const W_MODE: Record<Withdrawn["mode"], string> = { now: "회원이 바로 탈퇴", scheduled: "이용권 종료 후 탈퇴", admin: "관리자 탈퇴 처리" };

export const isPaid = (m: Member) => m.billing?.status === "active";

/** 회원정보 관리: 검색·거르기, 가입 정보 고치기, 이용 정지·해제, 메모, 무료 체험 초기화, 탈퇴 처리, CSV */
const SOCIAL_NAME = { naver: "네이버", kakao: "카카오", google: "구글" } as const;

export function MembersTab({ call, guard, members, withdrawn, addWithdrawn, limit, busy, reload, updateMember, addMember, removeMember }: TabProps) {
  const [q, setQ] = useState("");
  const [mailOnly, setMailOnly] = useState(false);
  const [use, setUse] = useState<Use>("all");
  const [st, setSt] = useState<St>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);

  const quotaOf = useMemberQuota();
  const sorted = useMemo(() => [...members].sort((a, b) => (b.joinedAt ?? "").localeCompare(a.joinedAt ?? "")), [members]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return sorted.filter((m) => {
      const q = quotaOf(m);
      const n = q.used;
      if (mailOnly && !m.agreeMail) return false;
      if (use === "none" && n > 0) return false;
      if (use === "some" && (n === 0 || fullOf(q))) return false;
      if (use === "full" && !fullOf(q)) return false;
      if (use === "custom" && !q.custom) return false;
      if (st === "active" && m.status === "suspended") return false;
      if (st === "suspended" && m.status !== "suspended") return false;
      if (st === "paid" && !isPaid(m)) return false;
      if (st === "login" && !m.login) return false;
      if (st === "nologin" && m.login) return false;
      if (st === "withdraw" && !m.withdraw) return false;
      const hay = `${m.company} ${m.bizno} ${bizFmt(m.bizno)} ${m.name} ${m.email} ${m.phone} ${m.memo ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [sorted, q, mailOnly, use, st, quotaOf]);

  const stats = useMemo(() => {
    const week = Date.now() - 7 * 86400_000;
    return {
      total: members.length,
      recent: members.filter((m) => m.joinedAt && new Date(m.joinedAt).getTime() >= week).length,
      paid: members.filter(isPaid).length,
      login: members.filter((m) => m.login).length,
      used: members.filter((m) => m.trial.length > 0).length,
      suspended: members.filter((m) => m.status === "suspended").length,
      mail: members.filter((m) => m.agreeMail).length,
      leaving: members.filter((m) => m.withdraw).length,
      /** 간편 로그인을 둘 이상 연결한 회원 (2026-12-30부터 하나만 연결할 수 있다. 예전에 연결된 것은 그대로 둔다) */
      multiSocial: members.filter((m) => Object.keys(m.social ?? {}).length > 1).length,
    };
  }, [members]);

  const [shownPI, setShownPI] = useState<Set<string>>(new Set());
  function reveal(bizno: string) {
    setShownPI((x) => new Set(x).add(bizno));
    call("download", { body: { what: `연락처 보기 ${bizno}`, rows: 1 } }).catch(() => undefined);
  }

  function csv() {
    // 사유를 적으면 연락처·이메일이 담긴 파일, 비워 두면 가린 파일. 어느 쪽이든 감사 기록에 남는다 (관리자 > 시스템 정보 > 접속·로그)
    const why = window.prompt("내려받는 사유를 적어 주세요. 감사 기록에 남습니다.\n비워 두고 확인을 누르면 연락처·이메일을 가린 파일을 받습니다.");
    if (why === null) return;
    const full = why.trim().length > 0;
    call("download", { body: { what: full ? `회원(전체) 사유: ${why.trim().slice(0, 60)}` : "회원(가림)", rows: shown.length } }).catch(() => undefined);
    downloadCsv("회원", ["회사명", "사업자등록번호", "회원명", "연락처", "이메일", "가입일", "상태", "결제", "요금제", "적용 한도", "개별 한도", "이번 기간 사용", "체험 사용", "분석한 공고", "메일 수신 동의", "업종·면허", "지역", "규모", "관심 키워드", "메모"],
      shown.map((m) => [
        m.company, bizFmt(m.bizno), m.name, full ? m.phone : maskPhone(m.phone), full ? m.email : maskEmail(m.email), dt(m.joinedAt), m.status === "suspended" ? "이용 정지" : "정상",
        isPaid(m) ? planName(m.billing!.plan) : "", ...(() => { const q = quotaOf(m); return [tierName(q), q.quota === null ? "무제한" : q.quota, q.custom ? "예" : "", q.used]; })(), `${m.trial.length}/${limit}`, m.trial.map((t) => t.k).join(" "), m.agreeMail ? "동의" : "",
        (m.licenses ?? []).join(" "), (m.regions ?? []).join(" "), SIZE_LABEL[m.size ?? ""] ?? "", m.keywords ?? "", m.memo ?? "",
      ]));
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">회원정보</h1>
          <p className="mt-1 text-sm text-ink-500">회원가입한 업체입니다. 최근 가입 순. 상세에서 회원정보·이용 한도·이용내역을 고치거나 이용 정지·탈퇴 처리를 할 수 있고, 회원 등록으로 관리자가 직접 회원을 만들 수 있습니다.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setAdding((x) => !x)} className="btn-primary btn-sm">{adding ? "등록 닫기" : "회원 등록"}</button>
          <button type="button" onClick={reload} className="btn-ghost btn-sm" disabled={busy}>{busy ? "불러오는 중…" : "새로 불러오기"}</button>
          <button type="button" onClick={csv} className="btn-ghost btn-sm" disabled={!shown.length}>CSV 내려받기</button>
        </div>
      </div>

      {adding && <MemberCreate call={call} guard={guard} onClose={() => setAdding(false)} onCreated={(x, msg) => { addMember(x); setNote(msg); setQ(""); setSt("all"); setUse("all"); setMailOnly(false); }} />}

      <Stats cols="sm:grid-cols-4" items={[["전체 회원", stats.total], ["최근 7일 가입", stats.recent], ["결제 중", stats.paid], ["로그인 계정", stats.login], ["체험 사용", stats.used], ["이용 정지", stats.suspended], ["탈퇴 예정", stats.leaving], ["탈퇴한 회원", withdrawn.length]]} />

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <input className="input sm:max-w-xs" placeholder="회사명·사업자번호·회원명·연락처·메모" value={q} onChange={(e) => setQ(e.target.value)} aria-label="회원 검색" />
        <select className="input sm:w-auto" value={st} onChange={(e) => setSt(e.target.value as St)} aria-label="상태">
          <option value="all">상태 전체</option>
          <option value="active">정상</option>
          <option value="paid">결제 중</option>
          <option value="login">로그인 계정 있음</option>
          <option value="nologin">비밀번호 없는 예전 가입</option>
          <option value="suspended">이용 정지</option>
          <option value="withdraw">탈퇴 예정</option>
        </select>
        <select className="input sm:w-auto" value={use} onChange={(e) => setUse(e.target.value as Use)} aria-label="이용 한도 사용">
          <option value="all">한도 사용 전체</option>
          <option value="none">아직 안 씀</option>
          <option value="some">사용 중 (한도 남음)</option>
          <option value="full">한도 모두 사용</option>
          <option value="custom">개별 한도 회원</option>
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mailOnly} onChange={(e) => setMailOnly(e.target.checked)} />메일 수신 동의만</label>
      </div>
      {note && <p className="mt-3 text-sm text-mint-700">{note}</p>}
      <p className="mt-3 text-xs text-ink-400">{shown.length.toLocaleString()}명 표시 / 전체 {stats.total.toLocaleString()}명{stats.multiSocial ? ` · 간편 로그인 둘 이상 연결 ${stats.multiSocial.toLocaleString()}명(예전 연결, 새로는 하나만)` : ""}</p>

      <ul className="mt-3 space-y-3">
        {shown.map((m) => (
          <li key={memberKey(m)} className="card p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{m.company}</span>
                  {m.status === "suspended" && <span className="rounded-lg bg-coral-100 px-2 py-0.5 text-xs font-bold text-coral">이용 정지</span>}
                  {isPaid(m) && <span className="rounded-lg bg-mint-50 px-2 py-0.5 text-xs font-bold text-mint-700">{planName(m.billing!.plan)}</span>}
                  {m.withdraw && <span className="rounded-lg bg-coral-100 px-2 py-0.5 text-xs font-bold text-coral">탈퇴 예정 · {day(m.withdraw.on)}까지 이용</span>}
                  {!m.login && <span className="rounded-lg bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-400">비밀번호 없음</span>}
                </p>
                <p className="text-xs tabular-nums text-ink-400">{bizFmt(m.bizno)} · 가입 {dt(m.joinedAt)}{m.createdBy === "admin" ? " (관리자 등록)" : ""}</p>
                {/* 연락처·이메일은 가려 두고, 필요할 때만 '보기'로 연다 (감사 기록에 남는다) */}
                <p className="mt-1.5 text-sm">{m.name} · {shownPI.has(memberKey(m)) ? (
                  <><span className="tabular-nums">{m.phone}</span> · <a href={`mailto:${m.email}`} className="text-mint-600 [overflow-wrap:anywhere] hover:underline">{m.email}</a></>
                ) : (
                  <><span className="tabular-nums">{maskPhone(m.phone)}</span> · <span className="[overflow-wrap:anywhere]">{maskEmail(m.email)}</span> <button type="button" onClick={() => reveal(memberKey(m))} className="ml-1 text-xs font-semibold text-mint-600 hover:underline">보기</button></>
                )}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <QuotaBadge q={quotaOf(m)} />
                <span className="text-xs text-ink-400">메일 {m.agreeMail ? "동의" : "미동의"}</span>
                <button type="button" onClick={() => setOpen(open === memberKey(m) ? null : memberKey(m))} className="btn-ghost btn-sm">{open === memberKey(m) ? "닫기" : "상세"}</button>
              </div>
            </div>
            {open === memberKey(m) && (
              <div className="mt-4 space-y-4 border-t border-ink-100 pt-4">
                <MemberEditor m={m} limit={limit} call={call} guard={guard} onSaved={(x, msg) => { updateMember(x); setNote(msg); }} onDeleted={(w) => { removeMember(memberKey(m)); if (w) addWithdrawn(w); setOpen(null); setNote(`${m.company} 탈퇴 처리했습니다.`); }} />
                <MemberUsage m={m} call={call} guard={guard} onSaved={(x, msg) => { updateMember(x); setNote(msg); }} />
              </div>
            )}
          </li>
        ))}
        {!shown.length && <li className="card p-6 text-center text-sm text-ink-400">{stats.total ? "조건에 맞는 회원이 없습니다." : "아직 가입한 회원이 없습니다."}</li>}
      </ul>
      <WithdrawnList list={withdrawn} />
      <p className="mt-3 text-xs text-ink-400">회원은 마이페이지 회원정보에서 직접 탈퇴할 수 있습니다. 남은 이용권이 있으면 이용권 마지막 날까지 쓰고 다음 날 지우는 '탈퇴 예정'(다음 결제 없음)과 바로 탈퇴(남은 기간 환불 없음) 중에서 고릅니다. 탈퇴 예정 회원은 마지막 이용일 다음 날 0시 10분에 자동으로 지웁니다. 탈퇴 처리는 가입 정보·로그인 계정·공고 보관함과 결제 기록을 지우고, 이미 쓴 무료 체험 건수는 남겨 둡니다(다시 가입해도 {limit}건이 새로 생기지 않게). 이용 정지한 사업자번호는 로그인할 수 없고 무료 체험·이용권 공고가 더 늘지 않습니다. 결제 중(결제정보 '이용 중', 기간 안)인 회원은 무료 체험 대신 이용권 한 달 건수로 셉니다. 회원 상세의 이용 한도에서 회원마다 개별 한도를 정할 수 있습니다.</p>
    </>
  );
}

export function Stats({ items, cols = "sm:grid-cols-3 xl:grid-cols-6" }: { items: [string, number | string][]; cols?: string }) {
  return (
    <div className={`mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-ink-100 bg-ink-100 ${cols}`}>
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0 bg-white px-4 py-3">
          <p className="text-xs text-ink-400">{k}</p>
          <p className="mt-0.5 text-lg font-extrabold tabular-nums [overflow-wrap:anywhere] xl:text-xl">{typeof v === "number" ? v.toLocaleString() : v}</p>
        </div>
      ))}
    </div>
  );
}

export function TrialBadge({ n, limit }: { n: number; limit: number }) {
  return <span className={`inline-block shrink-0 rounded-lg px-2 py-0.5 text-xs font-bold tabular-nums ${n >= limit ? "bg-coral-100 text-coral" : n ? "bg-mint-50 text-mint-700" : "bg-ink-50 text-ink-400"}`}>체험 {n}/{limit}</span>;
}

/** 탈퇴한 회원 기록: 회사명·사업자번호·탈퇴 방식·날짜만 (담당자·연락처·이메일은 지운 뒤라 없다) */
function WithdrawnList({ list }: { list: Withdrawn[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, 10);
  return (
    <section className="card mt-5 p-4 sm:p-5">
      <p className="font-bold">탈퇴한 회원 <span className="text-sm font-semibold text-ink-400">{list.length.toLocaleString()}곳</span></p>
      <ul className="mt-2 divide-y divide-ink-100 text-sm">
        {shown.map((w) => (
          <li key={`${w.id ?? w.bizno}-${w.at}`} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{w.company || "-"} <span className="text-xs font-normal tabular-nums text-ink-400">{bizFmt(w.bizno)}</span></p>
              <p className="text-xs text-ink-500">
                {W_MODE[w.mode] ?? w.mode}
                {w.plan ? ` · ${planName(w.plan)}` : ""}
                {w.forfeit ? ` · 남은 이용 기간(${day(w.forfeit)}까지) 소멸, 환불 없음` : ""}
                {w.mode === "scheduled" && w.passEnd ? ` · ${day(w.passEnd)}까지 이용` : ""}
              </p>
              {w.reason && <p className="mt-0.5 text-xs text-ink-400 [overflow-wrap:anywhere]">사유: {w.reason}</p>}
            </div>
            <p className="shrink-0 text-xs tabular-nums text-ink-400">탈퇴 {dt(w.at)}{w.requestedAt && w.mode === "scheduled" ? ` · 신청 ${dt(w.requestedAt)}` : ""}</p>
          </li>
        ))}
      </ul>
      {list.length > shown.length && <button type="button" onClick={() => setAll(true)} className="mt-2 text-sm font-semibold text-mint-600 hover:underline">{list.length - shown.length}곳 더 보기</button>}
    </section>
  );
}

function MemberEditor({ m, limit, call, guard, onSaved, onDeleted }: {
  m: Member; limit: number; call: TabProps["call"]; guard: TabProps["guard"]; onSaved: (m: Member, msg: string) => void; onDeleted: (w: Withdrawn | null) => void;
}) {
  const [f, setF] = useState({
    company: m.company, name: m.name, phone: m.phone, email: m.email,
    licenses: (m.licenses ?? []).join(", "), regions: (m.regions ?? []).join(", "), keywords: m.keywords ?? "", memo: m.memo ?? "",
    agreeMail: !!m.agreeMail, status: m.status === "suspended" ? "suspended" : "active",
  });
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<"" | "delete" | "trial" | "temp" | "sessions" | "unwithdraw" | "otp">("");
  const [temp, setTemp] = useState("");
  const [logs, setLogs] = useState<LoginLogRow[] | null>(null);
  const [why, setWhy] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setF((x) => ({ ...x, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const split = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);

  async function save() {
    setSaving(true);
    setErr("");
    try {
      const r = await guard(call<{ member: Member }>("member", { params: { bizno: memberKey(m) }, body: { ...f, licenses: split(f.licenses), regions: split(f.regions) } }));
      if (r) onSaved({ ...m, ...r.member, trial: m.trial, billing: m.billing, quota: m.quota, seen: m.seen }, `${f.company} 정보를 저장했습니다.`);
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); }
  }
  async function del() {
    setSaving(true);
    try { const r = await guard(call<{ withdrawn?: Withdrawn | null }>("member-delete", { params: { bizno: memberKey(m) }, body: { reason: why.trim() } })); if (r) onDeleted(r.withdrawn ?? null); } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }
  async function resetTrial() {
    setSaving(true);
    try { if (await guard(call("trial-reset", { params: { bizno: memberKey(m) }, body: {} }))) onSaved({ ...m, trial: [], quota: m.quota && m.quota.tier === "trial" ? { ...m.quota, used: 0 } : m.quota }, `${m.company} 무료 체험 기록을 초기화했습니다.`); } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }

  async function unWithdraw() {
    setSaving(true);
    setErr("");
    try {
      const r = await guard(call<{ member: Member }>("withdraw-cancel", { params: { bizno: memberKey(m) }, body: {} }));
      if (r) onSaved({ ...m, withdraw: null }, `${m.company} 탈퇴 예약을 취소했습니다.`);
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }

  async function endSessions() {
    setSaving(true);
    setErr("");
    try {
      const r = await guard(call<{ n: number }>("sessions-end", { params: { bizno: memberKey(m) }, body: {} }));
      if (r) onSaved(m, `${m.company} 회원의 로그인 ${r.n}개를 끊었습니다.`);
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }

  async function otpOff() {
    setSaving(true);
    setErr("");
    try {
      const r = await guard(call<{ member: Member }>("member-otp-off", { params: { bizno: memberKey(m) }, body: {} }));
      if (r) onSaved({ ...m, login: m.login ? { ...m.login, otp: false } : m.login }, `${m.company} 회원의 2단계 인증을 껐습니다.`);
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }

  async function loadLog() {
    setErr("");
    try { const r = await guard(call<{ rows: LoginLogRow[] }>("login-log", { params: { bizno: memberKey(m) } })); if (r) setLogs(r.rows); } catch (e) { setErr((e as Error).message); }
  }

  async function issueTemp() {
    setSaving(true);
    setErr("");
    try {
      const r = await guard(call<{ temp: string }>("password-temp", { params: { bizno: memberKey(m) }, body: {} }));
      if (r) {
        setTemp(r.temp);
        onSaved({ ...m, login: { email: (m.login?.email ?? m.email).toLowerCase(), setAt: new Date().toISOString(), lastLogin: m.login?.lastLogin ?? null, temp: true } }, `${m.company} 임시 비밀번호를 발급했습니다.`);
      }
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); setConfirm(""); }
  }

  const srcName = (k: string) => (k.startsWith("apt:") ? "공동주택" : k.startsWith("nuri:") ? "누리장터" : k.startsWith("d2b:") ? "국방전자조달" : "나라장터");
  const social = (Object.keys(m.social ?? {}) as ("naver" | "kakao" | "google")[]);

  return (
    <>
      {/* 1. 회원정보: 가입 정보 고치기·계정 정보·계정 관리 */}
      <Panel title="회원정보" side={m.updatedAt ? <span>마지막 수정 {dt(m.updatedAt)}</span> : null}>
        {m.withdraw && (
          <div className="mb-4 rounded-xl bg-coral-100/60 p-3 text-sm">
            <p className="text-xs font-semibold text-coral">탈퇴 예정</p>
            <p className="mt-1">{day(m.withdraw.on)}까지 이용하고 {day(nextDay(m.withdraw.on))} 0시 10분에 가입 정보를 지웁니다. 다음 결제는 하지 않습니다.</p>
            <p className="mt-1 text-xs text-ink-500">신청 {dt(m.withdraw.requestedAt)}{m.withdraw.reason ? ` · 사유: ${m.withdraw.reason}` : ""}</p>
          </div>
        )}
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <form className="grid content-start gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <Field label="회사명"><input className="input" value={f.company} onChange={set("company")} /></Field>
            <Field label="회원명"><input className="input" value={f.name} onChange={set("name")} /></Field>
            <Field label="연락처"><input className="input" value={f.phone} onChange={set("phone")} /></Field>
            <Field label="이메일"><input className="input" type="email" value={f.email} onChange={set("email")} /></Field>
            <Field label="업종·면허 (쉼표로 구분)"><input className="input" value={f.licenses} onChange={set("licenses")} /></Field>
            <Field label="지역 (쉼표로 구분)"><input className="input" value={f.regions} onChange={set("regions")} /></Field>
            <Field label="관심 키워드"><input className="input" value={f.keywords} onChange={set("keywords")} /></Field>
            <Field label="상태">
              <select className="input" value={f.status} onChange={set("status")}>
                <option value="active">정상</option>
                <option value="suspended">이용 정지</option>
              </select>
            </Field>
            <div className="sm:col-span-2"><Field label="관리 메모 (회원에게 보이지 않음)"><textarea className="input min-h-[4.5rem]" value={f.memo} onChange={set("memo")} /></Field></div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.agreeMail} onChange={set("agreeMail")} />맞춤 공고 메일 수신 동의</label>
            {err && <p className="rounded-xl bg-coral-100 p-3 text-sm text-coral sm:col-span-2">{err}</p>}
            <div className="flex items-center gap-3 sm:col-span-2">
              <button type="submit" className="btn-primary btn-sm min-w-[7rem]" disabled={saving}>{saving ? "저장 중…" : "회원정보 저장"}</button>
            </div>
          </form>
          <div className="min-w-0 space-y-4 text-sm">
            <div className="rounded-xl bg-ink-50/70 p-3.5">
              <p className="text-xs font-semibold text-ink-500">계정</p>
              <dl className="mt-2 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                <dt className="text-xs text-ink-500">로그인 계정</dt><dd className="[overflow-wrap:anywhere]">{m.login ? `${m.login.email}${m.login.temp ? " (임시 비밀번호)" : ""}${m.login.hasPassword === false ? " (비밀번호 없음)" : ""}` : "비밀번호 없음 (예전 가입)"}</dd>
                <dt className="text-xs text-ink-500">이메일 확인</dt><dd>{m.login ? (m.login.verified ? "확인함" : "아직 안 함") : "-"}</dd>
                <dt className="text-xs text-ink-500">2단계 인증</dt><dd>{m.login?.otp ? "켜짐" : "꺼짐"}</dd>
                <dt className="text-xs text-ink-500">간편 로그인</dt><dd>{social.length ? social.map((p) => SOCIAL_NAME[p]).join(", ") + (m.joinedVia ? ` (${SOCIAL_NAME[m.joinedVia]}로 가입)` : "") : "-"}</dd>
                <dt className="text-xs text-ink-500">마지막 로그인</dt><dd className="tabular-nums">{m.login?.lastLogin ? dt(m.login.lastLogin) : "-"}</dd>
                <dt className="text-xs text-ink-500">마지막 조회</dt><dd className="tabular-nums">{m.seen ? `${dt(m.seen.last)} (${m.seen.n.toLocaleString()}회)` : "-"}</dd>
                <dt className="text-xs text-ink-500">규모</dt><dd>{SIZE_LABEL[m.size ?? ""] ?? "-"}</dd>
                <dt className="text-xs text-ink-500">관심 이용권</dt><dd>{m.plan ? planName(m.plan) : "-"}</dd>
              </dl>
            </div>
            {temp && (
              <div className="rounded-xl bg-mint-50 p-3">
                <p className="text-xs text-ink-500">임시 비밀번호 (이 화면에서만 보이고 7일 동안만 쓸 수 있습니다. 회원에게 전하고 로그인 뒤 바꾸게 해 주세요)</p>
                <p className="mt-1 select-all font-mono text-lg font-bold tracking-wider">{temp}</p>
              </div>
            )}
            {logs && (
              <div className="rounded-xl bg-ink-50/70 p-3.5">
                <p className="text-xs font-semibold text-ink-500">최근 로그인 기록 (90일)</p>
                {logs.length ? <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs tabular-nums">{logs.map((l, i) => <li key={i} className={l.ok ? "" : "text-coral"}>{dt(new Date(l.ts).toISOString())} · {l.ok ? "성공" : "실패"} · {LOGIN_HOW[l.how] ?? l.how} · {l.dev}{l.ip ? ` · ${l.ip}` : ""}</li>)}</ul> : <p className="mt-2 text-xs">기록이 없습니다.</p>}
              </div>
            )}
            <div>
              <p className="text-xs font-semibold text-ink-500">계정 관리</p>
              <div className="mt-2">
                {confirm === "sessions" ? (
                  <Confirm text={`${m.company} 회원을 모든 기기에서 로그아웃시킵니다. 비밀번호는 그대로라 다시 로그인할 수 있습니다.`} label="로그아웃" onYes={endSessions} onNo={() => setConfirm("")} busy={saving} />
                ) : confirm === "otp" ? (
                  <Confirm text={`${m.company} 회원의 2단계 인증을 끕니다. 휴대폰과 복구 코드를 모두 잃은 회원인지 가입 정보로 본인을 확인한 뒤에만 눌러 주세요. 모든 기기에서 로그아웃됩니다.`} label="끄기" onYes={otpOff} onNo={() => setConfirm("")} busy={saving} />
                ) : confirm === "temp" ? (
                  <Confirm text={`임시 비밀번호를 만들면 지금 비밀번호와 다른 기기의 로그인이 모두 풀립니다. 로그인 이메일: ${m.login?.email ?? m.email}`} label="발급" onYes={issueTemp} onNo={() => setConfirm("")} busy={saving} />
                ) : confirm === "unwithdraw" ? (
                  <Confirm text={`${m.company} 탈퇴 예약을 취소할까요? 회원으로 계속 남습니다.`} label="예약 취소" onYes={unWithdraw} onNo={() => setConfirm("")} busy={saving} />
                ) : confirm === "delete" ? (
                  <div className="space-y-2">
                    <input className="input" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="탈퇴 사유 (선택, 탈퇴한 회원 목록에 남음)" aria-label="탈퇴 사유" maxLength={200} />
                    <Confirm text={`${m.company} 회원을 탈퇴 처리할까요? 가입 정보·로그인 계정·즐겨찾기·저장된 예측 결과를 지우고, 결제 기록은 법정 보존(5년)용으로만 따로 둡니다. 되돌릴 수 없습니다.`} label="탈퇴 처리" onYes={del} onNo={() => setConfirm("")} busy={saving} />
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setConfirm("temp")} className="btn-ghost btn-sm">임시 비밀번호 발급</button>
                    <button type="button" onClick={() => setConfirm("sessions")} className="btn-ghost btn-sm">모든 기기 로그아웃</button>
                    {m.login?.otp && <button type="button" onClick={() => setConfirm("otp")} className="btn-ghost btn-sm">2단계 인증 끄기</button>}
                    <button type="button" onClick={loadLog} className="btn-ghost btn-sm">로그인 기록</button>
                    {m.withdraw && <button type="button" onClick={() => setConfirm("unwithdraw")} className="btn-ghost btn-sm">탈퇴 예약 취소</button>}
                    <button type="button" onClick={() => setConfirm("delete")} className="btn-ghost btn-sm text-coral">{m.withdraw ? "지금 탈퇴 처리" : "탈퇴 처리"}</button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </Panel>

      {/* 2. 이용 한도 */}
      <LimitEditor m={m} call={call} guard={guard} onSaved={onSaved} />

      {/* 3. 무료 체험으로 분석한 공고 */}
      <Panel title="무료 체험으로 분석한 공고" side={<>
        <TrialBadge n={m.trial.length} limit={limit} />
        {confirm !== "trial" && <button type="button" onClick={() => setConfirm("trial")} className="btn-ghost btn-sm" disabled={!m.trial.length}>무료 체험 초기화</button>}
      </>}>
        {confirm === "trial" && <div className="mb-3"><Confirm text={`무료 체험 기록을 지우면 ${limit}건을 다시 쓸 수 있습니다.`} label="초기화" onYes={resetTrial} onNo={() => setConfirm("")} busy={saving} /></div>}
        {m.trial.length ? (
          <ul className="divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-100 text-sm">
            {m.trial.map((t) => (
              <li key={t.k} className="flex flex-col gap-1 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="shrink-0 rounded-lg bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-500">{srcName(t.k)}</span>
                  <a href={`${base}${bidLink(t.k)}`} target="_blank" rel="noreferrer" className="font-semibold tabular-nums text-mint-600 [overflow-wrap:anywhere] hover:underline">{t.k.replace(/^(nara|apt|nuri|d2b):/, "")}</a>
                </p>
                <span className="shrink-0 text-xs tabular-nums text-ink-400">{dt(t.t)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-ink-400">아직 무료 체험으로 분석한 공고가 없습니다.</p>}
      </Panel>
    </>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-semibold text-ink-500">{label}</span>
      {children}
    </label>
  );
}

export function Confirm({ text, label, onYes, onNo, busy }: { text: string; label: string; onYes: () => void; onNo: () => void; busy: boolean }) {
  return (
    <div className="rounded-xl bg-coral-100/60 p-3">
      <p className="text-sm text-coral">{text}</p>
      <div className="mt-2 flex gap-2">
        <button type="button" onClick={onYes} disabled={busy} className="rounded-full bg-coral px-4 py-1.5 text-sm font-bold text-white">{label}</button>
        <button type="button" onClick={onNo} className="btn-ghost btn-sm">취소</button>
      </div>
    </div>
  );
}
