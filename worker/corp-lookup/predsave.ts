/**
 * 입찰점수 예측 결과 저장 (사용자 요청 2026-12-06): 회원이 예측한 공고를 저장해 두고, 같은 공고를 다시 열면 저장한 결과를 보여 준다.
 * 마감일 기준 3개월이 지난 결과는 매일 0시 10분(한국) 예약 작업이 지운다(purgePredictions). 읽을 때도 지난 것은 없는 것으로 본다.
 *
 * 저장 위치 (gzip JSON, 공개되지 않는 R2)
 * - pred/m/{회원 ID}/{출처}/{공고}.json.gz       : 회원별 입력값·점수 요약 + 공용 결과의 해시 c
 * - pred/c/{출처}/{공고}/{공용 결과 해시}.json.gz : 공고 공용 결과(공고 자료·평가 기준·낙찰 분석). 같은 내용이면 회원끼리 한 파일을 함께 쓴다.
 *   해시는 서버가 내용으로 계산하므로 다른 회원이 보낸 내용이 내 결과에 섞이지 않는다.
 * 출처는 nara(나라장터)·apt(공동주택)·nuri(누리장터), 공고는 use 와 같은 키 (src/lib/predSave.ts).
 * 두 파일 모두 customMetadata exp(삭제 시각, ISO)를 둔다: 마감일 + 3개월. 마감일을 모르면 저장일 + 3개월.
 */

export const PRED_KEEP_MONTHS = 3;
const KEY = /^(nara|apt|nuri|d2b):([A-Za-z0-9._-]{1,60})$/;
const HASH = /^[0-9a-f]{16}$/;
/** 한 번에 받는 결과 크기 한도 (원본 JSON). 실측 최대 약 42KB */
export const PRED_MAX_BYTES = 300_000;

export interface PredObject { arrayBuffer(): Promise<ArrayBuffer>; customMetadata?: Record<string, string> }
export interface PredBucket {
  get(key: string): Promise<PredObject | null>;
  put(key: string, value: ArrayBuffer | string, opts?: { httpMetadata?: { contentType?: string; contentEncoding?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  delete(key: string | string[]): Promise<unknown>;
  list(opts: { prefix: string; cursor?: string; limit?: number; include?: ("customMetadata" | "httpMetadata")[] }): Promise<{ objects: { key: string; customMetadata?: Record<string, string> }[]; truncated: boolean; cursor?: string }>;
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

async function gzip(text: string): Promise<ArrayBuffer> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
}
async function gunzip(buf: ArrayBuffer): Promise<string> {
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** 삭제 시각: 마감일(없으면 지금) + 3개월 */
export function predExpiry(closeAt: string | undefined, now = Date.now()): string {
  const close = Date.parse(closeAt ?? "");
  const base = Number.isFinite(close) ? Math.min(close, now + 400 * 86400_000) : now;
  const d = new Date(base);
  d.setUTCMonth(d.getUTCMonth() + PRED_KEEP_MONTHS);
  return d.toISOString();
}
const expired = (o: { customMetadata?: Record<string, string> } | null, now = Date.now()) => {
  const t = Date.parse(o?.customMetadata?.exp ?? "");
  return Number.isFinite(t) && t < now;
};

const memberPath = (mid: string, src: string, id: string) => `pred/m/${mid}/${src}/${id}.json.gz`;
const commonPath = (src: string, id: string, h: string) => `pred/c/${src}/${id}/${h}.json.gz`;

interface MineFile { v: 1; k: string; savedAt: string; closeAt?: string; c?: string; mine: unknown }

async function readGz<T>(bucket: PredBucket, key: string): Promise<{ v: T; o: PredObject } | null> {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return { v: JSON.parse(await gunzip(await o.arrayBuffer())) as T, o }; } catch { return null; }
}

/**
 * GET  ?account=pred&k=nara:공고ID → { saved: { savedAt, closeAt, mine, common } } 또는 { saved: null }
 * POST ?account=pred { k, closeAt, mine, common? } → { status: "ok", savedAt }
 *   common 을 보내지 않으면 지난번에 저장한 공용 결과를 그대로 가리킨다.
 * DELETE 대신 POST ?account=pred { k, remove: true } 로 지운다 ('새로 계산'에서 저장한 결과를 버릴 때)
 */
export async function handlePred(bucket: PredBucket, mid: string, k: string, post: boolean, body: Record<string, unknown>, rawSize: number) {
  const m = KEY.exec(k);
  if (!m) return { status: 400, body: { error: "잘못된 공고" } };
  const [, src, id] = m;
  const mk = memberPath(mid, src, id);
  if (!post) {
    const mine = await readGz<MineFile>(bucket, mk);
    if (!mine || expired(mine.o)) return { status: 200, body: { saved: null } };
    const c = mine.v.c && HASH.test(mine.v.c) ? await readGz<unknown>(bucket, commonPath(src, id, mine.v.c)) : null;
    return { status: 200, body: { saved: { savedAt: mine.v.savedAt, closeAt: mine.v.closeAt, mine: mine.v.mine, common: c?.v ?? null } } };
  }
  if (body.remove === true) {
    await bucket.delete(mk);
    return { status: 200, body: { status: "ok" } };
  }
  if (rawSize > PRED_MAX_BYTES) return { status: 413, body: { error: "저장할 결과가 너무 큽니다." } };
  if (!body.mine || typeof body.mine !== "object") return { status: 400, body: { error: "저장할 결과가 없습니다." } };
  const closeAt = typeof body.closeAt === "string" ? body.closeAt.slice(0, 40) : undefined;
  const exp = predExpiry(closeAt);
  const meta = { customMetadata: { exp }, httpMetadata: { contentType: "application/json", contentEncoding: "gzip" } };
  let c: string | undefined;
  if (body.common && typeof body.common === "object") {
    const text = JSON.stringify(body.common);
    c = hex(await crypto.subtle.digest("SHA-256", enc.encode(text))).slice(0, 16);
    const ck = commonPath(src, id, c);
    // 같은 내용이 이미 있으면 다시 쓰지 않는다 (삭제 시각은 마감일로 정해져 같은 공고면 같다)
    if (!(await bucket.get(ck))) await bucket.put(ck, await gzip(text), meta);
  } else {
    const prev = await readGz<MineFile>(bucket, mk);
    c = prev?.v.c;
  }
  const savedAt = new Date().toISOString();
  const file: MineFile = { v: 1, k, savedAt, ...(closeAt ? { closeAt } : {}), ...(c ? { c } : {}), mine: body.mine };
  await bucket.put(mk, await gzip(JSON.stringify(file)), meta);
  return { status: 200, body: { status: "ok", savedAt } };
}

/** 회원 탈퇴: 그 회원의 저장 결과를 지운다 (공용 결과는 마감 3개월 뒤 예약 작업이 지운다) */
export async function deleteMemberPredictions(bucket: PredBucket, mid: string) {
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: `pred/m/${mid}/`, cursor, limit: 1000 });
    const keys = r.objects.map((o) => o.key);
    if (keys.length) await bucket.delete(keys);
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
}

const STATE = "pred/purge-state.json";

/**
 * 매일 한 번: 삭제 시각(exp)이 지난 저장 결과를 지운다. 한 번에 최대 pages × 1,000개를 훑고,
 * 다 못 훑으면 다음 날 이어서 훑도록 커서를 남긴다.
 */
export async function purgePredictions(bucket: PredBucket, pages = 50, now = Date.now()): Promise<{ scanned: number; deleted: number; done: boolean }> {
  const st = await bucket.get(STATE);
  let cursor: string | undefined;
  try { cursor = st ? (JSON.parse(new TextDecoder().decode(await st.arrayBuffer())) as { cursor?: string }).cursor : undefined; } catch { cursor = undefined; }
  let scanned = 0, deleted = 0;
  for (let p = 0; p < pages; p++) {
    const r = await bucket.list({ prefix: "pred/", cursor, limit: 1000, include: ["customMetadata"] });
    scanned += r.objects.length;
    const gone = r.objects.filter((o) => o.key !== STATE && expired(o, now)).map((o) => o.key);
    if (gone.length) { await bucket.delete(gone); deleted += gone.length; }
    cursor = r.truncated ? r.cursor : undefined;
    if (!cursor) break;
  }
  if (cursor) await bucket.put(STATE, JSON.stringify({ cursor, at: new Date(now).toISOString() }));
  else if (st) await bucket.delete(STATE);
  return { scanned, deleted, done: !cursor };
}
