/**
 * 로그인 세션 목록 (OWASP ASVS 5.0 V7). 토큰은 서명만으로 맞는지 알 수 있지만, 서버가 끊을 수 있어야 하므로 로그인마다 한 줄을 둔다.
 * 저장소는 Metrics Durable Object 의 sess 표 (metrics.ts /sess). 표에 없으면 서명이 맞아도 로그인이 아니다.
 *
 * - 로그아웃하면 그 줄을, 비밀번호 변경·임시 비밀번호·탈퇴·이용 정지면 그 회원의 줄을 모두 지운다
 * - 90분 동안 요청이 없으면 끝난다. 화면은 1시간 미사용이면 스스로 로그아웃하고, 쓰는 동안에는 20분마다 신호(?account=ping)를 보낸다 (src/lib/account.ts)
 * - 한 회원이 동시에 쓰는 로그인은 10개까지. 넘으면 가장 오래 쓰지 않은 것부터 끊는다
 * - 저장소에 닿지 못하면 한 번 더 해 보고 오류를 낸다 (확인하지 못한 채 통과시키지 않는다). 저장소가 없는 환경(로컬)만 확인하지 않는다
 */
import { metricsStub, truncIp, type MetricsNs } from "./metrics";

export const MEMBER_IDLE_MS = 90 * 60_000;
/** 관리자 화면은 30분 미사용이면 스스로 로그아웃한다. 서버는 관리자 화면을 띄워 두고 사이트를 쓰는 경우까지 보아 3시간 */
export const ADMIN_IDLE_MS = 3 * 3600_000;
export const ADMIN_MID = "admin";
const MAX_PER_MEMBER = 10;

export interface SessionRow { sid: string; t0: number; last: number; dev: string; ip: string }

async function post<T>(ns: MetricsNs, body: Record<string, unknown>): Promise<T> {
  const once = async () => {
    const r = await metricsStub(ns).fetch("https://metrics/sess", { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`session store ${r.status}`);
    return (await r.json()) as T;
  };
  try { return await once(); } catch { return once(); }
}

/** 브라우저·기기 종류만 (전체 User-Agent 는 저장하지 않는다) */
export function deviceName(ua: string): string {
  const os = /iPhone/.test(ua) ? "아이폰" : /iPad/.test(ua) ? "아이패드" : /Android/.test(ua) ? "안드로이드" : /Windows/.test(ua) ? "윈도우" : /Mac OS X/.test(ua) ? "맥" : /Linux/.test(ua) ? "리눅스" : "알 수 없는 기기";
  const br = /Whale\//.test(ua) ? "웨일" : /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /Edg/.test(ua) ? "엣지" : /OPR\//.test(ua) ? "오페라" : /Firefox|FxiOS/.test(ua) ? "파이어폭스" : /Chrome|CriOS/.test(ua) ? "크롬" : /Safari/.test(ua) ? "사파리" : "브라우저";
  return `${os} ${br}`;
}

export async function openSession(ns: MetricsNs | undefined, mid: string, sid: string, req: Request, maxMs: number, idleMs: number): Promise<void> {
  if (!ns) return;
  await post(ns, { op: "add", mid, sid, exp: Date.now() + maxMs, idle: idleMs, max: MAX_PER_MEMBER, dev: deviceName(req.headers.get("User-Agent") ?? ""), ip: truncIp(req.headers.get("CF-Connecting-IP") ?? "") });
}
/** 아직 살아 있는 로그인인지. 마지막 사용 시각도 함께 고친다 */
export async function sessionAlive(ns: MetricsNs | undefined, mid: string, sid: string): Promise<boolean> {
  if (!ns) return true;
  return (await post<{ ok?: boolean }>(ns, { op: "check", mid, sid })).ok === true;
}
export async function listSessions(ns: MetricsNs | undefined, mid: string): Promise<SessionRow[]> {
  return ns ? (await post<{ rows: SessionRow[] }>(ns, { op: "list", mid })).rows : [];
}
/** 하나 끊기. sid 는 앞 12자리만 주어도 된다 (화면 목록은 앞 12자리만 안다) */
export async function endSession(ns: MetricsNs | undefined, mid: string, sid: string): Promise<number> {
  return ns ? (await post<{ n: number }>(ns, { op: "end", mid, sid })).n : 0;
}
/** 그 회원의 로그인을 모두 끊기. keep 을 주면 그 로그인만 남긴다 */
export async function endMemberSessions(ns: MetricsNs | undefined, mid: string, keep = ""): Promise<number> {
  return ns ? (await post<{ n: number }>(ns, { op: "end-member", mid, sid: keep })).n : 0;
}
/** 회원 전체의 로그인 끊기 (관리자 로그인은 그대로) */
export async function endAllMemberSessions(ns: MetricsNs | undefined): Promise<number> {
  return ns ? (await post<{ n: number }>(ns, { op: "end-all" })).n : 0;
}
