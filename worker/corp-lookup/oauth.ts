/**
 * 간편 로그인·간편 가입 (네이버·카카오·구글). 2026-12-12 사용자 요청. 애플은 하지 않는다.
 *
 * 흐름 (비밀 키는 Worker 비밀값에만 두고 화면에는 내보내지 않는다)
 * 1. 화면이 POST ?account=oauth-start { p, mode: "login" | "link", back, next } → 제공자 로그인 주소. state 는 R2 oauth/state/ 에 10분
 *    mode link(마이페이지 연결)는 회원 토큰이 있어야 하고, state 에 회원 ID를 적어 둔다
 * 2. 제공자가 GET {worker}/oauth/{p}?code&state 로 돌려보낸다 (handleOAuthCallback). 코드를 토큰으로 바꾸고 회원 고유번호(sub)·이메일·이름·휴대폰을 받는다
 *    - link: 그 회원에 연결하고 마이페이지로 (?social=linked-p)
 *    - login: 한 번만 쓰는 코드(oauth/code/, 15분)를 만들어 사이트 /login?social=코드 로. 토큰을 주소에 싣지 않는다
 * 3. 화면이 POST ?account=oauth-redeem { code }
 *    - 연결된 회원이 있으면 로그인 토큰
 *    - 없고 그 이메일로 가입한 회원이 있으면 need: "link" (비밀번호로 한 번 로그인하면 연결. 이메일만 같다고 합치지 않는다)
 *    - 없으면 need: "signup" (사업자등록번호·회사명·연락처·동의를 받는 짧은 가입 화면 → POST ?account=oauth-signup)
 *
 * R2
 * - oauth/state/{state}.json, oauth/code/{code}.json : 잠깐 쓰는 값 (sealed.ts 로 암호화, 쓰면 바로 지운다)
 * - auth/social/{제공자}/{고유번호 해시}.json        : 제공자 계정 → { id: 회원 ID }
 * - members/{회원 ID}.json 의 social { naver: { sub, at, email } … }. 간편 가입 회원은 auth.pw 가 없다 (비밀번호는 마이페이지에서 정할 수 있다)
 */
import type { AdminBucket } from "./admin";
import { sameText } from "./security";

export type Provider = "naver" | "kakao" | "google";
export const PROVIDERS: Provider[] = ["naver", "kakao", "google"];
export const PROVIDER_NAME: Record<Provider, string> = { naver: "네이버", kakao: "카카오", google: "구글" };

export interface OAuthEnv {
  /** 네이버 개발자센터 애플리케이션 Client ID·Client Secret */
  NAVER_CLIENT_ID?: string;
  NAVER_CLIENT_SECRET?: string;
  /** 카카오 디벨로퍼스 REST API 키, 클라이언트 시크릿(켜 둔 경우), 어드민 키(탈퇴·연결 해제 때 카카오 연결 끊기, 선택) */
  KAKAO_REST_KEY?: string;
  KAKAO_CLIENT_SECRET?: string;
  KAKAO_ADMIN_KEY?: string;
  /** Google Cloud OAuth 클라이언트 ID·보안 비밀번호 */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ALLOWED_ORIGINS?: string;
  SITE_URL?: string;
}

export interface SocialProfile { p: Provider; sub: string; email: string; name: string; phone: string }
export interface OAuthState { p: Provider; mode: "login" | "link"; id?: string; back: string; next: string; exp: number; b?: string }
/** 가입 화면에서 시작하면 이미 동의한 계정도 제공자 정보 제공 동의 화면을 다시 보여 준다 (네이버 auth_type=reprompt, 구글 prompt=consent. 카카오는 다시 묻는 방법이 없어 새 항목만 묻는다) */
export type ConsentMode = boolean;
export type OAuthCode = ({ kind: "session"; id: string; p: Provider; exp: number } | ({ kind: "new"; exp: number } & SocialProfile)) & { b?: string };

/**
 * 간편 로그인을 시작한 브라우저 표시. 시작할 때 HttpOnly 쿠키(무작위 값)를 주고 그 해시를 state·코드의 b 에 적는다.
 * 돌아올 때(콜백)와 코드를 쓸 때 같은 브라우저인지 확인한다. 이 확인이 없으면 공격자가 자기 연결 주소를 회원에게 열게 해서
 * 회원의 카카오·네이버·구글 계정을 공격자 회원에 연결하거나, 회원을 공격자 계정으로 로그인시킬 수 있다
 */
export const OAUTH_COOKIE = "__Host-bm_o";
export const oauthCookieOf = (req: Request) => new RegExp(`(?:^|;\\s*)${OAUTH_COOKIE}=([0-9a-f]{48})(?:;|$)`).exec(req.headers.get("Cookie") ?? "")?.[1] ?? "";
export const oauthCookie = (v: string) => `${OAUTH_COOKIE}=${v}; Path=/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax`;
export const bindHash = async (v: string) => (v ? hex(await crypto.subtle.digest("SHA-256", enc.encode(`bidmate-oauth-bind:${v}`))) : "");
/** 이 서버가 사이트 도메인(COOKIE_SITE) 아래에 있으면 브라우저 확인이 꼭 있어야 한다 (표시 없이 시작한 것도 거절) */
export async function sameBrowser(req: Request, env: { COOKIE_SITE?: string }, b: string | undefined): Promise<boolean> {
  const site = (env.COOKIE_SITE ?? "").trim().toLowerCase();
  const host = new URL(req.url).hostname;
  if (!b) return !site || !(host === site || host.endsWith(`.${site}`));
  return sameText(b, await bindHash(oauthCookieOf(req)));
}

const STATE_MS = 10 * 60_000;
const CODE_MS = 15 * 60_000;
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
export const randomId = () => hex(crypto.getRandomValues(new Uint8Array(24)));

export const isProvider = (p: unknown): p is Provider => typeof p === "string" && (PROVIDERS as string[]).includes(p);

/** 키가 들어 있는 제공자만 화면에 버튼을 보인다 (키가 없으면 배포돼도 버튼이 나오지 않는다) */
export function enabledProviders(env: OAuthEnv): Provider[] {
  return PROVIDERS.filter((p) =>
    p === "naver" ? !!(env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET)
      : p === "kakao" ? !!env.KAKAO_REST_KEY
        : !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET));
}

export const socialKey = async (p: Provider, sub: string) => `auth/social/${p}/${hex(await crypto.subtle.digest("SHA-256", enc.encode(`bidmate-social:${p}:${sub}`)))}.json`;
export const stateKey = (s: string) => `oauth/state/${s}.json`;
export const codeKey = (c: string) => `oauth/code/${c}.json`;
const ID = /^[0-9a-f]{48}$/;
export const validId = (s: unknown): s is string => typeof s === "string" && ID.test(s);

/** 돌아올 사이트 주소: 허용한 사이트(ALLOWED_ORIGINS)만. 아니면 SITE_URL */
export function safeBack(env: OAuthEnv, back: unknown): string {
  const site = (env.SITE_URL ?? "https://bidmatrix.co.kr").replace(/\/$/, "");
  if (typeof back !== "string" || back.length > 200) return site;
  try {
    const u = new URL(back);
    const allowed = (env.ALLOWED_ORIGINS ?? "https://bidmatrix.co.kr").split(",").map((s) => s.trim()).filter(Boolean);
    if (!allowed.includes(u.origin) || !/^\/[\w\-/]*$/.test(u.pathname)) return site;
    return `${u.origin}${u.pathname}`.replace(/\/$/, "");
  } catch { return site; }
}
/** 로그인 뒤 갈 화면 (사이트 안 주소만. //숫자 처럼 다른 서버로 읽히는 주소는 받지 않는다) */
export const safeNext = (n: unknown) => (typeof n === "string" && /^\/(?!\/)[\w\-/]*(\?[\w\-=&%.]*)?$/.test(n) && n.length < 200 ? n : "");

export const callbackUrl = (req: Request, p: Provider) => `${new URL(req.url).origin}/oauth/${p}`;

/** 제공자 로그인 화면 주소 */
export function authorizeUrl(env: OAuthEnv, p: Provider, redirect: string, state: string, consent: ConsentMode = false): string {
  const q = (base: string, v: Record<string, string>) => `${base}?${new URLSearchParams(v).toString()}`;
  if (p === "naver") return q("https://nid.naver.com/oauth2.0/authorize", { response_type: "code", client_id: env.NAVER_CLIENT_ID!, redirect_uri: redirect, state, ...(consent ? { auth_type: "reprompt" } : {}) });
  if (p === "kakao") return q("https://kauth.kakao.com/oauth/authorize", { response_type: "code", client_id: env.KAKAO_REST_KEY!, redirect_uri: redirect, state });
  return q("https://accounts.google.com/o/oauth2/v2/auth", { response_type: "code", client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: redirect, scope: "openid email profile", state, prompt: consent ? "consent select_account" : "select_account" });
}

/** +82 10-1234-5678, 01012345678 → 010-1234-5678 */
export function normPhone(v: unknown): string {
  let d = String(v ?? "").replace(/[^\d+]/g, "");
  if (d.startsWith("+82")) d = `0${d.slice(3)}`;
  d = d.replace(/\D/g, "");
  if (/^01\d{8,9}$/.test(d)) return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  return "";
}

const form = (v: Record<string, string>) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" }, body: new URLSearchParams(v).toString() });

/** 받은 코드로 제공자 접근 토큰을 받고, 회원 정보를 읽는다 */
export async function fetchProfile(env: OAuthEnv, p: Provider, code: string, redirect: string, state: string, f: typeof fetch = fetch): Promise<SocialProfile> {
  let token = "";
  /** 제공자가 알려 준 오류 (invalid_client 등). 화면 안내에 붙여 원인을 알 수 있게 한다 */
  let why = "";
  const take = async (r: Response) => {
    const j = (await r.json().catch(() => ({}))) as { access_token?: string; error?: string; error_code?: string; error_description?: string };
    if (!j.access_token) why = String(j.error_code || j.error || `HTTP ${r.status}`).replace(/[^\w\-. ]/g, "").slice(0, 60);
    return String(j.access_token ?? "");
  };
  if (p === "naver") {
    const r = await f("https://nid.naver.com/oauth2.0/token", form({ grant_type: "authorization_code", client_id: env.NAVER_CLIENT_ID!, client_secret: env.NAVER_CLIENT_SECRET!, code, state }));
    token = await take(r);
  } else if (p === "kakao") {
    const v: Record<string, string> = { grant_type: "authorization_code", client_id: env.KAKAO_REST_KEY!, redirect_uri: redirect, code };
    if (env.KAKAO_CLIENT_SECRET) v.client_secret = env.KAKAO_CLIENT_SECRET;
    const r = await f("https://kauth.kakao.com/oauth/token", form(v));
    token = await take(r);
  } else {
    const r = await f("https://oauth2.googleapis.com/token", form({ grant_type: "authorization_code", client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirect, code }));
    token = await take(r);
  }
  if (!token) throw new Error(`token ${why}`.trim());
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  if (p === "naver") {
    const j = (await (await f("https://openapi.naver.com/v1/nid/me", auth)).json().catch(() => ({}))) as { resultcode?: string; response?: { id?: string; email?: string; name?: string; mobile?: string } };
    const r = j.response ?? {};
    if (j.resultcode !== "00" || !r.id) throw new Error(`profile ${j.resultcode ?? ""}`.trim());
    return { p, sub: String(r.id), email: String(r.email ?? ""), name: String(r.name ?? ""), phone: normPhone(r.mobile) };
  }
  if (p === "kakao") {
    const j = (await (await f("https://kapi.kakao.com/v2/user/me", auth)).json().catch(() => ({}))) as {
      id?: number | string; properties?: { nickname?: string };
      kakao_account?: { email?: string; is_email_valid?: boolean; is_email_verified?: boolean | string; name?: string; phone_number?: string; profile?: { nickname?: string } };
    };
    if (!j.id) throw new Error("profile");
    const a = j.kakao_account ?? {};
    const email = a.email && a.is_email_valid === true && a.is_email_verified === true ? a.email : "";
    return { p, sub: String(j.id), email, name: String(a.name ?? a.profile?.nickname ?? j.properties?.nickname ?? ""), phone: normPhone(a.phone_number) };
  }
  const j = (await (await f("https://openidconnect.googleapis.com/v1/userinfo", auth)).json().catch(() => ({}))) as { sub?: string; email?: string; email_verified?: boolean; name?: string };
  if (!j.sub) throw new Error("profile");
  return { p, sub: String(j.sub), email: j.email && String(j.email_verified) === "true" ? j.email : "", name: String(j.name ?? ""), phone: "" };
}

/** 카카오 연결 끊기 (어드민 키가 있을 때만, 실패해도 넘어간다). 탈퇴·연결 해제 때 */
export async function kakaoUnlink(env: OAuthEnv, sub: string): Promise<void> {
  if (!env.KAKAO_ADMIN_KEY || !/^\d+$/.test(sub)) return;
  await fetch("https://kapi.kakao.com/v1/user/unlink", {
    method: "POST",
    headers: { Authorization: `KakaoAK ${env.KAKAO_ADMIN_KEY}`, "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
    body: new URLSearchParams({ target_id_type: "user_id", target_id: sub }).toString(),
  }).catch(() => undefined);
}

/** 회원 기록의 연결된 간편 로그인 */
export type SocialLinks = Partial<Record<Provider, { sub: string; at: string; email?: string }>>;
export const socialOf = (rec: Record<string, unknown>): SocialLinks => (rec.social && typeof rec.social === "object" ? (rec.social as SocialLinks) : {});
/**
 * 한 회원에 간편 로그인은 하나만 (사용자 규칙 2026-12-30). 이미 다른 제공자가 연결돼 있으면 그 제공자, 아니면 null.
 * 다른 것으로 바꾸려면 회원정보에서 연결을 해제한 뒤 새로 연결한다
 */
export const otherLinked = (rec: Record<string, unknown>, p: Provider): Provider | null =>
  (Object.keys(socialOf(rec)) as Provider[]).find((x) => x !== p && isProvider(x) && socialOf(rec)[x]?.sub) ?? null;
export const ONE_ONLY = (has: Provider) => `간편 로그인은 네이버·카카오·구글 중 하나만 연결할 수 있습니다. 이 계정은 ${PROVIDER_NAME[has]}로 연결되어 있습니다. 다른 것으로 바꾸려면 마이페이지 회원정보에서 ${PROVIDER_NAME[has]} 연결을 해제한 뒤 연결해 주세요.`;
/** 화면에 보이는 연결 정보 (제공자 고유번호는 빼고) */
export const socialView = (rec: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(socialOf(rec)).map(([k, v]) => [k, { at: v?.at ?? "", email: v?.email ?? "" }])) as Partial<Record<Provider, { at: string; email: string }>>;

/** 탈퇴: 간편 로그인 색인을 지운다 (그 회원을 가리킬 때만) */
export async function deleteSocialIndex(bucket: AdminBucket, rec: Record<string, unknown>, id: string) {
  for (const [p, v] of Object.entries(socialOf(rec))) {
    if (!v?.sub || !isProvider(p)) continue;
    const k = await socialKey(p, v.sub);
    const o = await bucket.get(k);
    if (!o) continue;
    try {
      const cur = JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as { id?: string };
      if (cur.id === id) await bucket.delete(k);
    } catch { await bucket.delete(k); }
  }
}

/** 제공자에서 돌아오는 주소 처리 결과 화면으로 보내기 */
export const redirect = (to: string) => new Response(null, { status: 302, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/** 매일 예약 작업: 쓰지 않고 남은 간편 로그인 임시 값(state·code)을 지운다 */
export async function purgeOAuth(bucket: AdminBucket): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "oauth/", cursor, limit: 1000 });
    for (const o of r.objects) {
      const v = await bucket.get(o.key).catch(() => null);
      let exp = 0;
      try { exp = Number((JSON.parse(new TextDecoder().decode(await v!.arrayBuffer())) as { exp?: number }).exp ?? 0); } catch { /* 깨진 값은 지운다 */ }
      if (exp < Date.now()) { await bucket.delete(o.key); n++; }
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return n;
}
