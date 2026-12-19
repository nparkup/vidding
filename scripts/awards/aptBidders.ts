/**
 * 공동주택(K-apt) 경쟁입찰 결과의 응찰 업체별 금액·평가점수·낙찰 여부와 계약기간을 K-apt 공개 화면에서 모은다.
 * 공식 API(입찰결과공지 getBidEntrpsInfoSearchV3)에는 응찰 금액이 없고 계약기간도 대부분 비어 있어서다 (사용자 결정 2026-12-18).
 *
 * - 사이트 부담을 줄이려고 K-apt 요청은 하나씩, 시작 간격 1.5초 이상 (APT_BIDDERS_GAP_MS).
 * - 매 실행: 최근 30일 마감분을 다시 훑어 새 결과·상태가 바뀐 결과를 받고(전날 올라온 것 포함),
 *   남은 시간에는 지난달부터 거꾸로 한 달씩 보관 기간(최근 10년, 해마다 1월 1일 기준) 안의 전체 결과를 채운다. 다 채운 달은 state.json 에 적어 다시 훑지 않는다.
 * - 취소·수정취소는 응찰 업체가 없어 목록 줄만 남기고 상세는 묻지 않는다.
 * - 대표자·전화·회사주소·담당자는 읽지도 저장하지도 않는다.
 * - 저장: R2 apt/bidders/{마감 연도}.json.gz ({ [입찰번호]: AptBidRec }), apt/bidders/state.json. 몇 분마다 저장해 멈춰도 이어 간다.
 * - R2 버킷이 4.8GB 를 넘으면 멈춘다 (5GB 전 사용자 승인 규칙).
 * 실행: npx tsx scripts/awards/aptBidders.ts (CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, MAX_MINUTES)
 * 시험: R2_LOCAL_DIR=/tmp/r2 MAX_MINUTES=3 npx tsx scripts/awards/aptBidders.ts
 */
import { appendFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { listLooksOk, listRowCount, parseResultDetail, parseResultList, type AptBidder, type AptResultRow } from "./aptBiddersParse";
import { r2BucketBytes, r2Delete, r2Get, r2Put } from "./r2";

/** 저장 한 건 (짧은 키로 줄인다) */
export interface AptBidRec {
  /** 공고명 */ t: string;
  /** 마감 일시 */ c: string;
  /** 상태 (낙찰·유찰·취소 …) */ s: string;
  /** 낙찰방법 */ w: string;
  /** 입찰 시스템 */ y: string;
  /** 목록의 낙찰 금액 */ a: number | null;
  /** 단지명 */ k: string;
  /** 공고일 */ p: string;
  /** 상세를 읽었으면 1 */ f?: 1;
  /** 응찰 업체 [업체명, 사업자번호, 응찰금액, 평가점수, 낙찰, 낙찰무효] */ b?: AptBidder[];
  /** 낙찰업체만 있는 옛 형식 [업체명, 사업자번호, 계약금액(VAT 별도), 선정방법] */ wo?: [string, string, number | null, string];
  /** 계약기간 원문·시작·끝·일수 */ pe?: string; st?: string; en?: string; dy?: number;
  /** 입찰분류·입찰방법·입찰종류·사유·개찰일시·주택관리업자·세대수·동수 */
  cl?: string; wy?: string; kd?: string; r?: string; o?: string; m?: string; hh?: number; dg?: number;
}
export type AptBidShard = Record<string, AptBidRec>;
interface State { v?: number; months: Record<string, { rows: number; at: string }>; oldest?: string; updated?: string }

const BASE = process.env.APT_BIDDERS_BASE || "https://www.k-apt.go.kr";
const KEY = (year: string) => `apt/bidders/${year}.json.gz`;
const STATE_KEY = "apt/bidders/state.json";
const STATE_V = 2;
const MAX_MS = Math.min(340, Number(process.env.MAX_MINUTES || 330)) * 60_000;
const GAP_MS = Math.max(1500, Number(process.env.APT_BIDDERS_GAP_MS || 1500));
const SAVE_EVERY = 10 * 60_000;
const RECENT_DAYS = 30;
const PAGE = 500;
/**
 * 보관 기간: 네 출처 공통 규칙(사용자 2026-12-18, src/lib/retention.ts 와 같음) — 해마다 1월 1일 기준 최근 10년.
 * 2026년엔 2016-01 부터, 2027년엔 2017-01 부터. K-apt 결과 공개 자체는 2010년 자료부터 있다(2026-12-18 확인).
 */
const RETAIN_YEARS = 10;
const KEEP_YEAR = new Date(Date.now() + 9 * 3600_000).getUTCFullYear() - RETAIN_YEARS;
const FIRST_MONTH = `${KEEP_YEAR}-01`;
const R2_STOP_BYTES = 4.8e9;
const NO_DETAIL = /^(취소|수정취소)$/;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const started = Date.now();
const timeLeft = () => MAX_MS - (Date.now() - started);

let lastReq = 0;
let requests = 0;
/** K-apt 요청: 하나씩, 시작 간격 GAP_MS. 실패는 30초·60초 쉬고 두 번 더 */
async function get(path: string): Promise<string> {
  let err: unknown;
  for (let i = 0; i < 3; i++) {
    const wait = lastReq + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastReq = Date.now();
    requests++;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30_000);
    try {
      const r = await fetch(BASE + path, { signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "ko-KR,ko;q=0.9" } });
      if (r.ok) return await r.text();
      err = new Error(`HTTP ${r.status}`);
    } catch (e) {
      err = e;
    } finally {
      clearTimeout(timer);
    }
    await sleep(30_000 * (i + 1));
  }
  throw err instanceof Error ? err : new Error(String(err));
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const kstNow = () => new Date(Date.now() + 9 * 3600_000);
const monthRange = (m: string): [string, string] => {
  const [y, mo] = m.split("-").map(Number);
  const end = new Date(Date.UTC(y, mo, 0));
  return [`${m}-01`, ymd(end)];
};
const prevMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

/** 마감일 범위의 결과 목록 전체 (500건씩 넘김) */
async function listRange(from: string, to: string): Promise<AptResultRow[]> {
  const out = new Map<string, AptResultRow>();
  for (let page = 1; page < 400; page++) {
    const q = new URLSearchParams({ type: "3", searchDateGb: "bid", dateStart: from, dateEnd: to, pageSelect: String(PAGE), pageNo: String(page) });
    const html = await get(`/bid/bidList.do?${q}`);
    if (!listLooksOk(html)) throw new Error(`목록 화면이 예상과 다름 (${from}~${to} ${page}쪽)`);
    const rows = parseResultList(html);
    for (const r of rows) out.set(r.no, r);
    const n = listRowCount(html);
    if (rows.length < n) console.log(`목록 ${from}~${to} ${page}쪽: 줄 ${n} 중 ${n - rows.length}줄 못 읽음`);
    if (n < PAGE) break;
  }
  return [...out.values()];
}

// ---------- 저장소 ----------
const shards = new Map<string, AptBidShard>();
const dirty = new Set<string>();
const yearOf = (r: { close: string } | AptBidRec) => ("close" in r ? r.close : r.c).slice(0, 4) || "0000";
async function shard(year: string): Promise<AptBidShard> {
  let s = shards.get(year);
  if (!s) {
    const buf = await r2Get(KEY(year));
    s = buf ? (JSON.parse(gunzipSync(buf).toString()) as AptBidShard) : {};
    shards.set(year, s);
  }
  return s;
}
let savedBytes = 0;
async function saveAll(state: State): Promise<void> {
  for (const y of dirty) {
    // 읽지 않은 연도는 쓰지 않는다 (빈 값으로 덮어쓰지 않게)
    if (!shards.has(y)) continue;
    const body = gzipSync(Buffer.from(JSON.stringify(shards.get(y) ?? {})));
    await r2Put(KEY(y), body, "application/gzip");
    savedBytes = body.length;
  }
  dirty.clear();
  state.updated = new Date().toISOString();
  await r2Put(STATE_KEY, Buffer.from(JSON.stringify(state)), "application/json");
}

const listPart = (r: AptResultRow): AptBidRec => ({ t: r.title, c: r.close.slice(0, 16), s: r.state, w: r.how, y: r.sys, a: r.amount, k: r.apt, p: r.posted.slice(0, 16) });

let details = 0, withBidders = 0, failed = 0, streak = 0;
let stop = "";

/** 목록 줄들을 저장하고, 새 결과·상태가 바뀐 결과의 상세를 읽는다. 시간이 다 되면 false */
async function handle(rows: AptResultRow[], state: State, lastSave: { t: number }): Promise<boolean> {
  for (const r of rows) {
    if (stop) return false;
    if (timeLeft() < 60_000) { stop = "시간 한도"; return false; }
    const y = yearOf(r);
    if (y < String(KEEP_YEAR)) continue;
    const s = await shard(y);
    const old = s[r.no];
    const need = !NO_DETAIL.test(r.state) && (!old?.f || old.s !== r.state);
    if (!need) {
      if (!old || old.s !== r.state || old.a !== r.amount) { s[r.no] = { ...(old ?? {}), ...listPart(r) }; dirty.add(y); }
      continue;
    }
    try {
      const d = parseResultDetail(await get(`/bid/bidDetail.do?${new URLSearchParams({ type: "3", bidNum: r.no })}`));
      const rec: AptBidRec = { ...listPart(r), f: 1 };
      if (d.bidders.length) { rec.b = d.bidders; withBidders++; }
      if (d.winnerOnly) rec.wo = [d.winnerOnly.name, d.winnerOnly.bizno, d.winnerOnly.amount, d.winnerOnly.method];
      if (d.period) rec.pe = d.period;
      if (d.start) rec.st = d.start;
      if (d.end) rec.en = d.end;
      if (d.days) rec.dy = d.days;
      if (d.cls) rec.cl = d.cls;
      if (d.way) rec.wy = d.way;
      if (d.kind) rec.kd = d.kind;
      if (d.reason) rec.r = d.reason;
      if (d.opened) rec.o = d.opened.slice(0, 16);
      if (d.mgr) rec.m = d.mgr;
      if (d.hh) rec.hh = d.hh;
      if (d.dong) rec.dg = d.dong;
      s[r.no] = rec;
      dirty.add(y);
      details++;
      streak = 0;
    } catch (e) {
      failed++;
      // 연달아 실패하면 막힌 것으로 보고 이번 실행을 멈춘다 (다음 실행이 이어 간다)
      if (++streak >= 8) { stop = `연속 실패 ${streak}회 (${e instanceof Error ? e.message : String(e)})`; return false; }
    }
    if (Date.now() - lastSave.t > SAVE_EVERY) {
      await saveAll(state);
      lastSave.t = Date.now();
      const min = (Date.now() - started) / 60_000;
      console.log(`${min.toFixed(0)}분: 상세 ${details.toLocaleString()}건(응찰 업체 있음 ${withBidders.toLocaleString()})·실패 ${failed} · 요청 ${requests.toLocaleString()}회`);
    }
  }
  return true;
}

async function main() {
  const used = await r2BucketBytes();
  if (used && used > R2_STOP_BYTES) throw new Error(`R2 버킷 ${(used / 1e9).toFixed(2)}GB — 5GB 전 승인 규칙으로 멈춤`);
  const stateBuf = await r2Get(STATE_KEY);
  const state: State = stateBuf ? JSON.parse(stateBuf.toString()) : { months: {} };
  // v2: 첫 실행(v 없음)은 목록 첫 쪽만 읽고 민간 전자입찰 번호(kg2b_)를 빠뜨려 달 기록을 다시 채운다.
  // 이미 받은 상세는 저장소에 있어 다시 받지 않는다.
  if (state.v !== STATE_V) { state.months = {}; delete state.oldest; state.v = STATE_V; }
  // 보관 기간이 지난 해 파일·달 기록은 지운다 (해가 바뀐 첫 실행에서)
  for (const m of Object.keys(state.months)) if (m < FIRST_MONTH) delete state.months[m];
  if (state.oldest && state.oldest < FIRST_MONTH) state.oldest = FIRST_MONTH;
  for (let y = KEEP_YEAR - 1; y >= KEEP_YEAR - 3; y--) await r2Delete(KEY(String(y)));
  const lastSave = { t: Date.now() };

  // 1. 최근 30일 마감분 (전날 올라온 결과·바뀐 상태)
  const today = kstNow();
  try {
    const recent = await listRange(ymd(new Date(today.getTime() - RECENT_DAYS * 86_400_000)), ymd(today));
    console.log(`최근 ${RECENT_DAYS}일 결과 ${recent.length.toLocaleString()}건 확인`);
    await handle(recent, state, lastSave);
  } catch (e) {
    stop = `목록 오류 (${e instanceof Error ? e.message : String(e)})`;
  }

  // 2. 지난달부터 거꾸로 한 달씩 전체 채우기 (최근 30일과 겹치는 이번 달은 1에서 다룬다)
  let month = prevMonth(ymd(today).slice(0, 7));
  let emptyRun = 0;
  while (!stop && !state.oldest && month >= FIRST_MONTH) {
    if (state.months[month]) { month = prevMonth(month); continue; }
    if (timeLeft() < 5 * 60_000) { stop = "시간 한도"; break; }
    const [from, to] = monthRange(month);
    let rows: AptResultRow[];
    try { rows = await listRange(from, to); } catch (e) { stop = `목록 오류 (${e instanceof Error ? e.message : String(e)})`; break; }
    const ok = await handle(rows, state, lastSave);
    if (!ok) break;
    state.months[month] = { rows: rows.length, at: new Date().toISOString() };
    console.log(`${month}: ${rows.length.toLocaleString()}건 끝`);
    emptyRun = rows.length ? 0 : emptyRun + 1;
    if (emptyRun >= 12) { state.oldest = month; break; }
    month = prevMonth(month);
  }
  if (!stop && month < FIRST_MONTH) state.oldest = FIRST_MONTH;

  await saveAll(state);
  const doneMonths = Object.keys(state.months).length;
  let left = 0;
  if (!state.oldest) for (let m = prevMonth(ymd(today).slice(0, 7)); m >= FIRST_MONTH; m = prevMonth(m)) if (!state.months[m]) left++;
  console.log(`끝: ${stop || (state.oldest ? "전체 채움" : "이번 실행 분량 끝")} · 상세 ${details.toLocaleString()}건(응찰 업체 있음 ${withBidders.toLocaleString()})·실패 ${failed} · K-apt 요청 ${requests.toLocaleString()}회 · 채운 달 ${doneMonths}개, 남은 달 약 ${left}개 · 마지막 저장 ${(savedBytes / 1e6).toFixed(1)}MB`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `left=${left}\nstop=${stop === "시간 한도" ? "time" : stop ? "other" : "done"}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
