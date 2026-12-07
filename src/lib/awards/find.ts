/**
 * 낙찰 공고 찾기 (/awards/find): 10년치 낙찰·유찰 공고를 공고번호·공고명·발주기관(수요기관)으로 찾는 색인.
 *
 * 수집(scripts/awards/findIndex.ts)이 R2 idx/find/ 아래에 만들고, 중계 서버(worker ?find=경로)는 파일을 그대로 넘기기만 한다.
 * 찾기 계산(글자 쌍 목록 교집합, 실제 글자 확인)은 브라우저가 한다. 중계 서버 무료 CPU 한도와 무관하게 하려는 것.
 *
 * - meta.json : 만든 시각, 달별 공고 수, 새 묶음 시작 달, 아주 흔한 글자 쌍의 공고 수
 * - d/{YYYY-MM}/{c}.json.gz : 그 달 공고(낙찰일·유찰 개찰일 기준) FindRow[] 를 FIND_BLOCK 줄씩
 * - p/{o|n}/{bucket}.bin.gz : 글자 쌍 → 공고 id 목록 (o: 지난해까지, n: 올해). 형식은 encodePostings
 * - n/{yy}/{h}.json.gz : 공고번호 → 공고 id
 *
 * 공고 id = 달 번호(2000-01 = 0) × ID_MONTH + 그 달 안 순번. 큰 id 가 최근 공고다.
 * 이 파일은 Node 전용 모듈을 쓰지 않는다 (브라우저·수집 공용).
 */
import type { AwardBiz } from "./format";
import type { MethodCode } from "./analysis";

export const FIND_PREFIX = "idx/find/";
/** 상세에서 '낙찰 공고 찾기로' 누르면 돌아올 주소 (sessionStorage) */
export const FIND_RETURN = "bm-find-return";
export const FIND_BLOCK = 1000;
export const ID_MONTH = 100_000;
export const OLD_BUCKETS = 2048;
export const NEW_BUCKETS = 256;
export const NO_BUCKETS = 64;
/** 이보다 많은 공고에 나오는 글자 쌍은 meta.heavy 에 공고 수를 적어 둔다 (찾을 때 되도록 건너뛴다) */
export const HEAVY_DF = 60_000;

/**
 * 공고 한 줄. 유찰 공고는 낙찰 칸이 비고 마지막 칸에 [유찰 사유, 개찰 결과 내용, 재입찰 번호].
 * [공고번호, 차수, 공고명, 수요기관, 낙찰일(유찰은 개찰일), 업무, 계약방법 코드, 낙찰금액, 낙찰률, 참가업체 수, 낙찰업체, 낙찰업체 사업자번호,
 *  추정가격, 기초금액, 예정가격, 낙찰하한율, 낙찰자 개찰 순위, 낙찰자 소재지, 적격심사 기준, 유찰]
 */
export type FindRow = [
  no: string, ord: string, title: string, agency: string, date: string, biz: AwardBiz | "", method: MethodCode | "",
  amount: number, rate: number, bidders: number, winner: string, bizno: string,
  price: number, base: number, plnprc: number, lwlt: number, wr: number, wrg: string, basis: string,
  fail: 0 | [reason: string, text: string, rbid: string],
];

export interface FindMeta {
  v: 1;
  builtAt: string;
  /** 이 달부터는 p/n, 앞은 p/o */
  newFrom: string;
  /** 달(YYYY-MM) → 공고 수 */
  months: Record<string, number>;
  total: number;
  awards: number;
  fails: number;
  /** 흔한 글자 쌍 키 → 공고 수 */
  heavy: Record<string, number>;
}

/** 찾기용 글자: 영문 소문자·숫자·한글만 */
export const normFind = (s: string) => (s ?? "").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");

/** 붙은 두 글자들 (중복 없이) */
export function pairs(s: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i + 1 < s.length; i++) out.add(s.slice(i, i + 2));
  return [...out];
}

export const titleKey = (p: string) => `t${p}`;
export const agencyKey = (p: string) => `a${p}`;

/** 공고 한 줄의 색인 키 (공고명 글자 쌍 t…, 수요기관 글자 쌍 a…) */
export function rowKeys(title: string, agency: string): string[] {
  return [...pairs(normFind(title)).map(titleKey), ...pairs(normFind(agency)).map(agencyKey)];
}

function fnv(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export const keyBucket = (key: string, n: number) => String(fnv(key) % n).padStart(4, "0");

export const monthIndex = (ym: string) => (Number(ym.slice(0, 4)) - 2000) * 12 + Number(ym.slice(5, 7)) - 1;
export const monthOfIndex = (mi: number) => `${2000 + Math.floor(mi / 12)}-${String((mi % 12) + 1).padStart(2, "0")}`;
export const makeId = (ym: string, offset: number) => monthIndex(ym) * ID_MONTH + offset;
export const monthOfId = (id: number) => monthOfIndex(Math.floor(id / ID_MONTH));
export const offsetOfId = (id: number) => id % ID_MONTH;

export const docPath = (ym: string, c: number) => `d/${ym}/${c}.json.gz`;
export const postingPath = (tier: "o" | "n", key: string) => `p/${tier}/${keyBucket(key, tier === "o" ? OLD_BUCKETS : NEW_BUCKETS)}.bin.gz`;

/** 공고번호 모양: R26BK01838374, 20231234567-00 같은 것 (띄어쓰기·차수 허용) */
export function asNoticeNo(q: string): string | null {
  const s = (q ?? "").trim().toUpperCase().replace(/\s+/g, "");
  const m = /^([A-Z]\d{2}[A-Z]{2}\d{6,10}|\d{10,13})(?:-\d{1,3})?$/.exec(s);
  return m ? m[1] : null;
}

/** 공고번호의 해(두 자리): 공고번호 색인 파일을 해마다 나눠 올해 파일만 매일 바뀌게 한다 */
export function noYear(no: string): string {
  const a = /^[A-Z](\d{2})/.exec(no);
  if (a) return a[1];
  const b = /^20(\d{2})\d/.exec(no);
  return b ? b[1] : "xx";
}
export const noPath = (no: string) => `n/${noYear(no)}/${String(fnv(no) % NO_BUCKETS).padStart(2, "0")}.json.gz`;

/* ---------- 글자 쌍 목록 파일 (바이너리) ---------- */

class Writer {
  buf = new Uint8Array(1 << 16);
  len = 0;
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  varint(v: number) {
    this.grow(10);
    while (v >= 128) { this.buf[this.len++] = (v % 128) | 128; v = Math.floor(v / 128); }
    this.buf[this.len++] = v;
  }
  bytes(b: Uint8Array) { this.grow(b.length); this.buf.set(b, this.len); this.len += b.length; }
  out() { return this.buf.slice(0, this.len); }
}

/**
 * 키 → id 목록(큰 것부터)들을 한 파일로: [1][키 수] 그리고 키마다 [키 길이][키 UTF-8][id 수][자료 길이], 그 뒤 자료를 차례로.
 * 자료는 첫 id, 그다음은 앞 id 와의 차이를 varint 로.
 */
export function encodePostings(lists: [string, number[]][]): Uint8Array {
  const enc = new TextEncoder();
  const data: Uint8Array[] = [];
  const head = new Writer();
  head.varint(1);
  head.varint(lists.length);
  for (const [key, ids] of lists) {
    const w = new Writer();
    let prev = -1;
    for (const id of ids) { w.varint(prev < 0 ? id : prev - id); prev = id; }
    const d = w.out();
    data.push(d);
    const kb = enc.encode(key);
    head.varint(kb.length);
    head.bytes(kb);
    head.varint(ids.length);
    head.varint(d.length);
  }
  for (const d of data) head.bytes(d);
  return head.out();
}

/** encodePostings 파일에서 키 하나의 id 목록 (큰 것부터). 없으면 [] */
export function decodePosting(buf: Uint8Array, key: string): number[] {
  let p = 0;
  const vi = () => { let v = 0, m = 1, b: number; do { b = buf[p++]; v += (b & 127) * m; m *= 128; } while (b >= 128 && p < buf.length); return v; };
  if (!buf.length || vi() !== 1) return [];
  const n = vi();
  const dec = new TextDecoder();
  let at = -1, count = 0, len = 0, off = 0;
  for (let i = 0; i < n; i++) {
    const kl = vi();
    const k = dec.decode(buf.subarray(p, p + kl));
    p += kl;
    const c = vi();
    const l = vi();
    if (at < 0 && k === key) { at = off; count = c; len = l; }
    off += l;
  }
  if (at < 0) return [];
  p += at;
  const end = p + len;
  const out: number[] = [];
  let prev = -1;
  while (p < end && out.length < count) { const v = vi(); prev = prev < 0 ? v : prev - v; out.push(prev); }
  return out;
}

/** 큰 것부터 정렬된 목록들의 교집합 */
export function intersectDesc(lists: number[][]): number[] {
  if (!lists.length) return [];
  const sorted = [...lists].sort((a, b) => a.length - b.length);
  let cur = sorted[0];
  for (const l of sorted.slice(1)) {
    const out: number[] = [];
    let i = 0, j = 0;
    while (i < cur.length && j < l.length) {
      if (cur[i] === l[j]) { out.push(cur[i]); i++; j++; } else if (cur[i] > l[j]) i++; else j++;
    }
    cur = out;
    if (!cur.length) break;
  }
  return cur;
}

/* ---------- 찾기 조건 ---------- */

export interface FindQuery {
  /** 공고명 낱말 (찾기용 글자, 두 글자 이상) */
  words: string[];
  /** 수요기관 (찾기용 글자) */
  agency: string;
  /** 공고번호로 찾을 때 */
  no: string | null;
  /** 한 글자라 빼고 찾은 낱말 */
  dropped: string[];
}

export function parseQuery(q: string, ag: string): FindQuery {
  const no = asNoticeNo(q);
  const raw = no ? [] : (q ?? "").split(/\s+/).map(normFind).filter(Boolean);
  const words = [...new Set(raw.filter((w) => w.length >= 2))];
  return { words, agency: normFind(ag), no, dropped: raw.filter((w) => w.length < 2) };
}

/**
 * 받아 올 글자 쌍 키를 고른다. 낱말마다 흔하지 않은 글자 쌍을 쓰고, 다 흔하면 그중 가장 덜 흔한 것 하나.
 * 고른 키가 많으면 덜 흔한 것부터 최대 max 개. 실제로 글자가 이어져 있는지는 공고 줄을 받아 다시 확인한다.
 */
export function pickKeys(fq: FindQuery, heavy: Record<string, number>, max = 8): string[] {
  const groups: string[][] = fq.words.map((w) => pairs(w).map(titleKey));
  if (fq.agency.length >= 2) groups.push(pairs(fq.agency).map(agencyKey));
  const keys = new Set<string>();
  for (const g of groups) {
    const light = g.filter((k) => !heavy[k]);
    if (light.length) light.forEach((k) => keys.add(k));
    else keys.add([...g].sort((a, b) => heavy[a] - heavy[b])[0]);
  }
  return [...keys].sort((a, b) => (heavy[a] ?? 0) - (heavy[b] ?? 0)).slice(0, max);
}

/** 받은 공고 줄이 찾기 조건에 맞는지 (글자가 실제로 이어져 들어 있는지) */
export function rowMatches(r: FindRow, fq: FindQuery): boolean {
  if (fq.no) return r[0].toUpperCase() === fq.no && (!fq.agency || normFind(r[3]).includes(fq.agency));
  const t = normFind(r[2]);
  if (!fq.words.every((w) => t.includes(w))) return false;
  return !fq.agency || normFind(r[3]).includes(fq.agency);
}
