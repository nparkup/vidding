/**
 * 정체를 숨긴 수집 로봇의 IP 자동 차단 (사용자 요청 2026-12-28).
 * 사람 브라우저라면 나올 수 없는 신호만 쓴다. 회사·통신사처럼 여러 사람이 같은 IP를 쓰는 곳을 잘못 막지 않으려고
 * 애매한 신호는 1시간 안에 여러 번 쌓여야 막고, 로그인한 회원의 요청은 세지도 막지도 않는다.
 *
 * - trap    : 화면에 보이지 않고 robots.txt 로 금지한 함정 주소(TRAP_PATH)를 열었다
 * - auto    : 자동 조종 브라우저다 (사이트 화면이 navigator.webdriver 를 보고 알려 준다, src/components/IpGate.tsx)
 * - fakebot : 구글·빙 검색 로봇이라고 하지만 그 회사 회선이 아니다
 * - fakeua  : 크롬이라고 하지만 크롬이 늘 보내는 값(Sec-Fetch-*, Sec-CH-UA)이 없다, 또는 브라우저 이름이 비어 있다
 * - flood   : 1시간에 10분 넘게 요청 한도를 계속 넘었다
 *
 * 기록은 Durable Object Metrics 의 bots 표 (metrics.ts). 처음 7일, 다시 걸리면 30일 막는다. IPv6 는 /64 로 막는다(netKey).
 * 관리자가 풀어 준 IP와 관리자가 로그인한 IP는 30일 동안 다시 자동 차단하지 않는다.
 *
 * 비밀값 CF_FIREWALL_TOKEN 이 있으면 Cloudflare 존의 IP 접근 규칙에도 넣어 사이트 화면·자료 파일까지 막는다 (syncZone).
 * 없으면 중계 서버 요청과 사이트 화면(IpGate)만 막는다.
 */
import { metricsStub, type MetricsNs } from "./metrics";
import { netKey } from "./security";

export type BotWhy = "trap" | "auto" | "fakebot" | "fakeua" | "flood";
/** 1시간 안에 이만큼 쌓이면 막는다 */
const NEED: Record<BotWhy, number> = { trap: 1, auto: 1, fakebot: 1, fakeua: 10, flood: 10 };
export const TRAP_PATH = "/archive/bid-list";

export interface BotRow {
  ip: string; state: "block" | "free"; why: BotWhy | "admin"; ua: string; country: string; org: string; path: string;
  first: number; last: number; until: number; times: number; hits: number; cf: string;
}
interface CfInfo { asn?: number; asOrganization?: string; country?: string }
const cfOf = (req: Request) => (req as unknown as { cf?: CfInfo }).cf ?? {};
export const ipKeyOf = (req: Request) => netKey(req.headers.get("CF-Connecting-IP") ?? "");

const post = async <T>(ns: MetricsNs, path: string, body: unknown) =>
  (await (await metricsStub(ns).fetch(`https://metrics${path}`, { method: "POST", body: JSON.stringify(body) })).json()) as T;

let cache: { at: number; ips: Set<string> } | null = null;
/** 지금 막는 IP들. 한 인스턴스 안에서 30초 동안 다시 읽지 않는다. 저장소가 안 되면 막지 않는다 */
async function active(ns: MetricsNs): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < 30_000) return cache.ips;
  let ips = cache?.ips ?? new Set<string>();
  try { ips = new Set(((await (await metricsStub(ns).fetch("https://metrics/bots")).json()) as { ips: string[] }).ips); } catch { /* 앞서 읽은 목록 */ }
  cache = { at: Date.now(), ips };
  return ips;
}

/** 자동 차단된 IP인지. 막힌 IP의 요청 수는 인스턴스마다 1분에 한 번만 모아 적는다 */
const hitBuf = new Map<string, { n: number; at: number }>();
export async function botBlocked(req: Request, ns: MetricsNs | undefined, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<boolean> {
  const ip = ipKeyOf(req);
  if (!ns || !ip || !(await active(ns)).has(ip)) return false;
  if (hitBuf.size > 2000) hitBuf.clear();
  const b = hitBuf.get(ip) ?? { n: 0, at: 0 };
  b.n++;
  if (Date.now() - b.at > 60_000) {
    ctx.waitUntil(post(ns, "/bot-hit", { ip, n: b.n }).catch(() => undefined));
    b.n = 0;
    b.at = Date.now();
  }
  hitBuf.set(ip, b);
  return true;
}

/** 의심 신호 하나를 적는다. 이 신호로 막혔으면 true */
export async function reportBot(req: Request, ns: MetricsNs | undefined, why: BotWhy, zone: ZoneEnv, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<boolean> {
  const ip = ipKeyOf(req);
  if (!ns || !ip) return false;
  const cf = cfOf(req);
  const u = new URL(req.url);
  try {
    const r = await post<{ blocked: boolean; fresh?: boolean }>(ns, "/bot", {
      ip, why, need: NEED[why], ua: req.headers.get("User-Agent") ?? "", country: cf.country ?? "", org: cf.asOrganization ?? "",
      // 조회 값(사업자번호 등)은 남기지 않고 어떤 조회였는지 이름만
      path: u.pathname === "/" ? [...u.searchParams.keys()].slice(0, 1).map((k) => `?${k}`).join("") || "/" : u.pathname,
    });
    if (r.blocked) (cache ??= { at: 0, ips: new Set() }).ips.add(ip);
    if (r.fresh) ctx.waitUntil(syncZone(ns, zone).catch(() => undefined));
    return r.blocked;
  } catch { return false; }
}

/** 요청 헤더만 보고 알 수 있는 거짓말 */
export function headerSign(req: Request): "fakebot" | "fakeua" | "search" | null {
  const ua = req.headers.get("User-Agent") ?? "";
  const asn = cfOf(req).asn;
  const g = /Googlebot|AdsBot-Google/i.test(ua), b = /bingbot/i.test(ua);
  if (g || b) return asn === undefined ? null : asn === (g ? 15169 : 8075) ? "search" : "fakebot";
  if (!ua.trim()) return "fakeua";
  // 앱 안의 안드로이드 웹뷰(; wv)는 헤더가 다를 수 있어 보지 않는다. 아이폰 크롬은 CriOS 라 여기 걸리지 않는다
  const v = Number(/ Chrome\/(\d+)/.exec(ua)?.[1] ?? 0);
  if (v >= 90 && !/; wv\)/.test(ua) && !req.headers.has("Sec-Fetch-Site") && !req.headers.has("Sec-Fetch-Mode") && !req.headers.has("Sec-CH-UA")) return "fakeua";
  return null;
}

/**
 * 함정 주소를 스스로 따라왔는지. 남의 사이트가 방문자 브라우저로 이 주소를 부르게 해서 엉뚱한 사람을 막지 못하게,
 * 브라우저가 보낸 요청이면 우리 사이트 화면에서 누른 것만 센다. 미리 읽기도 세지 않는다
 */
export function trapSprung(req: Request): boolean {
  if (/prefetch|prerender|preview/i.test(`${req.headers.get("Sec-Purpose") ?? ""} ${req.headers.get("Purpose") ?? ""}`)) return false;
  const site = req.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-site" || site === "same-origin";
  // Sec-Fetch-Site 를 보내지 않는 예전 사파리·파이어폭스 사람은 세지 않는다
  return !/ Version\/\d+.* Safari\/| Firefox\//.test(req.headers.get("User-Agent") ?? "");
}

const floodSeen = new Map<string, number>();
/** 한도를 넘긴 IP를 1분에 한 번만 센다 → 10번이면 10분 넘게 이어진 것 */
export function floodMinute(ip: string): boolean {
  const m = Math.floor(Date.now() / 60_000);
  if (floodSeen.get(ip) === m) return false;
  if (floodSeen.size > 5000) floodSeen.clear();
  floodSeen.set(ip, m);
  return true;
}

export const botRows = async (ns: MetricsNs) => ((await (await metricsStub(ns).fetch("https://metrics/bots?all=1")).json()) as { rows: BotRow[] }).rows;
/** 차단을 풀고 30일 동안 다시 자동 차단하지 않는다 */
export async function freeBot(ns: MetricsNs, ip: string, why: "admin" | "" = ""): Promise<void> {
  await post(ns, "/bot-free", { ip, why, ms: 30 * 86400_000 });
  cache?.ips.delete(ip);
}

// ---- Cloudflare 존 IP 접근 규칙 ----
export interface ZoneEnv { CF_FIREWALL_TOKEN?: string; COOKIE_SITE?: string }
const CF = "https://api.cloudflare.com/client/v4";
let zoneId = "";
/** 새로 막은 IP는 존에 넣고, 풀렸거나 기한이 지난 IP는 존에서 뺀다. 한 번에 30개까지(무료 요금제 요청당 바깥 호출 50개) */
export async function syncZone(ns: MetricsNs | undefined, env: ZoneEnv): Promise<void> {
  if (!ns || !env.CF_FIREWALL_TOKEN || !env.COOKIE_SITE) return;
  const h = { Authorization: `Bearer ${env.CF_FIREWALL_TOKEN}`, "Content-Type": "application/json" };
  if (!zoneId) {
    const r = (await (await fetch(`${CF}/zones?name=${env.COOKIE_SITE}`, { headers: h })).json()) as { result?: { id: string }[] };
    zoneId = r.result?.[0]?.id ?? "";
    if (!zoneId) { console.log("Cloudflare 존을 찾지 못함 (CF_FIREWALL_TOKEN 권한 확인)"); return; }
  }
  const base = `${CF}/zones/${zoneId}/firewall/access_rules/rules`;
  const now = Date.now();
  const on = (r: BotRow) => r.state === "block" && r.until > now;
  const todo = (await botRows(ns)).filter((r) => on(r) !== !!r.cf).slice(0, 30);
  for (const r of todo) {
    if (r.cf) {
      const d = await fetch(`${base}/${r.cf}`, { method: "DELETE", headers: h });
      if (d.ok || d.status === 404) await post(ns, "/bot-cf", { ip: r.ip, cf: "" });
      continue;
    }
    const target = r.ip.includes("/") ? "ip_range" : "ip";
    const a = await fetch(base, { method: "POST", headers: h, body: JSON.stringify({ mode: "block", configuration: { target, value: r.ip }, notes: `bidmatrix auto ${r.why}` }) });
    const j = (await a.json().catch(() => ({}))) as { result?: { id?: string }; errors?: { code?: number; message?: string }[] };
    if (a.ok && j.result?.id) await post(ns, "/bot-cf", { ip: r.ip, cf: j.result.id });
    else console.log(`존 차단 규칙 추가 실패 ${a.status} ${j.errors?.[0]?.code ?? ""}`);
  }
}
