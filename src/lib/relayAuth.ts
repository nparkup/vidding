/**
 * 중계 서버(NEXT_PUBLIC_CORP_API)로 가는 모든 요청에 로그인 정보를 붙인다 (2026-12 무단 수집 방어).
 * 업체별 낙찰 이력·업체 검색 통계·낙찰 공고 찾기·특허·실적·판독 요청은 서버가 로그인한 회원에게만 준다 (worker index.ts MEMBER_ONLY).
 * 화면 곳곳의 fetch 를 하나하나 고치지 않고, 사이트가 처음 열릴 때 fetch 를 한 번 감싼다:
 * - 쿠키 로그인(같은 도메인): credentials "include" 로 로그인 쿠키를 같이 보낸다
 * - 토큰 로그인(예전 방식): Authorization 헤더를 붙인다 (이미 있으면 그대로)
 * 다른 주소로 가는 요청은 건드리지 않는다.
 */
const AUTH_KEY = "bm-auth.v1";
/** src/lib/account.ts IDLE_KEY·IDLE_LIMIT_MS 와 같게: 1시간 미사용이면 토큰을 붙이지 않는다 (account.ts 가 곧 로그아웃한다) */
const IDLE_KEY = "bm-active.v1";
const IDLE_LIMIT_MS = 60 * 60 * 1000;
/** src/lib/account.ts ALIVE_COOKIE 와 같게: 브라우저를 닫았다 연 뒤(세션 쿠키 없음)에는 토큰을 붙이지 않는다 */
const ALIVE_COOKIE = "bm_alive";

function savedToken(): string {
  try {
    const j = JSON.parse(localStorage.getItem(AUTH_KEY) ?? "null") as { token?: string; exp?: number } | null;
    const t = Number(localStorage.getItem(IDLE_KEY) ?? 0) || 0;
    if (t > 0 && Date.now() - t > IDLE_LIMIT_MS) return "";
    if (!document.cookie.split(/;\s*/).some((c) => c === `${ALIVE_COOKIE}=1`)) return "";
    return j && typeof j.token === "string" && (j.exp ?? 0) > Date.now() ? j.token : "";
  } catch { return ""; }
}

export function installRelayAuth(api = process.env.NEXT_PUBLIC_CORP_API ?? "") {
  if (typeof window === "undefined" || !api) return;
  const w = window as Window & { __bmRelayAuth?: boolean };
  if (w.__bmRelayAuth) return;
  w.__bmRelayAuth = true;
  let base = "";
  try { base = new URL(api, location.href).origin; } catch { return; }
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (new URL(url, location.href).origin !== base || input instanceof Request) return orig(input, init);
      const headers = new Headers(init?.headers);
      const token = savedToken();
      if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
      return orig(input, { ...init, headers, credentials: init?.credentials ?? "include" });
    } catch {
      return orig(input, init);
    }
  };
}

installRelayAuth();
