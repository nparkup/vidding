/** 관리자 세션 토큰 (Edge/Node 공용, Web Crypto 사용) */
export const ADMIN_COOKIE = "ip_admin";

const DEV_PASSWORD = "admin1234";
const PROD = process.env.NODE_ENV === "production";

/** 운영 환경에서 비밀번호·서명 키가 없으면 기본값으로 열어 두지 않고 멈춘다 (개발에서만 기본값) */
export function adminPassword(): string {
  const v = process.env.ADMIN_PASSWORD;
  if (!v && PROD) throw new Error("ADMIN_PASSWORD 가 없습니다.");
  return v || DEV_PASSWORD;
}

/** 두 비밀 문자열을 끝까지 비교한다 (응답 시간으로 맞힌 글자 수를 알 수 없게) */
export function sameText(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function sessionToken(): Promise<string> {
  const secret = process.env.ADMIN_SESSION_SECRET || (PROD ? "" : "dev-only-secret");
  if (!secret) throw new Error("ADMIN_SESSION_SECRET 이 없습니다.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`admin:${adminPassword()}`));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function usingDevPassword(): boolean {
  return !process.env.ADMIN_PASSWORD;
}
