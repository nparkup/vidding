import "server-only";
import type { SrcAnalysisData } from "./nara/srcAnalysis";
import type { BidQual } from "./eligibility";
import type { AppSettings, Bid, BidAttachment, ClientProfile, Inquiry, MailLog, WeeklyReport } from "./types";
import { adapter } from "./db";
import type { ExtractedSheet } from "./nara/docExtract";
import type { AwardStats } from "./rivalRate";
import type { AwardAnalysis } from "./awards/analysis";
import type { AgencySummary } from "./awards/agency";
import type { IndustrySummary } from "./awards/industry";
import type { PreSpec } from "./preSpecs";
import type { AptBidsFile, AptHistory } from "./apt";
import type { NuriBidsFile, NuriDocs } from "./nuri";
import type { RecentAwardsFile } from "./recentAwards";
import { emptyD2b, type D2bBidsFile } from "./d2b";
import type { OrderPlan } from "./orderPlans";
import type { Contract } from "./contracts";
import { buildMockBids } from "./mock/bids";
import { SEED_CLIENTS, SEED_INQUIRIES, SEED_REPORTS } from "./mock/seed";
import { fetchAllBidsWithChanges, hasServiceKey } from "./nara/client";
import type { NoticeChange } from "./noticeChanges";
import type { RateTable } from "./rateTable";
import type { AwardCount } from "./awards/format";

/**
 * 데이터 저장소.
 * - 고객사·상담·보고서·발송기록·설정: lib/db 어댑터(PostgreSQL 또는 JSON 파일)에 영구 저장
 * - 공고: 나라장터에서 다시 받을 수 있으므로 메모리 캐시
 */

/* ---------- 데모 시드 ---------- */
const g = globalThis as unknown as { __ipchalSeeded?: Promise<void>; __ipchalBids?: BidCache };

function ensureSeeded(): Promise<void> {
  if (process.env.SEED_DEMO === "false") return Promise.resolve();
  g.__ipchalSeeded ??= (async () => {
    const db = adapter();
    if (await db.isEmpty("clients")) for (const c of SEED_CLIENTS) await db.put("clients", c, c.joinedAt);
    if (await db.isEmpty("inquiries")) for (const q of SEED_INQUIRIES) await db.put("inquiries", q, q.createdAt);
    if (await db.isEmpty("reports")) for (const r of SEED_REPORTS) await db.put("reports", r, r.createdAt);
  })();
  return g.__ipchalSeeded;
}

async function col<T>(name: Parameters<ReturnType<typeof adapter>["list"]>[0]) {
  await ensureSeeded();
  return adapter().list<T>(name);
}
async function one<T>(name: Parameters<ReturnType<typeof adapter>["get"]>[0], id: string) {
  await ensureSeeded();
  return adapter().get<T>(name, id);
}

export const storageKind = () => adapter().kind;

/* ---------- 공고 ---------- */
interface BidCache { items: Bid[]; attachments?: Record<string, BidAttachment[]>; sheets?: Record<string, ExtractedSheet>; quals?: Record<string, BidQual>; awardStats?: AwardStats; analyses?: Record<string, AwardAnalysis>; agencies?: Record<string, AgencySummary>; industries?: Record<string, IndustrySummary>; preSpecs?: PreSpec[]; orderPlans?: OrderPlan[]; contracts?: Contract[]; aptBids?: AptBidsFile; nuriBids?: NuriBidsFile; nuriDocs?: Record<string, NuriDocs>; awardCount?: AwardCount; changes?: NoticeChange[]; rateTable?: RateTable; recentAwards?: RecentAwardsFile; syncedAt: string; source: "mock" | "g2b"; error?: string }
const STALE_MS = 30 * 60 * 1000;

function bidCache(): BidCache {
  g.__ipchalBids ??= { items: buildMockBids(), syncedAt: new Date(0).toISOString(), source: "mock" };
  return g.__ipchalBids;
}

/**
 * 정적 빌드(GitHub Pages): scripts/fetch-bids.ts 가 미리 받아 둔 파일을 그대로 사용.
 * 파일이 수백 MB라 페이지마다 다시 읽으면 페이지 생성 워커(Next가 힙 옵션을 빼서 약 2GB)가 메모리를 넘긴다
 * (2026-11-21 run 44847080545). 워커마다 한 번만 읽어 둔다
 */
let fileMemo: BidCache | null | undefined;
function fileBids(): BidCache | null {
  const f = process.env.BIDS_FILE;
  if (!f) return null;
  if (fileMemo !== undefined) return fileMemo;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs");
  fileMemo = JSON.parse(readUtf8(fs.readFileSync(f))) as BidCache;
  return fileMemo;
}

/**
 * readFileSync(f, "utf8") 는 파일이 512MB(바이트)를 넘으면 ERR_STRING_TOO_LONG 으로 멈춘다.
 * 한글은 UTF-8 3바이트가 글자 하나라 글자 수는 그보다 훨씬 적으므로, 나눠 풀어 이어 붙인다
 * (2026-11-23 run 45163339406, bids.json 압축 88MB).
 */
function readUtf8(buf: Buffer): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { StringDecoder } = require("string_decoder") as typeof import("string_decoder");
  const dec = new StringDecoder("utf8");
  const step = 64 * 1024 * 1024;
  let out = "";
  for (let i = 0; i < buf.length; i += step) out += dec.write(buf.subarray(i, i + step));
  return out + dec.end();
}

export async function getBids(): Promise<Bid[]> {
  const fromFile = fileBids();
  if (fromFile) {
    g.__ipchalBids = fromFile;
    return fromFile.items;
  }
  const c = bidCache();
  const stale = Date.now() - new Date(c.syncedAt).getTime() > STALE_MS;
  if (stale) {
    const first = new Date(c.syncedAt).getTime() === 0;
    // 첫 수집만 기다리고, 이후에는 캐시를 바로 보여주며 백그라운드에서 갱신
    if (first) await syncBids();
    else void syncBids().catch(() => {});
  }
  return bidCache().items;
}

/** 공고별 첨부파일 목록 (정적 빌드에서 미리 받아 둔 것). 서버 배포에서는 /api/premium/attachments 로 공고마다 조회 */
let sheetMemo: Record<string, ExtractedSheet> | null = null;
/** 빌드 때 첨부에서 미리 읽은 평가표와 공고서의 기준 */
export async function getExtractedSheets(): Promise<Record<string, ExtractedSheet>> {
  if (!process.env.BIDS_FILE) return {};
  sheetMemo ??= fileBids()?.sheets ?? {};
  return sheetMemo;
}

let awardMemo: AwardStats | null | undefined;
/** 빌드 때 만든 전년도 낙찰률 통계 (없으면 null) */
export async function getAwardStats(): Promise<AwardStats | null> {
  if (!process.env.BIDS_FILE) return null;
  if (awardMemo === undefined) awardMemo = fileBids()?.awardStats ?? null;
  return awardMemo;
}

let analysisMemo: Record<string, AwardAnalysis> | null = null;
/** 빌드 때 만든 공고별 낙찰 결과 분석 (전년도·과거 같은 사업·비슷한 공고) */
export async function getAwardAnalyses(): Promise<Record<string, AwardAnalysis>> {
  if (!process.env.BIDS_FILE) return {};
  analysisMemo ??= fileBids()?.analyses ?? {};
  return analysisMemo;
}

let agencyMemo: Record<string, AgencySummary> | null = null;
/** 빌드 때 만든 수요기관별 발주처 분석 (키: 수요기관 이름) */
export async function getAgencySummaries(): Promise<Record<string, AgencySummary>> {
  if (!process.env.BIDS_FILE) return {};
  agencyMemo ??= fileBids()?.agencies ?? {};
  return agencyMemo;
}

let industryMemo: Record<string, IndustrySummary> | null = null;
/** 빌드 때 받은 업종별 분석 (키: 업종) */
export async function getIndustrySummaries(): Promise<Record<string, IndustrySummary>> {
  if (!process.env.BIDS_FILE) return {};
  industryMemo ??= fileBids()?.industries ?? {};
  return industryMemo;
}

/** 빌드 때 받은 최근 2주 사전규격 */
export async function getPreSpecs(): Promise<PreSpec[]> {
  if (!process.env.BIDS_FILE) return [];
  return fileBids()?.preSpecs ?? [];
}

/** 빌드 때 받은 공동주택(아파트) 입찰 (서버 배포·키 없음이면 빈 목록) */
export async function getAptBids(): Promise<AptBidsFile> {
  const f = process.env.BIDS_FILE ? fileBids()?.aptBids : undefined;
  if (!f) return { builtAt: new Date().toISOString(), items: [] };
  // 낙찰 결과로 본 예측(history)은 아파트 예측 화면만 쓰므로 따로 보낸다 (/apt-history-data.json)
  return { ...f, items: f.items.map(({ history: _h, ...b }) => b) };
}

/** 빌드 때 받은 누리장터 민간 입찰 (서버 배포·키 없음이면 빈 목록) */
export async function getNuriBids(): Promise<NuriBidsFile> {
  const f = process.env.BIDS_FILE ? fileBids()?.nuriBids : undefined;
  return f ?? { builtAt: new Date().toISOString(), items: [], results: [], contracts: [], rates: [] };
}

/** 민간 예측의 공고별 평가 자료 (키: 공고번호-차수, 배점표가 있는 공고만) */
export async function getNuriDocs(): Promise<Record<string, NuriDocs>> {
  return (process.env.BIDS_FILE ? fileBids()?.nuriDocs : undefined) ?? {};
}

/** 아파트 예측의 낙찰 결과로 본 예측 (키: K-apt 입찰번호) */
export async function getAptHistory(): Promise<Record<string, AptHistory>> {
  const f = process.env.BIDS_FILE ? fileBids()?.aptBids : undefined;
  return Object.fromEntries((f?.items ?? []).filter((b) => b.history).map((b) => [b.no, b.history!]));
}

/** 빌드 때 받은 국방전자조달(D2B) 공고·개찰 결과·계약 (data/d2b-bids.json, bids.json 과 따로). 없으면 빈 자료 */
export async function getD2bBids(): Promise<D2bBidsFile> {
  const f = process.env.BIDS_FILE;
  if (!f) return emptyD2b();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path") as typeof import("path");
  const sep = path.join(path.dirname(f), "d2b-bids.json");
  try { return (fs.existsSync(sep) ? (JSON.parse(fs.readFileSync(sep, "utf8")) as D2bBidsFile | null) : null) ?? emptyD2b(); } catch { return emptyD2b(); }
}

/** 입찰 분석 출처 선택(공동주택·국방전자조달·누리장터) 자료 (data/src-analysis.json). 빌드 워커마다 한 번만 읽는다 */
let srcAnalysisMemo: SrcAnalysisData | null | undefined;
export async function getSrcAnalysis(): Promise<SrcAnalysisData | null> {
  if (srcAnalysisMemo !== undefined) return srcAnalysisMemo;
  const f = process.env.BIDS_FILE;
  if (!f) return (srcAnalysisMemo = null);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path") as typeof import("path");
  const sep = path.join(path.dirname(f), "src-analysis.json");
  try { srcAnalysisMemo = fs.existsSync(sep) ? (JSON.parse(fs.readFileSync(sep, "utf8")) as SrcAnalysisData) : null; } catch { srcAnalysisMemo = null; }
  return srcAnalysisMemo;
}

/** 빌드 때 만든 최근 낙찰 결과 목록 (/awards). 없으면 null */
export async function getRecentAwards(): Promise<RecentAwardsFile | null> {
  const f = process.env.BIDS_FILE;
  if (!f) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const path = require("path") as typeof import("path");
  const sep = path.join(path.dirname(f), "recent-awards.json");
  if (fs.existsSync(sep)) return JSON.parse(fs.readFileSync(sep, "utf8")) as RecentAwardsFile | null;
  // 예전 자료(bids.json 안에 들어 있던 때)
  return fileBids()?.recentAwards ?? null;
}

/** 빌드 때 받은 발주 예정 계획 (이번 달부터 넉 달) */
export async function getOrderPlans(): Promise<OrderPlan[]> {
  if (!process.env.BIDS_FILE) return [];
  return fileBids()?.orderPlans ?? [];
}

/** 빌드 때 받은 최근 2주 경쟁 계약 */
export async function getContracts(): Promise<Contract[]> {
  if (!process.env.BIDS_FILE) return [];
  return fileBids()?.contracts ?? [];
}

let qualMemo: Record<string, BidQual> | null = null;
/** 빌드 때 수집한 공고별 참가자격 자료 (업종 제한·참가지역) */
export async function getQualifications(): Promise<Record<string, BidQual>> {
  if (!process.env.BIDS_FILE) return {};
  qualMemo ??= fileBids()?.quals ?? {};
  return qualMemo;
}

let attachMemo: Record<string, BidAttachment[]> | null = null;
export async function getAttachments(): Promise<Record<string, BidAttachment[]>> {
  if (!process.env.BIDS_FILE) return {};
  attachMemo ??= fileBids()?.attachments ?? {};
  return attachMemo;
}

export async function getBid(id: string): Promise<Bid | undefined> {
  return (await getBids()).find((b) => b.id === id);
}

let inflight: Promise<BidCache> | null = null;

export function syncBids(): Promise<BidCache> {
  inflight ??= doSync().finally(() => { inflight = null; });
  return inflight;
}

async function doSync(): Promise<BidCache> {
  if (!hasServiceKey()) {
    g.__ipchalBids = { items: buildMockBids(), syncedAt: new Date().toISOString(), source: "mock" };
    return g.__ipchalBids;
  }
  try {
    const { bids: items, changes } = await fetchAllBidsWithChanges();
    const prev = g.__ipchalBids;
    g.__ipchalBids = { items, changes, rateTable: prev?.rateTable, syncedAt: new Date().toISOString(), source: "g2b" };
  } catch (e) {
    // API 실패 시 목업으로 서비스 유지 (오류는 관리자 화면에 표시)
    g.__ipchalBids = { items: buildMockBids(), syncedAt: new Date().toISOString(), source: "mock", error: (e as Error).message };
  }
  return g.__ipchalBids;
}

/** 최근 정정·취소 공고 내역 (lib/noticeChanges). 공고를 받을 때 함께 만든다 */
let changeMemo: NoticeChange[] | null = null;
export async function getNoticeChanges(): Promise<NoticeChange[]> {
  if (process.env.BIDS_FILE) return (changeMemo ??= fileBids()?.changes ?? []);
  await getBids();
  return bidCache().changes ?? [];
}

/** 발주 기준별 낙찰하한율 집계 (lib/rateTable). 정적 빌드는 빌드 때 만든 것, 서버는 지금 공고로 만든다 */
let rateMemo: RateTable | null | undefined;
export async function getRateTable(): Promise<RateTable | null> {
  if (process.env.BIDS_FILE) { if (rateMemo === undefined) rateMemo = fileBids()?.rateTable ?? null; return rateMemo; }
  return bidCache().rateTable ?? null;
}

/** 낙찰 저장소(R2)에 쌓인 낙찰 건수. 빌드가 저장소를 못 읽었으면 null */
export const getAwardCount = () => bidCache().awardCount ?? null;

export function getSyncInfo() {
  const { syncedAt, source, error, items } = bidCache();
  return { syncedAt, source, error, count: items.length, hasKey: hasServiceKey() };
}

/* ---------- 고객사 ---------- */
export const listClients = () => col<ClientProfile>("clients");
export const getClient = (id: string) => one<ClientProfile>("clients", id);

export async function upsertClient(c: ClientProfile) {
  await ensureSeeded();
  await adapter().put("clients", c, c.joinedAt);
}

export async function toggleWatch(clientId: string, bidId: string) {
  const c = await getClient(clientId);
  if (!c) return;
  c.watchlist = c.watchlist.includes(bidId) ? c.watchlist.filter((x) => x !== bidId) : [...c.watchlist, bidId];
  await upsertClient(c);
}

/* ---------- 상담 신청 ---------- */
export const listInquiries = () => col<Inquiry>("inquiries");
export const getInquiry = (id: string) => one<Inquiry>("inquiries", id);

export async function addInquiry(q: Omit<Inquiry, "id" | "createdAt" | "status">): Promise<Inquiry> {
  await ensureSeeded();
  const item: Inquiry = { ...q, id: `q-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: new Date().toISOString(), status: "신규" };
  await adapter().put("inquiries", item, item.createdAt);
  return item;
}

export async function setInquiryStatus(id: string, status: Inquiry["status"]) {
  const q = await getInquiry(id);
  if (q) await adapter().put("inquiries", { ...q, status });
}

/* ---------- 주간 보고서 ---------- */
export const listReports = () => col<WeeklyReport>("reports");
export const getReport = (id: string) => one<WeeklyReport>("reports", id);

export async function addReport(r: Omit<WeeklyReport, "id" | "createdAt">): Promise<WeeklyReport> {
  await ensureSeeded();
  const item: WeeklyReport = { ...r, id: `r-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: new Date().toISOString() };
  await adapter().put("reports", item, item.createdAt);
  return item;
}

export async function setReportStatus(id: string, status: WeeklyReport["status"]) {
  const r = await getReport(id);
  if (r) await adapter().put("reports", { ...r, status });
}

/* ---------- 메일 발송 기록 ---------- */
export const listMailLog = () => col<MailLog>("mail_log");

export async function addMailLog(m: Omit<MailLog, "id" | "createdAt">): Promise<MailLog> {
  const item: MailLog = { ...m, id: `m-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: new Date().toISOString() };
  await adapter().put("mail_log", item, item.createdAt);
  return item;
}

/* ---------- 설정 ---------- */
const DEFAULT_SETTINGS: AppSettings = { sendHour: 7, sendOnWeekdaysOnly: true };

export async function getSettings(): Promise<AppSettings> {
  const s = await adapter().get<AppSettings & { id: string }>("settings", "app");
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}

export async function updateSettings(s: Partial<AppSettings>) {
  const cur = await getSettings();
  await adapter().put("settings", { id: "app", ...cur, ...s });
}
