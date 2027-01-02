/**
 * 관리자 기능 앞의 Cloudflare Access 로그인 확인 (사용자 결정 2027-01-02).
 *
 * - 관리자는 먼저 {중계 서버}/admin-gate 로 간다. 이 주소는 Cloudflare Access 가 지키고 있어, 정해 둔 이메일로 확인해야 들어온다.
 *   들어온 요청에는 Cloudflare 가 서명한 확인서(Cf-Access-Jwt-Assertion)가 붙는다. 서명·대상·기한을 직접 확인한 뒤
 *   이 브라우저에 HttpOnly 쿠키(__Host-bm_g, 12시간)를 주고 관리자 화면으로 돌려보낸다
 * - 그 쿠키가 없으면 관리자 아이디·비밀번호·인증 앱 코드가 모두 맞아도 관리자 기능(?admin=)을 쓸 수 없다
 * - ACCESS_TEAM(팀 이름)·ACCESS_AUD(애플리케이션 대상 값, 비밀값 아님, wrangler.toml)이 둘 다 있을 때만 켜진다.
 *   Cloudflare 로그인에 문제가 생겨 들어올 수 없으면 두 값을 비우고 배포하면 예전처럼 아이디·비밀번호와 인증 앱으로 들어온다
 */
export interface AccessEnv { ACCESS_TEAM?: string; ACCESS_AUD?: string; ADMIN_PASSWORD?: string; SITE_URL?: string; MEMBER_SECRET?: string }

export const GATE_PATH = "/admin-gate";
const COOKIE = "__Host-bm_g";
const GATE_MS = 12 * 3600_000;
const te = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const team = (env: AccessEnv) => (env.ACCESS_TEAM ?? "").trim().toLowerCase();
const aud = (env: AccessEnv) => (env.ACCESS_AUD ?? "").trim();

export const accessOn = (env: AccessEnv) => /^[a-z0-9-]{1,63}$/.test(team(env)) && /^[0-9a-f]{64}$/.test(aud(env));

type Jwk = JsonWebKey & { kid?: string };
let certs: { team: string; at: number; keys: Jwk[] } | null = null;
async function keyOf(env: AccessEnv, kid: string): Promise<CryptoKey | null> {
  const t = team(env);
  const pick = () => (certs?.team === t ? certs.keys.find((k) => k.kid === kid) : undefined);
  // 열쇠는 6주마다 바뀐다. 모르는 번호면 다시 받되 1분에 한 번까지만
  if (!certs || certs.team !== t || Date.now() - certs.at > 3600_000 || (!pick() && Date.now() - certs.at > 60_000)) {
    const r = await fetch(`https://${t}.cloudflareaccess.com/cdn-cgi/access/certs`);
    if (!r.ok) throw new Error(`access certs ${r.status}`);
    certs = { team: t, at: Date.now(), keys: ((await r.json()) as { keys?: Jwk[] }).keys ?? [] };
  }
  const k = pick();
  return k ? crypto.subtle.importKey("jwk", { kty: k.kty, n: k.n, e: k.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]) : null;
}

/** Cloudflare 가 서명한 확인서인지: 서명(RS256)·발급한 팀·이 애플리케이션·기한을 모두 본다 */
export async function accessJwtOk(env: AccessEnv, jwt: string): Promise<boolean> {
  const p = jwt.split(".");
  if (p.length !== 3 || jwt.length > 8000) return false;
  try {
    const head = JSON.parse(new TextDecoder().decode(unb64(p[0]))) as { alg?: string; kid?: string };
    if (head.alg !== "RS256" || !head.kid) return false;
    const key = await keyOf(env, head.kid);
    if (!key || !(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64(p[2]) as unknown as BufferSource, te.encode(`${p[0]}.${p[1]}`)))) return false;
    const c = JSON.parse(new TextDecoder().decode(unb64(p[1]))) as { aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: string };
    const now = Date.now() / 1000;
    return [c.aud].flat().includes(aud(env)) && c.iss === `https://${team(env)}.cloudflareaccess.com` && typeof c.exp === "number" && c.exp > now && (c.nbf ?? 0) <= now + 60 && !!c.email;
  } catch { return false; }
}

async function sign(env: AccessEnv, exp: number): Promise<string> {
  const k = await crypto.subtle.importKey("raw", te.encode(`bidmate-gate:${aud(env)}:${env.MEMBER_SECRET ?? ""}:${env.ADMIN_PASSWORD ?? ""}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, te.encode(`g1.${exp}`)));
}

/** 이 브라우저가 Cloudflare 로그인을 거쳤는지. 꺼져 있으면 언제나 true */
export async function accessPassed(req: Request, env: AccessEnv): Promise<boolean> {
  if (!accessOn(env)) return true;
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d{13})\\.([0-9a-f]{64})(?:;|$)`).exec(req.headers.get("Cookie") ?? "");
  if (!m || Number(m[1]) < Date.now()) return false;
  const s = await sign(env, Number(m[1]));
  let d = 0;
  for (let i = 0; i < 64; i++) d |= s.charCodeAt(i) ^ m[2].charCodeAt(i);
  return d === 0;
}

/** /admin-gate: Access 를 거쳐 온 브라우저에 쿠키를 주고 관리자 화면으로 보낸다 */
export async function handleGate(req: Request, env: AccessEnv): Promise<Response> {
  const back = `${(env.SITE_URL ?? "https://bidmatrix.co.kr").replace(/\/$/, "")}/admin`;
  const go = (q: string, extra: Record<string, string> = {}) => new Response(null, { status: 303, headers: { Location: `${back}?gate=${q}`, "Cache-Control": "no-store", ...extra } });
  if (req.method !== "GET") return new Response(null, { status: 405 });
  if (!accessOn(env)) return go("off");
  if (!(await accessJwtOk(env, req.headers.get("Cf-Access-Jwt-Assertion") ?? ""))) return go("fail");
  const exp = Date.now() + GATE_MS;
  return go("ok", { "Set-Cookie": `${COOKIE}=${exp}.${await sign(env, exp)}; Path=/; Max-Age=${GATE_MS / 1000}; Secure; HttpOnly; SameSite=Strict` });
}
