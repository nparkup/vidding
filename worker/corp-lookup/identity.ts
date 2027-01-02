/**
 * 같은 사람 찾기 (사용자 요청 2026-12-30): 한 사람이 네이버·카카오·구글로 따로 들어와도 한 회원 계정에 연결한다.
 *
 * 규칙 (사용자 지정)
 * - 이름+휴대폰번호, 이름+이메일, 휴대폰번호+이메일 세 조합 중 하나라도 맞으면 같은 사람으로 보고 자동 연결한다
 * - 조합에서 벗어나면(이메일만 같음 등) 자동 연결하지 않는다. 기존 계정으로 로그인한 뒤 마이페이지에서 직접 연결
 * - 비교 전에 공백·특수문자를 지우고, 영문 이름과 이메일은 대소문자를 가리지 않는다
 *   이메일은 '@' 앞뒤를 따로 정리한다 (지우면 ab@cd.com 과 abc@d.com 이 같아지므로 '@' 경계만 남긴다)
 *
 * 자동 연결은 회원 쪽 이메일·휴대폰도 제공자가 확인한 값(예전에 간편 로그인을 연결할 때 받은 값)일 때만 한다 (verifiedOf).
 * 비밀번호로만 가입해 확인된 값이 없는 회원은 조합이 맞아도 그 계정 비밀번호로 한 번 로그인해서 연결한다 (그 뒤로는 확인된 값이 생겨 자동).
 * 간편 로그인 쪽 값은 제공자가 확인한 값만 쓴다: 이메일은 제공자가 확인됨으로 알려 준 것(oauth.ts fetchProfile),
 * 휴대폰은 네이버·카카오가 본인 확인해 둔 번호. 세 조합 모두 이메일이나 휴대폰이 들어 있어 남의 이름만으로는 맞출 수 없다.
 *
 * R2: auth/combo/{HMAC}.json → { ids: [회원 ID…] }. 이름은 서버 비밀 키로 서명한 값이라 파일 이름으로 이름·번호를 거꾸로 알아낼 수 없다.
 * 색인은 '후보'일 뿐이고, 찾을 때 회원 기록을 다시 읽어 지금 값으로 맞는지 확인한다 (바뀐 정보·탈퇴한 회원은 걸러진다).
 * 가입·회원정보 수정·관리자 등록 때 바로 적고, 매시 예약 작업(sweepCombos)이 모든 회원을 조금씩 다시 적는다 (예전 회원 채우기).
 */
import type { AdminBucket } from "./admin";

/** 이름: 공백·특수문자 제거, 영문 소문자 */
export const matchName = (v: unknown) => String(v ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** 이메일: 소문자, '@' 앞뒤 각각 공백·특수문자 제거 */
export function matchEmail(v: unknown): string {
  const e = String(v ?? "").normalize("NFKC").toLowerCase().replace(/\s/g, "");
  const i = e.lastIndexOf("@");
  if (i < 1) return "";
  const clean = (x: string) => x.replace(/[^\p{L}\p{N}]/gu, "");
  const a = clean(e.slice(0, i));
  const b = clean(e.slice(i + 1));
  return a && b ? `${a}@${b}` : "";
}

/**
 * 자동 연결에 쓰는 이메일: 대소문자만 맞추고 특수문자는 그대로 둔다. a.b@x 와 ab@x 는 서로 다른 사람의 메일함일 수 있어,
 * 특수문자를 지운 값(matchEmail)이 같다는 것만으로 남의 계정에 로그인되면 안 된다. 그런 경우는 비밀번호로 확인하고 연결한다
 */
export const exactEmail = (v: unknown): string => {
  const e = String(v ?? "").trim().toLowerCase();
  return matchEmail(e) ? e : "";
};

/** 휴대폰: 숫자만, +82 / 82 로 시작하면 0 으로 */
export function matchPhone(v: unknown): string {
  let d = String(v ?? "").normalize("NFKC").replace(/\D/g, "");
  if (/^820?1\d{8,9}$/.test(d)) d = `0${d.slice(2).replace(/^0/, "")}`;
  return d.length >= 9 && d.length <= 12 ? d : "";
}

export interface Who { names: unknown[]; phones: unknown[]; emails: unknown[] }

/** 세 조합 표지 ("np:…", "ne:…", "pe:…"). 값이 비면 그 조합은 만들지 않는다 */
export function combosOf(w: Who, mail: (v: unknown) => string = matchEmail): string[] {
  const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const names = uniq(w.names.map(matchName)).filter((n) => n.length >= 2);
  const phones = uniq(w.phones.map(matchPhone));
  const emails = uniq(w.emails.map(mail));
  const out: string[] = [];
  for (const n of names) {
    for (const p of phones) out.push(`np:${n}|${p}`);
    for (const e of emails) out.push(`ne:${n}|${e}`);
  }
  for (const p of phones) for (const e of emails) out.push(`pe:${p}|${e}`);
  return out;
}

/**
 * 제공자가 확인해 준 값: 간편 로그인을 연결할 때 받은 이메일·휴대폰 (rec.verified), 예전 연결 기록의 이메일(social.*.email).
 * 회원이 직접 적은 이름·연락처·이메일은 확인되지 않은 값이라, 남의 정보로 먼저 가입해 둔 계정에 자동 연결되지 않게
 * 자동 연결은 회원 쪽 이메일·휴대폰이 이 목록에 있을 때만 한다 (2026-12-30, 일반 가입이 열려 있어 넣은 방어)
 */
export function verifiedOf(rec: Record<string, unknown>): { emails: string[]; phones: string[] } {
  const v = (rec.verified && typeof rec.verified === "object" ? rec.verified : {}) as { emails?: unknown; phones?: unknown };
  const arr = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);
  const social = rec.social && typeof rec.social === "object" ? Object.values(rec.social as Record<string, { email?: string } | undefined>) : [];
  return {
    emails: [...new Set([...arr(v.emails), ...social.map((x) => x?.email ?? "")].map(exactEmail).filter(Boolean))],
    phones: [...new Set(arr(v.phones).map(matchPhone).filter(Boolean))],
  };
}

/** 간편 로그인 연결 때 제공자가 확인한 이메일·휴대폰을 회원 기록에 더한다 */
export function addVerified(rec: Record<string, unknown>, email: unknown, phone: unknown): void {
  const cur = verifiedOf(rec);
  const e = exactEmail(email);
  const p = matchPhone(phone);
  rec.verified = {
    emails: [...new Set([...cur.emails, e].filter(Boolean))].slice(-10),
    phones: [...new Set([...cur.phones, p].filter(Boolean))].slice(-10),
  };
}

/** 회원 기록의 이름·연락처·이메일(가입 이메일과 로그인 이메일, 확인된 값 포함). 색인과 후보 찾기에 쓴다 */
export const whoOfMember = (rec: Record<string, unknown>): Who => {
  const v = verifiedOf(rec);
  return { names: [rec.name], phones: [rec.phone, ...v.phones], emails: [rec.email, (rec.auth as { email?: string } | undefined)?.email, ...v.emails] };
};
/** 자동 연결 판단용: 이메일·휴대폰은 제공자가 확인한 값만 */
export const verifiedWho = (rec: Record<string, unknown>): Who => {
  const v = verifiedOf(rec);
  return { names: [rec.name], phones: v.phones, emails: v.emails };
};

/** 서버 비밀 키로 서명해 파일 이름을 만드는 함수 (account.ts 가 넘겨준다) */
export type ComboSign = (token: string) => Promise<string>;
export const comboKey = async (sign: ComboSign, token: string) => `auth/combo/${await sign(token)}.json`;

const readIds = async (bucket: AdminBucket, key: string): Promise<string[]> => {
  const o = await bucket.get(key).catch(() => null);
  if (!o) return [];
  try {
    const j = JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as { ids?: unknown };
    return Array.isArray(j.ids) ? j.ids.filter((x): x is string => typeof x === "string").slice(0, 50) : [];
  } catch { return []; }
};

/** 회원 한 명의 조합을 색인에 적는다 (이미 있으면 그대로) */
export async function indexCombos(bucket: AdminBucket, sign: ComboSign, id: string, rec: Record<string, unknown>): Promise<number> {
  let n = 0;
  for (const t of combosOf(whoOfMember(rec))) {
    const k = await comboKey(sign, t);
    const ids = await readIds(bucket, k);
    if (ids.includes(id)) continue;
    await bucket.put(k, JSON.stringify({ ids: [...ids, id].slice(-50) }), { httpMetadata: { contentType: "application/json" } });
    n++;
  }
  return n;
}

export interface Match { id: string; /** 회원 쪽 이메일·휴대폰이 제공자가 확인한 값으로 맞음 → 자동 연결해도 됨 */ sure: boolean }
/**
 * 간편 로그인 계정과 같은 사람으로 보이는 회원 목록.
 * readMember 는 회원 기록(없거나 탈퇴했으면 null). 색인 후보마다 지금 기록으로 조합을 다시 계산해 맞는 것만 남긴다
 */
export async function matchMembers(
  bucket: AdminBucket, sign: ComboSign, who: Who,
  readMember: (id: string) => Promise<Record<string, unknown> | null>,
): Promise<Match[]> {
  const tokens = combosOf(who);
  if (!tokens.length) return [];
  const cand = new Set<string>();
  for (const t of tokens) for (const id of await readIds(bucket, await comboKey(sign, t))) cand.add(id);
  const want = new Set(tokens);
  const exact = new Set(combosOf(who, exactEmail));
  const hit: Match[] = [];
  for (const id of [...cand].slice(0, 20)) {
    const rec = await readMember(id);
    if (rec && combosOf(whoOfMember(rec)).some((t) => want.has(t))) hit.push({ id, sure: combosOf(verifiedWho(rec), exactEmail).some((t) => exact.has(t)) });
  }
  return hit;
}

const SWEEP_KEY = "config/combo-sweep.json";
/**
 * 매시 예약 작업: 회원 파일을 한 번에 limit 명씩 돌며 조합 색인을 채운다. 끝까지 가면 처음부터 다시 (관리자 수정 등 놓친 것도 채운다)
 */
export async function sweepCombos(
  bucket: AdminBucket, sign: ComboSign,
  readMember: (key: string) => Promise<Record<string, unknown> | null>, limit = 100,
): Promise<{ seen: number; added: number }> {
  let cursor: string | undefined;
  const o = await bucket.get(SWEEP_KEY).catch(() => null);
  if (o) { try { cursor = (JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as { cursor?: string }).cursor || undefined; } catch { /* 처음부터 */ } }
  const r = await bucket.list({ prefix: "members/", cursor, limit });
  let added = 0;
  for (const x of r.objects) {
    const m = /^members\/(\d{10}(?:-[0-9a-f]{8})?)\.json$/.exec(x.key);
    if (!m) continue;
    const rec = await readMember(x.key).catch(() => null);
    if (rec) added += await indexCombos(bucket, sign, m[1], rec).catch(() => 0);
  }
  await bucket.put(SWEEP_KEY, JSON.stringify({ cursor: r.truncated ? r.cursor : "", at: new Date().toISOString(), seen: r.objects.length, added }), { httpMetadata: { contentType: "application/json" } });
  return { seen: r.objects.length, added };
}
