/**
 * 나라장터 낙찰 10년치(AWARD_YEARS)를 모아 Cloudflare R2(bidmate-awards)에 저장한다. GitHub Actions(.github/workflows/awards.yml)가 실행한다.
 *
 *   npx tsx scripts/awards/collect.ts            수집 + 샤드·통계 다시 만들기
 *   npx tsx scripts/awards/collect.ts check      토큰의 R2 읽기·쓰기 권한만 확인
 *   npx tsx scripts/awards/collect.ts raw        원자료만 받고 샤드·통계는 그대로 둔다 (배포 전 코드로 미리 채울 때)
 *   npx tsx scripts/awards/collect.ts rank       개찰 순위 1~5위만 받는다 (수집과 따로, 매일 하루 호출 한도 안에서)
 *   npx tsx scripts/awards/collect.ts index      받아 둔 원자료로 낙찰 결과 분석 색인(idx/)만 다시 만든다 (API를 부르지 않는다)
 *
 * 1. 한 주(월~일) 단위로 받는다. 낙찰정보·입찰공고정보 API는 한 번에 7일까지만 조회된다(2026-11-10 공지).
 *    - 낙찰: 낙찰정보서비스 getScsbidListSttus{Servc,Cnstwk,Thng} (최종낙찰자 목록, 등록일 기준)
 *    - 공고: 입찰공고정보서비스 getBidPblancListInfo{op}02 (계약방법·추정가격·분류), PrtcptPsblRgn02(지역), LicenseLimit02(업종),
 *      {op}BsisAmount02(기초금액)
 *    - 예정가격: 낙찰정보서비스 getOpengResultListInfo{op}PreparPcDetail (개찰일 기준. 복수예비가격 15개마다 한 줄이라 공고별 한 줄로 묶어
 *      예비가격 목록·추첨 번호·적격심사 기준과 함께 저장)
 *    최근 주부터 거꾸로 받고, 아직 끝나지 않은 최근 2주는 매번 다시 받는다. 끝난 주는 다시 받지 않는다.
 * 2. 실행 한 번에 MAX_MINUTES 분까지만 받고 멈춘다. 다음 실행이 이어 받는다(처음 채우는 기간은 며칠에 나눠 받는다).
 * 3. 받은 원자료를 공고번호로 합쳐 사업자번호별 샤드와 낙찰률 통계를 만들고, 바뀐 파일만 올린다.
 * 개찰 순위: 낙찰정보서비스 getOpengResultListInfoOpengCompt 는 기간 조회가 안 되고 공고번호마다 불러야 한다(2026-11-18 확인).
 *    10년치 약 300만 공고라 하루 한도(운영계정 10만 회) 안에서 최근 주부터 약 4주에 나눠 받는다. 참가 1곳인 공고는 부르지 않는다.
 *    상태는 rank-state.json 에 따로 둬서 수집 실행과 동시에 돌아도 manifest.json 을 덮어쓰지 않는다.
 * 4. 용량 한도: R2 사용량이 승인 용량(R2_APPROVED_BYTES, 기본 5GB)의 90%에 닿거나, 예상 최종 용량이 승인 용량을 넘으면
 *    올리기 전에 멈추고 실패로 끝낸다(사용자 승인 후 R2_APPROVED_BYTES 를 올려야 이어진다).
 */
// 공공데이터포털 호출 수 (관리자 화면 API 사용량). 다른 모듈보다 먼저 불러 전역 fetch를 감싼다
import { flushApiCounts } from "../apiCounter";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname } from "path";
import { insideDir } from "../../src/lib/net/cacheFile";
import { gunzipSync, gzipSync } from "zlib";
import {
  AWARD_OPS, AWARD_YEARS, BIZ_OF_OP, FRGN_OP, NOTICE_LEAD_WEEKS, OPS, RANK_TOP, RANK_V, SHARD_COLS, addDays, awardStartWeek, iso, kstNow, mondayOf, rateMethodOf,
  firstLicense, regionOfAddress, shardOf, weeksBetween, ymd, type AwardBiz, type AwardMeta, type OpenRawRow, type RankRawEntry, type RankRawRow,
  type ShardFile, type ShardRow, type TopBidder,
} from "../../src/lib/awards/format";
import { BANDS, bandOf, statKey, type RateStat } from "../../src/lib/rivalRate";
import {
  AGENCY_BUCKETS, AGENCY_COLS, type LotWinner, SIMILAR_MIN, SIMILAR_YEARS, agencyBucket, analyzeBid, provinceKey, bandOfAmount, firstLic, forecast, likelyBidders, methodCode, METHOD_NAME, quantile, r3, regionalKeys, relatedRows, relatedAwards, similarKey,
  type AnalyzeTarget,
  type AgencyIndexFile,
  KW_MIN_DF, KW_ROWS, keywords, noteCounts, type NoteCounts, kwBucket, type KwIndexFile, type KwLookup, type KwPosting, type KwRow,
  type AwardAnalysis, type AgencyRow, type SimilarIndexFile, type SimilarStat,
} from "../../src/lib/awards/analysis";
import { assessHit, assessSamples, assessStats } from "../../src/lib/awards/assess";
import { agencySummary } from "../../src/lib/awards/agency";
import { industryId, industryPeriods, industrySummary, type IndustrySummary } from "../../src/lib/awards/industry";
import { classify } from "../../src/lib/classify";
import { CATEGORIES, type ServiceCategory } from "../../src/lib/types";
import { CORP_BUCKETS, corpBucket, corpNameKeys, type CorpEntry, type CorpIndexFile } from "../../src/lib/awards/corps";
import { failStat, type FailIndexFile, type FailStat } from "../../src/lib/awards/fail";
import { isOrgKeyword, type NeighborFile } from "../../src/lib/awards/neighbors";
import { buildLikelyModel } from "./likelyModel";
import { buildPartModel } from "./partModel";
import { CORP_IND_BUCKETS, corpIndKey, type CorpIndFile } from "./corpInd";
import { r2BucketBytes, r2Delete, r2Get, r2Put } from "./r2";
import { RETAIN_YEARS, keepFromYear } from "../../src/lib/retention";
import { buildFindIndex } from "./findIndex";
import { CUTOFF_DAYS, computeScorecard, liveScore, lwltTableOf, scorecardWindow, shiftDay } from "./scorecard";
import { LWLT_TABLE_DAYS, LWLT_TABLE_KEY } from "../../src/lib/awards/lwltTable";
import { predLogKey, type PredLogFile, type PredRec } from "../../src/lib/awards/predLog";

const NARA = "https://apis.data.go.kr/1230000";
const ROWS = 999; // 1000 이상이면 10건만 온다
const WORK = process.env.AWARDS_WORK_DIR || ".cache/awards";
const MAX_MS = Math.min(300, Number(process.env.MAX_MINUTES || 100)) * 60_000;
const APPROVED = Number(process.env.R2_APPROVED_BYTES || 5e9);
/** 이번 실행이 전체 실행인지. 2시간마다 도는 수집은 20시간에 한 번만 전체(기업명 색인까지), 나머지는 최근 주만 받아 샤드·색인을 다시 만든다. 색인 모드는 항상 전체 */
let fullRun = true;
const STOP_AT = APPROVED * 0.9;
const CONCURRENCY = 3;
const GAP_MS = 250;
const started = Date.now();

type Kind = "award" | "notice" | "rgn" | "lic" | "base" | "plan" | "open" | "lot";
// 외자(Frgcpt)는 낙찰·공고·예정가격·개찰결과만 있다 (기초금액 공개 오퍼레이션은 국내 업무만, 2026-11-29 확인)
const KINDS: { kind: Kind; ops: string[]; path: string; op: (o: string) => string; lead: boolean }[] = [
  { kind: "award", ops: AWARD_OPS, path: "/as/ScsbidInfoService", op: (o) => `getScsbidListSttus${o}`, lead: false },
  { kind: "notice", ops: AWARD_OPS, path: "/ad/BidPublicInfoService02", op: (o) => `getBidPblancListInfo${o}02`, lead: true },
  { kind: "rgn", ops: ["all"], path: "/ad/BidPublicInfoService02", op: () => "getBidPblancListInfoPrtcptPsblRgn02", lead: true },
  { kind: "lic", ops: ["all"], path: "/ad/BidPublicInfoService02", op: () => "getBidPblancListInfoLicenseLimit02", lead: true },
  { kind: "base", ops: Object.values(OPS), path: "/ad/BidPublicInfoService02", op: (o) => `getBidPblancListInfo${o}BsisAmount02`, lead: true },
  { kind: "plan", ops: AWARD_OPS, path: "/as/ScsbidInfoService", op: (o) => `getOpengResultListInfo${o}PreparPcDetail`, lead: true },
  // 개찰결과 목록: 유찰·재입찰을 포함한 모든 개찰 (낙찰 목록에는 낙찰된 공고만 있다). 등록일 기준, 주에 약 9천 줄
  { kind: "open", ops: AWARD_OPS, path: "/as/ScsbidInfoService", op: (o) => `getOpengResultListInfo${o}`, lead: false },
  // 물품 공고의 분류(몫)별 품목: 여러 업체가 몫을 나눠 낙찰받는 공고에서 어느 업체가 어떤 품목을 낙찰받았는지 (분류가 둘 이상인 공고만 남긴다)
  { kind: "lot", ops: ["all"], path: "/ad/BidPublicInfoService02", op: () => "getBidPblancListInfoThngPurchsObjPrdct02", lead: true },
];
/** 2026-11-29 이전부터 받던 원자료 (수집 완료 여부는 이것으로 본다. 새로 붙인 개찰결과·외자는 채우는 동안에도 완료로 본다) */
const CORE_KINDS = new Set<Kind>(["award", "notice", "rgn", "lic", "base", "plan"]);
const coreOps = (k: { kind: Kind; ops: string[] }) => k.ops.filter((o) => o !== FRGN_OP);

interface RawEntry { rows: number; bytes: number; at: string; calls: number; v?: number }
/** 원자료 형식 버전: 저장하는 열이 바뀌면 올리고, 이전 버전 파일은 끝난 주라도 다시 받는다
 * 2026-11-17: 공고에 낙찰하한율, 기초금액에 예가 범위, 예정가격에 적격심사 기준·복수예비가격·추첨 번호 추가
 * 2026-11-29: 낙찰에 낙찰자 소재지(시·도 시·군·구) 추가 */
const RAW_V: Partial<Record<Kind, number>> = { award: 2, notice: 2, base: 2, plan: 2 };
interface Manifest {
  v: 1;
  raw: Record<string, RawEntry>;
  files: Record<string, { bytes: number; hash: string }>;
  updatedAt?: string;
  /** 마지막 전체 실행(기업명 색인·지난 주 다시 받기 포함) 시각. 2시간마다 실행 중 20시간에 한 번 */
  fullAt?: string;
  blocked?: { at: string; usedBytes: number; projectedBytes: number; reason: string };
}

type Item = Record<string, string | undefined>;

/* ---------- 공공데이터포털 ---------- */

let calls = 0;
async function call(path: string, op: string, params: Record<string, string>): Promise<{ items: Item[]; total: number }> {
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) throw Object.assign(new Error("DATA_GO_KR_SERVICE_KEY 가 없습니다."), { fatal: true });
  const qs = new URLSearchParams({ serviceKey: key, type: "json", ...params });
  let last: unknown;
  for (let i = 0; i < 4; i++) {
    if (i) await sleep(2000 * i + Math.random() * 1000);
    calls++;
    try {
      const r = await fetch(`${NARA}${path}/${op}?${qs}`, { signal: AbortSignal.timeout(90_000) });
      const text = await r.text();
      if (r.status === 429) { last = new Error("429 초당 요청 제한"); await sleep(20_000); continue; }
      let j: {
        response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: unknown; totalCount?: number | string } };
        OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnAuthMsg?: string; returnReasonCode?: string } };
      };
      try { j = JSON.parse(text); } catch { last = new Error(`응답 형식 오류 HTTP ${r.status}: ${text.slice(0, 100)}`); continue; }
      const auth = j.OpenAPI_ServiceResponse?.cmmMsgHeader;
      if (auth) {
        const msg = `${auth.returnReasonCode ?? ""} ${auth.returnAuthMsg ?? "인증 오류"}`;
        // 01 어플리케이션 에러·04 HTTP 에러·05 서비스 연결실패는 잠깐 끊긴 것이다(2026-11-18 00:25 KST에 05로 수집이 멈춤). 쉬었다 다시 부른다
        if (["01", "04", "05"].includes(auth.returnReasonCode ?? "")) { last = new Error(`${op}: ${msg}`); await sleep(30_000); continue; }
        // 하루 한도 초과(22)·키 오류 등: 이번 실행은 여기까지
        throw Object.assign(new Error(`${op}: ${msg}`), { fatal: true });
      }
      const res = j.response;
      const code = res?.header?.resultCode;
      if (code && code !== "00") throw Object.assign(new Error(`${op}: API 오류(${code}) ${res?.header?.resultMsg ?? ""}`), { fatal: code === "22" });
      const raw = res?.body?.items as Item[] | { item?: Item | Item[] } | undefined | "";
      const items = !raw ? [] : Array.isArray(raw) ? raw : raw.item ? (Array.isArray(raw.item) ? raw.item : [raw.item]) : [];
      return { items, total: Number(res?.body?.totalCount ?? items.length) };
    } catch (e) {
      if ((e as { fatal?: boolean }).fatal) throw e;
      last = e;
    }
  }
  throw last;
}

async function weekItems(path: string, op: string, monday: string): Promise<{ items: Item[]; calls: number }> {
  const p = { inqryDiv: "1", inqryBgnDt: `${monday}0000`, inqryEndDt: `${addDays(monday, 6)}2359`, numOfRows: String(ROWS) };
  const before = calls;
  const first = await call(path, op, { ...p, pageNo: "1" });
  const items = [...first.items];
  const pages = Math.ceil(first.total / ROWS);
  for (let pg = 2; pg <= pages; pg++) items.push(...(await call(path, op, { ...p, pageNo: String(pg) })).items);
  if (first.total && items.length < first.total * 0.98) throw new Error(`${op} ${monday}: ${first.total}건 중 ${items.length}건만 받음`);
  return { items, calls: calls - before };
}

/* ---------- 필요한 열만 ---------- */

const n = (s?: string) => Number(s) || 0;
const t = (s?: string) => (s ?? "").trim();

function slim(kind: Kind, i: Item): unknown[] {
  switch (kind) {
    case "award":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.bidClsfcNo), t(i.rbidNo), t(i.bidNtceNm), n(i.prtcptCnum), t(i.bidwinnrNm),
        t(i.bidwinnrBizno).replace(/\D/g, ""), n(i.sucsfbidAmt), n(i.sucsfbidRate), t(i.dminsttNm), t(i.fnlSucsfDate || i.rlOpengDt).slice(0, 10),
        // 낙찰자 소재지는 시·도 시·군·구만 (대표자명·전화번호·상세 주소는 받지 않는다)
        regionOfAddress(i.bidwinnrAdrs)];
    case "open": {
      const st = t(i.progrsDivCdNm);
      const row: OpenRawRow = [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.bidClsfcNo), t(i.rbidNo) || "000", t(i.bidNtceNm), t(i.dminsttNm),
        t(i.opengDt).slice(0, 10), n(i.prtcptCnum), st === "개찰완료" ? 0 : st === "유찰" ? 1 : 2,
        // 개찰완료는 내용이 "개찰완료"뿐이라 비운다
        st === "개찰완료" ? "" : t(i.opengRsltNtcCntnts || st).slice(0, 80)];
      return row;
    }
    case "notice":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", [t(i.cntrctCnclsMthdNm), t(i.sucsfbidMthdNm)].filter(Boolean).join(" / "), n(i.presmptPrce),
        t(i.pubPrcrmntClsfcNo || i.dtilPrdctClsfcNo), t(i.pubPrcrmntClsfcNm || i.dtilPrdctClsfcNoNm), t(i.pubPrcrmntMidClsfcNm),
        t(i.pubPrcrmntLrgClsfcNm), t(i.mainCnsttyNm), t(i.cnstrtsiteRgnNm), t(i.ntceKindNm), n(i.sucsfbidLwltRate)];
    case "rgn":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.prtcptPsblRgnNm)];
    case "lic":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.lcnsLmtNm)];
    case "base":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.bidClsfcNo), n(i.bssamt), t(i.rsrvtnPrceRngBgnRate), t(i.rsrvtnPrceRngEndRate)];
    case "lot":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.bidClsfcNo), t(i.dtilPrdctClsfcNoNm || i.prdctClsfcNoNm || i.prdctSpecNm).slice(0, 40)];
    case "plan":
      return [t(i.bidNtceNo), t(i.bidNtceOrd) || "000", t(i.bidClsfcNo), t(i.rbidNo), n(i.plnprc), n(i.bssamt),
        t(i.bidwinrSlctnAplBssCntnts), n(i.compnoRsrvtnPrceSno), n(i.bsisPlnprc), t(i.drwtYn) === "Y" ? 1 : 0, n(i.drwtNum)];
  }
}

/**
 * 금액이 없는 줄은 버린다. 예정가격은 복수예비가격(보통 15개)마다 한 줄씩 오므로 공고·분류·재입찰별 한 줄로 묶는다:
 * [공고번호, 차수, 분류, 재입찰, 예정가격, 기초금액, 적격심사 기준(행자부·조달청 등), 예비가격[], 추첨된 번호[], 번호별 추첨 수[]]
 */
function keepRows(kind: Kind, rows: unknown[][]): unknown[][] {
  if (kind === "base") return rows.filter((r) => (r[3] as number) > 0);
  if (kind === "lot") return lotRows(rows as [string, string, string, string][]);
  if (kind !== "plan") return rows;
  const bids = new Map<string, { head: unknown[]; prices: Map<number, [number, number, number]> }>();
  for (const r of rows) {
    const [no, ord, clsfc, rbid, plnprc, bssamt, basis, sno, price, drawn, picks] = r as [string, string, string, string, number, number, string, number, number, number, number];
    if (!(plnprc > 0 || bssamt > 0)) continue;
    const k = `${no}|${ord}|${clsfc}|${rbid}`;
    const b = bids.get(k) ?? bids.set(k, { head: [no, ord, clsfc, rbid, plnprc, bssamt, basis], prices: new Map() }).get(k)!;
    if (sno > 0 && price > 0) b.prices.set(sno, [price, drawn, picks]);
  }
  return [...bids.values()].map(({ head, prices }) => {
    const list = [...prices.entries()].sort((a, b) => a[0] - b[0]);
    return [...head, list.map(([, v]) => v[0]), list.filter(([, v]) => v[1]).map(([sno]) => sno), list.map(([, v]) => v[2])];
  });
}

/**
 * 분류(몫)별 품목: 공고·차수·분류마다 한 줄 [공고번호, 차수, 분류, 품목 이름]. 분류가 하나뿐인 공고는 버린다.
 * 한 분류에 품목이 여럿이면 가장 많은 이름에 "외 N종"을 붙인다.
 */
function lotRows(rows: [string, string, string, string][]): unknown[][] {
  const by = new Map<string, Map<string, Map<string, number>>>();
  for (const [no, ord, clsfc, name] of rows) {
    if (!no || !clsfc || !name) continue;
    const lots = by.get(`${no}|${ord}`) ?? by.set(`${no}|${ord}`, new Map()).get(`${no}|${ord}`)!;
    const names = lots.get(clsfc) ?? lots.set(clsfc, new Map()).get(clsfc)!;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const out: unknown[][] = [];
  for (const [k, lots] of by) {
    if (lots.size < 2) continue;
    const [no, ord] = k.split("|");
    for (const [clsfc, names] of lots) {
      const list = [...names.entries()].sort((a, b) => b[1] - a[1]);
      out.push([no, ord, clsfc, list.length > 1 ? `${list[0][0]} 외 ${list.length - 1}종` : list[0][0]]);
    }
  }
  return out;
}

/* ---------- 상태·용량 ---------- */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gz = (o: unknown) => gzipSync(Buffer.from(JSON.stringify(o)), { level: 9 });
const sha = (b: Buffer) => createHash("sha1").update(b).digest("hex");
const local = (key: string) => insideDir(WORK, key);
const fmtGB = (b: number) => `${(b / 1e9).toFixed(2)}GB`;

let manifest: Manifest = { v: 1, raw: {}, files: {} };
let rankState: RankState = { v: 1, weeks: {}, days: {} };
let r2Measured = 0;

const rankBytes = () => [...Object.values(rankState.weeks), ...Object.values(rankState.parts ?? {})].reduce((s, w) => s + w.bytes, 0);
const usedBytes = () => Object.values(manifest.files).reduce((s, f) => s + f.bytes, 0) + rankBytes();

class QuotaStop extends Error {}

/** key 에 body 를 올린다. 같은 내용이면 건너뛰고, 올린 뒤 용량이 한도의 90%를 넘으면 올리지 않고 멈춘다 */
async function put(key: string, body: Buffer, type = "application/gzip") {
  const hash = sha(body);
  writeLocal(key, body);
  if (manifest.files[key]?.hash === hash) return false;
  const after = Math.max(usedBytes(), r2Measured) - (manifest.files[key]?.bytes ?? 0) + body.length;
  if (after > STOP_AT) {
    throw new QuotaStop(`R2 사용량이 ${fmtGB(after)}가 되어 승인 용량 ${fmtGB(APPROVED)}의 90%를 넘습니다`);
  }
  await r2Put(key, body, type);
  manifest.files[key] = { bytes: body.length, hash };
  return true;
}

function writeLocal(key: string, body: Buffer) {
  mkdirSync(dirname(local(key)), { recursive: true });
  writeFileSync(local(key), body);
}

/* ---------- 보관 기간 (src/lib/retention.ts) ---------- */

/** 보관 시작 주(월요일 YYYYMMDD): 올해 - years 년 1월 1일이 속한 주. 낙찰 수집 첫 주(awardStartWeek)보다 늘 앞이다 */
const keepWeek = (years: number) => mondayOf(new Date(Date.UTC(keepFromYear(years), 0, 1)));
/** 주 파일 키(raw/{종류}/{업무}/{YYYYMMDD}.json.gz)의 주와 종류 */
const weekOfKey = (key: string) => key.match(/^raw\/([a-z]+)\/[^/]+\/(\d{8})\.json\.gz$/);

async function dropOld(key: string) {
  await r2Delete(key);
  rmSync(local(key), { force: true });
}

/**
 * 보관 기간 밖 나라장터 원자료(낙찰·공고·기초금액·예정가격·개찰결과·품목)를 R2와 작업 캐시에서 지운다.
 * 공고 쪽(lead) 자료는 낙찰보다 NOTICE_LEAD_WEEKS주 앞서 받으므로 그만큼 더 남긴다. 해가 바뀐 뒤 첫 전체 실행에서 한 해치를 지우고, 그 밖엔 지울 것이 없다.
 */
async function pruneRaw(): Promise<void> {
  const cut = keepWeek(RETAIN_YEARS);
  const leadCut = addDays(cut, -7 * NOTICE_LEAD_WEEKS);
  const old = Object.keys(manifest.raw).filter((k) => {
    const m = weekOfKey(k);
    if (!m) return false;
    const lead = KINDS.find((x) => x.kind === m[1])?.lead ?? false;
    return m[2] < (lead ? leadCut : cut);
  });
  if (!old.length) return;
  let bytes = 0;
  for (const k of old) {
    await dropOld(k);
    bytes += manifest.raw[k]?.bytes ?? 0;
    delete manifest.raw[k];
    delete manifest.files[k];
  }
  await saveManifest();
  console.log(`보관 기간(${keepFromYear(RETAIN_YEARS)}-01-01 이후, ${RETAIN_YEARS}년) 밖 원자료 ${old.length.toLocaleString()}개 지움 (${fmtGB(bytes)})`);
}

/** 보관 기간 밖 개찰 순위(10년)·참가업체 전체(PART_YEARS년) 주 파일을 지운다. rank-state.json 을 쓰는 rank 실행에서만 부른다 */
async function pruneRanks(): Promise<void> {
  const cut = keepWeek(RETAIN_YEARS);
  const partCut = keepWeek(PART_YEARS);
  let n = 0, bytes = 0;
  for (const [map, c] of [[rankState.weeks, cut], [rankState.parts ?? {}, partCut]] as const) {
    for (const k of Object.keys(map)) {
      const m = weekOfKey(k);
      if (!m || m[2] >= c) continue;
      if (!RANK_DRY) await dropOld(k);
      bytes += map[k].bytes;
      delete map[k];
      n++;
    }
  }
  if (!n) return;
  await saveRankState();
  console.log(`보관 기간 밖 개찰 순위·참가업체 파일 ${n.toLocaleString()}개 지움 (${fmtGB(bytes)}; 순위 ${keepFromYear(RETAIN_YEARS)}년·참가업체 ${keepFromYear(PART_YEARS)}년 1월 1일 이후만 남김)`);
}

async function readRaw(key: string): Promise<unknown[][]> {
  let b: Buffer | null = existsSync(local(key)) ? readFileSync(local(key)) : null;
  if (!b) {
    b = await r2Get(key);
    if (b) writeLocal(key, b);
  }
  return b ? (JSON.parse(gunzipSync(b).toString("utf8")) as unknown[][]) : [];
}

async function saveManifest() {
  manifest.updatedAt = new Date().toISOString();
  const body = Buffer.from(JSON.stringify(manifest));
  await r2Put("manifest.json", body, "application/json");
  manifest.files["manifest.json"] = { bytes: body.length, hash: "" };
}

/* ---------- 수집 ---------- */

interface Job { key: string; kind: Kind; op: string; monday: string }

function plan(today: Date): { jobs: Job[]; awardWeeks: string[]; leadWeeks: string[] } {
  const cur = mondayOf(today);
  const awardWeeks = weeksBetween(awardStartWeek(today), cur).reverse();
  const leadWeeks = weeksBetween(addDays(awardStartWeek(today), -7 * NOTICE_LEAD_WEEKS), cur).reverse();
  const jobs: Job[] = [];
  // 주가 끝나고 8일 넘게 지난 뒤 받았으면 더 바뀌지 않는다고 본다. 아직 안 끝난 주는 2시간마다 실행에서 나눠 다시 받는다:
  // 이번 주는 매번(100분 지났으면), 지난주는 6시간에 한 번, 그 앞 주는 하루 한 번
  const settled = (monday: string, at: string) => at.slice(0, 10).replace(/-/g, "") > addDays(monday, 14);
  const prevMonday = addDays(cur, -7);
  const fresh = (monday: string, at: string) => Date.now() - Date.parse(at) < (monday >= cur ? 100 * 60e3 : monday >= prevMonday ? 6 * 3600e3 : 20 * 3600e3);
  for (const w of leadWeeks) {
    for (const k of KINDS) {
      if (!k.lead && !awardWeeks.includes(w)) continue;
      for (const op of k.ops) {
        const key = `raw/${k.kind}/${op}/${w}.json.gz`;
        const e = manifest.raw[key];
        if (e && (e.v ?? 1) >= (RAW_V[k.kind] ?? 1) && (settled(w, e.at) || fresh(w, e.at))) continue;
        jobs.push({ key, kind: k.kind, op, monday: w });
      }
    }
  }
  return { jobs, awardWeeks, leadWeeks };
}

async function collect(jobs: Job[]): Promise<{ done: number; stopped?: string; skipped: Job[] }> {
  const skipped: Job[] = [];
  let next = 0;
  let done = 0;
  let stopped: string | undefined;
  let lastSave = Date.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < jobs.length && !stopped) {
      if (Date.now() - started > MAX_MS) { stopped = `시간 한도 ${MAX_MS / 60_000}분`; break; }
      const j = jobs[next++];
      const k = KINDS.find((x) => x.kind === j.kind)!;
      try {
        const { items, calls: c } = await weekItems(k.path, k.op(j.op), j.monday);
        const rows = keepRows(j.kind, items.map((i) => slim(j.kind, i)).filter((r) => r[0]));
        const body = gz(rows);
        await put(j.key, body);
        manifest.raw[j.key] = { rows: rows.length, bytes: body.length, at: new Date().toISOString(), calls: c, ...(RAW_V[j.kind] ? { v: RAW_V[j.kind] } : {}) };
        done++;
        if (done % 25 === 0) console.log(`  ${done}/${jobs.length} 받음 (호출 ${calls}회, ${Math.round((Date.now() - started) / 60_000)}분)`);
      } catch (e) {
        if (e instanceof QuotaStop) { stopped = e.message; break; }
        if ((e as { fatal?: boolean }).fatal) { stopped = (e as Error).message; break; }
        console.warn(`  건너뜀 ${j.key}: ${(e as Error).message}`);
        skipped.push(j);
      }
      if (Date.now() - lastSave > 5 * 60_000) { lastSave = Date.now(); await saveManifest().catch(() => undefined); }
      await sleep(GAP_MS);
    }
  }));
  return { done, stopped, skipped };
}

/* ---------- 개찰 순위 1~5위 ---------- */

/** 하루 호출 한도 (운영계정 10만 회 중 사이트 조회 몫을 남긴다) */
const RANK_DAILY = Number(process.env.RANK_DAILY_CALLS || 95_000);
// 동시 4개로는 300분에 약 6.6만 호출(하루 한도 9.5만에 못 미침, 2026-12-09 실측 429 없음) → 8개로 한도까지 받는다
const RANK_CONCURRENCY = Number(process.env.RANK_CONCURRENCY || 8);
const RANK_PATH = "/as/ScsbidInfoService";
const RANK_OP = "getOpengResultListInfoOpengCompt";
/** 시험 실행: R2에 쓰지 않고 받은 결과만 보여 준다 */
const RANK_DRY = process.env.RANK_DRY === "1";

interface RankWeek {
  bids: number; rows: number; bytes: number; at: string; calls: number; /** 이 주 낙찰 원자료를 받은 시각. 같으면 다시 볼 필요가 없다. 덜 받았으면 "" */ awardAt: string;
  /** 원자료 형식 버전 (RANK_V). 없으면 1: 비고·평가점수가 없어 최근 주부터 다시 받는다 */ v?: number;
}
interface RankState {
  v: 1; weeks: Record<string, RankWeek>; days: Record<string, number>; updatedAt?: string;
  /** 참가업체 전체 파일 (raw/part, 최근 PART_YEARS년). bids·rows = 공고·참가 업체 수 */
  parts?: Record<string, RankWeek>;
}
/** 개찰 순위 줄 (src/lib/awards/format.ts RankRawRow) */
type RankRow = RankRawRow;
/** [공고번호, 차수, 1~5위(+협상 평가 업체) 줄, 비고별 업체 수] (빈 목록이면 불렀지만 결과가 없던 공고). 넷째 칸이 있으면 RANK_V 2 */
type RankEntry = RankRawEntry;
/** 협상 공고에서 평가점수가 있는 업체를 몇 곳까지 싣는지 (순위 없는 부적격 업체 포함) */
const RANK_SCORED_MAX = 30;

const rankKey = (op: string, w: string) => `raw/rank/${op}/${w}.json.gz`;
/**
 * 개찰 참가업체 전체 (사용자 요청 2026-12-09, 참가 예상 기업 정확도): 순위를 받을 때 이미 받아 오는 참가업체 전체를 버리지 않고
 * 사업자번호만 raw/part/{op}/{주}.json.gz 에 남긴다. 최근 PART_YEARS년만 (사용자 2026-12-09: 5년 약 1.0~1.3GB·호출 약 140만 회(하루 한도로 약 15일), 3년 0.6~0.8GB).
 * 형식 PartFile: names 는 그 주 참가 업체 사업자번호 → 업체명, rows 는 [공고번호, 차수, 사업자번호 10자리를 이어 붙인 글자].
 * 처음 채울 때는 이미 순위를 받은 주도 최근 주부터 다시 불러 하루 호출 한도 안에서 채운다 (3년치 약 9일, 5년치 약 15일).
 */
const PART_YEARS = 5;
const partKey = (op: string, w: string) => `raw/part/${op}/${w}.json.gz`;
export interface PartFile { v: 1; names: Record<string, string>; rows: [no: string, ord: string, biznos: string][] }

async function saveRankState() {
  if (RANK_DRY) return;
  rankState.updatedAt = new Date().toISOString();
  await r2Put("rank-state.json", Buffer.from(JSON.stringify(rankState)), "application/json");
}

/**
 * 한 공고의 개찰 순위. 참가업체 전체를 받아(보통 한 번, 999곳 넘으면 최대 3번) 비고별 업체 수를 세고,
 * 1~5위와 협상 공고의 평가점수 있는 업체(순위 없는 협상평가부적격자 포함, 최대 RANK_SCORED_MAX곳)만 남긴다
 */
async function fetchRanks(no: string, ord: string): Promise<{ rows: RankRow[]; notes: Record<string, number>; all: Map<string, string> }> {
  const p = { bidNtceNo: no, bidNtceOrd: ord, numOfRows: String(ROWS) };
  const first = await call(RANK_PATH, RANK_OP, { ...p, pageNo: "1" });
  const items = [...first.items];
  const pages = Math.min(3, Math.ceil(first.total / ROWS));
  for (let pg = 2; pg <= pages; pg++) items.push(...(await call(RANK_PATH, RANK_OP, { ...p, pageNo: String(pg) })).items);
  const notes: Record<string, number> = {};
  for (const i of items) { const k = t(i.rmrk) || "정상"; notes[k] = (notes[k] ?? 0) + 1; }
  const all = items.map((i): RankRow => [
    t(i.bidClsfcNo), t(i.rbidNo) || "000", n(i.opengRank), t(i.prcbdrBizno).replace(/\D/g, ""), t(i.prcbdrNm),
    n(i.bidprcAmt), n(i.bidprcrt), n(i.drwtNo1), n(i.drwtNo2),
    t(i.rmrk) === "정상" ? "" : t(i.rmrk), t(i.bidprcDt).slice(0, 16), n(i.bidPrceEvlVal), n(i.techEvlVal), n(i.totalEvlAmtVal),
  ]);
  const top = all.filter((r) => r[2] >= 1 && r[2] <= RANK_TOP);
  const scored = all.filter((r) => !(r[2] >= 1 && r[2] <= RANK_TOP) && ((r[12] ?? 0) > 0 || (r[13] ?? 0) > 0))
    .sort((a, b) => (a[2] || 999) - (b[2] || 999) || (b[13] ?? 0) - (a[13] ?? 0)).slice(0, Math.max(0, RANK_SCORED_MAX - top.length));
  const uniq = (rows: RankRow[]) => [...new Map(rows.map((r) => [`${r[0]}|${r[1]}|${r[2]}|${r[3]}`, r])).values()];
  // 참가업체 전체 (분류·재입찰을 합쳐 사업자번호마다 한 번)
  const everyone = new Map<string, string>();
  for (const r of all) if (r[3].length === 10 && !everyone.has(r[3])) everyone.set(r[3], r[4]);
  return { rows: uniq([...top, ...scored]), notes, all: everyone };
}

async function rankMode() {
  const m = await r2Get("manifest.json");
  if (m) manifest = JSON.parse(m.toString()) as Manifest;
  const rs = await r2Get("rank-state.json");
  if (rs) rankState = JSON.parse(rs.toString()) as RankState;
  r2Measured = (await r2BucketBytes()) ?? 0;
  const today = kstNow();
  const day = ymd(today);
  const weeks = weeksBetween(awardStartWeek(today), mondayOf(today)).reverse();
  const jobs: { op: string; w: string; awardAt: string; rank: boolean; part: boolean }[] = [];
  const partFrom = addDays(mondayOf(today), -365 * PART_YEARS);
  rankState.parts ??= {};
  await pruneRanks();
  for (const w of weeks) {
    for (const op of AWARD_OPS) {
      const a = manifest.raw[`raw/award/${op}/${w}.json.gz`];
      if (!a) continue;
      const st = rankState.weeks[rankKey(op, w)];
      const rank = !(st?.awardAt === a.at && (st.v ?? 1) >= RANK_V);
      const part = w >= partFrom && rankState.parts[partKey(op, w)]?.awardAt !== a.at;
      if (rank || part) jobs.push({ op, w, awardAt: a.at, rank, part });
    }
  }
  // 오늘 이미 쓴 호출 + 이번 실행 호출. 동시에 도는 공고끼리 호출 수가 겹쳐 세지지 않게 전체 호출 수로 센다
  const dayBase = rankState.days[day] ?? 0;
  const callsBase = calls;
  const usedToday = () => dayBase + (calls - callsBase);
  const doneWeeks = Object.values(rankState.weeks).filter((x) => x.awardAt).length;
  const oldWeeks = Object.values(rankState.weeks).filter((x) => (x.v ?? 1) < RANK_V).length;
  const partDone = Object.values(rankState.parts).filter((x) => x.awardAt).length;
  console.log(`개찰 순위: ${doneWeeks}/${weeks.length * AWARD_OPS.length}개 주·업무 완료 (비고·평가점수 없는 예전 형식 ${oldWeeks}개는 최근 주부터 다시 받음), 참가업체 전체 ${partDone}개 주·업무 완료, 이번에 볼 것 ${jobs.length}개, 오늘(${day}) 호출 ${usedToday()}/${RANK_DAILY}회${RANK_DRY ? " (시험: R2에 쓰지 않음)" : ""}`);

  let stopped: string | undefined;
  let fetched = 0;
  let lastSave = Date.now();
  for (const job of jobs) {
    if (stopped) break;
    const key = rankKey(job.op, job.w);
    // 받을 공고: 참가 2곳 이상, 공고번호·차수마다 한 번
    const need = new Map<string, Map<string, number>>();
    for (const r of await readRaw(`raw/award/${job.op}/${job.w}.json.gz`)) {
      const [no, ord, clsfc, rbid, , bidders] = r as [string, string, string, string, string, number];
      if (!no || !(bidders >= 2)) continue;
      const k = `${no}|${ord}`;
      (need.get(k) ?? need.set(k, new Map()).get(k)!).set(`${clsfc}|${rbid || "000"}`, bidders);
    }
    // 예전 형식(비고 없음) 줄은 다시 받을 때까지 그대로 두고, 받으면 바꾼다
    const byKey = new Map<string, RankEntry>();
    for (const e of rankState.weeks[key] ? ((await readRaw(key)) as RankEntry[]) : []) byKey.set(`${e[0]}|${e[1]}`, e);
    // 참가업체 전체: 덜 받은 주는 받은 공고를 이어 쓴다
    const pkey = partKey(job.op, job.w);
    const partBy = new Map<string, string>();
    const partNames: Record<string, string> = {};
    if (job.part && rankState.parts![pkey]) {
      const b = await r2Get(pkey);
      if (b) { const f = JSON.parse(gunzipSync(b).toString("utf8")) as PartFile; Object.assign(partNames, f.names); for (const [no, ord, biz] of f.rows) partBy.set(`${no}|${ord}`, biz); }
    }
    const todo = [...need.keys()].filter((k) => !byKey.get(k)?.[3] || (job.part && !partBy.has(k)));
    const before = calls;
    let next = 0;
    await Promise.all(Array.from({ length: RANK_CONCURRENCY }, async () => {
      while (next < todo.length && !stopped) {
        if (Date.now() - started > MAX_MS) { stopped = `시간 한도 ${MAX_MS / 60_000}분`; break; }
        if (usedToday() >= RANK_DAILY) { stopped = `오늘 호출 한도 ${RANK_DAILY}회`; break; }
        const k = todo[next++];
        const [no, ord] = k.split("|");
        try {
          const got = await fetchRanks(no, ord);
          byKey.set(k, [no, ord, got.rows, got.notes]);
          if (job.part) { partBy.set(k, [...got.all.keys()].join("")); for (const [bz, nm] of got.all) partNames[bz] = nm; }
          fetched++;
          if (fetched % 2000 === 0) console.log(`  공고 ${fetched.toLocaleString()}건 받음 (오늘 호출 ${usedToday().toLocaleString()}회, ${Math.round((Date.now() - started) / 60_000)}분)`);
        } catch (e) {
          if ((e as { fatal?: boolean }).fatal) { stopped = (e as Error).message; break; }
          console.warn(`  건너뜀 ${k}: ${(e as Error).message}`);
        } finally {
          rankState.days[day] = usedToday();
        }
        await sleep(100);
      }
    }));
    const entries = [...byKey.values()];
    const complete = [...need.keys()].every((k) => byKey.get(k)?.[3]);
    const body = gz(entries);
    if (RANK_DRY) {
      const sample = entries.find((e) => e[2].length >= 3);
      console.log(`  [시험] ${key}: 공고 ${need.size}건 중 ${entries.length}건, 줄 ${entries.reduce((s, e) => s + e[2].length, 0)}개, ${body.length.toLocaleString()}B, 호출 ${calls - before}회`);
      if (job.part) { const pb = gzipSync(Buffer.from(JSON.stringify({ v: 1, names: partNames, rows: [...partBy].map(([k, biz]) => [...k.split("|"), biz]) })), { level: 9 }); console.log(`  [시험] ${pkey}: 공고 ${partBy.size}건, 참가 ${[...partBy.values()].reduce((s, b) => s + b.length / 10, 0)}곳, ${pb.length.toLocaleString()}B`); }
      if (sample) console.log(`  [시험] 예: ${JSON.stringify(sample)}`);
      if (!stopped) stopped = "시험은 한 주만";
      break;
    }
    const pBody = job.part && partBy.size ? gzipSync(Buffer.from(JSON.stringify({ v: 1, names: partNames, rows: [...partBy].map(([k, biz]): PartFile["rows"][number] => { const [no, ord] = k.split("|"); return [no, ord, biz]; }) } satisfies PartFile)), { level: 9 }) : undefined;
    const after = Math.max(usedBytes(), r2Measured) - (rankState.weeks[key]?.bytes ?? 0) + body.length - (pBody ? rankState.parts![pkey]?.bytes ?? 0 : 0) + (pBody?.length ?? 0);
    if (after > STOP_AT) { stopped = `R2 사용량이 ${fmtGB(after)}가 되어 승인 용량 ${fmtGB(APPROVED)}의 90%를 넘습니다`; break; }
    await r2Put(key, body, "application/gzip");
    writeLocal(key, body);
    rankState.weeks[key] = {
      bids: entries.length, rows: entries.reduce((s, e) => s + e[2].length, 0), bytes: body.length, at: new Date().toISOString(),
      calls: (rankState.weeks[key]?.calls ?? 0) + (calls - before), awardAt: complete ? job.awardAt : "",
      ...(complete ? { v: RANK_V } : {}),
    };
    if (pBody) {
      await r2Put(pkey, pBody, "application/gzip");
      const pComplete = [...need.keys()].every((k) => partBy.has(k));
      rankState.parts![pkey] = {
        bids: partBy.size, rows: [...partBy.values()].reduce((s, b) => s + b.length / 10, 0), bytes: pBody.length, at: new Date().toISOString(),
        calls: 0, awardAt: pComplete ? job.awardAt : "",
      };
    }
    if (Date.now() - lastSave > 3 * 60_000 || stopped) { lastSave = Date.now(); await saveRankState(); }
  }
  // 30일 넘은 날짜별 호출 기록은 지운다
  for (const d of Object.keys(rankState.days)) if (d < ymd(new Date(today.getTime() - 30 * 86400e3))) delete rankState.days[d];
  await saveRankState();
  const done = Object.values(rankState.weeks).filter((x) => x.awardAt).length;
  const pDone = Object.values(rankState.parts ?? {}).filter((x) => x.awardAt).length;
  const pBytes = Object.values(rankState.parts ?? {}).reduce((s, w) => s + w.bytes, 0);
  console.log(`개찰 순위 이번 실행: 공고 ${fetched.toLocaleString()}건, 호출 ${calls.toLocaleString()}회 · 완료 ${done}/${weeks.length * AWARD_OPS.length}개 주·업무 · 참가업체 전체 ${pDone}개 주·업무 ${fmtGB(pBytes)} · 순위 파일 ${fmtGB(rankBytes())}${stopped ? ` · 멈춤: ${stopped}` : ""}`);
  if (stopped && /승인 용량/.test(stopped)) { console.error(`::error::${stopped}. 사용자 승인 후 저장소 변수 R2_APPROVED_BYTES 를 올려 주세요.`); process.exit(2); }
}

/** 순위 파일은 따로 도는 실행이 바꾸므로, 내 캐시가 rank-state 와 크기가 다르면 R2에서 다시 받는다 */
async function readRank(key: string): Promise<RankEntry[]> {
  const st = rankState.weeks[key];
  if (!st) return [];
  if (!existsSync(local(key)) || statSync(local(key)).size !== st.bytes) {
    const b = await r2Get(key);
    if (!b) return [];
    writeLocal(key, b);
  }
  return JSON.parse(gunzipSync(readFileSync(local(key))).toString("utf8")) as RankEntry[];
}

/* ---------- 합치기 ---------- */

/** 수요기관 색인 줄에 붙이는 공고별 덧붙임 (키: 공고번호) */
interface NoticeExtra { drawn?: number[]; notes?: NoteCounts; score?: [number, number] }
/** 업무를 붙인 개찰결과 줄 */
type OpenRow = OpenRawRow & { biz?: AwardBiz };

interface NoticeInfo { method: string; price: number; clsNo: string; clsNm: string; mid: string; lrg: string; work: string; site: string; lwlt: number }

async function build(awardWeeks: string[], leadWeeks: string[], opts: { indexOnly?: boolean } = {}) {
  // 공고: 공고번호 → 마지막 차수 정보
  const notices = new Map<string, NoticeInfo & { ord: string }>();
  const region = new Map<string, Set<string>>();
  const lic = new Map<string, Set<string>>();
  for (const w of [...leadWeeks].reverse()) {
    for (const op of AWARD_OPS) {
      for (const r of await readRaw(`raw/notice/${op}/${w}.json.gz`)) {
        const [no, ord, method, price, clsNo, clsNm, mid, lrg, work, site, , lwlt] = r as [string, string, string, number, string, string, string, string, string, string, string, number?];
        const prev = notices.get(no);
        if (prev && prev.ord > ord) continue;
        notices.set(no, { ord, method, price, clsNo, clsNm, mid, lrg, work, site, lwlt: lwlt || 0 });
      }
    }
    for (const r of await readRaw(`raw/rgn/all/${w}.json.gz`)) {
      const [no, , name] = r as string[];
      if (name) (region.get(no) ?? region.set(no, new Set()).get(no)!).add(name);
    }
    for (const r of await readRaw(`raw/lic/all/${w}.json.gz`)) {
      const [no, , name] = r as string[];
      if (name) (lic.get(no) ?? lic.set(no, new Set()).get(no)!).add(name);
    }
  }

  // 분류(몫)별 품목 이름: 공고번호|분류 → 이름 (마지막 차수)
  const lotName = new Map<string, { ord: string; name: string }>();
  for (const w of [...leadWeeks].reverse()) {
    for (const r of await readRaw(`raw/lot/all/${w}.json.gz`)) {
      const [no, ord, clsfc, name] = r as string[];
      const p = lotName.get(`${no}|${clsfc}`);
      if (!p || p.ord <= ord) lotName.set(`${no}|${clsfc}`, { ord, name });
    }
  }
  let withLot = 0;
  const lotsByNo = new Map<string, string[]>();
  for (const [k, v] of lotName) { const no = k.slice(0, k.indexOf("|")); (lotsByNo.get(no) ?? lotsByNo.set(no, []).get(no)!).push(v.name); }

  // 기초금액·예정가격: 같은 공고·분류(·재입찰)는 마지막 차수 값을 쓴다
  const base = new Map<string, { ord: string; amt: number; rng: string }>();
  const plan = new Map<string, { ord: string; plnprc: number; base: number; basis: string; drawn: number[] }>();
  const keepLatest = <T extends { ord: string }>(m: Map<string, T>, k: string, v: T) => { const p = m.get(k); if (!p || p.ord <= v.ord) m.set(k, v); };
  for (const w of [...leadWeeks].reverse()) {
    for (const op of AWARD_OPS) {
      for (const r of op === FRGN_OP ? [] : await readRaw(`raw/base/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, amt, bgn, end] = r as [string, string, string, number, string?, string?];
        const v = { ord, amt, rng: bgn || end ? `${bgn ?? ""}~${end ?? ""}` : "" };
        keepLatest(base, `${no}|${clsfc}`, v);
        keepLatest(base, no, v);
      }
      for (const r of await readRaw(`raw/plan/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, rbid, plnprc, bssamt, basis, , drawn] = r as [string, string, string, string, number, number, string?, number[]?, number[]?];
        const v = { ord, plnprc, base: bssamt, basis: basis ?? "", drawn: drawn ?? [] };
        keepLatest(plan, `${no}|${clsfc}|${rbid}`, v);
        keepLatest(plan, `${no}|${clsfc}`, v);
      }
    }
  }

  // 낙찰: 같은 공고·차수·분류·재입찰은 한 번만
  const seen = new Set<string>();
  const shards = new Map<string, ShardRow[]>();
  let rows = 0;
  let matched = 0;
  let withBase = 0;
  let withPlan = 0;
  let withTop = 0;
  const prearng = new Map<string, number[]>();
  // 수요기관 색인에 붙이는 공고별 덧붙임: 추첨된 예비가격 번호, 개찰 비고별 업체 수, 낙찰자 협상 평가점수 (키: 공고번호)
  const extras = new Map<string, NoticeExtra>();
  for (const w of awardWeeks) {
    for (const op of AWARD_OPS) {
      const biz = BIZ_OF_OP[op] as AwardBiz;
      const top = new Map<string, TopBidder[]>();
      for (const [no, ord, list, notes] of await readRank(rankKey(op, w))) {
        for (const [clsfc, rbid, rank, bz, name, amt, rt, , , , , ps, ts] of list) {
          const k = `${no}|${ord}|${clsfc}|${rbid}`;
          if (rank >= 1 && rank <= RANK_TOP) (top.get(k) ?? top.set(k, []).get(k)!).push([rank, bz, name, amt, rt]);
          if (rank === 1 && (ts || ps)) (extras.get(no) ?? extras.set(no, {}).get(no)!).score = [r3(ts ?? 0), r3(ps ?? 0)];
        }
        if (notes) (extras.get(no) ?? extras.set(no, {}).get(no)!).notes = noteCounts(notes);
      }
      for (const r of await readRaw(`raw/award/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, rbid, title, bidders, winner, bizno, amount, rate, agency, date, wrg] =
          r as [string, string, string, string, string, number, string, string, number, number, string, string, string?];
        if (!bizno || bizno.length !== 10) continue;
        const id = `${no}-${ord}-${clsfc}-${rbid}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const nt = notices.get(no);
        if (nt) matched++;
        const pl = plan.get(`${no}|${clsfc}|${rbid}`) ?? plan.get(`${no}|${clsfc}`);
        const ba = base.get(`${no}|${clsfc}`) ?? base.get(no);
        const bs = base.get(`${no}|${clsfc}`)?.amt || pl?.base || ba?.amt || 0;
        if (bs) withBase++;
        if (pl?.plnprc) withPlan++;
        // 수요기관별 예정가격/기초금액 비율 (예가가 기초금액보다 높게·낮게 정해지는 경향)
        if (pl?.plnprc && bs && agency) {
          const ratio = (pl.plnprc / bs) * 100;
          if (ratio > 90 && ratio < 110) (prearng.get(agency) ?? prearng.set(agency, []).get(agency)!).push(ratio);
        }
        const row: ShardRow = [
          bizno, winner, no, ord, biz, title, agency, amount, rate, date, bidders,
          nt?.method ?? "", nt?.price ?? 0, nt?.clsNo ?? "", nt?.clsNm ?? "", nt?.mid ?? "", nt?.lrg ?? "", nt?.work ?? "",
          [...(region.get(no) ?? (nt?.site ? [nt.site] : []))].join(", "), [...(lic.get(no) ?? [])].join(", "),
          bs, pl?.plnprc || 0, nt?.lwlt || 0, ba?.rng ?? "", pl?.basis ?? "",
          (top.get(`${no}|${ord}|${clsfc}|${rbid || "000"}`) ?? []).sort((a, b) => a[0] - b[0]),
          wrg ?? "",
        ];
        const ln = lotName.get(`${no}|${clsfc}`)?.name;
        if (ln) { row.push(ln); withLot++; }
        if (pl?.drawn.length) (extras.get(no) ?? extras.set(no, {}).get(no)!).drawn = pl.drawn;
        if (row[25].length) withTop++;
        const k = shardOf(bizno);
        (shards.get(k) ?? shards.set(k, []).get(k)!).push(row);
        rows++;
      }
    }
  }
  // 개찰결과 (유찰·재입찰 포함): 수요기관·업종별 유찰 자료 (src/lib/awards/fail.ts)
  const opens: { row: OpenRawRow; biz: AwardBiz; lic: string }[] = [];
  for (const w of awardWeeks) {
    for (const op of AWARD_OPS) {
      const biz = BIZ_OF_OP[op] as AwardBiz;
      for (const r of (await readRaw(`raw/open/${op}/${w}.json.gz`)) as OpenRawRow[]) if (r[0] && r[5]) opens.push({ row: r, biz, lic: [...(lic.get(r[0]) ?? [])].join(", ") });
    }
  }
  console.log(`개찰결과 ${opens.length.toLocaleString()}줄 (유찰 ${opens.filter((o) => o.row[8] === 1).length.toLocaleString()}줄)`);
  for (const [no, v] of lotsByNo) if (new Set(v).size < 2) lotsByNo.delete(no);
  const ctx: IndexCtx = { extras, opens, lots: lotsByNo };

  console.log(`낙찰 ${rows.toLocaleString()}건 (공고 정보 붙은 건 ${matched.toLocaleString()}건, 기초금액 ${withBase.toLocaleString()}건, 예정가격 ${withPlan.toLocaleString()}건, 개찰 순위 ${withTop.toLocaleString()}건, 몫별 품목 ${withLot.toLocaleString()}건), 공고 ${notices.size.toLocaleString()}건`);

  // 메인 현황 줄 누적입찰공고: 아파트 공고 중 조달청 시스템으로 낸 것이 이 나라장터 공고와 겹치는 수 (scripts/awards/apt.ts 가 번호를 남긴다)
  let aptDup = 0;
  try {
    const am = await r2Get("stats/apt-meta.json");
    if (am) for (const no of (JSON.parse(am.toString()) as { g2b?: string[] }).g2b ?? []) if (notices.has(no.split("-")[0])) aptDup++;
  } catch (e) {
    console.warn(`아파트 공고 겹침 확인 실패: ${(e as Error).message}`);
  }
  const counts = { notices: notices.size, aptDup };
  console.log(`누적 공고 ${counts.notices.toLocaleString()}건, 아파트 공고와 겹침 ${aptDup.toLocaleString()}건`);

  const keys = [...shards.keys()].sort();
  if (opts.indexOnly) {
    // 색인만: 샤드·통계·수집 상태는 건드리지 않는다 (동시에 도는 수집 실행의 manifest.json 을 덮지 않게 바로 올린다)
    // SCORECARD_ONLY: 색인은 메모리에만 만들고(올리지 않음) 예측 성적표만 계산한다. SCORECARD_DRY 면 성적표도 R2에 쓰지 않는다
    const light = !!process.env.SCORECARD_ONLY;
    const ix = await buildIndexes([...shards.values()].flat(), light ? async () => true : async (key, body) => { await r2Put(key, body, "application/gzip"); writeLocal(key, body); return true; }, { ...ctx, light });
    if (light) { await scorecardStep(ix, { force: true, dry: !!process.env.SCORECARD_DRY, direct: true }); return { rows, shards: keys.length, ...counts }; }
    await scorecardStep(ix, { force: true, direct: true }).catch((e) => console.error(`::warning::예측 성적표 실패: ${(e as Error).message}`));
    printSamples(ix);
    assessBacktest(ix);
    // 화면 확인용: 이 수요기관들의 발주처 분석을 로그에 찍는다 (AGENCY_SUMMARY {...})
    for (const name of (process.env.SAMPLE_AGENCIES ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
      const rows = ix.buckets[Number(agencyBucket(name))].agencies[name];
      const sm = rows?.length ? agencySummary(name, rows, iso(ymd(kstNow()))) : undefined;
      console.log(`AGENCY_SUMMARY ${JSON.stringify(sm ?? { name, none: true })}`);
    }
    if (process.env.CHECK_ONLY) { await checkNotices(ix); return { rows, shards: keys.length, ...counts }; }
    if (process.env.SKIP_TRIALS) return { rows, shards: keys.length, ...counts };
    const { trial, relTrial } = backtest(ix);
    await checkNotices(ix);
    await relateTrial(trial);
    await relateKindTrial(relTrial, ix.kw);
    return { rows, shards: keys.length, ...counts };
  }
  let uploaded = 0;
  let next = 0;
  // 올리는 속도는 r2.ts 가 Cloudflare API 한도에 맞춘다. 중간에 끊겨도 다음 실행이 이미 올린 샤드를 건너뛰게 상태를 자주 저장한다
  let lastSave = Date.now();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < keys.length) {
      const k = keys[next++];
      const list = shards.get(k)!.sort((a, b) => b[9].localeCompare(a[9]) || a[0].localeCompare(b[0]));
      const file: ShardFile = { v: 1, cols: SHARD_COLS, rows: list };
      if (await put(`shards/${k}.json.gz`, gz(file))) uploaded++;
      if (Date.now() - lastSave > 3 * 60_000) {
        lastSave = Date.now();
        console.log(`  샤드 ${next}/${keys.length}개 확인, ${uploaded}개 올림`);
        await saveManifest().catch(() => undefined);
      }
    }
  }));
  // 샤드 나누는 방식이 바뀌어 더 쓰지 않는 샤드 파일은 지운다 (2026-11-15: 1,000개 → 10,000개)
  const live = new Set(keys.map((k) => `shards/${k}.json.gz`));
  const stale = Object.keys(manifest.files).filter((k) => k.startsWith("shards/") && !live.has(k));
  for (const k of stale) { await r2Delete(k); delete manifest.files[k]; }
  console.log(`샤드 ${keys.length}개 중 ${uploaded}개 올림${stale.length ? `, 안 쓰는 샤드 ${stale.length}개 지움` : ""}`);

  // 통계
  const all = [...shards.values()].flat();
  const today = iso(mondayOf(kstNow()).replace(/-/g, ""));
  const since1y = iso(addDays(today.replace(/-/g, ""), -365));
  const windows: Record<string, { from: string; strata: Record<string, RateStat> }> = {};
  for (const [name, from] of [["1y", since1y], ["all", "0000-00-00"]] as const) {
    const groups = new Map<string, number[]>();
    const add = (k: string, v: number) => (groups.get(k) ?? groups.set(k, []).get(k)!).push(v);
    for (const r of all) {
      const rate = r[8];
      if (r[4] === "외자" || r[9] < from || !(rate > 50 && rate <= 110)) continue;
      const m = rateMethodOf(r[11]);
      if (!m) continue;
      const band = bandOf(r[12]);
      const l = firstLicense(r[19]);
      add(statKey(r[4], m, band), rate);
      add(statKey(r[4], m, "*"), rate);
      if (l) { add(`${statKey(r[4], m, band)}|${l}`, rate); add(`${statKey(r[4], m, "*")}|${l}`, rate); }
    }
    const strata: Record<string, RateStat> = {};
    for (const [k, v] of groups) {
      const s = v.sort((a, b) => a - b);
      const mid = s.length / 2;
      strata[k] = {
        n: s.length,
        mean: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 1000) / 1000,
        median: Math.round((s.length % 2 ? s[Math.floor(mid)] : (s[mid - 1] + s[mid]) / 2) * 1000) / 1000,
      };
    }
    windows[name] = { from: name === "1y" ? since1y : iso(awardWeeks[awardWeeks.length - 1]), strata };
  }
  await put("stats/rates.json", Buffer.from(JSON.stringify({ builtAt: new Date().toISOString(), bands: BANDS.map((b) => b.key), windows })), "application/json");

  // 수요기관별 적격심사·협상계약 낙찰 (같은 기관의 과거 유사 공고 찾기용)
  const agency: Record<string, [string, string, number, "Q" | "N", string][]> = {};
  for (const r of all) {
    const m = rateMethodOf(r[11]);
    if (!m || !(r[8] > 50 && r[8] <= 110) || !r[6]) continue;
    (agency[r[6]] ??= []).push([r[2], r[5], r[8], m === "적격심사" ? "Q" : "N", r[9]]);
  }
  await put("stats/agency.json.gz", gz(agency));

  // 수요기관별 예정가격/기초금액 비율(%) 분포: 5건 이상인 기관만
  const q = (s: number[], p: number) => Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] * 1000) / 1000;
  const prearngStats: Record<string, { n: number; mean: number; p25: number; median: number; p75: number }> = {};
  for (const [name, v] of prearng) {
    if (v.length < 5) continue;
    const s = v.sort((a, b) => a - b);
    prearngStats[name] = { n: s.length, mean: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 1000) / 1000, p25: q(s, 0.25), median: q(s, 0.5), p75: q(s, 0.75) };
  }
  await put("stats/prearng.json.gz", gz({ builtAt: new Date().toISOString(), agencies: prearngStats }));
  console.log(`예정가격 경향: 수요기관 ${Object.keys(prearngStats).length.toLocaleString()}곳`);

  const ix = await buildIndexes(all, (key, body) => put(key, body), ctx);
  // 예측 성적표: 되짚어 보는 기간이 바뀌는 주에 한 번 (실패해도 수집은 끝까지 간다)
  await scorecardStep(ix).catch((e) => { if (e instanceof QuotaStop) throw e; console.error(`::warning::예측 성적표 실패: ${(e as Error).message}`); });

  return { rows, shards: keys.length, ...counts };
}

/**
 * 업종별 분석 (src/lib/awards/industry.ts) → R2 stats/industry.json.gz (키: 업종).
 * 업종은 낙찰 줄의 공고명·업종제한으로 공고 검색과 같은 규칙(src/lib/classify.ts)으로 나눈다
 */
async function buildIndustries(byCat: Map<ServiceCategory, { rows: AgencyRow[]; ags: string[] }>, upload: (key: string, body: Buffer) => Promise<boolean>, fails: Map<ServiceCategory, FailStat>) {
  const t0 = Date.now();
  const today = iso(ymd(kstNow()));
  const out: Record<string, IndustrySummary> = {};
  let agBytes = 0;
  for (const [cat, { rows, ags }] of byCat) {
    const s = industrySummary(cat, rows, ags, today);
    if (s) { const f = fails.get(cat); if (f) s.fail = f; out[cat] = s; }
    // 기간(최근 4년·전체·연도별)마다 낙찰 업체·발주기관 (업종마다 파일 하나, 빌드가 화면용 파일로 나눈다: scripts/awards/industryFiles.ts)
    const pb = gz(industryPeriods(cat, rows, ags, today));
    agBytes += pb.length;
    await upload(`stats/industry-period/${industryId(cat)}.json.gz`, pb);
  }
  const body = gz({ v: 1, builtAt: new Date().toISOString(), industries: out });
  await upload("stats/industry.json.gz", body);
  console.log(`업종별 분석: ${Object.keys(out).length}개 업종 (${[...byCat].map(([c, x]) => `${c} ${x.rows.length.toLocaleString()}`).join(", ")}), ${Math.round(body.length / 1024)}KB, 기간별 업체·발주기관 ${Math.round(agBytes / 1024)}KB, ${Math.round((Date.now() - t0) / 1000)}초`);
}

/* ---------- 낙찰 결과 분석 색인 (src/lib/awards/analysis.ts) ---------- */

/** 비슷한 공고 묶음마다 저장하는 최근 낙찰 예 수 (화면은 지금 공고명과 겹치는 5건만 고른다) */
const SIMILAR_EX = 15;

interface IndexCtx { extras: Map<string, NoticeExtra>; opens: { row: OpenRawRow; biz: AwardBiz; lic: string }[]; /** 예측 성적표만: 유찰·업종·업체·낙찰 공고 찾기 색인은 건너뛴다 */ light?: boolean; /** 공고번호 → 몫별 품목 이름 (분류가 둘 이상인 물품 공고) */ lots?: Map<string, string[]> }

/** 개찰결과로 수요기관별 유찰 자료(idx/fail)를 올리고, 업종별 유찰 자료를 돌려준다 */
async function buildFails(opens: IndexCtx["opens"], upload: (key: string, body: Buffer) => Promise<boolean>): Promise<Map<ServiceCategory, FailStat>> {
  const today = iso(ymd(kstNow()));
  const byAgency = new Map<string, IndexCtx["opens"]>();
  const byCat = new Map<ServiceCategory, IndexCtx["opens"]>();
  for (const o of opens) {
    (byAgency.get(o.row[5]) ?? byAgency.set(o.row[5], []).get(o.row[5])!).push(o);
    const cat = classify(o.row[4], o.lic, o.biz);
    (byCat.get(cat) ?? byCat.set(cat, []).get(cat)!).push(o);
  }
  const bizOf = new Map(opens.map((o) => [o.row, o.biz] as const));
  const files: FailIndexFile[] = Array.from({ length: AGENCY_BUCKETS }, () => ({ v: 1, agencies: {} }));
  for (const [name, xs] of byAgency) {
    const st = failStat(xs.map((x) => x.row), (r) => bizOf.get(r) ?? "용역", today);
    if (st) files[Number(agencyBucket(name))].agencies[name] = st;
  }
  let bytes = 0;
  for (let i = 0; i < files.length; i++) {
    const body = gz(files[i]);
    bytes += body.length;
    await upload(`idx/fail/${String(i).padStart(2, "0")}.json.gz`, body);
  }
  const cats = new Map<ServiceCategory, FailStat>();
  for (const [cat, xs] of byCat) {
    const st = failStat(xs.map((x) => x.row), (r) => bizOf.get(r) ?? "용역", today);
    if (st) cats.set(cat, st);
  }
  console.log(`유찰 색인: 수요기관 ${byAgency.size.toLocaleString()}곳, 업종 ${cats.size}개 (${fmtGB(bytes)})`);
  return cats;
}

async function buildIndexes(all: ShardRow[], upload: (key: string, body: Buffer) => Promise<boolean>, ctx: IndexCtx): Promise<{ rows: ShardRow[]; buckets: AgencyIndexFile[]; similar: SimilarIndexFile; kw: KwLookup }> {
  // 공고 1건당 1줄: 같은 공고번호는 낙찰금액이 가장 큰 줄 (분류가 여럿인 공고)
  const byNo = new Map<string, ShardRow>();
  for (const r of all) {
    const p = byNo.get(r[2]);
    if (!p || p[3] < r[3] || (p[3] === r[3] && p[7] < r[7])) byNo.set(r[2], r);
  }
  const rows = [...byNo.values()].sort((a, b) => b[9].localeCompare(a[9]));
  // 분류(묶음)가 여럿인 공고: 같은 공고번호에 낙찰 줄이 여럿이고 낙찰업체가 다른 공고 (색인에는 가장 큰 한 줄만 남는다)
  {
    const per = new Map<string, { biz: string; win: Set<string>; n: number }>();
    for (const r of all) { const x = per.get(r[2]) ?? per.set(r[2], { biz: r[4], win: new Set(), n: 0 }).get(r[2])!; x.n++; x.win.add(r[0]); }
    const multi = [...per.values()].filter((x) => x.win.size > 1);
    const by = (b: string) => multi.filter((x) => x.biz === b).length;
    console.log(`여러 업체 낙찰 공고: ${multi.length.toLocaleString()}건 / 전체 ${per.size.toLocaleString()}건 (공사 ${by("공사")}, 용역 ${by("용역")}, 물품 ${by("물품")}), 빠지는 낙찰 줄 ${(all.length - per.size).toLocaleString()}개`);
  }
  const winnerRank = (r: ShardRow) => r[25].find((x) => x[1] === r[0])?.[0] ?? 0;
  // 공고번호 → 다른 몫의 낙찰자 (같은 차수, 색인에 남긴 줄의 낙찰자 제외, 같은 업체의 몫은 금액을 합친다)
  const lotsOf = new Map<string, LotWinner[]>();
  const mainItem = new Map<string, string>();
  const lotItems = (items: string[]) => (items.length > 2 ? `${items.slice(0, 2).join(", ")} 외 ${items.length - 2}종` : items.join(", "));
  {
    const acc = new Map<string, Map<string, { name: string; amount: number; rate: number; items: string[] }>>();
    for (const r of all) {
      const main = byNo.get(r[2])!;
      if (r === main || r[3] !== main[3] || !r[0] || r[0] === main[0] || !r[1]) continue;
      const m = acc.get(r[2]) ?? acc.set(r[2], new Map()).get(r[2])!;
      const x = m.get(r[0]) ?? m.set(r[0], { name: r[1], amount: 0, rate: 0, items: [] }).get(r[0])!;
      x.amount += r[7]; if (r[8] > x.rate) x.rate = r[8];
      if (r[27] && !x.items.includes(r[27])) x.items.push(r[27]);
    }
    for (const [no, m] of acc) lotsOf.set(no, [...m.values()].sort((a, b) => b.amount - a.amount).slice(0, 10).map((x): LotWinner => {
      const item = lotItems(x.items);
      return item ? [x.name, x.amount, x.rate, item] : [x.name, x.amount, x.rate];
    }));
    // 색인에 남긴 줄의 낙찰자가 받은 품목 (같은 업체가 여러 몫을 받았으면 모두)
    for (const [no] of acc) {
      const main = byNo.get(no)!;
      const items: string[] = [];
      for (const r of all) if (r[2] === no && r[3] === main[3] && r[0] === main[0] && r[27] && !items.includes(r[27])) items.push(r[27]);
      const item = lotItems(items);
      if (item) mainItem.set(no, item);
    }
    console.log(`여러 업체 낙찰 공고 ${acc.size.toLocaleString()}건 중 다른 몫 품목 이름 있음 ${[...lotsOf.values()].filter((l) => l.some((x) => x[3])).length.toLocaleString()}건`);
  }

  // 1. 수요기관별 과거 낙찰 (저장 기간 전체)
  const buckets: AgencyIndexFile[] = Array.from({ length: AGENCY_BUCKETS }, () => ({ v: 1, cols: AGENCY_COLS, agencies: {} }));
  const byCat = new Map<ServiceCategory, { rows: AgencyRow[]; ags: string[] }>();
  for (const r of rows) {
    if (!r[6]) continue;
    const cat = classify(r[5], r[19], r[4]);
    const ex = ctx.extras.get(r[2]);
    const row: AgencyRow = [r[2], r[5], r[9], r[4], r[7], r[8], r[10], methodCode(r[11]), r[12], r[20], r[21], r[22], r[1], winnerRank(r),
      r[25].map((x) => [x[2], x[4], x[3]] as [string, number, number]), CATEGORIES.indexOf(cat),
      r[26] ?? "", r[24] ?? "", ex?.drawn ?? [], ex?.notes ?? 0, ex?.score ?? 0];
    const lots = lotsOf.get(r[2]);
    if (lots) row.push(lots, mainItem.get(r[2]) ?? "");
    (buckets[Number(agencyBucket(r[6]))].agencies[r[6]] ??= []).push(row);
    const c = byCat.get(cat) ?? byCat.set(cat, { rows: [], ags: [] }).get(cat)!;
    c.rows.push(row);
    c.ags.push(r[6]);
  }
  let up = 0;
  let bytes = 0;
  for (let i = 0; i < buckets.length; i++) {
    const body = gz(buckets[i]);
    bytes += body.length;
    if (await upload(`idx/agency/${String(i).padStart(2, "0")}.json.gz`, body)) up++;
  }
  console.log(`분석 색인: 수요기관 ${buckets.reduce((s, b) => s + Object.keys(b.agencies).length, 0).toLocaleString()}곳, 공고 ${rows.length.toLocaleString()}건, 파일 ${buckets.length}개 중 ${up}개 올림 (${fmtGB(bytes)})`);

  // 1-1. 유찰·재입찰 (개찰결과): 수요기관별 idx/fail, 업종별은 업종별 분석에 싣는다
  if (!ctx.light) {
    const catFails = await buildFails(ctx.opens, upload);
    // 1-2. 업종별 분석 (공고 검색과 같은 업종 분류, 저장 기간 전체): 수요기관 색인 줄을 그대로 다시 쓴다
    await buildIndustries(byCat, upload, catFails);
  }
  byCat.clear();

  // 2. 비슷한 공고 통계 (최근 SIMILAR_YEARS 년)
  const today = mondayOf(kstNow());
  const since = iso(addDays(today, -365 * SIMILAR_YEARS));
  const out: SimilarIndexFile = { v: 1, builtAt: new Date().toISOString(), from: since, to: iso(addDays(today, 6)), groups: similarGroups(rows, since) };
  const body = gz(out);
  await upload("idx/similar.json.gz", body);
  console.log(`분석 색인: 비슷한 공고 묶음 ${Object.keys(out.groups).length.toLocaleString()}개 (${since}~, ${fmtGB(body.length)})`);

  // 3. 공고명 핵심어 색인 (최근 SIMILAR_YEARS 년, 기관 무관)
  const df = new Map<string, number>();
  const post = new Map<string, KwRow[]>();
  let kwN = 0;
  for (const r of rows) {
    if (r[9] < since) break;
    kwN++;
    const kr: KwRow = [r[2], r[5], r[6], r[9], r[4], r[7], r[8] > 50 && r[8] <= 110 ? r[8] : 0, r[10], methodCode(r[11]), r[20], r[1], winnerRank(r),
      r[25].slice(0, 5).map((x) => [x[2], x[4]] as [string, number])];
    for (const k of keywords(r[5])) {
      df.set(k, (df.get(k) ?? 0) + 1);
      const p = post.get(k) ?? post.set(k, []).get(k)!;
      if (p.length < KW_ROWS) p.push(kr);
    }
  }
  const kwFiles: KwIndexFile[] = Array.from({ length: AGENCY_BUCKETS }, () => ({ v: 1, n: kwN, kw: {} }));
  let kwCount = 0;
  for (const [k, d] of df) {
    if (d < KW_MIN_DF) continue;
    kwFiles[Number(kwBucket(k))].kw[k] = { df: d, rows: post.get(k)! };
    kwCount++;
  }
  let kwBytes = 0;
  for (let i = 0; i < kwFiles.length; i++) {
    const b = gz(kwFiles[i]);
    kwBytes += b.length;
    await upload(`idx/kw/${String(i).padStart(2, "0")}.json.gz`, b);
  }
  console.log(`분석 색인: 공고명 핵심어 ${kwCount.toLocaleString()}개 (공고 ${kwN.toLocaleString()}건, ${fmtGB(kwBytes)})`);
  const kw: KwLookup = { n: kwN, get: (k: string): KwPosting | undefined => kwFiles[Number(kwBucket(k))].kw[k] };
  // 시험용(NEIGHBORS_DRY): 올리지 않고 참가 예상 기업만 계산해 로그(LIKELY_CASE·LIKELY_WHY·되짚어 보기)를 찍는다
  if (ctx.light && process.env.NEIGHBORS_DRY) await buildNeighbors(rows, upload, ctx.lots);
  if (ctx.light) return { rows, buckets, similar: out, kw };
  // 기업명 색인은 10년치 업체 27만 곳을 1,024개 파일로 다시 올려 10분 넘게 걸린다. 업체 이름이 시간 단위로 바뀔 일은 없어 하루 한 번만 만든다
  if (fullRun) await buildCorpIndex(all, upload);
  else console.log("기업명 색인: 2시간마다 실행은 건너뜀 (하루 한 번 전체 실행에서 만든다)");
  // 낙찰 공고 찾기 (공고번호·공고명·발주기관): 올린 파일 해시를 따로 두고 바뀐 것만 올린다. 실패해도 다른 색인은 그대로 쓴다
  try {
    await buildFindIndex(rows, ctx.opens, iso(ymd(kstNow())));
  } catch (e) {
    if (e instanceof QuotaStop) throw e;
    console.error(`::warning::낙찰 공고 찾기 색인 실패: ${(e as Error).message}`);
  }
  // 지금 사이트 공고마다 공고 특징 코사인으로 비슷한 과거 낙찰의 참여 기업을 미리 계산해 둔다 (참가 예상 기업). 실패해도 다른 색인은 그대로
  try {
    await buildNeighbors(rows, upload, ctx.lots);
  } catch (e) {
    if (e instanceof QuotaStop) throw e;
    console.error(`::warning::비슷한 과거 낙찰(공고 특징 코사인) 실패: ${(e as Error).message}`);
  }
  return { rows, buckets, similar: out, kw };
}

/**
 * 지금 사이트 공고(SITE_URL/bids-data.json)마다 참가 예상 기업을 구해 idx/neighbors.json.gz 로 올린다.
 * 업체 쪽 예측(scripts/awards/likelyModel.ts: 후보 업체 특징 + 최근 8주로 학습한 로지스틱 회귀)이고, 후보에는 공고 특징 코사인(neighbors.ts) 업체도 들어간다.
 * 사이트 빌드(scripts/awards/forBuild.ts)가 공고 분석에 붙이고, 화면은 같은 사업 업체 다음에 이 순서로 채운다.
 * LIKELY_CHECK 가 있으면 그 앞 8주로 학습해 최근 8주를 되짚어 본 결과도 찍는다.
 */
/** 업체 등록 업종(idx/corp-ind, scripts/awards/corpInd.ts)과 낙찰·개찰 순위에 나온 업체명 → 사업자번호 */
async function loadCorpInd(rows: ShardRow[]) {
  const ind = new Map<string, Set<string>>();
  const kind = new Map<string, [string, string, 1 | 0][]>();
  for (let i = 0; i < CORP_IND_BUCKETS; i++) {
    const b = await r2Get(corpIndKey(String(i).padStart(2, "0"))).catch(() => null);
    if (!b) continue;
    const f = JSON.parse(gunzipSync(b).toString("utf8")) as CorpIndFile;
    for (const [no, xs] of Object.entries(f.ind)) {
      if (!xs.length) continue;
      ind.set(no, new Set(xs.map((x) => x[0])));
      // 업체 유형: 대표 업종 이름. 대표가 '기타자유업종'처럼 넓은 업종이면 그 밖의 첫 업종
      // 업체 유형 후보: 넓은 업종을 뺀 등록 업종 [코드, 이름(괄호 앞), 대표 여부]. 대표 업종을 맨 앞에 둔다
      const list = xs.filter((x) => !GENERIC_IND.has(x[0]) && x[1]).map((x) => [x[0], x[1].replace(/\(.*$/, "").trim(), x[2]] as [string, string, 1 | 0]).sort((a, b) => b[2] - a[2]);
      if (list.length) kind.set(no, list);
    }
  }
  const bizOf = new Map<string, string>();
  for (const r of rows) {
    if (r[1] && r[0] && !bizOf.has(r[1])) bizOf.set(r[1], r[0]);
    for (const t of r[25]) if (t[2] && t[1] && !bizOf.has(t[2])) bizOf.set(t[2], t[1]);
  }
  return { ind, bizOf, kind };
}

/** 어느 업체나 갖고 있어 업체 유형을 가르지 못하는 업종 (기타자유업종, 통신판매업, 기타자유업 광고대행) */
const GENERIC_IND = new Set(["9999", "4403", "9902"]);
/** 실적 기준 유형에서 빼는 넓은 낱말 */
const WORK_STOP = new Set(["서비스", "임직원", "직원", "청사", "사업", "운영", "위탁", "위탁운영", "관리", "지원", "구매", "제작", "설치", "용역", "공사", "년도", "추진", "수행", "기관", "업체", "선정", "계약", "연간", "단가"]);
/** 업체 유형으로 보이기엔 넓은 업종: 다른 업종이 있으면 그쪽을 먼저 보인다 (학술·연구용역) */
const WEAK_IND = new Set(["1169"]);

/**
 * 업종 제한이 없는 용역 공고: 후보 업체들의 등록 업종에서 30% 이상(2곳 이상)이 가진 업종을 이 공고의 업종 묶음으로 보고,
 * 등록 업종이 있는데 그 묶음과 하나도 겹치지 않는 업체를 뺀다.
 * 되짚어 보기(8주 용역 769건): 후보 5,595곳 중 539곳을 뺐고 그중 실제 낙찰·1~5위는 14곳(2.6%, 전체 평균 12.0%), 낙찰자를 잃은 공고 1건.
 * 물품은 뺀 업체 중 실제 상위가 5.4%·낙찰자 36건을 잃어 쓰지 않는다.
 */
export function fitsProfile(names: string[], bizOf: Map<string, string>, ind: Map<string, Set<string>>): (name: string) => boolean {
  const regOf = (n: string) => { const b = bizOf.get(n); return b ? ind.get(b) : undefined; };
  const cnt = new Map<string, number>(); let sn = 0;
  for (const n of names) { const g = regOf(n); if (!g) continue; sn++; for (const c of g) cnt.set(c, (cnt.get(c) ?? 0) + 1); }
  const codes = new Set([...cnt].filter(([, c]) => c >= 2 && c / sn >= 0.3).map(([c]) => c));
  if (!codes.size) return () => true;
  return (n) => { const g = regOf(n); return !g || [...g].some((c) => codes.has(c)); };
}

/** 업종 제한 자격: 묶음 하나라도 그 안의 업종을 모두 갖추면 참가 가능. 등록 업종을 모르면 거르지 않는다 */
export function eligibleCorp(bizno: string | undefined, groups: string[][][], ind: Map<string, Set<string>>): boolean {
  const reg = bizno ? ind.get(bizno) : undefined;
  if (!reg) return true;
  return groups.some((g) => g.every((q) => q.some((c) => reg.has(c))));
}

/** 몫별 품목 이름에서 "외 N종"을 뗀 대표 품목 */
const lotBase = (s: string) => s.replace(/ 외 \d+종$/, "").trim();

async function buildNeighbors(rows: ShardRow[], upload: (key: string, body: Buffer) => Promise<boolean>, lots?: Map<string, string[]>) {
  const site = process.env.SITE_URL;
  if (!site) { console.log("참가 예상 기업: SITE_URL 없음, 건너뜀"); return; }
  const t0 = Date.now();
  const r = await fetch(`${site.replace(/\/$/, "")}/bids-data.json`);
  if (!r.ok) throw new Error(`사이트 공고 ${r.status}`);
  const j = (await r.json()) as Record<string, unknown>[] | { items: Record<string, unknown>[] };
  const items = (Array.isArray(j) ? j : j.items ?? []) as {
    bidNtceNo?: string; title?: string; demandAgency?: string; bizType?: string; licenseRaw?: string; licenses?: string[]; cls?: { no?: string }; licGroups?: string[][][];
    source?: string; region?: string; regions?: string[]; regionRaw?: string; baseAmount?: number; postedAt?: string;
  }[];
  const today = iso(ymd(kstNow()));
  const model = buildLikelyModel(rows, today, { check: !!process.env.LIKELY_CHECK });
  const out: NeighborFile = { v: 1, builtAt: new Date().toISOString(), items: {} };
  // 확인용: 이 공고들의 참가 예상 기업을 로그에 찍는다 (LIKELY_CASES, 쉼표로 구분)
  const cases = new Set((process.env.LIKELY_CASES ?? "").split(",").map((x) => x.trim()).filter(Boolean));
  const prof = await loadCorpInd(rows);
  // 개찰 참가업체 전체로 학습한 참가 예측 모델 (사용자 선택 2026-12-10: 공고마다 참가 확률 합만큼 보이기). 참가 기록이 모자라거나 후보가 없으면 낙찰 이력 모델
  const part = await buildPartModel(rows, today, prof.ind).catch((e) => { console.error(`::warning::참가 예측 모델 실패: ${(e as Error).message}`); return undefined; });
  let dropped = 0, checked = 0, partN = 0, partShow = 0, profDrop = 0, profN = 0;
  // 업체 유형 표시: 업체는 업종을 여러 개 등록하므로 대표 업종 하나가 아니라 '이 공고와 관련된 업종'을 먼저 보인다.
  // 공고가 업종을 제한하면 그 업종, 아니면 후보 업체들이 가장 많이 함께 가진 업종(2곳 이상), 없으면 대표 업종. 나머지 등록 업종 수는 '외 N개'
  const kindsOf = (names: string[], lic?: string[][][]) => {
    const want = new Set((lic ?? []).flat(2));
    const lists = names.map((n) => prof.kind.get(prof.bizOf.get(n) ?? ""));
    const cnt = new Map<string, number>();
    for (const l of lists) for (const c of new Set((l ?? []).map((x) => x[0]))) cnt.set(c, (cnt.get(c) ?? 0) + 1);
    const o: Record<string, string> = {};
    names.forEach((n, i) => {
      const l = lists[i];
      if (!l?.length) return;
      const strong = l.filter((x) => !WEAK_IND.has(x[0]));
      const pool = strong.length ? strong : l;
      const pick = pool.find((x) => want.has(x[0]))
        ?? [...pool].filter((x) => (cnt.get(x[0]) ?? 0) >= 2).sort((a, b) => (cnt.get(b[0]) ?? 0) - (cnt.get(a[0]) ?? 0) || b[2] - a[2])[0]
        ?? pool[0];
      const others = new Set(l.map((x) => x[1])).size - 1;
      o[n] = others > 0 ? `${pick[1]} 외 ${others}개` : pick[1];
    });
    return Object.keys(o).length ? o : undefined;
  };
  // 몫별 참가 예상 기업: 같은 품목(몫별 품목 이름, 몫이 하나인 공고는 세부품명)을 최근 3년에 낙찰받았거나 개찰 1~5위에 든 업체
  const byItem = new Map<string, Map<string, [wins: number, tops: number]>>();
  if (lots?.size) {
    const want = new Set([...lots.values()].flat().map(lotBase));
    const since3 = iso(addDays(ymd(kstNow()), -365 * 3));
    for (const r of rows) {
      if (r[9] < since3) break;
      if (r[4] !== "물품") continue;
      const item = r[27] ? lotBase(r[27]) : r[14];
      if (!item || !want.has(item)) continue;
      const m = byItem.get(item) ?? byItem.set(item, new Map()).get(item)!;
      const add = (n: string, w: number, t: number) => { if (!n) return; const x = m.get(n) ?? m.set(n, [0, 0]).get(n)!; x[0] += w; x[1] += t; };
      add(r[1], 1, 0);
      for (const tb of r[25]) if (tb[2] !== r[1]) add(tb[2], 0, 1);
    }
  }
  let lotN = 0;
  const lotsOfBid = (no: string) => {
    const names = lots?.get(no);
    if (!names) return undefined;
    const o = [...new Set(names.map(lotBase))].slice(0, 12).map((item): [string, [string, number, number][]] => [item,
      [...(byItem.get(item) ?? [])].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).slice(0, 4).map(([n, [w, t]]) => [n, w, t])]).filter((x) => x[1].length);
    if (!o.length) return undefined;
    lotN++;
    return o;
  };
  for (const b of items) {
    if (!b.bidNtceNo || !b.title || out.items[b.bidNtceNo] || b.source === "apt") continue;
    const tg = {
      biz: b.bizType ?? "", title: b.title, agency: b.demandAgency ?? "", lic: b.licenseRaw ?? (b.licenses ?? []).join(", "), cls: b.cls?.no ?? "",
      region: b.regionRaw ?? (b.regions?.length ? b.regions.join(",") : b.region ?? ""), amount: b.baseAmount ?? 0, date: (b.postedAt ?? today).slice(0, 10),
    };
    const pq = part?.query({ ...tg, licGroups: b.licGroups });
    if (pq) {
      pq.kinds = kindsOf(pq.corps.map((c) => c[0]), b.licGroups);
      const pl = lotsOfBid(b.bidNtceNo); if (pl) pq.lots = pl;
      out.items[b.bidNtceNo] = pq; partN++; partShow += pq.show ?? 0;
      if (cases.has(b.bidNtceNo)) console.log(`LIKELY_CASE ${b.bidNtceNo} ${b.title} | 참가 예측 ${pq.show}곳 | ${pq.corps.map((c) => `${c[0]}(${c[3]}%/${c[4]})`).join(", ")}`);
      continue;
    }
    const q = model.query(tg);
    // 업종 제한 공고: 등록 업종이 자격에 맞지 않는 업체는 뺀다 (등록 업종을 아직 받지 못한 업체는 둔다)
    if (q && b.licGroups?.length) {
      const before = q.corps.length;
      q.corps = q.corps.filter((c) => eligibleCorp(prof.bizOf.get(c[0]), b.licGroups!, prof.ind));
      dropped += before - q.corps.length; if (before) checked++;
      if (!q.corps.length) continue;
    }
    // 업종 제한이 없는 용역: 후보 다수의 등록 업종과 하나도 겹치지 않는 업체를 뺀다
    if (q && !b.licGroups?.length && (b.bizType ?? "용역") === "용역") {
      const fit = fitsProfile(q.corps.map((c) => c[0]), prof.bizOf, prof.ind);
      const before = q.corps.length;
      q.corps = q.corps.filter((c) => fit(c[0]));
      profDrop += before - q.corps.length; if (before) profN++;
    }
    if (q) { q.kinds = kindsOf(q.corps.map((c) => c[0]), b.licGroups); const pl = lotsOfBid(b.bidNtceNo); if (pl) q.lots = pl; out.items[b.bidNtceNo] = q; }
    // 확인용(LIKELY_WHY=업체명 일부): 그 업체가 어느 과거 낙찰 때문에 후보가 됐는지 찍는다
    if (cases.has(b.bidNtceNo) && process.env.LIKELY_WHY) for (const w of process.env.LIKELY_WHY.split(",")) console.log(`LIKELY_WHY ${b.bidNtceNo} ${w} | ${model.why(tg, w.trim()).join(" / ") || "없음"}`);
    if (cases.has(b.bidNtceNo)) console.log(`LIKELY_CASE ${b.bidNtceNo} ${b.title} | ${(q?.corps ?? []).map((c) => `${c[0]}[${q?.kinds?.[c[0]] ?? "-"}](${c[1]}/${c[2]})`).join(", ")}`);
  }
  // 조달청에 등록 업종이 없는 업체(협회 지부·병원 등): 최근 3년 낙찰·개찰 1~5위 공고명에서 가장 자주 나온 일로 유형을 채운다 ("건강검진 실적 8건")
  {
    const need = new Set<string>();
    for (const it of Object.values(out.items)) for (const c of it.corps) if (!it.kinds?.[c[0]]) need.add(c[0]);
    const since = iso(addDays(ymd(kstNow()), -365 * 3));
    const kwOf = new Map<string, Map<string, number>>();
    for (const r of rows) {
      if (r[9] < since) break;
      const names = [r[1], ...r[25].map((t) => String(t[2] ?? ""))].filter((n) => n && need.has(n));
      if (!names.length) continue;
      const ks = keywords(r[5]).filter((k) => !isOrgKeyword(k) && !WORK_STOP.has(k));
      for (const n of new Set(names)) { const m = kwOf.get(n) ?? kwOf.set(n, new Map()).get(n)!; for (const k of ks) m.set(k, (m.get(k) ?? 0) + 1); }
    }
    const work = new Map<string, string>();
    for (const [n, m] of kwOf) { const top = [...m].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]; if (top && top[1] >= 2) work.set(n, `${top[0]} 실적 ${top[1]}건`); }
    let filled = 0;
    for (const it of Object.values(out.items)) for (const c of it.corps) { const w = !it.kinds?.[c[0]] && work.get(c[0]); if (w) { (it.kinds ??= {})[c[0]] = w; filled++; } }
    console.log(`몫별 참가 예상 기업: 사이트 공고 중 몫이 둘 이상인 공고 ${items.filter((b) => b.bidNtceNo && lots?.has(b.bidNtceNo)).length.toLocaleString()}건, 그중 ${lotN.toLocaleString()}건에 몫별 목록`);
    console.log(`업체 유형(실적 기준): 등록 업종 없는 업체 ${need.size.toLocaleString()}곳 중 ${work.size.toLocaleString()}곳, 목록 ${filled.toLocaleString()}칸 채움`);
    for (const no of cases) { const it = out.items[no]; if (it) console.log(`LIKELY_KIND ${no} | ${it.corps.map((c) => `${c[0]}[${it.kinds?.[c[0]] ?? "-"}]`).join(", ")}`); }
  }
  const body = gzipSync(Buffer.from(JSON.stringify(out)));
  await upload("idx/neighbors.json.gz", body);
  console.log(`참가 예상 기업: 참가 예측 모델 ${partN.toLocaleString()}건 (평균 ${(partShow / Math.max(1, partN)).toFixed(1)}곳 보임), 나머지는 낙찰 이력 모델`);
  console.log(`참가 예상 기업 업종 묶음 거르기: 업종 제한 없는 용역 ${profN.toLocaleString()}건에서 ${profDrop.toLocaleString()}곳 뺌, 업체 유형 아는 업체 ${prof.kind.size.toLocaleString()}곳`);
  console.log(`참가 예상 기업 자격 거르기: 업종 제한 공고 ${checked.toLocaleString()}건에서 등록 업종이 맞지 않는 업체 ${dropped.toLocaleString()}곳 뺌 (등록 업종 받은 업체 ${prof.ind.size.toLocaleString()}곳)`);
  console.log(`참가 예상 기업: 과거 ${model.size.toLocaleString()}건, 사이트 공고 ${items.length.toLocaleString()}건 중 ${Object.keys(out.items).length.toLocaleString()}건 (${(body.length / 1e6).toFixed(1)}MB, ${Math.round((Date.now() - t0) / 1000)}초)`);
}

/**
 * 비슷한 공고 통계: rows(최근 날짜 먼저)에서 낙찰일 since 이상 until 미만만 쓴다.
 * 예측 성적표(scripts/awards/scorecard.ts)는 되짚어 보는 기간 앞의 자료만으로 만든 통계를 쓴다 (실제 결과가 섞이지 않게)
 */
function similarGroups(rows: ShardRow[], since: string, until = "9999-99-99"): Record<string, SimilarStat> {
  const winnerRank = (r: ShardRow) => r[25].find((x) => x[1] === r[0])?.[0] ?? 0;
  interface Acc { n: number; rates: number[]; gaps: number[]; bidders: number[]; winners: Map<string, number>; ranked: Map<string, number>; rk: number[][]; rkn: number; first: number; firstN: number; pre: number[]; ex: SimilarStat["ex"] }
  const groups = new Map<string, Acc>();
  const acc = (k: string) => groups.get(k) ?? groups.set(k, { n: 0, rates: [], gaps: [], bidders: [], winners: new Map(), ranked: new Map(), rk: [[], [], [], [], []], rkn: 0, first: 0, firstN: 0, pre: [], ex: [] }).get(k)!;
  for (const r of rows) {
    if (r[9] >= until) continue;
    if (r[9] < since) break;
    const m = methodCode(r[11]);
    const band = bandOf(r[12] || r[20] || r[7]);
    const dims = ["*"];
    if (r[13]) dims.push(`c:${r[13]}`);
    if (r[17]) dims.push(`w:${r[17]}`);
    const l = firstLicense(r[19]);
    if (l) dims.push(`l:${l}`);
    const keys = new Set<string>();
    for (const d of dims) { keys.add(similarKey(r[4], m, band, d)); if (d !== "*") keys.add(similarKey(r[4], m, "*", d)); }
    // 규격가격동시입찰: 업무 전체 낙찰률 (같은 기관 이력이 모자랄 때)
    if (m === "S") keys.add(similarKey(r[4], m, "*", "*"));
    // 공사: 참가 지역(시·도)·업종 묶음 (참가업체 수 예측용, 예시는 두지 않는다)
    if (r[4] === "공사") for (const k of regionalKeys({ title: "", id: "", bidNtceNo: "", demandAgency: "", bizType: "공사", contractMethod: METHOD_NAME[m], baseAmount: r[12] || r[20] || r[7], postedAt: "", licenseRaw: r[19], regionRaw: r[18] })) keys.add(k);
    const rate = r[8] > 50 && r[8] <= 110 ? r[8] : 0;
    const wr = winnerRank(r);
    for (const k of keys) {
      const a = acc(k);
      a.n++;
      if (rate) a.rates.push(rate);
      if (rate && r[22] > 0 && rate >= r[22] && rate - r[22] < 10) a.gaps.push(rate - r[22]);
      if (r[10] > 0) a.bidders.push(r[10]);
      a.winners.set(r[1], (a.winners.get(r[1]) ?? 0) + 1);
      if (r[25].length) {
        a.rkn++;
        r[25].slice(0, 5).forEach((x, i) => { if (x[4] > 50 && x[4] <= 110) a.rk[i].push(x[4]); if (x[2]) a.ranked.set(x[2], (a.ranked.get(x[2]) ?? 0) + 1); });
      }
      if (wr) { a.firstN++; if (wr === 1) a.first++; }
      if (r[21] > 0 && r[20] > 0) { const p = (r[21] / r[20]) * 100; if (p > 90 && p < 110) a.pre.push(p); }
      if (!k.endsWith("|*") && !k.includes("|r:") && a.ex!.length < SIMILAR_EX) a.ex!.push([r[2], r[5], r[6], r[9], r[7], r[8], r[10], r[1], wr, r[25].map((x) => [x[2], x[4], x[3]] as [string, number, number])]);
    }
  }
  const out: Record<string, SimilarStat> = {};
  const qs = <N extends number>(v: number[], ps: number[]) => { const s = v.sort((a, b) => a - b); return ps.map((p) => r3(quantile(s, p))) as number[] & { length: N }; };
  for (const [k, a] of groups) {
    if (a.n < SIMILAR_MIN) continue;
    const st: SimilarStat = {
      n: a.n,
      bidders: { q: qs<3>(a.bidders, [0.25, 0.5, 0.75]) as [number, number, number], mean: r3(a.bidders.reduce((s, x) => s + x, 0) / Math.max(1, a.bidders.length)) },
      winners: [...a.winners].sort((x, y) => y[1] - x[1]).slice(0, 5).filter(([, c]) => c >= 2),
    };
    const ranked = [...a.ranked].sort((x, y) => y[1] - x[1]).slice(0, 8).filter(([, c]) => c >= 2);
    if (ranked.length) st.ranked = ranked;
    if (a.rates.length >= SIMILAR_MIN) st.rate = { q: qs<5>(a.rates, [0.1, 0.25, 0.5, 0.75, 0.9]) as [number, number, number, number, number], mean: r3(a.rates.reduce((s, x) => s + x, 0) / a.rates.length), n: a.rates.length };
    if (a.gaps.length >= SIMILAR_MIN) st.gap = { q: qs<3>(a.gaps, [0.25, 0.5, 0.75]) as [number, number, number], n: a.gaps.length };
    if (a.rkn >= SIMILAR_MIN) st.ranks = { mean: a.rk.map((v) => (v.length ? r3(v.reduce((s, x) => s + x, 0) / v.length) : 0)), n: a.rkn, winnerFirst: a.firstN ? r3(a.first / a.firstN) : 0 };
    if (a.pre.length >= SIMILAR_MIN) st.pre = { q: qs<3>(a.pre, [0.25, 0.5, 0.75]) as [number, number, number], n: a.pre.length };
    if (a.ex?.length) st.ex = a.ex;
    out[k] = st;
  }
  return out;
}

/** 기업명으로 업체 찾기 색인 (src/lib/awards/corps.ts): 낙찰업체와 개찰 1~5위 업체 */
async function buildCorpIndex(all: ShardRow[], upload: (key: string, body: Buffer) => Promise<boolean>) {
  interface Acc { names: Map<string, string>; wins: Set<string>; tops: Set<string>; last: string; biz: Map<string, number>; region: Map<string, number> }
  const corps = new Map<string, Acc>();
  const add = (bizno: string, name: string, r: ShardRow, win: boolean) => {
    if (!bizno || bizno.length !== 10) return;
    const a = corps.get(bizno) ?? corps.set(bizno, { names: new Map(), wins: new Set(), tops: new Set(), last: "", biz: new Map(), region: new Map() }).get(bizno)!;
    const nm = (name ?? "").trim();
    if (nm && (a.names.get(nm) ?? "") < r[9]) a.names.set(nm, r[9]);
    const seenBid = a.wins.has(r[2]) || a.tops.has(r[2]);
    if (win) a.wins.add(r[2]);
    a.tops.add(r[2]);
    if (a.last < r[9]) a.last = r[9];
    if (seenBid) return;
    a.biz.set(r[4], (a.biz.get(r[4]) ?? 0) + 1);
    // 참가 지역이 시·도 하나로 묶인 공고만 업체 소재지 단서로 본다
    const pk = provinceKey(r[18]);
    if (pk !== "전국" && !pk.includes("+")) a.region.set(pk, (a.region.get(pk) ?? 0) + 1);
  };
  for (const r of all) {
    add(r[0], r[1], r, true);
    for (const t of r[25]) if (t[1] !== r[0]) add(t[1], t[2], r, false);
  }
  const top1 = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
  const files: CorpIndexFile[] = Array.from({ length: CORP_BUCKETS }, () => ({ v: 1, rows: [] }));
  let n = 0;
  for (const [bizno, a] of corps) {
    if (!a.names.size) continue;
    const names = [...a.names.entries()].sort((x, y) => y[1].localeCompare(x[1])).map(([nm]) => nm);
    // 지역은 그 지역 공고가 전체의 30% 이상이고 2건 이상일 때만 (드문 지역 공고로 잘못 짚지 않게)
    const rg = top1(a.region);
    const rgN = a.region.get(rg) ?? 0;
    const row: CorpEntry = [bizno, names, a.wins.size, a.tops.size, a.last, top1(a.biz), rgN >= 2 && rgN >= a.tops.size * 0.3 ? rg : ""];
    const bs = new Set(names.flatMap(corpNameKeys).filter((k) => k.length >= 2).map(corpBucket));
    for (const b of bs) files[Number(b)].rows.push(row);
    n++;
  }
  let up = 0;
  let bytes = 0;
  let maxRows = 0;
  for (let i = 0; i < files.length; i++) {
    files[i].rows.sort((x, y) => y[2] - x[2] || y[3] - x[3]);
    maxRows = Math.max(maxRows, files[i].rows.length);
    const b = gz(files[i]);
    bytes += b.length;
    if (await upload(`idx/corps/${String(i).padStart(3, "0")}.json.gz`, b)) up++;
  }
  console.log(`기업명 색인: 업체 ${n.toLocaleString()}곳, 파일 ${files.length}개 중 ${up}개 올림, 가장 큰 파일 ${maxRows.toLocaleString()}줄 (${fmtGB(bytes)})`);
}

/**
 * 색인 확인용: 최근 낙찰 공고 몇 건을 '지금 공고'로 보고 분석을 만들어 로그에 한 줄씩 찍는다 (SAMPLE_ANALYSIS {...}).
 * 업무·계약방법이 다른 공고를 고르고, 과거 같은 사업이 3건 이상인 것을 우선한다
 */
function printSamples(ix: Awaited<ReturnType<typeof buildIndexes>>) {
  const want: [AwardBiz, string][] = [["용역", "Q"], ["용역", "N"], ["공사", "Q"], ["물품", "Q"], ["물품", "L"], ["용역", "Q"], ["공사", "Q"], ["용역", "N"]];
  const used = new Set<string>();
  const range = { from: ix.rows[ix.rows.length - 1]?.[9] ?? "", to: ix.rows[0]?.[9] ?? "" };
  for (const [biz, m] of want) {
    for (const r of ix.rows.slice(0, 60_000)) {
      if (r[4] !== biz || methodCode(r[11]) !== m || used.has(r[2]) || !r[6] || used.has(r[6])) continue;
      const target = {
        id: `${r[2]}-${r[3]}`, bidNtceNo: r[2], title: r[5], demandAgency: r[6], bizType: biz,
        contractMethod: m === "Q" ? "적격심사" : m === "N" ? "협상에 의한 계약" : "최저가", baseAmount: r[20] || r[12] || r[7],
        postedAt: `${r[9]}T00:00:00+09:00`, licenseRaw: r[19], cls: { no: r[13] || undefined, nm: r[14] || undefined, work: r[17] || undefined },
        lowerLimitRate: r[22] || undefined,
      };
      const a = analyzeBid(target, ix.buckets[Number(agencyBucket(r[6]))].agencies[r[6]], ix.similar.groups, range, { kw: ix.kw });
      if (a.history.length < 3 || !a.prior || !a.similar) continue;
      used.add(r[2]); used.add(r[6]);
      console.log(`SAMPLE_ANALYSIS ${JSON.stringify({ target, actual: { rate: r[8], bidders: r[10], winner: r[1], amount: r[7] }, analysis: a })}`);
      break;
    }
  }
}

/**
 * 예측 성적표 (scripts/awards/scorecard.ts) → R2 stats/scorecard.json.gz. 배포가 public/scorecard.json 으로 받는다 (scorecardFile.ts).
 * 비슷한 공고 통계는 기간 시작 CUTOFF_DAYS 앞까지의 낙찰로 다시 만든다 (사이트용 통계에는 기간 안 결과가 들어 있어서)
 */
async function scorecardStep(ix: Awaited<ReturnType<typeof buildIndexes>>, opts: { force?: boolean; dry?: boolean; direct?: boolean } = {}) {
  const t0 = Date.now();
  const win = scorecardWindow(iso(mondayOf(kstNow())));
  // 낙찰하한율 표 (공고에 하한율이 없을 때 배포 빌드가 쓴다): 최근 90일 낙찰로 매번 새로 만든다
  if (!opts.dry) {
    const today = kstNow().toISOString().slice(0, 10);
    const lt = lwltTableOf(ix.rows, shiftDay(today, -LWLT_TABLE_DAYS), today);
    const body = gz(lt);
    if (opts.direct) await r2Put(LWLT_TABLE_KEY, body, "application/gzip"); else await put(LWLT_TABLE_KEY, body);
    console.log(`낙찰하한율 표: 낙찰방법 이름 ${Object.keys(lt.names).length}개 (${lt.from}~${lt.to})`);
  }
  if (!opts.force) {
    const prev = await r2Get("stats/scorecard.json.gz").catch(() => null);
    if (prev && (JSON.parse(gunzipSync(prev).toString("utf8")) as { window?: { to?: string } }).window?.to === win.to) {
      console.log(`예측 성적표: 이번 기간(${win.from}~${win.to}) 것이 있어 건너뜀`);
      return;
    }
  }
  const until = shiftDay(win.from, -CUTOFF_DAYS);
  const groups = similarGroups(ix.rows, shiftDay(until, -365 * SIMILAR_YEARS), until);
  const sc = computeScorecard(ix, groups, win);
  // 개찰 전 예측 기록: 개찰보다 최대 90일 앞 공고일 파일까지 읽는다
  const preds = new Map<string, PredRec>();
  for (let d = shiftDay(win.from, -90); d <= win.to; d = shiftDay(d, 1)) {
    const g = await r2Get(predLogKey(d)).catch(() => null);
    if (!g) continue;
    for (const [no, rec] of Object.entries((JSON.parse(gunzipSync(g).toString("utf8")) as PredLogFile).rows)) if (!preds.has(no)) preds.set(no, rec);
  }
  if (preds.size) {
    sc.live = liveScore(ix.rows, preds, win);
    console.log(`SCORECARD_LIVE 기록 ${preds.size}건 ${JSON.stringify(sc.live)}`);
  }
  const all = sc.kinds.find((k) => k.key === "전체");
  const p = (x: number, n: number) => `${n ? Math.round((x / n) * 1000) / 10 : 0}%`;
  console.log(`예측 성적표 ${win.from}~${win.to}: 공고 ${all?.n.toLocaleString() ?? 0}건 · 낙찰금액 ${all?.amount.n.toLocaleString() ?? 0}건 오차 중앙값 ${all?.amount.med ?? 0}% (±3% 안 ${all ? p(all.amount.in[1], all.amount.n) : "-"}) · 기준표 하한율 일치 ${p(sc.table.matched, sc.table.compared)} · ${Math.round((Date.now() - t0) / 1000)}초`);
  for (const k of sc.kinds) console.log(`SCORECARD ${JSON.stringify(k)}`);
  console.log(`SCORECARD_TABLE ${JSON.stringify(sc.table)} SCORECARD_PRE ${JSON.stringify(sc.pre)} SCORECARD_ASSESS ${JSON.stringify(sc.assess)}`);
  if (process.env.SCORECARD_OUT) writeFileSync(process.env.SCORECARD_OUT, JSON.stringify(sc));
  // 색인만 다시 만드는 실행은 수집 상태(manifest)를 건드리지 않게 바로 올린다
  if (!opts.dry) { if (opts.direct) await r2Put("stats/scorecard.json.gz", gz(sc), "application/gzip"); else await put("stats/scorecard.json.gz", gz(sc)); }
}

/**
 * 사정율 되짚어 보기: 최근 8주 낙찰(예정가격·기초금액 있는 가격 경쟁 공고)을 '지금 공고'로 보고 그 전 자료로 만든 추천 구간에
 * 실제 사정율이 들었는지 본다. 비교: 아무 구간이나 골랐을 때(폭 ÷ 범위), 100% 가운데 구간(99.9~100.1)
 */
function assessBacktest(ix: Awaited<ReturnType<typeof buildIndexes>>) {
  const since = iso(addDays(mondayOf(kstNow()), -56));
  type Acc = { n: number; top1: number; top3: number; base: number; mid: number; err: number[]; err100: number[]; noData: number };
  const acc = new Map<string, Acc>();
  const get = (k: string) => acc.get(k) ?? acc.set(k, { n: 0, top1: 0, top3: 0, base: 0, mid: 0, err: [], err100: [], noData: 0 }).get(k)!;
  const seen = new Set<string>();
  for (const r of ix.rows) {
    if (r[9] < since) break;
    const [, , no, , biz, , agency, , , date, , method, , , , , , , , , base, plnprc, , rng] = r;
    if (!(base > 0 && plnprc > 0) || methodCode(method) === "N" || seen.has(no)) continue;
    const actual = (plnprc / base) * 100;
    if (!(actual > 90 && actual < 110)) continue;
    seen.add(no);
    const m = rng.match(/^([+-]?\d+(?:\.\d+)?)~([+-]?\d+(?:\.\d+)?)$/);
    const range = m ? ([Number(m[1]), Number(m[2])] as [number, number]) : undefined;
    const rows = ix.buckets[Number(agencyBucket(agency))].agencies[agency];
    for (const k of [biz, "전체"]) {
      const a = get(k);
      const st = assessStats(assessSamples(rows, biz, no, date), range, date);
      if (!st) { a.noData++; continue; }
      const h = assessHit(st, actual);
      a.n++; if (h.top1) a.top1++; if (h.top3) a.top3++;
      a.base += st.baseline;
      if (actual >= 99.9 && actual < 100.1) a.mid++;
      a.err.push(h.medianErr); a.err100.push(Math.abs(actual - 100));
    }
  }
  const pc = (x: number, n: number) => `${n ? Math.round((x / n) * 1000) / 10 : 0}%`;
  const med = (v: number[]) => r3(quantile([...v].sort((a, b) => a - b), 0.5));
  for (const [k, a] of acc) {
    console.log(`BACKTEST_ASSESS ${k}: 공고 ${a.n.toLocaleString()}건 (표본 부족 ${a.noData.toLocaleString()}건) · 1순위 구간 적중 ${pc(a.top1, a.n)} · 3개 구간 적중 ${pc(a.top3, a.n)} · 아무 구간 1개 ${pc(a.base, a.n)} · 100% 가운데 구간 ${pc(a.mid, a.n)} · 가운데 값 오차 중앙값 ${med(a.err)}%p (100% 기준 ${med(a.err100)}%p)`);
  }
}

/**
 * 되짚어 보기: 최근 8주 낙찰 공고를 '지금 공고'로 보고 그 전 자료만으로 예측한 낙찰률·참가업체 수를 실제와 비교한다
 */
const fmtWon = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1)}억` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()}만` : `${n}`);

type Trial = { a: AwardAnalysis; actual: Actual; target: AnalyzeTarget };
const regionKey = (raw: string) => (raw ? raw.split(/\s*,\s*/).filter(Boolean).sort().join(",") : "전국");

function backtest(ix: Awaited<ReturnType<typeof buildIndexes>>): { trial: Trial[]; relTrial: Trial[] } {
  const since = iso(addDays(mondayOf(kstNow()), -56));
  // 참가 지역·업종 묶음별 참가업체 수 (되짚어 보는 8주보다 앞선 3년만)
  const from3 = iso(addDays(mondayOf(kstNow()), -56 - 365 * 3));
  const rg = new Map<string, number[]>();
  for (const r of ix.rows) {
    if (r[9] >= since) continue;
    if (r[9] < from3) break;
    if (!(r[10] > 0)) continue;
    const m = methodCode(r[11]);
    const band = bandOfAmount(r[20] || r[12] || r[7]);
    const reg = regionKey(r[18]);
    const lic = firstLic(r[19]);
    const ks = [`${r[4]}|${m}|${band}|r:${reg}`];
    if (lic) ks.push(`${r[4]}|${m}|${band}|l:${lic}|r:${reg}`);
    for (const k of ks) (rg.get(k) ?? rg.set(k, []).get(k)!).push(r[10]);
  }
  const rgMed = new Map<string, number>();
  const regionBidders = (biz: string, m: string, base: number, region: string, licRaw: string): number | undefined => {
    const band = bandOfAmount(base), reg = regionKey(region), lic = firstLic(licRaw);
    for (const k of [lic ? `${biz}|${m}|${band}|l:${lic}|r:${reg}` : "", `${biz}|${m}|${band}|r:${reg}`]) {
      if (!k) continue;
      const v = rg.get(k);
      if (!v || v.length < 20) continue;
      if (!rgMed.has(k)) rgMed.set(k, quantile([...v].sort((a, b) => a - b), 0.5));
      return rgMed.get(k);
    }
    return undefined;
  };
  const relTrial: Trial[] = [];
  const range = { from: "", to: "" };
  type Acc = { n: number; rateN: number; rateErr: number[]; inBand: number; bidN: number; bidIn: number; bidErr: number[]; prior: number; priorNear: number; priorErr: number[]; hist: number; maybe: number; maybeN: number; exN: number };
  const accs = { old: new Map<string, Acc>(), now: new Map<string, Acc>() };
  const diffs: string[] = [];
  const trial: Trial[] = [];
  const exp = new Map<string, Map<string, number[]>>();
  const put = (k: string, v: string, e: number) => { const m = exp.get(k) ?? exp.set(k, new Map()).get(k)!; (m.get(v) ?? m.set(v, []).get(v)!).push(e); };
  let seen = 0;
  for (const r of ix.rows) {
    if (r[9] < since) break;
    if (!r[6] || seen >= 20_000) continue;
    const m = methodCode(r[11]);
    if (m === "O") continue;
    seen++;
    const target = {
      id: r[2], bidNtceNo: r[2], title: r[5], demandAgency: r[6], bizType: r[4], contractMethod: METHOD_NAME[m], baseAmount: r[20] || r[12] || r[7],
      postedAt: `${r[9]}T00:00:00+09:00`, licenseRaw: r[19], cls: { no: r[13] || undefined, nm: r[14] || undefined, work: r[17] || undefined }, regionRaw: r[18],
    };
    const rows = ix.buckets[Number(agencyBucket(r[6]))].agencies[r[6]];
    const pair = { old: analyzeBid(target, rows, ix.similar.groups, range, { legacy: true }), now: analyzeBid(target, rows, ix.similar.groups, range, { kw: ix.kw }) };
    for (const kind of ["old", "now"] as const) {
      const a = pair[kind];
      const fc = forecast(a, { contractMethod: target.contractMethod, lowerLimitRate: r[22] || undefined });
      const k = `${r[4]} ${METHOD_NAME[m]}`;
      const x = accs[kind].get(k) ?? accs[kind].set(k, { n: 0, rateN: 0, rateErr: [], inBand: 0, bidN: 0, bidIn: 0, bidErr: [], prior: 0, priorNear: 0, priorErr: [], hist: 0, maybe: 0, maybeN: 0, exN: 0 }).get(k)!;
      x.n++;
      x.hist += a.history.length;
      if (a.maybe?.length) { x.maybe++; x.maybeN += a.maybe.length; }
      if (a.similar?.stat.ex?.length) x.exN++;
      if (a.prior) {
        x.prior++;
        const amt = a.prior.base || a.prior.amount, tb = target.baseAmount;
        if (amt > 0 && tb > 0 && Math.max(amt, tb) / Math.min(amt, tb) <= 2) x.priorNear++;
        if (a.prior.rate > 50 && a.prior.rate <= 110 && r[8] > 50 && r[8] <= 110) x.priorErr.push(Math.abs(a.prior.rate - r[8]));
      }
      if (fc.winRate && r[8] > 50 && r[8] <= 110) { x.rateN++; x.rateErr.push(Math.abs(fc.winRate.value - r[8])); }
      if (fc.bidders && r[10] > 0) {
        x.bidN++;
        const [lo, mid, hi] = fc.bidders.q;
        if (r[10] >= lo && r[10] <= hi) x.bidIn++;
        x.bidErr.push(Math.abs(mid - r[10]) / Math.max(1, r[10]));
      }
    }
    const actual: Actual = { winner: r[1], rate: r[8], bidders: r[10], lwlt: r[22], method: target.contractMethod, top: r[25].map((x) => x[2]).filter(Boolean) };
    if (pair.now.maybe?.length && trial.length < 200 && seen % 23 === 0) trial.push({ a: pair.now, actual, target });
    if (pair.now.related && relTrial.length < 150 && seen % 29 === 0) relTrial.push({ a: pair.now, actual, target });
    experiments(`${r[4]} ${METHOD_NAME[m]}`, pair.now, actual, put, regionBidders(r[4], m, target.baseAmount, r[18], r[19]));
    if (diffs.length < 40 && pair.old.prior && pair.old.prior.no !== pair.now.prior?.no && seen % 7 === 0) {
      diffs.push(`PRIOR_DIFF ${r[4]} | ${r[5]} | ${fmtWon(target.baseAmount)} || 전: ${pair.old.prior.title} (${pair.old.prior.date}, ${fmtWon(pair.old.prior.base || pair.old.prior.amount)}) || 후: ${pair.now.prior ? `${pair.now.prior.title} (${pair.now.prior.date}, ${fmtWon(pair.now.prior.base || pair.now.prior.amount)})` : "없음"}${pair.now.maybe?.length ? ` || 애매 ${pair.now.maybe.length}건: ${pair.now.maybe.slice(0, 3).map((x) => x.title).join(" / ")}` : ""}`);
    }
  }
  const med = (v: number[]) => (v.length ? r3(quantile(v.sort((a, b) => a - b), 0.5)) : 0);
  const pc = (a: number, b: number) => `${Math.round((a / Math.max(1, b)) * 100)}%`;
  for (const kind of ["old", "now"] as const) {
    for (const [k, x] of [...accs[kind]].sort((a, b) => b[1].n - a[1].n)) {
      console.log(`BACKTEST${kind === "old" ? "_OLD" : ""} ${k}: 공고 ${x.n.toLocaleString()}건 · 낙찰률 예측 ${x.rateN.toLocaleString()}건, 오차 중앙값 ${med(x.rateErr)}%p, 1%p 안 ${pc(x.rateErr.filter((e) => e <= 1).length, x.rateN)} · 참가업체 예상 범위 안 ${pc(x.bidIn, x.bidN)}, 오차 중앙값 ${Math.round(med(x.bidErr) * 100)}% · 전년도 찾음 ${pc(x.prior, x.n)}, 그중 금액 2배 안 ${pc(x.priorNear, x.prior)}, 전년도 낙찰률과 실제 차이 중앙값 ${med(x.priorErr)}%p · 같은 사업 평균 ${(x.hist / Math.max(1, x.n)).toFixed(1)}건 · 애매 후보 있는 공고 ${pc(x.maybe, x.n)} (평균 ${(x.maybeN / Math.max(1, x.maybe)).toFixed(1)}건) · 비슷한 공고 예 있음 ${pc(x.exN, x.n)}`);
    }
  }
  for (const d of diffs) console.log(d);
  for (const [k, m] of [...exp].sort()) {
    console.log(`EXP ${k}: ${[...m].map(([v, e]) => `${v} ${e.length}건 ${v.startsWith("L") || v.startsWith("C") ? `${pc(e.reduce((x, y) => x + y, 0), e.length)}` : v.startsWith("W") ? `${med(e)}%p` : v.startsWith("B") ? `${Math.round(med(e) * 100)}%` : `${med(e)}%p (1%p 안 ${pc(e.filter((x) => x <= 1).length, e.length)})`}`).join(" | ")}`);
  }
  return { trial, relTrial };
}

type Actual = { winner?: string; rate: number; bidders: number; lwlt: number; method: string; top?: string[] };
/**
 * 정확도 실험: 같은 공고에 여러 예측 방법을 적용해 실제와의 오차를 모은다 (R = 낙찰률 %p, B = 참가업체 수 상대 오차)
 * 모든 방법은 같은 표본(그 방법이 값을 내는 공고)에서 비교하도록, 값을 못 내면 R0/B0 값을 쓴다
 */
function experiments(k: string, a: AwardAnalysis, act: Actual, put: (k: string, v: string, e: number) => void, regB?: number) {
  const fc = forecast(a, { contractMethod: act.method, lowerLimitRate: act.lwlt || undefined });
  const okRate = act.rate > 50 && act.rate <= 110;
  const h = a.history.filter((x) => x.bidders !== 1);
  const st = a.similar?.stat;
  const medOf = (v: number[]) => quantile([...v].sort((x, y) => x - y), 0.5);
  if (okRate && fc.winRate) {
    const r0 = fc.winRate.value;
    put(k, "R0 지금", Math.abs(r0 - act.rate));
    // R1: 하한율 + 과거 낙찰자가 하한율보다 높게 쓴 폭 (적격·최저가처럼 하한율이 있는 공고)
    const gaps = h.filter((x) => x.lwlt > 0 && x.rate >= x.lwlt && x.rate - x.lwlt < 10).map((x) => x.rate - x.lwlt);
    const g = gaps.length >= 2 ? medOf(gaps) : st?.gap && st.gap.n >= 10 ? st.gap.q[1] : undefined;
    const r1 = act.lwlt > 0 && g !== undefined ? act.lwlt + g : r0;
    put(k, "R1 하한율+폭", Math.abs(r1 - act.rate));
    // R2: 같은 사업 중앙값과 비슷한 공고 중앙값을 표본 수로 섞기 (같은 사업 n건 : 묶음 3건 무게)
    const hr = h.map((x) => x.rate).filter((x) => x > 50 && x <= 110);
    const gm = st?.rate?.q[2];
    const r2 = hr.length && gm ? (hr.length * medOf(hr) + 3 * gm) / (hr.length + 3) : r0;
    put(k, "R2 섞기", Math.abs(r2 - act.rate));
    // R3: 가장 최근 같은 사업 낙찰률
    const r3v = hr.length ? hr[0] : r0;
    put(k, "R3 최근", Math.abs(r3v - act.rate));
    // R4: R1 이 되면 R1, 아니면 R2
    put(k, "R4 하한율+폭→섞기", Math.abs((act.lwlt > 0 && g !== undefined ? r1 : r2) - act.rate));
  }
  if (act.bidders > 0 && fc.bidders) {
    const rel = (x: number) => Math.abs(x - act.bidders) / Math.max(1, act.bidders);
    const b0 = fc.bidders.q[1];
    put(k, "B0 지금", rel(b0));
    const hb = h.map((x) => x.bidders).filter((x) => x > 0);
    const b1 = hb.length ? medOf(hb.slice(0, 3)) : b0;
    put(k, "B1 최근3건", rel(b1));
    const gb = st?.bidders.q[1];
    const b2 = hb.length && gb ? (hb.length * medOf(hb) + 2 * gb) / (hb.length + 2) : b0;
    put(k, "B2 섞기", rel(b2));
    const b3 = hb.length ? hb[0] : b0;
    put(k, "B3 직전", rel(b3));
    // B4: 같은 사업 최근 3건과 비슷한 공고를 기하평균으로 (참가 수는 곱셈적으로 퍼진다)
    const b4 = hb.length && gb ? Math.sqrt(medOf(hb.slice(0, 3)) * gb) : b0;
    put(k, "B4 기하평균", rel(b4));
    // B5: 같은 사업 이력이 2건 미만이면 비슷한 공고 대신 같은 참가 지역·업종 묶음 중앙값
    const b5 = hb.length < 2 && regB ? regB : b0;
    put(k, "B5 지역업종", rel(b5));
    // B6: 같은 사업 이력이 2건 미만이면 비슷한 공고와 지역·업종 묶음의 기하평균
    const b6 = hb.length < 2 && regB ? Math.sqrt(b0 * regB) : b0;
    put(k, "B6 지역업종섞기", rel(b6));
    // B7: 늘 지금 값과 지역·업종 묶음의 기하평균
    put(k, "B7 늘섞기", rel(regB ? Math.sqrt(b0 * regB) : b0));
    // 참가업체 예상 범위가 실제를 담은 비율과 범위 폭
    const [lo, , hi] = fc.bidders.q;
    put(k, "C1 참가범위안", act.bidders >= lo && act.bidders <= hi ? 1 : 0);
  }
  // 낙찰률 범위: 같은 사업 25~75% (2건 이상), 없으면 비슷한 공고 25~75%. 실제를 담은 비율과 폭
  if (okRate) {
    const hr = h.map((x) => x.rate).filter((x) => x > 50 && x <= 110).sort((x, y) => x - y);
    const q = hr.length >= 2 ? [quantile(hr, 0.25), quantile(hr, 0.75)] : st?.rate ? [st.rate.q[1], st.rate.q[3]] : undefined;
    if (q) { put(k, "C2 낙찰률범위안", act.rate >= q[0] && act.rate <= q[1] ? 1 : 0); put(k, "W2 범위폭", q[1] - q[0]); }
    const q9 = hr.length >= 3 ? [hr[0], hr[hr.length - 1]] : st?.rate ? [st.rate.q[0], st.rate.q[4]] : undefined;
    if (q9) { put(k, "C3 넓은범위안", act.rate >= q9[0] && act.rate <= q9[1] ? 1 : 0); put(k, "W3 넓은폭", q9[1] - q9[0]); }
  }
  // 참가 예상 기업: 실제 낙찰자가 들어 있는 비율 (L0 지금, L1 다른 기관 핵심어 낙찰을 빼고)
  if (act.winner) {
    const has = (l?: { name: string }[]) => (l ?? []).some((x) => x.name === act.winner) ? 1 : 0;
    put(k, "L0 낙찰자포함", has(fc.likely));
    put(k, "L1 핵심어빼고", has(likelyBidders(a.history, a.similar && !a.similar.key.endsWith("|*") ? st : undefined)));
  }
}

/** 지금 사이트에 있는 공고 몇 건(CHECK_NOTICES)을 고치기 전·후로 분석해 찍는다 */
async function checkNotices(ix: Awaited<ReturnType<typeof buildIndexes>>) {
  const nos = (process.env.CHECK_NOTICES || "").split(",").map((x) => x.trim()).filter(Boolean);
  const site = process.env.SITE_URL;
  if (!nos.length || !site) return;
  let items: Record<string, unknown>[] = [];
  try {
    const r = await fetch(`${site.replace(/\/$/, "")}/bids-data.json`);
    const j = (await r.json()) as Record<string, unknown>[] | { items: Record<string, unknown>[] };
    items = Array.isArray(j) ? j : j.items ?? [];
  } catch (e) {
    console.log(`CHECK 사이트 공고를 읽지 못함: ${(e as Error).message}`);
    return;
  }
  const range = { from: "", to: "" };
  // 묶음 공고(업무 둘 이상을 함께 뽑는 공고)로 보이는 공고를 업무 종류별로 몇 건 더 골라 업무별 나눔을 확인한다
  const nBundles = Number(process.env.CHECK_BUNDLES || 0);
  if (nBundles > 0) {
    const seenBiz = new Map<string, number>();
    for (const x of items as unknown as (Parameters<typeof analyzeBid>[0])[]) {
      if (nos.length >= nBundles + 1) break;
      if (!x.title.includes("및") || nos.includes(x.bidNtceNo)) continue;
      const k = x.bizType ?? "";
      if ((seenBiz.get(k) ?? 0) >= Math.ceil(nBundles / 3)) continue;
      const rows = ix.buckets[Number(agencyBucket(x.demandAgency))]?.agencies[x.demandAgency];
      const a = analyzeBid(x, rows, ix.similar.groups, range, { kw: ix.kw });
      if ((a.related?.rows?.length ?? 0) < 4) continue;
      seenBiz.set(k, (seenBiz.get(k) ?? 0) + 1);
      nos.push(x.bidNtceNo);
    }
  }
  for (const no of nos) {
    const b = items.find((x) => x.bidNtceNo === no) as unknown as Parameters<typeof analyzeBid>[0] & { lowerLimitRate?: number } | undefined;
    if (!b) { console.log(`CHECK ${no}: 사이트에 없음`); continue; }
    const rows = ix.buckets[Number(agencyBucket(b.demandAgency))].agencies[b.demandAgency];
    for (const kind of ["old", "now"] as const) {
      const a = analyzeBid(b, rows, ix.similar.groups, range, kind === "old" ? { legacy: true } : { kw: ix.kw });
      const fc = forecast(a, b);
      const ex = a.related?.ex ?? a.similar?.stat.ex ?? [];
      if (kind === "now") console.log(`SAMPLE_ANALYSIS ${JSON.stringify({ target: b, analysis: a })}`);
      console.log(`CHECK ${kind === "old" ? "전" : "후"} ${no} ${b.title} (${b.demandAgency}) | 전년도: ${a.prior?.title ?? "없음"} | 같은 사업 ${a.history.length}건 | 비슷한 공고: ${a.related ? `핵심어 ${a.related.terms.join("·")} ${a.related.n}건` : a.similar?.label ?? "없음"} | 참가 예상: ${(fc.likely ?? []).slice(0, 6).map((x) => x.name).join(", ")} | 최근 낙찰 예: ${ex.slice(0, 4).map((e) => `${e[1]}(${e[7]})`).join(" / ")}`);
    }
    // 중계 서버와 같은 확인을 거친 뒤의 참가 예상 기업
    if (process.env.ANTHROPIC_API_KEY) {
      try {
        const { default: Anthropic } = await import("@anthropic-ai/sdk");
        const { relateAll } = await import("../../src/lib/awards/relate");
        const { withConfirmed, withKind, withParts } = await import("../../src/lib/awards/analysis");
        const a = analyzeBid(b, rows, ix.similar.groups, range, { kw: ix.kw });
        if (a.subject) {
          const r = await relateAll(new Anthropic({ maxRetries: 2 }), a);
          let x = withParts(a, r.parts, r.partOf);
          x = r.same.length ? withConfirmed(x, r.same, a.subject.postedAt) : x;
          if (r.kind) x = withKind(x, r.kind);
          const fc = forecast(x, b);
          const kept = new Set(r.kind ?? []);
          console.log(`CHECK 확인후 ${no} | 같은 종류 ${r.kind?.length ?? "-"}/${a.related?.rows?.length ?? 0}건 (뺀 것: ${(a.related?.rows ?? []).filter((y) => !kept.has(y[0])).map((y) => `${y[1]}(${y[10]})`).join(" / ").slice(0, 500)}) | 참가 예상: ${(fc.likely ?? []).slice(0, 6).map((y) => y.name).join(", ")}`);
          console.log(`CHECK 업무별 ${no} ${b.title} (${b.bizType}) | 업무 ${r.parts?.join(" / ") ?? "하나"} | ${(x.parts ?? []).map((p) => `[${p.name}] 같은 기관 ${p.own.length}건, 다른 기관 ${p.related?.rows?.length ?? 0}건: ${[...p.own.map((o) => `${o.title}(${o.winner})`), ...(p.related?.rows ?? []).map((y) => `${y[1]}(${y[10]})`)].slice(0, 6).join(" / ")}`).join(" || ").slice(0, 2500)} | 업무별 참가 예상: ${(fc.likelyParts ?? []).map((p) => `${p.name}: ${p.likely.slice(0, 4).map((y) => y.name).join(", ")}`).join(" / ")}`);
          if (no === nos[0]) console.log(`CHECK_JSON ${JSON.stringify({ target: b, analysis: a, relate: r })}`);
        }
      } catch (e) {
        console.log(`CHECK 확인 실패: ${(e as Error).message.slice(0, 200)}`);
      }
    }
  }
}

/**
 * 애매한 후보 확인 시험: RELATE_TRIAL 건만큼 실제로 Claude에 물어, 확인 전·후의 전년도 찾음 비율과 낙찰률·참가업체 오차를 비교한다
 * (ANTHROPIC_API_KEY 가 있을 때만)
 */
/** 핵심어로 찾은 다른 기관 낙찰을 같은 종류의 일인지 확인해 거른 뒤, 참가 예상 기업에 실제 낙찰자·상위 업체가 드는지 전후 비교 */
async function relateKindTrial(trial: Trial[], kw: KwLookup) {
  const n = Number(process.env.RELATE_TRIAL || 0);
  if (!n || !process.env.ANTHROPIC_API_KEY || !trial.length) return;
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const { relateKindWithAI } = await import("../../src/lib/awards/relate");
  const client = new Anthropic({ maxRetries: 2 });
  let done = 0, tin = 0, tout = 0, cands = 0, kept = 0, winB = 0, winA = 0, topB = 0, topA = 0, gone = 0;
  for (const { a, actual, target } of trial.slice(0, n)) {
    const c = relatedRows(target, kw);
    if (!c) continue;
    try {
      const r = await relateKindWithAI(client, { title: target.title, agency: target.demandAgency, baseAmount: target.baseAmount }, c.top.map(({ r }) => ({ no: r[0], title: r[1], agency: r[2], date: r[3], amount: r[9] || r[5], winner: r[10] })));
      if (r.status !== "ok") continue;
      done++; cands += c.top.length; kept += r.same.length; tin += r.usage.input; tout += r.usage.output;
      const ok = new Set(r.same);
      const after = relatedAwards(target, kw, (x) => ok.has(x[0]));
      const sim = a.similar && !a.similar.key.endsWith("|*") ? a.similar.stat : undefined;
      const lb = likelyBidders(a.history, a.related ? { winners: a.related.winners, ranked: a.related.ranked } : sim);
      const la = likelyBidders(a.history, after ? { winners: after.winners, ranked: after.ranked } : sim);
      if (!after) gone++;
      const real = new Set([actual.winner, ...(actual.top ?? [])].filter(Boolean) as string[]);
      const hitW = (l: { name: string }[]) => (l.some((x) => x.name === actual.winner) ? 1 : 0);
      const hitT = (l: { name: string }[]) => l.filter((x) => real.has(x.name)).length;
      winB += hitW(lb); winA += hitW(la); topB += hitT(lb); topA += hitT(la);
      if (done <= 6) console.log(`KIND_TRIAL ${target.title} | 후보 ${c.top.length}건 중 같은 종류 ${r.same.length}건 | 전: ${lb.slice(0, 5).map((x) => x.name).join(", ")} | 후: ${la.slice(0, 5).map((x) => x.name).join(", ")} | 실제: ${[...real].slice(0, 4).join(", ")}`.slice(0, 900));
    } catch (e) {
      console.log(`KIND_TRIAL 실패: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  if (done) console.log(`KIND_EVAL ${done}건 · 후보 ${cands}건 중 같은 종류 ${kept}건 · 다 걸러져 핵심어 낙찰이 없어진 공고 ${gone}건 · 참가 예상 8곳에 실제 낙찰자 ${winB}→${winA}건 · 실제 낙찰자·개찰 상위 업체가 든 수 ${topB}→${topA} · 공고당 입력 ${Math.round(tin / done)} 출력 ${Math.round(tout / done)} 토큰`);
}

async function relateTrial(trial: Trial[]) {
  const n = Number(process.env.RELATE_TRIAL || 0);
  if (!n || !process.env.ANTHROPIC_API_KEY || !trial.length) return;
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const { relateWithAI } = await import("../../src/lib/awards/relate");
  const { withConfirmed } = await import("../../src/lib/awards/analysis");
  const client = new Anthropic({ maxRetries: 2 });
  let tin = 0, tout = 0, done = 0, same = 0, cands = 0, priorB = 0, priorA = 0;
  const put = (m: Map<string, number[]>, k: string, e: number) => (m.get(k) ?? m.set(k, []).get(k)!).push(e);
  const errs = new Map<string, number[]>();
  for (const { a, actual } of trial.slice(0, n)) {
    if (!a.subject) continue;
    try {
      const r = await relateWithAI(client, a.subject, a);
      done++; cands += a.maybe?.length ?? 0; same += r.same.length;
      tin += r.usage?.input ?? 0; tout += r.usage?.output ?? 0;
      const b = a, af = withConfirmed(a, r.same, a.subject.postedAt);
      if (b.prior) priorB++;
      if (af.prior) priorA++;
      for (const [tag, x] of [["전", b], ["후", af]] as const) {
        const fc = forecast(x, { contractMethod: actual.method, lowerLimitRate: actual.lwlt || undefined });
        if (fc.winRate && actual.rate > 50 && actual.rate <= 110) put(errs, `낙찰률 ${tag}`, Math.abs(fc.winRate.value - actual.rate));
        if (fc.bidders && actual.bidders > 0) put(errs, `참가 ${tag}`, Math.abs(fc.bidders.q[1] - actual.bidders) / actual.bidders);
      }
      if (done <= 8) console.log(`RELATE_TRIAL ${a.subject.title} | 후보 ${a.maybe?.length}건, 같음 ${r.same.length}건 | ${r.reason ?? r.status}`.slice(0, 900));
    } catch (e) {
      console.log(`RELATE_TRIAL 실패: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  const med = (v: number[] = []) => (v.length ? r3(quantile([...v].sort((x, y) => x - y), 0.5)) : 0);
  if (done) {
    console.log(`RELATE_TRIAL 합계: ${done}건, 후보 ${cands}건 중 같음 ${same}건, 공고당 입력 ${Math.round(tin / done)} 출력 ${Math.round(tout / done)} 토큰`);
    console.log(`RELATE_EVAL 전년도 찾음 ${priorB}→${priorA}건 / ${done}건 · 낙찰률 오차 중앙값 ${med(errs.get("낙찰률 전"))}→${med(errs.get("낙찰률 후"))}%p (${errs.get("낙찰률 후")?.length ?? 0}건) · 참가업체 오차 중앙값 ${Math.round(med(errs.get("참가 전")) * 100)}→${Math.round(med(errs.get("참가 후")) * 100)}%`);
  }
}

async function indexMode() {
  const m = await r2Get("manifest.json");
  if (m) manifest = JSON.parse(m.toString()) as Manifest;
  const rs = await r2Get("rank-state.json");
  if (rs) rankState = JSON.parse(rs.toString()) as RankState;
  const { awardWeeks, leadWeeks } = plan(kstNow());
  const r = await build(awardWeeks, leadWeeks, { indexOnly: true });
  console.log(`색인만 다시 만듦: 낙찰 ${r.rows.toLocaleString()}건`);
}

/* ---------- 실행 ---------- */

async function check() {
  const key = `check/${Date.now()}.txt`;
  await r2Put(key, Buffer.from("ok"), "text/plain");
  const back = await r2Get(key);
  await r2Delete(key);
  if (back?.toString() !== "ok") throw new Error("R2에 쓴 내용을 다시 읽지 못했습니다.");
  const m = await r2Get("manifest.json");
  const bytes = await r2BucketBytes();
  console.log(`R2 읽기·쓰기 확인: 통과 (버킷 ${process.env.R2_BUCKET || "bidmate-awards"})`);
  console.log(`수집 상태 파일: ${m ? `있음 (원자료 ${Object.keys((JSON.parse(m.toString()) as Manifest).raw).length}개)` : "아직 없음"}`);
  console.log(`Cloudflare 집계 사용량: ${bytes === undefined ? "확인 불가" : fmtGB(bytes)}`);
}

async function main() {
  if (process.argv[2] === "check") return check();
  if (process.argv[2] === "rank") return rankMode();
  if (process.argv[2] === "index") return indexMode();

  const m = await r2Get("manifest.json");
  if (m) manifest = JSON.parse(m.toString()) as Manifest;
  const rs = await r2Get("rank-state.json");
  if (rs) rankState = JSON.parse(rs.toString()) as RankState;
  fullRun = process.env.AWARDS_FULL === "1" || !manifest.fullAt || Date.now() - Date.parse(manifest.fullAt) >= 20 * 3600e3;
  console.log(fullRun ? "전체 실행: 기업명 색인까지 다시 만든다 (하루 한 번)" : `가벼운 실행: 최근 주만 받고 기업명 색인은 건너뜀 (마지막 전체 실행 ${manifest.fullAt})`);
  // 보관 기간 밖 원자료 정리는 하루 한 번(전체 실행)만 본다
  if (fullRun && process.argv[2] !== "raw") await pruneRaw();
  r2Measured = (await r2BucketBytes()) ?? 0;
  // 관리자 화면 저장 용량: Cloudflare가 잰 버킷 사용량을 남겨 둔다 (Worker는 이 값을 직접 잴 수 없다)
  if (r2Measured) await r2Put("ops/r2-usage.json", Buffer.from(JSON.stringify({ bytes: r2Measured, approved: APPROVED, at: new Date().toISOString() })), "application/json").catch(() => undefined);
  const today = kstNow();
  const { jobs, awardWeeks, leadWeeks } = plan(today);
  // 몫별 품목(lot)은 파일이 아주 작아 예상 용량 계산에서 뺀다 (개수만 늘려 예상치를 부풀리지 않게)
  const sized = Object.entries(manifest.raw).filter(([k]) => !k.startsWith("raw/lot/"));
  const totalRaw = KINDS.filter((k) => k.kind !== "lot").reduce((s, k) => s + (k.lead ? leadWeeks : awardWeeks).length * k.ops.length, 0);
  const haveRaw = sized.length;
  const used = Math.max(usedBytes(), r2Measured);
  // 예상 최종 용량: 지금까지 원자료 한 개당 크기로 남은 원자료를 채우고, 샤드·통계는 원자료와 비슷한 크기로 본다
  const rawBytes = sized.reduce((s, [, e]) => s + e.bytes, 0);
  // 개찰 순위: 받은 주의 평균 크기로 10년치를 채우고, 샤드에 붙는 몫만큼 두 배로 본다
  const rankDone = Object.values(rankState.weeks).filter((x) => x.awardAt);
  const rankProjected = rankDone.length >= 10 ? Math.round((rankDone.reduce((s, x) => s + x.bytes, 0) / rankDone.length) * awardWeeks.length * 3 * 2) : 0;
  const projected = haveRaw >= 20 ? Math.round((rawBytes / haveRaw) * totalRaw * 2.2) + rankProjected : 0;
  console.log(`기간: 낙찰 ${iso(awardWeeks[awardWeeks.length - 1])}부터 ${awardWeeks.length}주, 공고 ${leadWeeks.length}주 (${AWARD_YEARS}년 + 앞선 ${NOTICE_LEAD_WEEKS}주)`);
  console.log(`원자료 ${haveRaw}/${totalRaw}개 보유, 이번에 받을 것 ${jobs.length}개`);
  console.log(`R2 사용량 ${fmtGB(used)} (직접 집계 ${fmtGB(usedBytes())}, Cloudflare 집계 ${r2Measured ? fmtGB(r2Measured) : "확인 불가"}), 예상 최종 ${projected ? fmtGB(projected) : "아직 계산 불가"}, 승인 용량 ${fmtGB(APPROVED)}`);

  if (projected > APPROVED) {
    manifest.blocked = { at: new Date().toISOString(), usedBytes: used, projectedBytes: projected, reason: "예상 최종 용량이 승인 용량을 넘음" };
    await saveManifest();
    console.error(`::error::예상 최종 용량 ${fmtGB(projected)}가 승인 용량 ${fmtGB(APPROVED)}를 넘어 수집을 멈춥니다. 사용자 승인 후 저장소 변수 R2_APPROVED_BYTES 를 올려 주세요.`);
    process.exit(2);
  }

  let stopped: string | undefined;
  try {
    const r = await collect(jobs);
    stopped = r.stopped;
    // 공공데이터포털 일시 장애(오류 안내 화면·연결 끊김)로 건너뛴 파일은 5분 쉬었다 한 번 더 받는다 (2026-12-29: 14회 중 2회가 이번 주 파일을 모두 건너뛰고도 성공으로 끝남)
    if (!stopped && r.skipped.length && Date.now() - started + 10 * 60_000 < MAX_MS) {
      console.log(`건너뛴 ${r.skipped.length}개: 5분 뒤 다시 받기`);
      await sleep(5 * 60_000);
      const again = await collect(r.skipped);
      stopped = again.stopped;
      r.done += again.done;
      if (again.skipped.length) console.warn(`다시 받기에도 못 받은 ${again.skipped.length}개는 다음 실행에서 받습니다`);
    }
    console.log(`이번 실행: ${r.done}/${jobs.length}개 받음, 호출 ${calls}회${stopped ? `, 중단: ${stopped}` : ""}`);
  } finally {
    await saveManifest();
  }

  if (process.argv[2] === "raw") {
    console.log(`원자료만 받기: 샤드·통계는 다음 일반 실행에서 만든다. 원자료 ${Object.keys(manifest.raw).length}/${totalRaw}개, R2 ${fmtGB(usedBytes())}`);
    if (stopped && /승인 용량/.test(stopped)) { console.error(`::error::${stopped}`); process.exit(2); }
    return;
  }

  let quota = stopped && /승인 용량/.test(stopped) ? stopped : undefined;
  let built: { rows: number; shards: number; notices?: number; aptDup?: number } = { rows: 0, shards: 0 };
  if (!quota) {
    try {
      built = await build(awardWeeks, leadWeeks);
    } catch (e) {
      // 올린 샤드까지는 상태에 남겨 다음 실행이 다시 올리지 않게 한다
      await saveManifest().catch(() => undefined);
      if (!(e instanceof QuotaStop)) throw e;
      quota = e.message;
    }
  }

  const need = (weeks: string[], ops: string[]) => weeks.length * ops.length;
  const awardPerOp = Math.min(...Object.values(OPS).map((op) => awardWeeks.filter((w) => manifest.raw[`raw/award/${op}/${w}.json.gz`]).length));
  const haveCore = (k: Kind, ops: string[]) => Object.keys(manifest.raw).filter((x) => x.startsWith(`raw/${k}/`) && ops.some((o) => x.startsWith(`raw/${k}/${o}/`))).length;
  const complete = KINDS.filter((k) => CORE_KINDS.has(k.kind)).every((k) => haveCore(k.kind, coreOps(k)) >= need(k.lead ? leadWeeks : awardWeeks, coreOps(k)));
  // 가장 오래된 주부터 끊김 없이 받은 범위의 시작
  let from = iso(mondayOf(today));
  for (const w of awardWeeks) {
    if (Object.values(OPS).every((op) => manifest.raw[`raw/award/${op}/${w}.json.gz`])) from = iso(w);
    else break;
  }
  const meta: AwardMeta = {
    builtAt: new Date().toISOString(), from, to: iso(addDays(mondayOf(today), 6)), weeks: awardPerOp, totalWeeks: awardWeeks.length,
    complete, rows: built.rows, bytes: usedBytes(), notices: built.notices, aptDup: built.aptDup,
    rankWeeks: Math.floor(Object.entries(rankState.weeks).filter(([k, x]) => x.awardAt && !k.includes(`/${FRGN_OP}/`)).length / 3),
  };
  if (!quota) await put("stats/meta.json", Buffer.from(JSON.stringify(meta)), "application/json").catch((e) => { if (e instanceof QuotaStop) quota = e.message; else throw e; });
  if (quota) {
    manifest.blocked = { at: new Date().toISOString(), usedBytes: Math.max(usedBytes(), r2Measured), projectedBytes: projected, reason: quota };
  } else delete manifest.blocked;
  if (fullRun && !quota && !stopped) manifest.fullAt = new Date().toISOString();
  await saveManifest();
  console.log(`완료 여부: ${complete ? `${AWARD_YEARS}년치 완료` : `낙찰 ${awardPerOp}/${awardWeeks.length}주`} · 끊김 없는 범위 ${from}~ · R2 ${fmtGB(usedBytes())}`);
  if (quota) {
    console.error(`::error::${quota}. 업로드를 멈췄습니다. 사용자 승인 후 저장소 변수 R2_APPROVED_BYTES 를 올려 주세요.`);
    process.exit(2);
  }
}

// 정상 종료·실패 모두 호출 수를 남긴다 (process.exit 로 끝나는 경로는 남기지 못한다)
main().then(() => flushApiCounts(`awards-${process.argv[2] ?? "collect"}`), async (e) => {
  console.error(e);
  await flushApiCounts(`awards-${process.argv[2] ?? "collect"}`);
  process.exit(1);
});
