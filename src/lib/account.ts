"use client";

/**
 * 회원 로그인 (중계 서버 worker/corp-lookup/account.ts, ?account=).
 * - 로그인 토큰은 서버가 준 HttpOnly 쿠키에만 있다. 이 브라우저(localStorage bm-auth.v1)에는 '로그인함' 표시와 만료 시각만 둔다.
 *   토큰·사업자번호·회사명은 브라우저 저장소에 적지 않는다 (새로고침하면 서버에서 다시 받는다). 쿠키를 못 쓰는 환경은 토큰을 메모리에만 둔다 (sessionToken.ts)
 * - 비밀번호는 서버로만 보내고 브라우저에 저장하지 않는다.
 * - 로그인하면 사업자번호를 화면 메모리에도 적어(member.ts) 기존 화면(입찰점수 예측의 사업자번호 칸)이 그대로 쓰게 한다.
 * - 정적 배포(GitHub Pages)에서만 동작한다. 중계 서버 주소가 없으면 로그인 화면이 안내만 보여 준다.
 */
import { useEffect, useSyncExternalStore } from "react";
import { clearMember, MEMBER_KEY, saveMember } from "./member";
import { memoryToken, setMemoryToken } from "./sessionToken";
import { loadMyBox, MYBOX_EVENT, MYBOX_KEY, type MyBoxItem } from "./mybox";
import type { PaidPlanId, WithdrawInfo } from "./usagePeriod";
import type { BizProfile } from "./bizProfile";

export const ACCOUNT_API = process.env.NEXT_PUBLIC_STATIC_SITE === "1" ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "";
export const AUTH_KEY = "bm-auth.v1";
const EVENT = "bm-auth";
/**
 * 미사용 자동 로그아웃: 마지막으로 화면을 쓴 시각(ms). 탭끼리 같이 써서 한 탭에서라도 쓰고 있으면 로그인이 유지된다.
 * 1시간 동안 클릭·키 입력·스크롤·터치가 없으면 로그아웃한다. 브라우저를 닫았다가 1시간 뒤에 열어도 로그아웃 상태다.
 * relayAuth.ts 의 IDLE_KEY 와 같게.
 */
export const IDLE_KEY = "bm-active.v1";
export const IDLE_LIMIT_MS = 60 * 60 * 1000;
/** 자동 로그아웃 안내를 한 번 보여 주기 위한 표시 (이 탭에서만) */
export const IDLE_NOTICE_KEY = "bm-idle-out";
export const IDLE_NOTICE_EVENT = "bm-idle-out";
/**
 * 브라우저를 모두 닫으면 로그아웃: 만료 시각 없는 세션 쿠키를 로그인 표시로 둔다.
 * 브라우저를 닫으면 쿠키가 사라지므로, 다음에 열었을 때 로그인 정보가 남아 있어도 쿠키가 없으면 로그아웃한다.
 * relayAuth.ts 의 ALIVE_COOKIE 와 같게. __Host- 는 다른 하위 도메인이 같은 이름으로 덮어쓰지 못하게 한다.
 */
const aliveCookie = () => (location.protocol === "https:" ? "__Host-bm_alive" : "bm_alive");
function aliveOn(): boolean {
  try { return document.cookie.split(/;\s*/).some((c) => c === `${aliveCookie()}=1`); } catch { return true; }
}
function setAlive(on: boolean) {
  try { document.cookie = `${aliveCookie()}=${on ? "1" : ""}; Path=/; SameSite=Lax${on ? "" : "; Max-Age=0"}${location.protocol === "https:" ? "; Secure" : ""}`; } catch { /* 무시 */ }
}
/** 자동 로그아웃한 시각 (다른 탭에 알리기용) */
const IDLE_OUT_AT = "bm-idle-out-at";

function showIdleNotice() {
  try { sessionStorage.setItem(IDLE_NOTICE_KEY, "1"); window.dispatchEvent(new Event(IDLE_NOTICE_EVENT)); } catch { /* 무시 */ }
}
/** 안내를 닫는다 */
export function dismissIdleNotice() {
  try { sessionStorage.removeItem(IDLE_NOTICE_KEY); window.dispatchEvent(new Event(IDLE_NOTICE_EVENT)); } catch { /* 무시 */ }
}

export interface UseEntry { k: string; t: number; title?: string }
/** used = 이 회원 ID가 분석한 공고만. count = 한도에 세는 건수 (유료·무료 체험 모두 회원 ID마다) */

export interface AccountMember {
  /** 회원 ID (같은 사업자번호로 여러 명이 가입할 수 있어 회원마다 다르다) */
  id?: string;
  company: string;
  bizno: string;
  name: string;
  email: string;
  phone: string;
  licenses?: string[];
  regions?: string[];
  size?: string;
  keywords?: string;
  /** 맞춤 공고 메일 관심 업종 (공고 검색 업종 분류) */
  industries?: string[];
  /** 맞춤 공고 메일 관심 지역 (비어 있으면 전국) */
  mailRegions?: string[];
  agreeMail?: boolean;
  joinedAt?: string;
  status?: "active" | "suspended";
  /** 탈퇴 예약 (이용권 마지막 날까지 쓰고 다음 날 지운다) */
  withdraw?: WithdrawInfo;
  /** hasPassword false = 간편 로그인(네이버·카카오·구글)으로만 가입해 비밀번호가 없는 회원 */
  login: { email: string; lastLogin: string | null; temp: boolean; tempUntil?: string; hasPassword?: boolean; /** 비밀번호를 정한(바꾼) 시각 */ pwAt?: string; /** 비밀번호를 정한 지 60일이 지나 변경 안내를 띄울 때 true (PasswordAgeNotice.tsx) */ pwDue?: boolean } | null;
  /** 연결된 간편 로그인 (제공자별 연결 시각·제공자 이메일) */
  social?: Partial<Record<"naver" | "kakao" | "google", { at: string; email: string }>>;
  /** 마이페이지 사업자정보설정에 저장한 점수 계산 값 */
  biz?: BizProfile;
  /** 첫 로그인 이용 가이드를 본(닫은) 시각. 없으면 로그인했을 때 가이드를 한 번 보여 준다 (WelcomeGuide.tsx) */
  guideSeen?: string;
}

export type Usage =
  | { mode: "paid"; plan: PaidPlanId; quota: number | null; base?: number | null; custom?: boolean; admin?: boolean; period: { from: string; to: string }; end: string; used: UseEntry[]; count?: number }
  | { mode: "trial"; quota: number | null; base?: number | null; custom?: boolean; admin?: boolean; used: UseEntry[]; count?: number };

/** 로그인 표시. cookie = 토큰을 서버가 HttpOnly 쿠키로 들고 있다 (사이트와 서버가 같은 도메인일 때, worker account.ts cookieMode) */
interface Saved { exp: number; cookie: boolean }
/** 쿠키 로그인 표시를 두는 기간. 서버 토큰 기간(30일)과 같게 두며, 실제 만료는 서버가 판단한다 */
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
/** 쿠키를 못 쓰는 환경의 로그인 (토큰과 함께 이 화면 메모리에만) */
let memSession: Saved | null = null;

/** 사업자등록번호 변경 가능 여부: 유료 이용권 이용 중(paid)이고 이번 달(한국 날짜)에 바꾸지 않았을 때만 */
export interface BiznoChangeInfo { paid: boolean; usedThisMonth: boolean; nextFrom: string | null }

/** 결제 기록의 이용권 (관리자 메모·결제 내역은 빼고). 끝난 이용권도 들어 있어 '이용권이 끝났습니다' 안내에 쓴다 */
export interface PassInfo { plan: string; status: string; start: string; end: string }

export type AccountState =
  | { status: "loading" }
  | { status: "out" }
  | { status: "in"; bizno: string; company: string; member?: AccountMember; usage?: Usage; usageAnalysis?: Usage; biznoChange?: BiznoChangeInfo; pass?: PassInfo | null };

const LOADING: AccountState = { status: "loading" };
let state: AccountState = LOADING;
let started = false;
const listeners = new Set<() => void>();

function set(s: AccountState) {
  state = s;
  if (s.status === "in" && s.bizno) saveMember({ bizno: s.bizno, company: s.company, at: Date.now() });
  if (s.status === "out") clearMember();
  listeners.forEach((l) => l());
  try { window.dispatchEvent(new Event(EVENT)); } catch { /* 서버 렌더링 */ }
}

function readSaved(): Saved | null {
  try {
    const j = memSession ?? (JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as Saved | null);
    const ok = j && (j.cookie === true || j === memSession) && j.exp > Date.now() ? j : null;
    if (ok && idleOver()) { endSession(ok, true); return null; }
    // 브라우저를 닫았다가 다시 열었다 (세션 쿠키가 없다)
    if (ok && !aliveOn()) { endSession(ok, false); return null; }
    return ok;
  } catch { return null; }
}

function lastActive(): number {
  try { return Number(localStorage.getItem(IDLE_KEY) ?? 0) || 0; } catch { return 0; }
}
/** 마지막 사용 후 1시간이 지났는지. 기록이 없으면(이 기능 전에 로그인한 회원) 지금부터 센다 */
function idleOver(): boolean {
  const t = lastActive();
  return t > 0 && Date.now() - t > IDLE_LIMIT_MS;
}
/** 서버도 90분 동안 요청이 없으면 로그인을 끝낸다(worker sessions.ts). 서버를 부르지 않는 화면만 쓰는 동안에는 20분마다 신호를 보낸다 */
const PING_MS = 20 * 60_000;
let lastCall = Date.now();
function touchActive(force = false) {
  try {
    if (!memSession && !localStorage.getItem(AUTH_KEY)) return;
    if (idleOver()) { readSaved(); return; }
    const now = Date.now();
    // 너무 자주 쓰지 않는다 (15초에 한 번)
    if (force || now - lastActive() > 15_000) localStorage.setItem(IDLE_KEY, String(now));
    if (now - lastCall > PING_MS) accountCall("ping").catch(() => undefined);
  } catch { /* 무시 */ }
}

export const authToken = () => (readSaved() ? memoryToken() : "");
/** 로그인되어 있는지 (쿠키 로그인이면 토큰 값은 없다) */
export const hasSession = () => !!readSaved();

/** 서버 호출. 토큰이 맞지 않으면(비밀번호 변경·탈퇴) 로그아웃한다 */
export async function accountCall<T = Record<string, unknown>>(action: string, body?: unknown): Promise<T> {
  if (!ACCOUNT_API) throw new Error("로그인 서버에 연결할 수 없습니다.");
  const token = authToken();
  lastCall = Date.now();
  let r: Response;
  try {
    r = await fetch(`${ACCOUNT_API}?account=${action}`, {
      method: body === undefined ? "GET" : "POST",
      // 쿠키 로그인(같은 도메인)에서 로그인 쿠키를 같이 보낸다
      credentials: "include",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
  const j = (await r.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (r.status === 401 && readSaved() && !["login", "claim", "signup", "oauth-redeem", "oauth-signup"].includes(action)) { logout(); }
  if (!r.ok) { const e = new Error(j.error || "요청을 처리하지 못했습니다.") as Error & { code?: string; status?: number }; e.code = j.code; e.status = r.status; throw e; }
  return j;
}

/**
 * 예전 버전이 브라우저 저장소에 남긴 토큰·사업자번호·회사명을 지운다.
 * 쿠키 로그인은 로그인 표시만 남겨 유지하고, 토큰을 저장해 쓰던 로그인은 끝낸다 (다시 로그인하면 쿠키로 바뀐다).
 */
function dropOldStorage() {
  try {
    localStorage.removeItem(MEMBER_KEY);
    const j = JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as Record<string, unknown> | null;
    if (!j || !("token" in j || "bizno" in j || "company" in j)) return;
    if (j.cookie === true && !j.token) localStorage.setItem(AUTH_KEY, JSON.stringify({ exp: Number(j.exp) || 0, cookie: true } satisfies Saved));
    else localStorage.removeItem(AUTH_KEY);
  } catch { try { localStorage.removeItem(AUTH_KEY); } catch { /* 무시 */ } }
}

/** 로그인·가입·비밀번호 변경 뒤 로그인 상태로 바꾼다. 받은 토큰·회원 정보는 브라우저 저장소에 적지 않는다 */
export function saveSession(r: { token: string; exp: number; member: AccountMember; cookie?: boolean }) {
  setAlive(true);
  try { localStorage.setItem(IDLE_KEY, String(Date.now())); sessionStorage.removeItem(IDLE_NOTICE_KEY); localStorage.removeItem(IDLE_OUT_AT); } catch { /* 무시 */ }
  if (r.cookie) {
    memSession = null;
    setMemoryToken("");
    try { localStorage.setItem(AUTH_KEY, JSON.stringify({ exp: Date.now() + SESSION_MS, cookie: true } satisfies Saved)); } catch { /* 저장 못 하면 이 화면에서만 로그인 */ }
  } else {
    memSession = { exp: r.exp, cookie: false };
    setMemoryToken(r.token);
    try { localStorage.removeItem(AUTH_KEY); } catch { /* 무시 */ }
  }
  set({ status: "in", bizno: r.member.bizno, company: r.member.company, member: r.member });
  refreshAccount();
  pullMyBox(true);
}

export function logout() {
  endSession(readSaved(), false);
}

/** 로그아웃 처리. idle = 1시간 미사용으로 자동 로그아웃 (안내를 띄운다) */
function endSession(saved: Saved | null, idle: boolean) {
  // 서버가 이 로그인을 끊고 쿠키를 지운다
  const token = memoryToken();
  if ((saved?.cookie || token) && ACCOUNT_API) { try { void fetch(`${ACCOUNT_API}?account=logout`, { method: "POST", credentials: "include", keepalive: true, headers: token ? { Authorization: `Bearer ${token}` } : {} }).catch(() => undefined); } catch { /* 무시 */ } }
  try { localStorage.removeItem(AUTH_KEY); localStorage.removeItem(MYBOX_SYNC_KEY); localStorage.removeItem(IDLE_KEY); localStorage.removeItem(MEMBER_KEY); } catch { /* 무시 */ }
  memSession = null;
  setMemoryToken("");
  clearMember();
  setAlive(false);
  if (idle) { try { localStorage.setItem(IDLE_OUT_AT, String(Date.now())); } catch { /* 무시 */ } showIdleNotice(); }
  // 즐겨찾기는 계정 것이므로 로그아웃하면 이 브라우저에서도 지운다 (다시 로그인하면 서버에서 받는다)
  try { applying = true; localStorage.removeItem(MYBOX_KEY); window.dispatchEvent(new Event(MYBOX_EVENT)); } catch { /* 무시 */ } finally { applying = false; }
  set({ status: "out" });
}

/** 첫 로그인 이용 가이드를 봤다고 서버에 적는다. 다른 기기에서 로그인해도 다시 뜨지 않는다 */
/** 60일 비밀번호 변경 안내에서 '60일 연장'. 서버가 연장 시각을 적고 pwDue 를 지운 회원 정보를 돌려준다 */
export async function extendPassword() {
  const j = await accountCall<{ member: AccountMember }>("pw-later", {});
  if (state.status === "in" && j.member) set({ ...state, member: { ...(state.member ?? j.member), login: j.member.login } });
}

export async function markGuideSeen() {
  try {
    const j = await accountCall<{ member: AccountMember }>("guide", {});
    if (state.status === "in" && j.member) set({ ...state, member: { ...(state.member ?? j.member), guideSeen: j.member.guideSeen } });
  } catch { /* 못 적어도 이 브라우저에는 남겨 둔다 (WelcomeGuide.tsx) */ }
}

/** 가입 정보·사용 건수 다시 받기 */
export async function refreshAccount() {
  const saved = readSaved();
  if (!saved || !ACCOUNT_API) { if (state.status !== "out") set({ status: "out" }); return; }
  try {
    const j = await accountCall<{ member: AccountMember; usage: Usage; usageAnalysis?: Usage; biznoChange?: BiznoChangeInfo; pass?: PassInfo | null }>("me");
    set({ status: "in", bizno: j.member.bizno, company: j.member.company, member: j.member, usage: j.usage, usageAnalysis: j.usageAnalysis, biznoChange: j.biznoChange, pass: j.pass ?? null });
  } catch {
    // 연결이 안 되면 로그인 상태만 둔다 (회원 정보는 브라우저에 적어 두지 않아 비어 있다)
    const s = readSaved();
    if (s && state.status !== "in") {
      set({ status: "in", bizno: "", company: "" });
      // 잠깐 끊긴 것이면 다시 받아 회원 정보를 채운다
      setTimeout(refreshAccount, 5_000);
    }
    else if (!s) set({ status: "out" });
  }
}

function start() {
  if (started || typeof window === "undefined") return;
  started = true;
  dropOldStorage();
  window.addEventListener(MYBOX_EVENT, onMyBoxChange);
  window.addEventListener("pagehide", flushMyBox);
  watchIdle();
  window.addEventListener("storage", (e) => { if (e.key === AUTH_KEY) { if (!readSaved()) { set({ status: "out" }); return; } if (state.status !== "in") set(LOADING); refreshAccount(); } });
  const saved = readSaved();
  if (!saved) { set({ status: "out" }); return; }
  // 회원 정보를 서버에서 받을 때까지 loading 으로 둔다
  refreshAccount();
  pullMyBox(false);
}

/** 화면 사용(클릭·키·스크롤·터치·마우스 움직임)을 기록하고, 30초마다·화면으로 돌아올 때 1시간 미사용이면 로그아웃한다 */
function watchIdle() {
  const onUse = () => touchActive();
  for (const ev of ["pointerdown", "keydown", "scroll", "wheel", "touchstart", "mousemove"]) window.addEventListener(ev, onUse, { passive: true, capture: true });
  const check = () => { if ((memSession || localStorage.getItem(AUTH_KEY)) && idleOver()) readSaved(); };
  setInterval(check, 30_000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
  window.addEventListener("focus", check);
  // 다른 탭이 1시간 미사용으로 로그아웃했으면 이 탭도 안내한다
  window.addEventListener("storage", (e) => { if (e.key === IDLE_OUT_AT && e.newValue) showIdleNotice(); });
  check();
  touchActive(true);
}

function subscribe(l: () => void) {
  listeners.add(l);
  queueMicrotask(start);
  return () => listeners.delete(l);
}

/** 로그인 상태. 서버 렌더와 첫 그리기는 loading */
export function useAccount(): AccountState {
  return useSyncExternalStore(subscribe, () => state, () => LOADING);
}

/** 이 화면이 열릴 때 사용 건수를 다시 받는다 (마이페이지·입찰점수 예측) */
export function useAccountRefresh() {
  useEffect(() => { if (readSaved()) refreshAccount(); }, []);
}

/* ---------- 내 공고 보관함 동기화: 로그인하면 공고 보관함을 서버에도 두어 다른 기기에서 이어 쓴다 ---------- */

const MYBOX_SYNC_KEY = "bm-mybox-sync.v1";
let pushing: ReturnType<typeof setTimeout> | null = null;
let applying = false;

function onMyBoxChange() {
  if (applying || !readSaved()) return;
  if (pushing) clearTimeout(pushing);
  pushing = setTimeout(() => {
    pushing = null;
    accountCall<{ at: number }>("mybox", { items: loadMyBox() })
      .then((r) => { try { localStorage.setItem(MYBOX_SYNC_KEY, String(r.at)); } catch { /* 무시 */ } })
      .catch(() => undefined);
  }, 800);
}

/** 화면을 닫거나 다른 사이트로 나갈 때 아직 안 올린 즐겨찾기를 바로 보낸다 (keepalive) */
function flushMyBox() {
  if (!pushing || !ACCOUNT_API) return;
  clearTimeout(pushing);
  pushing = null;
  const token = authToken();
  try {
    void fetch(`${ACCOUNT_API}?account=mybox`, { method: "POST", keepalive: true, credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ items: loadMyBox() }) })
      .then((r) => r.json()).then((r: { at?: number }) => { if (r.at) localStorage.setItem(MYBOX_SYNC_KEY, String(r.at)); }).catch(() => undefined);
  } catch { /* 무시 */ }
}

/** 서버 공고 보관함 받기. 로그인 직후(merge)는 이 브라우저에 담아 둔 공고와 합친다 */
async function pullMyBox(merge: boolean) {
  if (!readSaved() || !ACCOUNT_API) return;
  try {
    const j = await accountCall<{ items: MyBoxItem[]; at: number }>("mybox");
    const local = loadMyBox();
    let items = j.items ?? [];
    if (merge) {
      const seen = new Set(items.map((x) => x.no));
      items = [...items, ...local.filter((x) => !seen.has(x.no))];
    } else {
      const last = Number(localStorage.getItem(MYBOX_SYNC_KEY) ?? 0);
      // 이 브라우저가 마지막으로 올린 뒤 서버가 바뀌지 않았으면 그대로 둔다
      if (j.at && j.at <= last) {
        // 올리기 전에 화면을 떠났으면 이 브라우저 쪽이 새것이므로 다시 올린다
        const sig = (xs: MyBoxItem[]) => xs.map((x) => `${x.no}|${x.label ?? ""}|${x.memo ?? ""}`).join("\n");
        if (sig(local) !== sig(items)) onMyBoxChange();
        return;
      }
      if (!j.at) items = local;
    }
    applying = true;
    try {
      localStorage.setItem(MYBOX_KEY, JSON.stringify({ v: 1, items }));
      window.dispatchEvent(new Event(MYBOX_EVENT));
    } finally { applying = false; }
    if (merge || !j.at) onMyBoxChange();
    else localStorage.setItem(MYBOX_SYNC_KEY, String(j.at));
  } catch { /* 서버에 못 가면 이 브라우저 공고 보관함만 쓴다 */ }
}
