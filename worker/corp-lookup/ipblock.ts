/**
 * 특정 IP 접속 차단 (사용자 요청 2026-12-07). 관리자 화면에서 IP·대역을 넣으면 그 곳에서 오는 중계 서버 요청을 403 으로 막는다.
 * 사이트(정적 페이지)는 처음 열 때 ?ipcheck=1 을 물어 차단이면 안내 화면만 보여 준다 (src/components/IpGate.tsx).
 *
 * 저장: R2 config/ipblock.json { rules: [{ ip, memo, at }], updatedAt }
 * 규칙 형식: 1.2.3.4 · 1.2.3.0/24 · 1.2.3.* (= /24) · 1.2.* (= /16) · IPv6 주소 · IPv6/길이
 * 관리자 요청(?admin=)·결제 알림·메일 작업은 막지 않는다 (관리자가 자기 IP를 잘못 넣어도 풀 수 있게).
 */

export interface IpRule { ip: string; memo: string; at: string }
export interface IpBlockFile { rules: IpRule[]; updatedAt?: string }

interface Bucket { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>; put(key: string, value: string, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown> }

export const IPBLOCK_KEY = "config/ipblock.json";
export const IPBLOCK_MAX = 500;

/** IPv4 → 32비트, IPv6 → 128비트 정수. 잘못된 주소는 null */
export function ipBits(ip: string): { v: 4 | 6; n: bigint } | null {
  const s = ip.trim().toLowerCase();
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    const p = s.split(".").map(Number);
    if (p.some((x) => x > 255)) return null;
    return { v: 4, n: p.reduce((a, x) => (a << 8n) | BigInt(x), 0n) };
  }
  if (!s.includes(":") || !/^[0-9a-f:.]+$/.test(s)) return null;
  let head = s;
  let tail4: bigint[] = [];
  // ::ffff:1.2.3.4 처럼 끝이 IPv4 인 주소
  const m4 = s.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (m4) {
    const v4 = ipBits(m4[2]);
    if (!v4) return null;
    head = m4[1].endsWith("::") ? m4[1] : m4[1].slice(0, -1);
    tail4 = [v4.n >> 16n, v4.n & 0xffffn];
  }
  const parts = head.split("::");
  if (parts.length > 2) return null;
  const hx = (x: string) => (x ? x.split(":") : []);
  const a = hx(parts[0]);
  const b = parts.length === 2 ? hx(parts[1]) : [];
  if ([...a, ...b].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const fill = 8 - tail4.length - a.length - b.length;
  if (parts.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...a.map((g) => BigInt(parseInt(g, 16))), ...Array(parts.length === 2 ? fill : 0).fill(0n), ...b.map((g) => BigInt(parseInt(g, 16))), ...tail4];
  return { v: 6, n: groups.reduce((acc, g) => (acc << 16n) | g, 0n) };
}

/** 규칙 하나를 다듬는다: '1.2.3.*' → '1.2.3.0/24', 대역은 앞부분만 남긴 주소로. 잘못되면 null */
export function normRule(raw: string): string | null {
  let s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  // 별표: 1.2.3.* → /24, 1.2.*.* 또는 1.2.* → /16, 1.* → /8
  if (/^\d{1,3}(\.(\d{1,3}|\*)){0,3}(\.\*)?$/.test(s) && s.includes("*")) {
    const p = s.split(".");
    const fixed = p.findIndex((x) => x === "*");
    if (p.slice(fixed).some((x) => x !== "*")) return null;
    const oct = [...p.slice(0, fixed), "0", "0", "0", "0"].slice(0, 4);
    s = `${oct.join(".")}/${fixed * 8}`;
  }
  const [addr, len] = s.split("/");
  const b = ipBits(addr);
  if (!b) return null;
  const max = b.v === 4 ? 32 : 128;
  if (len === undefined) return b.v === 4 ? addr : fmt6(b.n);
  if (!/^\d{1,3}$/.test(len)) return null;
  const n = Number(len);
  if (n < (b.v === 4 ? 8 : 16) || n > max) return null; // 너무 넓은 대역(/8 미만)은 받지 않는다
  if (n === max) return b.v === 4 ? addr : fmt6(b.n);
  const mask = ((1n << BigInt(n)) - 1n) << BigInt(max - n);
  const net = b.n & mask;
  return `${b.v === 4 ? fmt4(net) : fmt6(net)}/${n}`;
}

const fmt4 = (n: bigint) => [24n, 16n, 8n, 0n].map((sh) => String((n >> sh) & 255n)).join(".");
function fmt6(n: bigint) {
  const g = Array.from({ length: 8 }, (_, i) => ((n >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
  // 가장 긴 0 묶음을 :: 로
  let best = -1, bestLen = 1;
  for (let i = 0; i < 8; i++) {
    let j = i;
    while (j < 8 && g[j] === "0") j++;
    if (j - i > bestLen) { best = i; bestLen = j - i; }
    if (j > i) i = j - 1;
  }
  if (best < 0) return g.join(":");
  return `${g.slice(0, best).join(":")}::${g.slice(best + bestLen).join(":")}`;
}

/** ip 가 규칙(주소 또는 대역)에 들어가는지 */
export function ipMatches(ip: string, rule: string): boolean {
  const b = ipBits(ip);
  if (!b) return false;
  const [addr, len] = rule.split("/");
  const r = ipBits(addr);
  if (!r) return false;
  // IPv4 가 ::ffff: 로 온 경우도 IPv4 규칙에 맞춘다
  let n = b.n, v = b.v;
  if (v === 6 && r.v === 4 && n >> 32n === 0xffffn) { n = n & 0xffffffffn; v = 4; }
  if (v !== r.v) return false;
  const max = v === 4 ? 32 : 128;
  const l = len === undefined ? max : Number(len);
  const sh = BigInt(max - l);
  return n >> sh === r.n >> sh;
}

/** 걸리는 첫 규칙 (없으면 null) */
export const matchRule = (ip: string, rules: IpRule[]) => (ip ? rules.find((r) => ipMatches(ip, r.ip)) ?? null : null);

let cache: { at: number; rules: IpRule[] } | null = null;
/** 한 인스턴스 안에서 30초 동안 다시 읽지 않는다. 관리자가 저장하면 바로 바꾼다(다른 인스턴스는 30초 안에) */
export async function readIpRules(bucket: Bucket | undefined, fresh = false): Promise<IpRule[]> {
  if (!bucket) return [];
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.rules;
  let rules: IpRule[] = [];
  try {
    const o = await bucket.get(IPBLOCK_KEY);
    if (o) rules = ((JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as IpBlockFile).rules ?? []).filter((r) => r && typeof r.ip === "string");
  } catch { rules = cache?.rules ?? []; }
  cache = { at: Date.now(), rules };
  return rules;
}

/** 관리자 저장: 다듬고 중복을 빼서 저장한다. 잘못된 줄은 bad 로 돌려준다 */
export async function writeIpRules(bucket: Bucket, input: unknown): Promise<{ rules: IpRule[]; bad: string[] }> {
  const prev = await readIpRules(bucket, true);
  const now = new Date().toISOString();
  const out: IpRule[] = [];
  const bad: string[] = [];
  for (const x of (Array.isArray(input) ? input : []).slice(0, IPBLOCK_MAX * 2) as { ip?: unknown; memo?: unknown }[]) {
    const raw = String(x?.ip ?? "").slice(0, 60);
    const ip = normRule(raw);
    if (!ip) { if (raw.trim()) bad.push(raw.trim()); continue; }
    if (out.some((r) => r.ip === ip)) continue;
    const old = prev.find((r) => r.ip === ip);
    out.push({ ip, memo: String(x?.memo ?? "").trim().slice(0, 200), at: old?.at ?? now });
  }
  if (bad.length) return { rules: prev, bad };
  const rules = out.slice(0, IPBLOCK_MAX);
  await bucket.put(IPBLOCK_KEY, JSON.stringify({ rules, updatedAt: now } satisfies IpBlockFile), { httpMetadata: { contentType: "application/json" } });
  cache = { at: Date.now(), rules };
  return { rules, bad };
}
