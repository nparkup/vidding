/**
 * 중계 서버 보안 도구 (2026-11 보안 점검 후속).
 *
 * - 요청 제한: wrangler.toml [[ratelimits]] 바인딩(Workers Rate Limiting). IP마다 1분 단위로 센다. 바인딩이 없으면(로컬 등) 막지 않는다.
 * - 비밀번호·인증 코드 시도 제한(takeTry), 회원별·전체 하루 한도(takeDaily): Durable Object 하나가 차례로 세므로 동시에 몰아 보내도 정확하다.
 * - Anthropic 하루 상한: 배점표 판독·같은 사업 판정이 새로 Claude를 부를 때만 센다 (전체 AI_DAILY_LIMIT, 회원마다 AI_MEMBER_DAILY).
 *   여러 IP로 나눠 불러도 하루 비용이 상한을 넘지 않게 한다 (기본 1,500회, 변수 AI_DAILY_LIMIT).
 * - 관리자 2단계 인증(TOTP, RFC 6238): 30초마다 바뀌는 6자리. 비밀값은 R2 config/admin-totp.json.
 *   휴대폰을 잃어버렸으면 Cloudflare 대시보드 R2 bidmate-awards 에서 config/admin-totp.json 을 지우면 꺼진다.
 * - 응답 보안 헤더: 모든 응답에 붙인다 (JSON API라 다른 사이트 화면에 끼워 넣거나 스크립트로 해석할 일이 없다).
 */

import { metricsStub, type MetricsNs } from "./metrics";

export interface RateLimiter { limit(o: { key: string }): Promise<{ success: boolean }> }

export const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

/** 응답에 보안 헤더를 더한다 (이미 있는 값은 그대로) */
export function withSecurityHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  return out;
}

/** 요청 제한에 걸렸으면 true. 바인딩이 없거나 확인이 실패하면 막지 않는다 */
export async function overLimit(rl: RateLimiter | undefined, key: string): Promise<boolean> {
  if (!rl) return false;
  try { return !(await rl.limit({ key })).success; } catch { return false; }
}

/**
 * 요청 제한에 쓰는 접속 주소. IPv6 는 한 회선이 /64(주소 2의 64제곱 개)를 통째로 받으므로 앞 네 묶음으로 센다
 * (끝자리만 바꿔 가며 제한을 피하지 못하게). IPv4 는 그대로
 */
export function netKey(ip: string): string {
  if (!ip.includes(":")) return ip;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  const [head, tail] = ip.toLowerCase().split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** 두 비밀 문자열을 끝까지 비교한다 (응답 시간으로 맞힌 글자 수를 알 수 없게) */
export function sameText(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * GitHub 작업(메일·이상 접근 알림)이 회원 목록·지표를 부를 때 쓰는 키 = sha256("bidmate-{이름}:{관리자 비밀번호}:{MEMBER_KEY}").
 * 무작위 값인 MEMBER_KEY 를 섞는다: 비밀번호만으로 만들면 비밀번호를 하나씩 넣어 보는 것으로 2단계 인증 없이 회원 목록을 받을 수 있다.
 * mail.yml·alerts.yml 이 같은 식으로 만든다. MEMBER_KEY 가 없는 환경에서는 예전 식
 */
export async function jobKey(env: { ADMIN_PASSWORD?: string; MEMBER_KEY?: string }, name: "mail" | "health"): Promise<string> {
  if (!env.ADMIN_PASSWORD) return "";
  const mk = (env.MEMBER_KEY ?? "").trim();
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`bidmate-${name}:${env.ADMIN_PASSWORD}${mk ? `:${mk}` : ""}`));
  return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, "0")).join("");
}

/** 한 번에 받는 요청 본문 한도. 가장 큰 정상 요청(입찰점수 예측 결과 저장 30만 자, 한글 3바이트)보다 조금 크게 */
export const BODY_MAX_BYTES = 1_000_000;
/** 본문을 한도까지만 읽는다. 넘으면 null (다 받기 전에 끊어 메모리를 지킨다) */
export async function readBodyCapped(req: Request, max = BODY_MAX_BYTES): Promise<Uint8Array | null> {
  if (Number(req.headers.get("Content-Length") ?? 0) > max) return null;
  if (!req.body) return new Uint8Array();
  const rd = req.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { await rd.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

interface Bucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: string, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
}
const readJson = async <T>(b: Bucket, key: string): Promise<T | null> => {
  const o = await b.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T; } catch { return null; }
};
const putJson = (b: Bucket, key: string, v: unknown) => b.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });
export const kstDate = (t = Date.now()) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);

const metricsPost = async (ns: MetricsNs, path: string, body: unknown) =>
  (await (await metricsStub(ns).fetch(`https://metrics${path}`, { method: "POST", body: JSON.stringify(body) })).json()) as { ok?: boolean };

/** 하루 한도에서 하나를 쓴다. 남았으면 true. 저장소가 없거나 안 되면 null */
export async function takeDaily(ns: MetricsNs | undefined, key: string, limit: number): Promise<boolean | null> {
  if (!ns) return null;
  try { return (await metricsPost(ns, "/take", { key, limit })).ok !== false; } catch { return null; }
}

/** Anthropic 하루 상한. 남았으면 하나를 쓰고 true, 넘었으면 false. Durable Object 가 없으면 R2 로 센다 */
export async function takeAiBudget(ns: MetricsNs | undefined, bucket: Bucket | undefined, limitVar: string | undefined): Promise<boolean> {
  const limit = Number(limitVar) > 0 ? Number(limitVar) : 1500;
  const r = await takeDaily(ns, "ai:all", limit);
  if (r !== null) return r;
  if (!bucket) return true;
  const key = `ops/ai-daily/${kstDate()}.json`;
  const cur = (await readJson<{ n?: number }>(bucket, key))?.n ?? 0;
  if (cur >= limit) return false;
  await putJson(bucket, key, { n: cur + 1, limit });
  return true;
}

/**
 * 비밀번호·인증 코드를 확인하기 전에 시도 한 번을 쓴다. ms 안에 max 번을 다 썼으면 false (확인하지 말고 거절한다).
 * 맞으면 clearTry 로 지운다. Durable Object 가 없거나 안 되면 R2 auth/fail/ 로 센다
 */
export async function takeTry(ns: MetricsNs | undefined, bucket: Bucket, key: string, max: number, ms: number): Promise<boolean> {
  if (ns) { try { return (await metricsPost(ns, "/try", { key, max, ms })).ok !== false; } catch { /* R2 로 센다 */ } }
  const k = await tryKey(key);
  const f = await readJson<{ n: number; until: number }>(bucket, k);
  const live = !!f && f.until > Date.now();
  const n = live ? f.n : 0;
  if (n >= max) return false;
  await putJson(bucket, k, { n: n + 1, until: live && n + 1 < max ? f.until : Date.now() + ms });
  return true;
}
export async function clearTry(ns: MetricsNs | undefined, bucket: Bucket, key: string): Promise<void> {
  if (ns) { try { await metricsPost(ns, "/try", { key, clear: true }); return; } catch { /* R2 */ } }
  await bucket.delete(await tryKey(key));
}
const tryKey = async (key: string) => `auth/fail/${await sha(`bidmate-try:${key}`)}.json`;

// ---- 관리자 로그인 실패 잠금 (IP마다 15분에 5번) ----
const FAIL_MAX = 5;
const FAIL_WINDOW = 15 * 60_000;
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))).map((x) => x.toString(16).padStart(2, "0")).join("");
const failKey = async (ip: string) => `auth/admin-fail/${(await sha(`bidmate-admin-fail:${netKey(ip)}`)).slice(0, 32)}.json`;
export async function adminLocked(bucket: Bucket, ip: string): Promise<boolean> {
  const f = await readJson<{ until?: number }>(bucket, await failKey(ip));
  return !!f?.until && f.until > Date.now();
}
export async function adminFail(bucket: Bucket, ip: string): Promise<void> {
  const k = await failKey(ip);
  const f = await readJson<{ n: number; first: number }>(bucket, k);
  const fresh = !f || Date.now() - f.first > FAIL_WINDOW;
  const n = fresh ? 1 : f.n + 1;
  await putJson(bucket, k, { n, first: fresh ? Date.now() : f.first, ...(n >= FAIL_MAX ? { until: Date.now() + FAIL_WINDOW } : {}) });
}
export const adminFailClear = async (bucket: Bucket, ip: string) => { await bucket.delete(await failKey(ip)); };

// ---- TOTP ----
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(bytes: Uint8Array): string {
  let bits = 0, val = 0, out = "";
  for (const b of bytes) {
    val = (val << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function unbase32(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, val = 0;
  const out: number[] = [];
  for (const c of clean) {
    val = (val << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
export async function totpAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", unbase32(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new Uint8Array(8);
  let x = step;
  for (let i = 7; i >= 0; i--) { msg[i] = x & 255; x = Math.floor(x / 256); }
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}
/** 코드가 맞는 30초 구간 번호. 앞뒤 30초까지 허용한다 (휴대폰 시계가 조금 틀려도 되게). 안 맞으면 null */
export async function totpStep(secret: string, code: string, now = Date.now()): Promise<number | null> {
  const c = code.replace(/\D/g, "");
  if (c.length !== 6) return null;
  const step = Math.floor(now / 30_000);
  let hit: number | null = null;
  for (const d of [-1, 0, 1]) if (sameText(await totpAt(secret, step + d), c)) hit = step + d;
  return hit;
}
export const totpOk = async (secret: string, code: string, now = Date.now()) => (await totpStep(secret, code, now)) !== null;
export const newTotpSecret = () => base32(crypto.getRandomValues(new Uint8Array(20)));

export interface AdminTotp { secret: string; on: boolean; at: string }
export const TOTP_KEY = "config/admin-totp.json";
let totpCache: { at: number; v: AdminTotp | null } | null = null;
export async function readTotp(bucket: Bucket, fresh = false): Promise<AdminTotp | null> {
  if (!fresh && totpCache && Date.now() - totpCache.at < 30_000) return totpCache.v;
  const v = await readJson<AdminTotp>(bucket, TOTP_KEY);
  totpCache = { at: Date.now(), v: v && /^[A-Z2-7]{16,}$/.test(v.secret) ? v : null };
  return totpCache.v;
}
export async function writeTotp(bucket: Bucket, v: AdminTotp | null) {
  if (v) await putJson(bucket, TOTP_KEY, v); else await bucket.delete(TOTP_KEY);
  totpCache = { at: Date.now(), v };
}

// ---- Cloudflare Turnstile (로봇 확인) ----
/**
 * 가입·로그인·비밀번호 처음 정하기 요청의 Turnstile 토큰을 Cloudflare에 확인한다.
 * Worker 비밀값 TURNSTILE_SECRET 이 없으면 확인하지 않는다(키를 넣기 전에도 사이트가 멈추지 않게).
 * 화면은 저장소 변수 TURNSTILE_SITE_KEY → NEXT_PUBLIC_TURNSTILE_SITE_KEY 로 위젯을 띄운다 (src/components/Turnstile.tsx).
 */
export async function turnstileOk(secret: string | undefined, token: unknown, ip: string): Promise<boolean> {
  return (await turnstileCheck(secret, token, ip)) === "";
}

/** turnstileOk 와 같고, 통과하지 못한 이유를 돌려준다 ("" = 통과). missing = 화면이 토큰을 보내지 않음, 그 밖에는 Cloudflare error-codes */
export async function turnstileCheck(secret: string | undefined, token: unknown, ip: string): Promise<string> {
  if (!secret) return "";
  const t = typeof token === "string" ? token : "";
  if (!t) return "missing";
  if (t.length > 4096) return "too-long";
  try {
    const body = new FormData();
    body.append("secret", secret);
    body.append("response", t);
    if (ip) body.append("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const j = (await r.json()) as { success?: boolean; "error-codes"?: string[] };
    if (j.success === true) return "";
    return (j["error-codes"] ?? []).join(",") || "failed";
  } catch {
    return "unreachable";
  }
}
