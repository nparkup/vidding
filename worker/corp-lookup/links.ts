/**
 * 메일로 보내는 한 번만 쓰는 링크 (이메일 확인·비밀번호 재설정).
 *
 * - 링크의 값은 무작위 48자리(192비트). 저장소에는 그 해시만 두어, 저장소를 읽어도 링크를 만들 수 없다
 * - 기한이 있고, 한 번 쓰면 지운다. 동시에 여러 번 눌러도 한 번만 통과한다 (takeTry)
 * - 만들 때의 이메일과 토큰 판 번호(auth.ver)를 함께 적어, 그 뒤 이메일이나 비밀번호가 바뀌었으면 쓸 수 없다
 * - 화면 주소에는 # 뒤에 붙인다: 서버 기록이나 다른 사이트에 전해지지 않는다
 *
 * R2: auth/link/{해시}.json → { kind, id, mail(이메일 해시), ver, exp }. 남은 것은 매일 예약 작업이 지운다 (purgeLinks)
 */
import type { AdminBucket } from "./admin";
import type { MetricsNs } from "./metrics";
import { takeTry } from "./security";

export type LinkKind = "verify" | "reset";
export interface LinkRec { kind: LinkKind; id: string; mail: string; ver: number; exp: number }
export const LINK_MS: Record<LinkKind, number> = { verify: 24 * 3600_000, reset: 30 * 60_000 };

const hex = (u: Uint8Array) => Array.from(u, (x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
const keyOf = async (token: string) => `auth/link/${await sha(`bidmate-link:${token}`)}.json`;
export const mailHash = (email: string) => sha(`bidmate-link-mail:${email.trim().toLowerCase()}`);
const TOKEN = /^[0-9a-f]{48}$/;

export async function makeLink(bucket: AdminBucket, kind: LinkKind, id: string, email: string, ver: number): Promise<string> {
  const token = hex(crypto.getRandomValues(new Uint8Array(24)));
  const rec: LinkRec = { kind, id, mail: await mailHash(email), ver, exp: Date.now() + LINK_MS[kind] };
  await bucket.put(await keyOf(token), JSON.stringify(rec), { httpMetadata: { contentType: "application/json" } });
  return token;
}

export async function readLink(bucket: AdminBucket, kind: LinkKind, token: unknown): Promise<LinkRec | null> {
  if (typeof token !== "string" || !TOKEN.test(token)) return null;
  const o = await bucket.get(await keyOf(token));
  if (!o) return null;
  try {
    const r = JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as LinkRec;
    return r.kind === kind && r.exp > Date.now() ? r : null;
  } catch { return null; }
}

/** 링크를 쓴다. 처음 쓰는 한 번만 true */
export async function spendLink(ns: MetricsNs | undefined, bucket: AdminBucket, kind: LinkKind, token: string): Promise<boolean> {
  const k = await keyOf(token);
  if (!(await takeTry(ns, bucket, `link:${k.slice(10, 50)}`, 1, LINK_MS[kind]))) return false;
  await bucket.delete(k);
  return true;
}

export async function purgeLinks(bucket: AdminBucket): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "auth/link/", cursor, limit: 1000 });
    for (const o of r.objects) {
      const v = await bucket.get(o.key).catch(() => null);
      let exp = 0;
      try { exp = Number((JSON.parse(new TextDecoder().decode(await v!.arrayBuffer())) as LinkRec).exp); } catch { /* 깨진 값은 지운다 */ }
      if (!(exp > Date.now())) { await bucket.delete(o.key); n++; }
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return n;
}
