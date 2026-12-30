import "server-only";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { classify, mapLimit } from "./client";
import { RETAIN_YEARS, keepFromYmd } from "../retention";
import { BUILD_WAITS_MS, gatewayTransient, jitter, sleep } from "../net/retry";
import type { BizType } from "../types";
import { RegionVotes, namedRegion, regionOfLimits, regionOfTel } from "../regionGuess";
import { CHANGE_DAYS, diffSnapshots, type ChangeSnapshot, type NoticeChange } from "../noticeChanges";
import { D2B_HOME, d2bAgencyKey, d2bPredId, type D2bAssessRow, type D2bBid, type D2bBidsFile, type D2bContract, type D2bKind, type D2bResult } from "../d2b";

/**
 * 국방전자조달(D2B) 수집. 공공데이터포털 방위사업청 군수품조달정보 서비스 (2026-12-13부터 다른 공공데이터포털 API와 같은 계정의 인증키 DATA_GO_KR_SERVICE_KEY 하나만 쓴다):
 * - 입찰공고 BidPblancInfoService: 국내 경쟁입찰공고(물품·용역)·시설 경쟁입찰공고(공사)·국내/시설 공개수의협상계획, 국내 품목명세서
 * - 입찰결과 BidResultInfoService: 국내·시설 경쟁입찰결과 목록 + 공고별 참가업체(투찰금액·순위)
 * - 계약정보 CntrctInfoService: 국내·시설 계약 목록
 * 응답은 XML 이다. 날짜 조건은 YYYYMMDD.
 * 업체 대표자 이름(rptrKore), 담당자 이름·연락처는 저장하지 않는다.
 */
const BASE = "https://apis.data.go.kr/1690000";
const CACHE = ".cache/d2b";
const ROWS = 500;
/** 진행 중 공고: 개찰일이 오늘부터 이 날수 안인 공고 */
const AHEAD_DAYS = 120;
/** 개찰 결과를 모으는 기간 (달). 입찰 분석(사정율·경쟁사)이 5년치를 쓴다 */
const HISTORY_MONTHS = 60;
/** 계약을 모으는 기간 (달) */
const CONTRACT_MONTHS = 12;
/** 사정율 표본(지난 공고 기초예비가격 + 계약 예정가격)을 모으는 기간 (달). 나라장터 사정율 분석과 같은 4년 */
const ASSESS_MONTHS = 48;
/** 사정율 표본용 지난 달을 한 빌드에서 새로 묻는 최대 수 (목록마다). 처음 4년을 하루 세 빌드쯤에 나눠 채운다 */
const ASSESS_NEW_MONTHS = 12;
/** 파일에 남기는 발주기관별 사정율 표본 수 */
const ASSESS_KEEP = 120;
/** 한 빌드에서 새로 묻는 공고별 참가업체(순위) 수. 나머지는 다음 빌드와 d2b-fill 워크플로 (운영계정 하루 100,000회) */
const RANK_BUDGET = 1000;
/** 품목명세서를 묻는 진행 중 국내 공고 수 (한 빌드) */
const ITEM_BUDGET = 1500;
/** 파일에 남기는 발주기관(·구분)별 최근 개찰 결과·계약 수 */
const PER_AGENCY = 40;
/** 한 빌드에서 새로 묻는 경쟁입찰 공고 상세 수 (캐시로 이어 받음) */
const DETAIL_BUDGET = 800;
/** 지역 모르는 발주기관의 지난 공고 상세 조회 한도 (빌드 한 번) */
const PAST_REGION_BUDGET = 500;

type Item = Record<string, string>;

const p2 = (n: number) => String(n).padStart(2, "0");
const kst = (t: number) => new Date(t + 9 * 3600e3);
const kstYmd = (t: number) => { const d = kst(t); return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`; };
const dec = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const clean = (s?: string) => (s ? dec(s).replace(/\s+/g, " ").trim() || undefined : undefined);
const num = (s?: string) => { const n = Number(String(s ?? "").replace(/[,\s원]/g, "")); return Number.isFinite(n) && n > 0 ? n : undefined; };

/**
 * 여러 모양의 날짜·시각 → ISO (KST). "20261210", "2026-12-10", "2026.12.10 10:00", "202612101000", "2026-12-10 10:00:00"
 */
export function d2bIso(s?: string): string | undefined {
  const t = (s ?? "").replace(/[^\d]/g, "");
  if (t.length < 8) return undefined;
  const y = t.slice(0, 4), m = t.slice(4, 6), d = t.slice(6, 8);
  const hh = t.length >= 10 ? t.slice(8, 10) : "00", mm = t.length >= 12 ? t.slice(10, 12) : "00";
  if (+m < 1 || +m > 12 || +d < 1 || +d > 31) return undefined;
  return `${y}-${m}-${d}T${hh}:${mm}:00+09:00`;
}

/** XML 응답 → 항목 목록 (중첩 없는 <item> 안의 태그만) */
export function parseD2bXml(xml: string): { items: Item[]; total: number; code?: string; msg?: string } {
  const auth = xml.match(/<returnAuthMsg>([^<]*)/)?.[1] ?? xml.match(/<errMsg>([^<]*)/)?.[1];
  const code = xml.match(/<resultCode>([^<]*)/)?.[1];
  const msg = xml.match(/<resultMsg>([^<]*)/)?.[1] ?? auth;
  const total = Number(xml.match(/<totalCount>(\d+)/)?.[1] ?? 0);
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const o: Item = {};
    for (const x of m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)) o[x[1]] = dec(x[2]).trim();
    return o;
  });
  return { items, total, code: auth && !code ? "AUTH" : code, msg };
}

let calls = 0;
let authFail = "";
async function call(path: string, params: Record<string, string | number | undefined>): Promise<{ items: Item[]; total: number }> {
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) throw new Error("DATA_GO_KR_SERVICE_KEY 가 없습니다");
  if (authFail) throw new Error(authFail);
  const qs = new URLSearchParams({ serviceKey: key });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
  let last: unknown;
  // 연결 실패·시간 초과·게이트웨이 일시 오류(HTTP 에러·서비스 시간 초과)는 쉬었다 다시 부른다.
  // 예전엔 게이트웨이 오류를 모두 '인증 오류'로 보고 이번 실행의 남은 호출을 전부 멈췄다 (진짜 키 오류만 그렇게 한다)
  for (let attempt = 0; attempt <= BUILD_WAITS_MS.length; attempt++) {
    if (attempt) await sleep(jitter(BUILD_WAITS_MS[attempt - 1]));
    try {
      calls++;
      const res = await fetch(`${BASE}/${path}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(60_000) });
      const text = await res.text();
      const r = parseD2bXml(text);
      if (r.code === "AUTH") {
        const reason = text.match(/<returnReasonCode>([^<]*)/)?.[1];
        if (gatewayTransient(reason, `${r.msg ?? ""} ${text.match(/<errMsg>([^<]*)/)?.[1] ?? ""}`)) throw new Error(`게이트웨이 오류: ${reason ?? ""} ${r.msg ?? ""}`);
        authFail = `국방전자조달 인증 오류: ${r.msg}`;
        throw Object.assign(new Error(authFail), { fatal: true });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // 00 정상, 03 자료 없음
      if (r.code && r.code !== "00" && r.code !== "03" && r.code !== "0") throw Object.assign(new Error(`${path} 오류(${r.code}): ${r.msg}`), { fatal: true });
      return { items: r.items, total: r.total };
    } catch (e) {
      last = e;
      if ((e as { fatal?: boolean }).fatal) break;
      if (attempt < BUILD_WAITS_MS.length) console.warn(`  국방전자조달 ${path} 다시 시도 ${attempt + 1}/${BUILD_WAITS_MS.length}: ${(e as Error).message}`);
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

async function all(path: string, params: Record<string, string | number | undefined>, maxPages = 40): Promise<Item[]> {
  const first = await call(path, { ...params, pageNo: 1, numOfRows: ROWS });
  const pages = Math.min(maxPages, Math.ceil(first.total / ROWS));
  const rest = await mapLimit(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2), 3, (p) => call(path, { ...params, pageNo: p, numOfRows: ROWS }).then((r) => r.items));
  return [...first.items, ...rest.flat()];
}

function readJson<T>(file: string): T | undefined {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : undefined; } catch { return undefined; }
}
function writeJson(file: string, v: unknown) {
  try { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, JSON.stringify(v)); } catch { /* 캐시는 없어도 된다 */ }
}

/** 지난 n개월 [YYYYMM01, 말일] (이번 달은 오늘까지), 최근 달부터 */
function months(n: number, now = Date.now()): { key: string; from: string; to: string; current: boolean }[] {
  const k = kst(now);
  return Array.from({ length: n }, (_, i) => {
    const first = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() - i, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const ym = `${first.getUTCFullYear()}${p2(first.getUTCMonth() + 1)}`;
    return { key: ym, from: `${ym}01`, to: i === 0 ? kstYmd(now) : `${ym}${p2(last.getUTCDate())}`, current: i < 2 };
  });
}

/** 지난 달 응답은 캐시에서, 최근 두 달은 새로. maxNew: 캐시 없는 지난 달을 한 빌드에서 새로 묻는 최대 수 (나머지는 다음 빌드) */
async function monthly(name: string, path: string, b: string, e: string, n: number, maxNew = Infinity): Promise<Item[]> {
  const out: Item[] = [];
  let fresh = 0;
  for (const m of months(n)) {
    const file = join(CACHE, "m", `${name}-${m.key}.json`);
    const hit = !m.current ? readJson<Item[]>(file) : undefined;
    if (hit) { out.push(...hit); continue; }
    if (!m.current && fresh++ >= maxNew) continue;
    const rows = await all(path, { [b]: m.from, [e]: m.to });
    writeJson(file, rows);
    out.push(...rows);
  }
  pruneMonths(name);
  return out;
}

/** 보관 기간(src/lib/retention.ts: 올해 - 10년의 1월 1일 이후) 밖 달 캐시 파일을 지운다 (해가 바뀌면 한 해치씩) */
function pruneMonths(name: string) {
  const dir = join(CACHE, "m");
  const cut = keepFromYmd(RETAIN_YEARS).slice(0, 6);
  try {
    for (const f of readdirSync(dir)) {
      const m = f.match(/^(.+)-(\d{6})\.json$/);
      if (m && m[1] === name && m[2] < cut) rmSync(join(dir, f), { force: true });
    }
  } catch { /* 캐시 폴더가 없으면 지울 것도 없다 */ }
}

const bizOf = (k: D2bKind): BizType => (k === "시설공사" ? "공사" : k === "물품" ? "물품" : "용역");
const pick = (x: Item, ...ks: string[]) => { for (const k of ks) if (x[k]) return x[k]; return undefined; };
/** G2B 공고번호 → 나라장터 입찰공고번호 (차수 떼기) */
const g2bKey = (s?: string) => (s ? s.trim().split(/[-\s]/)[0].toUpperCase() : "");

function mapNotice(x: Item, side: "국내" | "시설", plan: boolean): D2bBid | null {
  const title = clean(pick(x, "bidNm", "cntrwkNm", "othbcNtatNm"));
  const no = clean(pick(x, "pblancNo", "pblancNoOrDscNo", "pblancNoOrCntrwkNo"));
  const closeAt = d2bIso(pick(x, "biddocPresentnClosDt", "prqudoPresentnClosDt", "prqudoPresentnClosDate", "bidPartcptRegistClosDt", "opengDt", "ntatPlanDate"));
  if (!title || !no || !closeAt) return null;
  const div = clean(x.busiDivs);
  // 시설 쪽 busiDivs 는 공사·용역(감리·설계·폐기물 등), 국내 쪽은 물품·용역
  const kind: D2bKind = plan ? "공개수의" : div === "용역" ? "용역" : side === "시설" ? "시설공사" : "물품";
  const ord = clean(x.pblancOdr);
  const dcsNo = clean(x.dcsNo);
  const workNo = clean(x.cntrwkNo);
  const id = [kind, no, ord ?? "", dcsNo ?? workNo ?? "", clean(x.iemNo) ?? ""].join("-").replace(/-+$/, "");
  const g2b = clean(pick(x, "g2bPblancNo"));
  return {
    id, kind, side, no, ord,
    g2bNo: g2b ? `${g2b}${x.g2bPblancOdr ? `-${x.g2bPblancOdr}` : ""}` : undefined,
    dcsNo, workNo,
    demandYear: clean(x.demandYear),
    title,
    agency: clean(pick(x, "ornt")) ?? "방위사업청",
    agencyCode: clean(x.orntCode),
    state: clean(pick(x, "pblancSe")),
    postedAt: d2bIso(pick(x, "pblancDate", "anmtDate", "pblancDt")),
    regCloseAt: d2bIso(x.bidPartcptRegistClosDt),
    closeAt,
    openAt: d2bIso(pick(x, "opengDt", "ntatPlanDate")),
    contract: clean(x.cntrctMth),
    bidForm: clean(pick(x, "bidStle", "bidMth")),
    award: clean(x.sucbidrDecsnMth),
    exec: clean(x.excutTy),
    base: num(pick(x, "bsicExpt", "baseAmnt")),
    budget: num(pick(x, "budgetAmount")),
    category: classify(title, "", bizOf(kind)),
  };
}

function mapResult(x: Item, side: "국내" | "시설"): D2bResult | null {
  const title = clean(pick(x, "bidNm", "cntrwkNm"));
  const no = clean(x.pblancNo);
  const openedAt = d2bIso(pick(x, "opengDt", "opengDate"));
  if (!title || !no || !openedAt) return null;
  // 결과 목록에는 업무 구분이 없다. 공고명으로 용역만 가른다
  const kind: D2bKind = /용역|대행|임차|리스|위탁/.test(title) ? "용역" : side === "시설" ? "시설공사" : "물품";
  const ord = clean(x.pblancOdr);
  return {
    id: [kind, no, ord ?? "", clean(x.dcsNo) ?? clean(x.cntrwkNo) ?? "", clean(x.iemNo) ?? ""].join("-").replace(/-+$/, ""),
    kind, no, ord, title,
    agency: clean(x.ornt) ?? "방위사업청",
    dcsNo: side === "국내" ? clean(x.dcsNo) : undefined,
    workNo: side === "시설" ? clean(x.cntrwkNo) : undefined,
    openedAt,
    contract: clean(x.cntrctMth),
    award: clean(x.sucbidrDecsnMth),
    result: clean(x.bidResult),
    ranks: [],
  };
}

function mapContract(x: Item, side: "국내" | "시설"): D2bContract | null {
  const no = clean(x.cntrctNo);
  const name = clean(x.cntrctNm);
  if (!no || !name) return null;
  return {
    no, name, side,
    agency: clean(x.ornt) ?? "방위사업청",
    date: d2bIso(x.cntrctDate)?.slice(0, 10),
    method: clean(x.cntrctMth),
    corp: clean(x.cntrctEntrpsNm),
    amount: num(x.cntrctAmnt),
    planned: num(x.cntrctPlanaAmnt),
    rate: num(pick(x, "cntrctBidnRate")),
  };
}

type Detail = Pick<D2bBid, "lowerLimit" | "estPrice" | "assess" | "licenses" | "regions" | "award" | "budget" | "agencyRg">;
/** "[1190] 전기안전관리대행사업자, [1234] …" → 이름 목록 */
const bracketList = (s?: string) => (clean(s) ?? "").split(/,(?=\s*\[)|\s*\/\s*(?=\[)/).map((t) => t.replace(/^\s*\[[^\]]*\]\s*/, "").trim()).filter((t) => t && t !== "~");
function detailOf(x: Item): Detail {
  const lo = Number(x.asessRtLwlt), hi = Number(x.asessRtUplmt);
  const lw = Number(x.scsbidLwltRt);
  return {
    lowerLimit: Number.isFinite(lw) && lw > 0 ? lw : undefined,
    estPrice: num(x.estmPrce),
    assess: Number.isFinite(lo) && Number.isFinite(hi) && (lo || hi) ? [lo, hi] : undefined,
    licenses: bracketList(pick(x, "lcnsLmttList")).slice(0, 12),
    regions: bracketList(pick(x, "areaLmttList")).slice(0, 20),
    award: clean(pick(x, "sucbidrDecsnMth", "scsbidrDcsnMth", "sucbidrDcsnMth")),
    budget: num(x.budgetAmount),
    // 담당 전화(chargerCttpc)는 지역번호로 시·도만 남긴다 (발주처 분석 지역)
    agencyRg: regionOfTel(x.chargerCttpc) ?? "",
  };
}

type RankRow = D2bResult["ranks"][number];
/** v 2: 참가업체 전원(RANK_KEEP까지)과 예정가격(복수예비가격 추첨분 평균). v 없음: 예전 상위 5위만 */
interface RankCache { v?: 2; n: number; ranks: RankRow[]; planned?: number }
/** 캐시에 남기는 참가업체 수. 시설공사는 한 공고에 수천 곳이 참가하기도 해(2026-12-18 실측 3,289곳) 30위까지만, 6위부터는 비고를 버린다 */
const RANK_KEEP = 30;
/** 화면 파일(d2b-bids-data.json)에 남기는 순위 수 */
const RANK_SHOW = 5;

/** 공고 한 건의 참가업체 전원(대표자 이름은 버린다)과 예정가격 */
async function ranksOf(r: D2bResult, raw: Item, side: "국내" | "시설"): Promise<RankCache> {
  const params = side === "국내"
    ? { dcsNo: raw.dcsNo, demandYear: raw.demandYear, iemNo: raw.iemNo, opengDate: (raw.opengDate || raw.opengDt || "").replace(/[^\d]/g, "").slice(0, 8), orntCode: raw.orntCode }
    : { orntCode: raw.orntCode, cntrwkNo: raw.cntrwkNo, ntatPlanDate: (raw.opengDate || raw.opengDt || "").replace(/[^\d]/g, "").slice(0, 8) };
  const op = side === "국내" ? "BidResultInfoService/getDmstcCmpetBidResultMnufList" : "BidResultInfoService/getFcltyCmpetBidResultMnufList";
  const res = await call(op, { ...params, pageNo: 1, numOfRows: 999 });
  const rows = res.items
    // 순위는 1순위만 bidnRank 가 차 있는 경우가 많다. 국내는 bidnRslt Y, 비고 "낙찰"·"1순위"가 1위.
    // 나머지는 정상 투찰(비고가 미만·무효·탈락 아님)을 금액 순으로, 그 뒤에 낙찰하한가 미만 등
    .map((m) => ({ rank: Number(m.bidnRank) || Number((m.bidxNote ?? "").match(/^\s*(\d+)\s*순위/)?.[1] ?? 0) || (m.bidnRslt === "Y" || /^(낙찰|1순위)$/.test((m.bidxNote ?? "").trim()) ? 1 : 0), name: clean(m.mfkrName) ?? "", bizno: clean(m.bznsRgnb)?.replace(/[^\d]/g, "") || undefined, amount: num(m.tbidAmnt) ?? num(m.tbidUtpr), rate: num(m.bidnRate), note: clean(m.bidxNote ?? m.ubidCaus) }))
    .filter((m) => m.name);
  const bad = (m: { note?: string }) => /미만|무효|탈락|부적격|실격/.test(m.note ?? "");
  const order = (m: { rank: number; note?: string }) => (m.rank > 0 ? m.rank : bad(m) ? 1e6 : 1e3);
  const ranked = [...rows]
    .sort((a, b) => order(a) - order(b) || (a.amount ?? Infinity) - (b.amount ?? Infinity))
    .map((m, i) => ({ ...m, rank: i + 1 }));
  // 복수예비가격 15개 중 추첨된(choiYsno Y) 것의 평균 = 예정가격. 국내 prdfPrce, 시설 planPrce
  let planned: number | undefined;
  try {
    const bs = await call(side === "국내" ? "BidResultInfoService/getDmstcCmpetBidResultBsicList" : "BidResultInfoService/getFcltyCmpetBidResultBsicList", { ...params, pageNo: 1, numOfRows: 50 });
    const chosen = bs.items.filter((b) => b.choiYsno === "Y").map((b) => num(b.prdfPrce ?? b.planPrce)).filter((v): v is number => !!v);
    if (chosen.length) planned = Math.round(chosen.reduce((a, b) => a + b, 0) / chosen.length);
  } catch { /* 예정가격은 없어도 순위는 남긴다 */ }
  return { v: 2, n: res.total || rows.length, ranks: ranked.slice(0, RANK_KEEP).map((m, i) => (i < RANK_SHOW ? m : { ...m, note: undefined })), planned };
}

/**
 * 진행 중 공고 + 최근 5년 개찰 결과(상위 5위) + 최근 1년 계약.
 * g2bIds: 나라장터 진행 공고의 입찰공고번호. D2B 공고의 G2B 공고번호가 여기 있으면 나라장터 쪽에서 보이므로 뺀다.
 */
/**
 * 최근 5년 개찰 결과 목록(달별 캐시)과 공고별 참가업체 상위 5위(캐시, 최근 개찰부터 budget 건 새로 묻기).
 * seconds > 0 이면 그 시간이 지나면 새로 묻기를 멈춘다. 빌드(fetchD2bBids)와 scripts/d2b-fill.ts 가 함께 쓴다.
 */
export async function d2bResults(
  budget: number,
  seconds: number,
  safe: <T>(label: string, f: () => Promise<T>, fb: T) => Promise<T> = async (_l, f) => f(),
): Promise<{ results: D2bResult[]; rankDone: number; rankFail: number; left: number; calls: number }> {
  const resD = await safe("국내 결과", () => monthly("res-d", "BidResultInfoService/getDmstcCmpetBidResultList", "opengDateBegin", "opengDateEnd", HISTORY_MONTHS), [] as Item[]);
  const resF = await safe("시설 결과", () => monthly("res-f", "BidResultInfoService/getFcltyCmpetBidResultList", "opengDateBegin", "opengDateEnd", HISTORY_MONTHS), [] as Item[]);
  const rankFile = join(CACHE, "ranks.json");
  const rankMemo = readJson<Record<string, RankCache>>(rankFile) ?? {};
  const results: D2bResult[] = [];
  const todo: [D2bResult, Item, "국내" | "시설"][] = [];
  const seen = new Set<string>();
  for (const [rows, side] of [[resD, "국내"], [resF, "시설"]] as const) {
    for (const x of rows) {
      const r = mapResult(x, side);
      if (!r || seen.has(r.id)) continue;
      seen.add(r.id);
      const hit = rankMemo[r.id];
      if (hit) { r.ranks = hit.ranks; r.bidders = hit.n; r.planned = hit.planned; }
      // 예전 상위 5위 기록은 쓰면서 전원·예정가격으로 다시 묻는다 (새 개찰보다 뒤에)
      if ((!hit || hit.v !== 2) && !/유찰|취소/.test(r.result ?? "")) todo.push([r, x, side]);
      results.push(r);
    }
  }
  todo.sort((a, b) => Number(!!rankMemo[a[0].id]) - Number(!!rankMemo[b[0].id]) || b[0].openedAt.localeCompare(a[0].openedAt));
  let rankDone = 0, rankFail = 0;
  const until = seconds > 0 ? Date.now() + seconds * 1000 : Infinity;
  const save = () => writeJson(rankFile, Object.fromEntries(Object.entries(rankMemo).filter(([k]) => seen.has(k))));
  await mapLimit(todo.slice(0, budget), 8, async ([r, x, side]) => {
    if (Date.now() > until || authFail) return;
    try {
      const got = await ranksOf(r, x, side);
      rankMemo[r.id] = got;
      r.ranks = got.ranks;
      r.bidders = got.n;
      r.planned = got.planned;
      rankDone++;
      if (rankDone % 2000 === 0) save();
    } catch { rankFail++; }
  });
  save();
  return { results, rankDone, rankFail, left: Math.max(0, todo.length - rankDone), calls };
}

/* ---------- 정정·취소 ---------- */

/** 국방전자조달 공고 → 비교 항목 */
function d2bSnap(b: D2bBid): ChangeSnapshot {
  return { title: b.title, amount: b.base ?? b.budget, closeAt: b.closeAt, openAt: b.openAt, award: b.award, contract: b.contract };
}

/**
 * 나라장터·누리장터와 같은 방식: 같은 공고(구분·공고번호·판단/공사번호)의 차수를 모아, 최근 CHANGE_DAYS 안에 올라온
 * 정정공고·연기공고·취소공고를 바로 앞 차수와 비교한다. 앞 차수는 진행 중 목록과 지난 공고 목록(개찰일 기준 달별 캐시)에서 찾는다.
 * live 는 지금 진행 중인 공고 (상세 화면 주소를 붙인다)
 */
export function d2bChanges(rows: D2bBid[], live: D2bBid[], now = Date.now()): NoticeChange[] {
  const keyOf = (b: D2bBid) => `${b.kind}|${b.no}|${b.dcsNo ?? b.workNo ?? ""}`;
  const byKey = new Map<string, Map<number, D2bBid>>();
  for (const b of rows) {
    const m = byKey.get(keyOf(b)) ?? byKey.set(keyOf(b), new Map()).get(keyOf(b))!;
    const ord = Number(b.ord ?? 0) || 0;
    if (!m.has(ord)) m.set(ord, b);
  }
  const liveBy = new Map(live.map((b) => [keyOf(b), b]));
  const since = now - CHANGE_DAYS * 864e5;
  const out: NoticeChange[] = [];
  for (const [key, orders] of byKey) {
    const ords = [...orders.keys()].sort((a, b) => a - b);
    for (let i = 0; i < ords.length; i++) {
      const b = orders.get(ords[i])!;
      const st = b.state ?? "";
      const kind = /취소/.test(st) ? "취소" : /정정|연기|변경/.test(st) ? "정정" : null;
      if (!kind) continue;
      const at = b.postedAt;
      if (!at || new Date(at).getTime() < since) continue;
      const prev = i > 0 ? orders.get(ords[i - 1]) : undefined;
      const cur = liveBy.get(key);
      out.push({
        source: "국방전자조달", no: b.no, ord: b.ord ?? String(ords[i]), prevOrd: prev ? prev.ord ?? String(ords[i - 1]) : undefined, kind, at, title: b.title,
        agency: b.agency, demandAgency: b.agency,
        bizType: bizOf(b.kind),
        category: b.category as NoticeChange["category"],
        closeAt: b.closeAt,
        baseAmount: b.base ?? b.budget ?? prev?.base ?? prev?.budget,
        fields: kind === "정정" && prev ? diffSnapshots(d2bSnap(prev), d2bSnap(b)) : [],
        href: kind === "정정" && cur ? `/d2b-bids/view?id=${encodeURIComponent(d2bPredId(cur))}` : undefined,
        detailUrl: D2B_HOME,
      });
    }
  }
  // 같은 공고의 여러 품목·판단번호 행이 같은 정정을 여러 번 내지 않게 공고번호·차수로 한 번만
  const seen = new Set<string>();
  return out.sort((a, b) => b.at.localeCompare(a.at)).filter((c) => { const k = `${c.no}|${c.ord}|${c.kind}`; return !seen.has(k) && !!seen.add(k); });
}

/** 경쟁입찰 공고 상세 한 건 (목록 원본 x 의 키로) */
const detailCall = (x: Item, side: "국내" | "시설") => side === "국내"
  ? call("BidPblancInfoService/getDmstcCmpetBidPblancDetail", { demandYear: x.demandYear, orntCode: x.orntCode, dcsNo: x.dcsNo, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr })
  : call("BidPblancInfoService/getFcltyCmpetBidPblancDetail", { pblancYear: x.pblancYear || (x.pblancDate || "").slice(0, 4), pblancSeCode: x.pblancSeCode, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr, cntrwkNo: x.cntrwkNo, orntCode: x.orntCode });

export async function fetchD2bBids(g2bIds: Set<string>): Promise<{ file: D2bBidsFile; log: string; all: { results: D2bResult[]; contracts: D2bContract[]; agencyRegions: Record<string, string> }; changes: NoticeChange[] }> {
  calls = 0;
  const now = Date.now();
  const today = kstYmd(now);
  const ahead = kstYmd(now + AHEAD_DAYS * 864e5);
  const warn: string[] = [];
  const safe = async <T,>(label: string, f: () => Promise<T>, empty: T): Promise<T> => {
    try { return await f(); } catch (e) { warn.push(`${label}: ${e instanceof Error ? e.message : e}`); return empty; }
  };

  // 1. 진행 중 공고 (개찰일 오늘 ~ 넉 달)
  const dom = await safe("국내 공고", () => all("BidPblancInfoService/getDmstcCmpetBidPblancList", { opengDateBegin: today, opengDateEnd: ahead }), [] as Item[]);
  if (authFail) throw new Error(authFail);
  const fac = await safe("시설 공고", () => all("BidPblancInfoService/getFcltyCmpetBidPblancList", { opengDateBegin: today, opengDateEnd: ahead }), [] as Item[]);
  const plansD = await safe("국내 공개수의", () => all("BidPblancInfoService/getDmstcOthbcVltrnNtatPlanList", { prqudoPresentnClosDateBegin: today, prqudoPresentnClosDateEnd: ahead }), [] as Item[]);
  const plansF = await safe("시설 공개수의", () => all("BidPblancInfoService/getFcltyOthbcVltrnNtatPlanList", { prqudoPresentnClosDateBegin: today, prqudoPresentnClosDateEnd: ahead }), [] as Item[]);
  const raw: [Item, "국내" | "시설", boolean][] = [...dom.map((x) => [x, "국내", false] as const), ...fac.map((x) => [x, "시설", false] as const), ...plansD.map((x) => [x, "국내", true] as const), ...plansF.map((x) => [x, "시설", true] as const)].map((t) => [...t]) as [Item, "국내" | "시설", boolean][];
  const byId = new Map<string, D2bBid>();
  let dupG2b = 0, cancelled = 0;
  /** 정정·취소 비교용: 취소·나라장터 겹침도 포함한 모든 차수 */
  const allRows: D2bBid[] = [];
  for (const [x, side, plan] of raw) {
    const b = mapNotice(x, side, plan);
    if (!b) continue;
    if (!(b.g2bNo && g2bIds.has(g2bKey(b.g2bNo)))) allRows.push(b);
    if (/취소/.test(b.state ?? "")) { cancelled++; continue; }
    if (b.g2bNo && g2bIds.has(g2bKey(b.g2bNo))) { dupG2b++; continue; }
    // 같은 공고의 여러 차수는 가장 큰 차수만
    const key = `${b.kind}-${b.no}-${b.dcsNo ?? b.workNo ?? ""}`;
    const prev = byId.get(key);
    if (!prev || Number(b.ord ?? 0) >= Number(prev.ord ?? 0)) byId.set(key, b);
  }
  const items = [...byId.values()].filter((b) => new Date(b.closeAt).getTime() > now).sort((a, b) => a.closeAt.localeCompare(b.closeAt));

  // 국내 공고 품목명세서 (앞 5줄). 공고별로 바뀌지 않으므로 캐시
  const itemCache = join(CACHE, "items.json");
  const itemMemo = readJson<Record<string, D2bBid["items"]>>(itemCache) ?? {};
  let itemCalls = 0;
  await mapLimit(items.filter((b) => b.side === "국내" && b.dcsNo && b.demandYear && b.agencyCode), 3, async (b) => {
    const k = `${b.demandYear}-${b.agencyCode}-${b.dcsNo}`;
    if (!(k in itemMemo)) {
      if (itemCalls >= ITEM_BUDGET) return;
      itemCalls++;
      try {
        const r = await call("BidPblancInfoService/getDmstcCmpetBidPblancItem", { demandYear: b.demandYear, orntCode: b.agencyCode, dcsNo: b.dcsNo, pageNo: 1, numOfRows: 20 });
        itemMemo[k] = r.items.slice(0, 5).map((x) => ({ name: clean(x.itemName) ?? "", qty: clean(x.dlvrQnty), unit: clean(x.unit) })).filter((x) => x.name && !/미입력/.test(x.name));
      } catch { /* 품목은 없어도 된다 */ }
    }
    if (itemMemo[k]?.length) b.items = itemMemo[k];
  });
  const liveKeys = new Set(items.map((b) => `${b.demandYear}-${b.agencyCode}-${b.dcsNo}`));
  // 경쟁입찰 공고 상세: 낙찰하한율·추정가격·사정률·면허·지역 (입찰점수 예측용). 같은 공고·차수는 바뀌지 않아 캐시
  const detFile = join(CACHE, "detail.json");
  const detMemo = readJson<Record<string, Detail>>(detFile) ?? {};
  const rawById = new Map<string, Item>();
  for (const [x, side, plan] of raw) { if (plan) continue; const b = mapNotice(x, side, false); if (b) rawById.set(b.id, x); }
  let detCalls = 0;
  await mapLimit(items.filter((b) => b.kind !== "공개수의"), 6, async (b) => {
    // 지역(agencyRg)이 생기기 전에 캐시한 상세는 한 번 다시 받는다 (상세 호출 한도 안에서)
    if (!(b.id in detMemo) || (detMemo[b.id].agencyRg === undefined && Object.keys(detMemo[b.id]).length)) {
      const x = rawById.get(b.id);
      if (!x || detCalls >= DETAIL_BUDGET) return;
      detCalls++;
      try {
        const r = await detailCall(x, b.side);
        detMemo[b.id] = r.items[0] ? detailOf(r.items[0]) : {};
      } catch { return; }
    }
    Object.assign(b, detMemo[b.id]);
  });
  const liveIds = new Set(items.map((b) => b.id));
  writeJson(detFile, Object.fromEntries(Object.entries(detMemo).filter(([k]) => liveIds.has(k))));
  writeJson(itemCache, Object.fromEntries(Object.entries(itemMemo).filter(([k]) => liveKeys.has(k))));

  // 2. 개찰 결과 (최근 5년, 달별 캐시) + 공고별 참가업체 전원·예정가격 (한 번 받으면 바뀌지 않아 캐시)
  const { results, rankDone, rankFail, left } = await d2bResults(RANK_BUDGET, 0, safe);
  results.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  // 지난 공고 목록(개찰일 기준 5년, 달별 캐시)의 기초예비가격을 같은 공고 결과에 붙인다 (사정율 = 예정가격 ÷ 기초예비가격)
  const pastD = await safe("국내 지난 공고", () => monthly("n-d", "BidPblancInfoService/getDmstcCmpetBidPblancList", "opengDateBegin", "opengDateEnd", HISTORY_MONTHS, ASSESS_NEW_MONTHS), [] as Item[]);
  const pastF = await safe("시설 지난 공고", () => monthly("n-f", "BidPblancInfoService/getFcltyCmpetBidPblancList", "opengDateBegin", "opengDateEnd", HISTORY_MONTHS, ASSESS_NEW_MONTHS), [] as Item[]);
  // 발주기관 지역 (발주처 분석): 진행 공고 상세의 담당 전화 지역번호(3표)·한 시·도 지역제한(1표).
  // 그래도 모르는 기관(개찰 결과에만 있는 기관 포함)은 지난 공고 상세를 최근 것부터 최대 3건 받아 본다. 공고별 결과는 캐시하고, 기관 위치는 잘 안 바뀌어 지난 빌드 값을 이어 쓴다
  const rgFile = join(CACHE, "agency-region.json");
  const agencyRegions = readJson<Record<string, string>>(rgFile) ?? {};
  const votes = new RegionVotes();
  for (const b of items) { votes.add(b.agency, b.agencyRg || undefined, 3); votes.add(b.agency, regionOfLimits(b.regions), 1); }
  Object.assign(agencyRegions, votes.toRecord());
  const pastFile = join(CACHE, "past-region.json");
  const pastMemo = readJson<Record<string, string>>(pastFile) ?? {};
  const want = new Set([...results.map((r) => r.agency), ...items.map((b) => b.agency)].filter((a) => a && !agencyRegions[a] && !namedRegion(a)));
  const byAg = new Map<string, [Item, "국내" | "시설"][]>();
  for (const [list, side] of [[pastD, "국내"], [pastF, "시설"]] as const) for (const x of list) {
    const a = clean(x.ornt);
    if (a && want.has(a)) (byAg.get(a) ?? byAg.set(a, []).get(a)!).push([x, side]);
  }
  let pastCalls = 0, pastFound = 0;
  await mapLimit([...byAg], 6, async ([a, xs]) => {
    xs.sort((p, q) => (q[0].opengDt ?? q[0].opengDate ?? "").localeCompare(p[0].opengDt ?? p[0].opengDate ?? ""));
    for (const [x, side] of xs.slice(0, 3)) {
      const k = side === "국내" ? `국내|${x.demandYear}|${x.orntCode}|${x.dcsNo}|${x.pblancNo}|${x.pblancOdr}` : `시설|${x.pblancNo}|${x.pblancOdr}|${x.cntrwkNo}`;
      if (!(k in pastMemo)) {
        if (pastCalls >= PAST_REGION_BUDGET) return;
        pastCalls++;
        try {
          const r = await detailCall(x, side);
          const d = r.items[0] ? detailOf(r.items[0]) : undefined;
          pastMemo[k] = d?.agencyRg || regionOfLimits(d?.regions) || "";
        } catch { return; }
      }
      if (pastMemo[k]) { agencyRegions[a] = pastMemo[k]; pastFound++; return; }
    }
  });
  writeJson(rgFile, agencyRegions);
  writeJson(pastFile, pastMemo);
  const allAg = new Set(results.map((r) => r.agency));
  const rgLog = `발주기관 지역 ${[...allAg].filter((a) => namedRegion(a) || agencyRegions[a]).length}/${allAg.size}곳(지난 공고 상세 ${pastCalls}회·새로 찾은 ${pastFound}곳)`;
  const baseOf = new Map<string, number>();
  for (const x of [...pastD, ...dom]) { const v = num(x.bsicExpt); if (v && x.pblancNo && x.dcsNo) baseOf.set(`국내|${x.pblancNo}|${x.pblancOdr ?? ""}|${x.dcsNo}`, v); }
  for (const x of [...pastF, ...fac]) { const v = num(x.baseAmnt); if (v && x.pblancNo && x.cntrwkNo) baseOf.set(`시설|${x.pblancNo}|${x.pblancOdr ?? ""}|${x.cntrwkNo}`, v); }
  for (const r of results) r.base = baseOf.get(r.dcsNo ? `국내|${r.no}|${r.ord ?? ""}|${r.dcsNo}` : `시설|${r.no}|${r.ord ?? ""}|${r.workNo}`);
  // 화면이 내려받는 파일이라 발주기관별 최근 PER_AGENCY 건만 남긴다
  const capBy = <T,>(rows: T[], key: (r: T) => string, n: number) => { const c = new Map<string, number>(); return rows.filter((r) => { const k = key(r); const v = (c.get(k) ?? 0) + 1; c.set(k, v); return v <= n; }); };
  const resultsAll = results.length;
  const resultsOut = capBy(results, (r) => `${r.agency}|${r.kind}`, PER_AGENCY).map((r) => (r.ranks.length > RANK_SHOW ? { ...r, ranks: r.ranks.slice(0, RANK_SHOW) } : r));

  // 3. 계약 (사정율 표본용으로 4년, 화면 계약 목록은 최근 1년. 달별 캐시)
  const conD = await safe("국내 계약", () => monthly("con-d", "CntrctInfoService/getDmstcCntrctInfoList", "cntrctDateBegin", "cntrctDateEnd", ASSESS_MONTHS, ASSESS_NEW_MONTHS), [] as Item[]);
  const conF = await safe("시설 계약", () => monthly("con-f", "CntrctInfoService/getFcltyCntrctInfoList", "cntrctDateBegin", "cntrctDateEnd", ASSESS_MONTHS, ASSESS_NEW_MONTHS), [] as Item[]);
  const conFrom = months(CONTRACT_MONTHS).at(-1)!.from;
  const conSeen = new Set<string>();
  const contracts = [...conD.map((x) => mapContract(x, "국내")), ...conF.map((x) => mapContract(x, "시설"))]
    .filter((c): c is D2bContract => !!c && (c.date ?? "").replace(/-/g, "") >= conFrom && !conSeen.has(c.no) && !!conSeen.add(c.no))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
  const contractsAll = contracts.length;
  const contractsOut = capBy(contracts, (c) => c.agency, PER_AGENCY);

  // 4. 사정율 표본: 개찰 결과의 예정가격(복수예비가격 추첨분 평균) ÷ 기초예비가격, 없으면 지난 공고 기초예비가격과 그 공고로 맺은 계약의 예정가격
  const asFrom = months(ASSESS_MONTHS).at(-1)!.from;
  const sa = d2bAssess(pastD, pastF, conD, conF, new Set(items.map((b) => d2bAgencyKey(b.agency))), results.filter((r) => r.openedAt.replace(/-/g, "").slice(0, 8) >= asFrom));

  const from = months(HISTORY_MONTHS).at(-1)!.from;
  const file: D2bBidsFile = { builtAt: new Date().toISOString(), items, results: resultsOut, contracts: contractsOut, from: `${from.slice(0, 4)}-${from.slice(4, 6)}-${from.slice(6, 8)}`, dupG2b, assess: sa.assess, assessAll: sa.all };
  // 정정·취소: 진행 중 목록 + 지난 공고 목록(앞 차수 찾기용)
  let changes: NoticeChange[] = [];
  try {
    const past = [...pastD.map((x) => mapNotice(x, "국내", false)), ...pastF.map((x) => mapNotice(x, "시설", false))].filter((b): b is D2bBid => !!b && !(b.g2bNo && g2bIds.has(g2bKey(b.g2bNo))));
    changes = d2bChanges([...allRows, ...past], items, now);
  } catch (e) { warn.push(`정정·취소: ${e instanceof Error ? e.message : e}`); }
  const states = new Map<string, number>();
  for (const b of allRows) states.set(b.state ?? "(없음)", (states.get(b.state ?? "(없음)") ?? 0) + 1);
  const by = (k: D2bKind) => items.filter((b) => b.kind === k).length;
  const log = `국방전자조달: 진행 중 ${items.length.toLocaleString()}건 (물품 ${by("물품")}, 용역 ${by("용역")}, 시설공사 ${by("시설공사")}, 공개수의 ${by("공개수의")}; 나라장터와 겹쳐 뺀 ${dupG2b}건, 취소 ${cancelled}건), `
    + `개찰 결과 ${resultsAll.toLocaleString()}건(파일 ${resultsOut.length.toLocaleString()}) (순위 붙은 ${results.filter((r) => r.ranks.length).length.toLocaleString()}건, 이번에 받은 ${rankDone}건·실패 ${rankFail}건, 남은 ${left.toLocaleString()}건), 계약 ${contractsAll.toLocaleString()}건(파일 ${contractsOut.length.toLocaleString()}), ${sa.log}, 품목 호출 ${itemCalls}회, 상세 호출 ${detCalls}회(하한율 있는 공고 ${items.filter((b) => b.lowerLimit).length}), 전체 호출 ${calls}회, ${rgLog}, 정정 ${changes.filter((c) => c.kind === "정정").length}건(앞 차수 비교 ${changes.filter((c) => c.prevOrd).length}건·바뀐 항목 ${changes.filter((c) => c.fields.length).length}건)·취소 ${changes.filter((c) => c.kind === "취소").length}건 [공고 구분 ${[...states].map(([k, n]) => `${k} ${n}`).join(", ")}]`
    + (warn.length ? `\n  국방전자조달 경고: ${warn.join(" / ")}` : "");
  return { file, log, all: { results, contracts, agencyRegions }, changes };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const quant = (s: number[], p: number) => { const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };

/**
 * 사정율 표본 = 계약 예정가격(cntrctPlanaAmnt) ÷ 공고 기초예비가격(국내 bsicExpt, 시설 baseAmnt) × 100.
 * 국내는 판단번호(dcsNo)+기관, 시설은 공사번호(cntrwkNo)로 계약과 공고를 잇는다. 같은 번호 공고가 여럿이면(재공고·정정)
 * 계약일 전에 개찰한 가장 늦은 공고. 수의계약·취소 공고·복수예비가격 미적용 공고는 뺀다. 90~110%를 벗어나면(단가·오기) 버린다.
 * keep: 진행 중 공고의 발주기관 (파일 크기 때문에 이 기관만 남긴다)
 */
export function d2bAssess(pastD: Item[], pastF: Item[], conD: Item[], conF: Item[], keep: Set<string>, results: D2bResult[] = []): {
  assess: Record<string, D2bAssessRow[]>; all: NonNullable<D2bBidsFile["assessAll"]>; log: string;
} {
  type N = { base: number; open: string; agency: string };
  const index = (rows: Item[], key: (x: Item) => string | undefined, baseKey: string) => {
    const m = new Map<string, N[]>();
    for (const x of rows) {
      const k = key(x);
      const base = num(x[baseKey]);
      const open = d2bIso(pick(x, "opengDt", "opengDate"))?.slice(0, 10);
      if (!k || !base || !open || /취소/.test(x.pblancSe ?? "") || (x.bsisPrdprcApplcAt && x.bsisPrdprcApplcAt !== "적용")) continue;
      const a = m.get(k) ?? [];
      a.push({ base, open, agency: d2bAgencyKey(clean(x.ornt) ?? "") });
      m.set(k, a);
    }
    return m;
  };
  const dKey = (x: Item) => (clean(x.dcsNo) && clean(x.ornt) ? `${clean(x.dcsNo)}|${d2bAgencyKey(clean(x.ornt)!)}` : undefined);
  const fKey = (x: Item) => clean(x.cntrwkNo);
  const nd = index(pastD, dKey, "bsicExpt"), nf = index(pastF, fKey, "baseAmnt");
  const by: Record<string, D2bAssessRow[]> = {};
  const pool: Record<"국내" | "시설", number[]> = { 국내: [], 시설: [] };
  const seen = new Set<string>();
  let matched = 0, out = 0, direct = 0;
  // 개찰 결과에 기초예비가격·예정가격이 다 있으면 그대로 (계약과 잇는 것보다 정확)
  for (const r of results) {
    // 결과 원문은 '낙찰'·'순위확정' 등. 유찰·취소만 뺀다
    if (!r.base || !r.planned || /유찰|취소/.test(r.result ?? "") || /협상/.test(`${r.contract ?? ""}${r.award ?? ""}`)) continue;
    const side = r.dcsNo ? "국내" : "시설";
    const k = r.dcsNo ? `${r.dcsNo}|${d2bAgencyKey(r.agency)}` : r.workNo;
    if (!k || seen.has(`${side}|${k}`)) continue;
    seen.add(`${side}|${k}`);
    const ratio = (r.planned / r.base) * 100;
    if (!(ratio > 90 && ratio < 110)) { out++; continue; }
    direct++;
    pool[side].push(ratio);
    const ag = d2bAgencyKey(r.agency);
    if (keep.has(ag)) (by[ag] ??= []).push([r.openedAt.slice(0, 10), r3(ratio), side === "국내" ? 0 : 1]);
  }
  for (const [rows, side, idx, key] of [[conD, "국내", nd, dKey], [conF, "시설", nf, fKey]] as const) {
    for (const x of rows) {
      const planned = num(x.cntrctPlanaAmnt);
      const date = d2bIso(x.cntrctDate)?.slice(0, 10);
      const k = key(x);
      if (!planned || !date || !k || !/경쟁/.test(x.cntrctMth ?? "") || seen.has(`${side}|${k}`)) continue;
      const n = (idx.get(k) ?? []).filter((c) => c.open <= date).sort((a, b) => b.open.localeCompare(a.open))[0];
      if (!n) continue;
      seen.add(`${side}|${k}`);
      matched++;
      const ratio = (planned / n.base) * 100;
      if (!(ratio > 90 && ratio < 110)) { out++; continue; }
      pool[side].push(ratio);
      const ag = n.agency || d2bAgencyKey(clean(x.ornt) ?? "");
      if (!keep.has(ag)) continue;
      (by[ag] ??= []).push([n.open, r3(ratio), side === "국내" ? 0 : 1]);
    }
  }
  const assess: Record<string, D2bAssessRow[]> = {};
  let kept = 0;
  for (const [k, v] of Object.entries(by)) { assess[k] = v.sort((a, b) => b[0].localeCompare(a[0])).slice(0, ASSESS_KEEP); kept += assess[k].length; }
  const all: NonNullable<D2bBidsFile["assessAll"]> = {};
  for (const side of ["국내", "시설"] as const) {
    const s = pool[side].sort((a, b) => a - b);
    if (s.length >= 5) all[side] = { q: [r3(quant(s, 0.25)), r3(quant(s, 0.5)), r3(quant(s, 0.75))], n: s.length };
  }
  return { assess, all, log: `사정율 표본 ${(pool.국내.length + pool.시설.length).toLocaleString()}건(개찰 결과 예정가격 ${direct.toLocaleString()}, 지난 공고 ${(pastD.length + pastF.length).toLocaleString()}·계약과 이은 ${matched.toLocaleString()}, 범위 밖 ${out}, 파일 ${Object.keys(assess).length}개 기관 ${kept.toLocaleString()}건)` };
}
