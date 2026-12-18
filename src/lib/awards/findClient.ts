/**
 * 낙찰 공고 찾기 브라우저 쪽: 중계 서버(?find=)에서 색인 파일을 받아 찾는다 (src/lib/awards/find.ts).
 * 받은 파일은 화면을 떠나기 전까지 메모리에 둔다.
 */
import {
  FIND_BLOCK, decodePosting, docPath, intersectDesc, monthOfId, noPath, offsetOfId, pickKeys, postingPath, rowMatches,
  type FindMeta, type FindQuery, type FindRow,
} from "./find";

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const API = STATIC ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "";

export const findReady = () => Boolean(API);

const cache = new Map<string, Promise<unknown>>();

async function getBytes(path: string): Promise<Uint8Array | null> {
  const r = await fetch(`${API}?find=${encodeURIComponent(path)}`);
  if (r.status === 404) return null;
  if (r.status === 401) throw new Error("낙찰 공고 찾기는 로그인한 회원만 이용할 수 있습니다.");
  if (r.status === 429) throw new Error((await r.json().catch(() => ({})) as { code?: string }).code === "member-daily" ? "오늘 조회 한도를 모두 썼습니다. 내일 다시 이용해 주세요." : "요청이 많아 잠시 쉬고 있습니다. 1분 뒤에 다시 찾아 주세요.");
  if (!r.ok) throw new Error("검색 자료를 받지 못했습니다.");
  const raw = r.body;
  if (!raw) return null;
  if (!path.endsWith(".gz")) return new Uint8Array(await r.arrayBuffer());
  const ab = await new Response(raw.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  return new Uint8Array(ab);
}

function once<T>(key: string, f: () => Promise<T>): Promise<T> {
  let p = cache.get(key) as Promise<T> | undefined;
  if (!p) {
    p = f();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

const getJson = <T,>(path: string) => once(path, async () => {
  const b = await getBytes(path);
  return b ? (JSON.parse(new TextDecoder().decode(b)) as T) : null;
});

export const loadMeta = () => getJson<FindMeta>("meta.json");

/** 공고 id 하나의 줄 (그 id가 든 묶음 파일을 받는다) */
async function blockOf(id: number): Promise<FindRow[]> {
  const ym = monthOfId(id);
  const c = Math.floor(offsetOfId(id) / FIND_BLOCK);
  return (await getJson<FindRow[]>(docPath(ym, c))) ?? [];
}
const rowOf = async (id: number) => (await blockOf(id))[offsetOfId(id) % FIND_BLOCK] ?? null;

/** 공고번호로 바로 */
export async function findByNo(no: string): Promise<FindRow | null> {
  const n = no.toUpperCase();
  const m = await getJson<Record<string, number>>(noPath(n));
  const id = m?.[n];
  if (id === undefined) return null;
  const r = await rowOf(id);
  return r && r[0].toUpperCase() === n ? r : null;
}

/** 찾기 조건에 맞을 수 있는 공고 id (큰 것 = 최근부터). 공고번호면 그 하나 */
export async function candidates(fq: FindQuery, meta: FindMeta): Promise<number[]> {
  if (fq.no) {
    const m = await getJson<Record<string, number>>(noPath(fq.no));
    const id = m?.[fq.no];
    return id === undefined ? [] : [id];
  }
  const keys = pickKeys(fq, meta.heavy);
  if (!keys.length) return [];
  const lists = await Promise.all(keys.map(async (k) => {
    const [n, o] = await Promise.all((["n", "o"] as const).map((t) => once(`${t}:${postingPath(t, k)}`, () => getBytes(postingPath(t, k)))));
    return [...(n ? decodePosting(n, k) : []), ...(o ? decodePosting(o, k) : [])];
  }));
  return intersectDesc(lists);
}

/**
 * 후보 id 를 from 부터 차례로 받아 맞는 줄을 want 건 모은다. 묶음 파일은 한 번에 여러 개를 받는다.
 * 돌려주는 next 부터 이어서 찾으면 된다 (끝까지 봤으면 next === ids.length).
 */
export async function collect(ids: number[], from: number, fq: FindQuery, keep: (r: FindRow) => boolean, want: number, maxBlocks = 40): Promise<{ rows: FindRow[]; next: number }> {
  const out: FindRow[] = [];
  let i = from;
  let blocks = 0;
  while (i < ids.length && out.length < want && blocks < maxBlocks) {
    // 다음 묶음 파일 최대 6개에 드는 id 를 모아 한꺼번에 받는다
    const batch: number[] = [];
    const seen = new Set<string>();
    let j = i;
    while (j < ids.length) {
      const k = `${monthOfId(ids[j])}/${Math.floor(offsetOfId(ids[j]) / FIND_BLOCK)}`;
      if (!seen.has(k)) { if (seen.size >= 6) break; seen.add(k); }
      batch.push(ids[j]);
      j++;
    }
    blocks += seen.size;
    const rows = await Promise.all(batch.map(rowOf));
    for (let x = 0; x < rows.length; x++) {
      const r = rows[x];
      i++;
      if (r && rowMatches(r, fq) && keep(r)) out.push(r);
      if (out.length >= want) break;
    }
  }
  return { rows: out, next: i };
}
