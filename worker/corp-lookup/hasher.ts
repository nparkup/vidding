/**
 * 비밀번호 저장 값 계산 (2027-01-02).
 *
 * 새로 정하는 비밀번호는 scrypt(N=2^14, r=8, p=5)로 저장한다. OWASP Password Storage Cheat Sheet 가 권하는 값 중 하나로,
 * 한 번 계산할 때마다 메모리 16MB 를 써서 그래픽카드로 한꺼번에 맞혀 보기 어렵다.
 * - Worker 요청은 무료 요금제에서 CPU 10ms 까지라, 계산은 CPU 한도가 넉넉한(요청마다 30초) Durable Object(Hasher)에 맡긴다.
 *   여러 회원이 한꺼번에 로그인해도 밀리지 않게 8개로 나눈다. 비밀번호는 계산하는 동안 메모리에만 있고 저장하지 않는다
 * - 예전 값(PBKDF2-SHA256 10만 번, a 없음)은 그대로 확인되고, 그 회원이 로그인할 때 scrypt 로 바꿔 저장한다 (account.ts login)
 * - Durable Object 에 닿지 못하면 새 비밀번호는 예전 방식으로 저장한다 (로그인·가입이 멈추지 않게)
 */
import { scryptSync } from "node:crypto";

/** i = PBKDF2 반복 수 (scrypt 면 0). a 가 "s1" 이면 scrypt N=2^14, r=8, p=5 */
export interface PwHash { i: number; s: string; h: string; a?: "s1" }
interface HasherNs { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request | string, init?: RequestInit): Promise<Response> } }

const hex = (u: Uint8Array) => Array.from(u, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const run = (pw: string, salt: string) => hex(new Uint8Array(scryptSync(pw, unhex(salt), 32, { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 })));

export class Hasher {
  async fetch(req: Request): Promise<Response> {
    const b = (await req.json()) as { pw?: string; s?: string };
    if (typeof b.pw !== "string" || !/^[0-9a-f]{32}$/.test(b.s ?? "")) return new Response("bad", { status: 400 });
    return new Response(run(b.pw, b.s!));
  }
}

let ns: HasherNs | undefined;
/** 요청마다 index.ts 가 바인딩을 넘긴다 (관리자·회원 코드가 함께 쓴다) */
export const setHasher = (x: unknown) => { ns = x as HasherNs | undefined; };
export const hasherReady = () => !!ns;

/** scrypt 값. 닿지 못하면 한 번 더 해 보고 오류를 낸다 */
export async function scryptHex(pw: string, salt: string): Promise<string> {
  if (!ns) throw new Error("hasher off");
  const once = async () => {
    const r = await ns!.get(ns!.idFromName(`h${crypto.getRandomValues(new Uint8Array(1))[0] % 8}`)).fetch("https://hasher/", { method: "POST", body: JSON.stringify({ pw, s: salt }) });
    const t = await r.text();
    if (!r.ok || !/^[0-9a-f]{64}$/.test(t)) throw new Error(`hasher ${r.status}`);
    return t;
  };
  try { return await once(); } catch { return once(); }
}
