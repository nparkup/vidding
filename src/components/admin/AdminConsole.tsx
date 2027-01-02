"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "@/components/Logo";
import { AuthError, makeCall, type Member, type Withdrawn, memberKey } from "./adminApi";
import { MembersTab } from "./MembersTab";
import { BillingTab } from "./BillingTab";
import { UsageTab } from "./UsageTab";
import { SettingsTab } from "./SettingsTab";
import { ApiTab } from "./ApiTab";
import { SystemTab } from "./SystemTab";
import { IpBlockTab } from "./IpBlockTab";
import { ScrollRow } from "@/components/ScrollRow";
import { TotpCard } from "./TotpCard";
import { QrCode } from "./QrCode";
import { MemberSessionsCard } from "./MemberSessionsCard";
import { BackupCard } from "./BackupCard";

/** 이 시간 동안 화면 조작이 없으면 자동으로 로그아웃한다 */
const IDLE_MS = 30 * 60_000;

/** 로그인 토큰(12시간)은 이 탭에만 둔다. 비밀번호는 저장하지 않는다 */
const TOKEN_KEY = "bm-admin-token";

const TABS = [
  { id: "members", label: "회원정보" },
  { id: "billing", label: "결제정보" },
  { id: "usage", label: "회원 사용량" },
  { id: "settings", label: "페이지 설정" },
  { id: "api", label: "API 사용량" },
  { id: "system", label: "시스템 정보" },
  { id: "ipblock", label: "접속 차단" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/**
 * 운영 관리자 화면. 아이디·비밀번호로 로그인하면 중계 서버가 12시간짜리 토큰을 주고, 모든 자료는 그 토큰으로 받아 온다.
 * 정적 사이트 묶음에는 회원 정보가 들어가지 않는다 (로그인한 뒤 서버에서만 받는다).
 */
export function AdminConsole({ api }: { api: string }) {
  const [id, setId] = useState("");
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  /** 비밀번호를 맞힌 뒤의 2단계: code = 인증 앱 6자리 넣기, setup = 처음 한 번 인증 앱 등록 */
  const [step2, setStep2] = useState<{ kind: "code" | "setup"; ticket: string; secret?: string; uri?: string } | null>(null);
  const [token, setToken] = useState("");
  const [authed, setAuthed] = useState(false);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [withdrawn, setWithdrawn] = useState<Withdrawn[]>([]);
  const [limit, setLimit] = useState(3);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<TabId>("members");
  /** Cloudflare 로그인(worker access.ts)을 먼저 해야 하는지. null = 확인 중 */
  const [gate, setGate] = useState<boolean | null>(null);
  const checkGate = useCallback(async () => {
    const r = await fetch(`${api}?admin=gate`, { cache: "no-store" }).then((x) => (x.ok ? (x.json() as Promise<{ on?: boolean; passed?: boolean }>) : null)).catch(() => null);
    // 예전 서버이거나 연결이 안 되면 로그인 화면을 그대로 보여 준다 (막는 것은 서버가 한다)
    const need = !!r?.on && r.passed === false;
    setGate(need);
    return need;
  }, [api]);
  useEffect(() => {
    const back = new URLSearchParams(window.location.search).get("gate");
    if (back) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    if (!api) { setGate(false); return; }
    checkGate().then((need) => {
      if (need && back) setMsg(back === "ok" ? "이 브라우저가 쿠키를 막고 있어 Cloudflare 로그인을 확인하지 못했습니다." : "Cloudflare 로그인을 확인하지 못했습니다. 다시 시도해 주세요.");
    });
  }, [api, checkGate]);

  const call = useMemo(() => makeCall(api, token), [api, token]);

  // logout 이 토큰 바뀔 때마다 새로 만들어지면 회원 목록을 두 번 불러오므로 ref 로 본다
  const callRef = useRef(call);
  useEffect(() => { callRef.current = call; }, [call]);
  const logout = useCallback((why = "") => {
    // 서버의 로그인 쿠키도 지워 남은 토큰을 쓸 수 없게 한다
    callRef.current("logout", { body: {} }).catch(() => undefined);
    setStep2(null);
    try { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); } catch { /* 무시 */ }
    setAuthed(false);
    setMembers(null);
    setToken("");
    setMsg(why);
    checkGate();
  }, [checkGate]);

  /** 하위 화면의 요청이 로그인 만료로 실패하면 로그인 화면으로 돌아간다 */
  const guard = useCallback(async <T,>(p: Promise<T>): Promise<T | undefined> => {
    try {
      return await p;
    } catch (e) {
      if (e instanceof AuthError) logout(e.message);
      else throw e;
      return undefined;
    }
  }, [logout]);

  const load = useCallback(async (t: string) => {
    setBusy(true);
    setMsg("");
    try {
      const j = await makeCall(api, t)<{ members?: Member[]; withdrawn?: Withdrawn[]; limit?: number }>("members");
      setAuthed(true);
      setLimit(j.limit ?? 3);
      setMembers((j.members ?? []).map((m) => ({ ...m, trial: Array.isArray(m.trial) ? m.trial : [] })));
      setWithdrawn(Array.isArray(j.withdrawn) ? j.withdrawn : []);
    } catch (e) {
      if (e instanceof AuthError) logout(e.message);
      else setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [api, logout]);

  /** 1단계(아이디·비밀번호)와 2단계(인증 앱 6자리) 모두 같은 주소로 보낸다 (worker/corp-lookup/admin.ts login) */
  async function login() {
    if (!api) { setMsg("중계 서버 주소가 없어 로그인할 수 없습니다."); return; }
    setBusy(true);
    setMsg("");
    try {
      const body = step2 ? { ticket: step2.ticket, code } : { id, password: pw };
      const r = await fetch(`${api}?admin=login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = (await r.json().catch(() => ({}))) as { token?: string; error?: string; step?: "code" | "setup"; ticket?: string; secret?: string; uri?: string; restart?: boolean; code?: string };
      if (r.ok && j.step && j.ticket) {
        setPw("");
        setCode("");
        setStep2({ kind: j.step, ticket: j.ticket, secret: j.secret, uri: j.uri });
        return;
      }
      if (!r.ok || !j.token) {
        if (j.code === "gate") { setStep2(null); setGate(true); }
        if (j.restart) { setStep2(null); setCode(""); }
        else if (step2) setCode("");
        setMsg(j.error ?? `로그인하지 못했습니다 (${r.status})`);
        return;
      }
      setPw("");
      setCode("");
      setStep2(null);
      setToken(j.token);
      // 사이트의 다른 화면(새 탭 포함)에서도 관리자로 알아보도록 localStorage 에도 둔다 (lib/adminSession.ts: 공고 예측 한도 없음)
      try { sessionStorage.setItem(TOKEN_KEY, j.token); localStorage.setItem(TOKEN_KEY, j.token); } catch { /* 무시 */ }
      await load(j.token);
    } catch {
      setMsg("중계 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setBusy(false);
    }
  }

  const restart = () => { setStep2(null); setCode(""); setMsg(""); };

  useEffect(() => {
    let saved = "";
    try { saved = sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY) ?? ""; } catch { /* 무시 */ }
    // 토큰 앞부분이 만료 시각이라 지난 토큰은 서버에 보내지 않는다
    if (saved && Number(saved.split(".")[0]) > Date.now()) { setToken(saved); load(saved); }
    const h = window.location.hash.slice(1);
    if (TABS.some((t) => t.id === h)) setTab(h as TabId);
  }, [load]);

  // 관리자 화면을 30분 동안 건드리지 않으면 로그아웃 (다른 사람이 자리를 비운 화면을 쓰지 못하게)
  useEffect(() => {
    if (!authed) return;
    let last = Date.now();
    const touch = () => { last = Date.now(); };
    const evs = ["pointerdown", "keydown", "scroll", "visibilitychange"] as const;
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const t = window.setInterval(() => { if (Date.now() - last > IDLE_MS) logout("30분 동안 사용하지 않아 로그아웃했습니다."); }, 30_000);
    return () => { evs.forEach((e) => window.removeEventListener(e, touch)); window.clearInterval(t); };
  }, [authed, logout]);

  const newToken = (t: string) => {
    setToken(t);
    try { sessionStorage.setItem(TOKEN_KEY, t); localStorage.setItem(TOKEN_KEY, t); } catch { /* 무시 */ }
  };

  const pick = (t: TabId) => {
    setTab(t);
    try { history.replaceState(null, "", `#${t}`); } catch { /* 무시 */ }
  };

  const updateMember = (m: Member) => setMembers((l) => l?.map((x) => (memberKey(x) === memberKey(m) ? { ...x, ...m } : x)) ?? null);
  const addMember = (m: Member) => setMembers((l) => [m, ...(l ?? []).filter((x) => memberKey(x) !== memberKey(m))]);
  const removeMember = (id: string) => setMembers((l) => l?.filter((x) => memberKey(x) !== id) ?? null);
  const addWithdrawn = (w: Withdrawn) => setWithdrawn((l) => [w, ...l.filter((x) => (x.id ?? x.bizno) !== (w.id ?? w.bizno))]);
  const shared = { call, guard, members: members ?? [], withdrawn, addWithdrawn, limit, busy, reload: () => load(token), updateMember, addMember, removeMember };

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-ink-100 bg-white">
        <div className="container-x flex items-center justify-between gap-3 py-4">
          <Logo />
          <div className="flex items-center gap-2 text-sm">
            <span className="font-bold">관리자</span>
            {authed && <button type="button" onClick={() => logout()} className="btn-ghost btn-sm">로그아웃</button>}
          </div>
        </div>
      </header>

      {!authed ? (
        <main className="container-x py-8">
          {gate === null ? (
            <div className="card mx-auto h-64 max-w-sm animate-pulse" />
          ) : gate ? (
            <div className="card mx-auto max-w-sm p-6">
              <h1 className="text-xl font-extrabold">관리자 로그인</h1>
              <p className="mt-1 text-sm text-ink-500">먼저 Cloudflare 로그인을 합니다. 등록된 이메일로 받은 번호를 넣으면 아이디·비밀번호 화면으로 돌아옵니다.</p>
              {msg && <p className="mt-3 rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
              <a href={new URL("/admin-gate", api).toString()} className="btn-primary mt-5 w-full">Cloudflare 로그인</a>
              <p className="mt-3 text-xs text-ink-400">이 브라우저에서는 12시간에 한 번만 하면 됩니다.</p>
            </div>
          ) : !step2 ? (
            <form className="card mx-auto max-w-sm p-6" onSubmit={(e) => { e.preventDefault(); if (id && pw) login(); }}>
              <h1 className="text-xl font-extrabold">관리자 로그인</h1>
              <p className="mt-1 text-sm text-ink-500">아이디·비밀번호를 확인한 뒤 2차 인증을 진행합니다.</p>
              <label className="label mt-5" htmlFor="admin-id">아이디</label>
              <input id="admin-id" autoComplete="username" className="input" value={id} onChange={(e) => setId(e.target.value)} />
              <label className="label mt-3" htmlFor="admin-pw">비밀번호</label>
              <input id="admin-pw" type="password" autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} />
              {msg && <p className="mt-3 rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
              <button className="btn-primary mt-5 w-full" disabled={busy || !id || !pw}>{busy ? "확인 중…" : "다음"}</button>
              <p className="mt-3 text-xs text-ink-400">로그인은 최대 12시간, 30분 동안 사용하지 않으면 자동으로 끝납니다.</p>
            </form>
          ) : (
            <form className={`card mx-auto p-6 ${step2.kind === "setup" ? "max-w-md" : "max-w-sm"}`} onSubmit={(e) => { e.preventDefault(); if (code.length === 6) login(); }}>
              <h1 className="text-xl font-extrabold">{step2.kind === "setup" ? "2차 인증 등록" : "2차 인증"}</h1>
              {step2.kind === "setup" ? (
                <div className="mt-3 space-y-3 text-sm">
                  <p className="text-ink-500">관리자 페이지는 2차 인증을 마쳐야 들어갈 수 있습니다. 처음 한 번 휴대폰 인증 앱에 등록해 주세요.</p>
                  <p>1. 인증 앱(Google Authenticator, Microsoft Authenticator, 네이버 앱 등)에서 <b>QR 코드 스캔</b>을 고르고 아래 QR 코드를 비춰 주세요.</p>
                  {step2.uri && <QrCode value={step2.uri} label="2차 인증 등록 QR 코드" />}
                  {step2.secret && (
                    <>
                      <p>QR 코드를 쓸 수 없으면 앱에서 <b>설정 키 입력</b>을 고르고 아래 키를 넣어 주세요.</p>
                      <p className="break-all rounded-xl bg-paper px-3 py-2 font-mono text-base font-bold tracking-wider">{step2.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
                    </>
                  )}
                  {step2.uri && <a href={step2.uri} className="inline-block font-semibold text-mint-600 underline">인증 앱에 바로 추가</a>}
                  <p>2. 앱에 나온 6자리 숫자를 넣어 주세요.</p>
                </div>
              ) : (
                <p className="mt-1 text-sm text-ink-500">휴대폰 인증 앱에 나온 6자리 숫자를 넣어 주세요.</p>
              )}
              <label className="label mt-4" htmlFor="admin-code">인증 코드</label>
              <input id="admin-code" autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="6자리" className="input text-center font-mono text-lg tracking-[0.4em]"
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
              {msg && <p className="mt-3 rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
              <button className="btn-primary mt-5 w-full" disabled={busy || code.length !== 6}>{busy ? "확인 중…" : step2.kind === "setup" ? "등록하고 로그인" : "로그인"}</button>
              <button type="button" onClick={restart} className="btn-ghost mt-2 w-full">처음으로</button>
              <p className="mt-3 text-xs text-ink-400">5분 안에 넣어 주세요. 시간이 지나면 아이디·비밀번호부터 다시 넣습니다.</p>
            </form>
          )}
        </main>
      ) : (
        <div className="container-x py-6 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
          <ScrollRow as="nav" active={tab} aria-label="관리 메뉴" className="-mx-4 mb-5 px-4 lg:mx-0 lg:mb-0 lg:overflow-visible lg:px-0">
            <ul className="flex gap-2 lg:sticky lg:top-6 lg:flex-col lg:gap-1">
              {TABS.map((t) => (
                <li key={t.id} className="shrink-0">
                  <button type="button" onClick={() => pick(t.id)} aria-current={tab === t.id ? "page" : undefined}
                    className={`w-full whitespace-nowrap rounded-xl px-4 py-2 text-left text-sm font-semibold transition ${tab === t.id ? "bg-ink text-white" : "bg-white text-ink-700 hover:bg-ink-50 lg:bg-transparent"}`}>
                    {t.label}
                  </button>
                </li>
              ))}
            </ul>
          </ScrollRow>
          <main className="min-w-0">
            {msg && <p className="mb-4 rounded-xl bg-coral-100 p-3 text-sm text-coral">{msg}</p>}
            {tab === "members" && <MembersTab {...shared} />}
            {tab === "billing" && <BillingTab {...shared} />}
            {tab === "usage" && <UsageTab {...shared} />}
            {tab === "settings" && <TotpCard call={call} onToken={newToken} />}
            {tab === "settings" && <BackupCard call={call} />}
            {tab === "settings" && <MemberSessionsCard call={call} />}
            {tab === "settings" && <SettingsTab {...shared} />}
            {tab === "api" && <ApiTab {...shared} />}
            {tab === "system" && <SystemTab {...shared} />}
            {tab === "ipblock" && <IpBlockTab {...shared} />}
          </main>
        </div>
      )}
    </div>
  );
}

export interface TabProps {
  call: ReturnType<typeof makeCall>;
  guard: <T>(p: Promise<T>) => Promise<T | undefined>;
  members: Member[];
  /** 탈퇴한 회원 기록 (최근 순) */
  withdrawn: Withdrawn[];
  addWithdrawn: (w: Withdrawn) => void;
  limit: number;
  busy: boolean;
  reload: () => void;
  updateMember: (m: Member) => void;
  addMember: (m: Member) => void;
  removeMember: (bizno: string) => void;
}
