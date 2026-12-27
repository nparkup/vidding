import "server-only";
import { aptNoticeMonths, isSideDeal, type AptBid, type AptCategory, type AptPrior } from "../apt";
import { aptTitleSim, type AptPriceRecord } from "../aptPrice";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mapLimit } from "../nara/client";
import { BUILD_WAITS_MS, gatewayTransient, jitter, sleep } from "../net/retry";

/** 빌드 사이에 남기는 캐시 (.github/workflows/pages.yml 이 복원·저장). 지난 연도 낙찰과 단지별 수의계약을 다시 묻지 않으려고 둔다 */
const CACHE = ".cache/apt";
function readCache<T>(name: string, maxAgeMs: number): T | undefined {
  const file = join(CACHE, name);
  try {
    if (!existsSync(file) || Date.now() - statSync(file).mtimeMs > maxAgeMs) return undefined;
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch { return undefined; }
}
function writeCache(name: string, v: unknown) {
  try { mkdirSync(join(CACHE, name, ".."), { recursive: true }); writeFileSync(join(CACHE, name), JSON.stringify(v)); } catch { /* 캐시는 없어도 된다 */ }
}
const DAY = 86_400_000;

/**
 * 공동주택(아파트) 입찰 수집. 공공데이터포털 국토교통부 서비스 2개 (키는 나라장터와 같은 DATA_GO_KR_SERVICE_KEY):
 * - 공동주택 입찰공고 정보제공 서비스 (ApHusBidPblAncInfoOfferServiceV3): 공고일 범위(startDate·endDate, YYYYMMDD)로 전국 공고
 * - 공동주택 입찰결과공지 정보제공 서비스 (ApHusBidResultNoticeInfoOfferServiceV3): 입찰 상태(bidState=5 낙찰)·연도(searchYear)로 낙찰 건
 * - 공동주택 수의계약 공지 정보제공 서비스 (ApHusPrvCntrNoticeInfoOfferServiceV3): 단지코드(kaptCode)로 그 단지의 수의계약 (계약업체명만 쓰고 대표자·주소·전화는 버린다)
 * 요청 변수와 응답 필드는 2026-11-20 실제 호출로 확인했다 (결과 서비스는 공고일 범위 변수를 무시하고 상태·연도 조회만 거른다).
 * 결과 서비스의 응찰업체 조회(getBidEntrpsInfoSearchV3)는 담당자 이름·전화가 들어 있어 쓰지 않는다.
 */
const BASE = "https://apis.data.go.kr/1613000";
const NOTICE = "/ApHusBidPblAncInfoOfferServiceV3";
const RESULT = "/ApHusBidResultNoticeInfoOfferServiceV3";
const PRIVATE = "/ApHusPrvCntrNoticeInfoOfferServiceV3";
/** 공동주택 기본 정보제공 서비스 (세대수·법정동코드·주소). 공공데이터포털 15058453 */
const BASIS = "/AptBasisInfoServiceV5";
/** 공고 수집 기간 (공고일 기준). 입찰 기간이 보통 1~3주라 이 안에 진행 중 공고가 모두 들어온다 */
export const APT_NOTICE_DAYS = 45;
const ROWS = 999;

type Item = Record<string, unknown>;

async function call(path: string, op: string, params: Record<string, string>, opt: { tries?: number; timeoutMs?: number } = {}): Promise<{ items: Item[]; total: number }> {
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) throw new Error("DATA_GO_KR_SERVICE_KEY 가 설정되지 않았습니다.");
  const qs = new URLSearchParams({ serviceKey: key, _type: "json", pageNo: "1", numOfRows: String(ROWS), ...params });
  let last: unknown;
  // 따로 정하지 않으면 연결 실패·게이트웨이 일시 오류에 BUILD_WAITS_MS 만큼(모두 약 1분 반) 쉬며 다시 부른다.
  // 한 단지씩 많이 묻는 조회(단지 기본정보 등)는 tries 를 작게 넘겨 한 건에 오래 매달리지 않는다
  const tries = opt.tries ?? BUILD_WAITS_MS.length + 1;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt) await sleep(jitter(opt.tries ? 2000 * attempt : BUILD_WAITS_MS[attempt - 1]));
    try {
      const res = await fetch(`${BASE}${path}/${op}?${qs}`, { cache: "no-store", signal: AbortSignal.timeout(opt.timeoutMs ?? 60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      let json: { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: unknown; totalCount?: unknown } }; OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnAuthMsg?: string; errMsg?: string; returnReasonCode?: string } } };
      try { json = JSON.parse(text); } catch { throw new Error(`응답 파싱 실패: ${text.slice(0, 120)}`); }
      const auth = json.OpenAPI_ServiceResponse?.cmmMsgHeader;
      // 게이트웨이의 HTTP_ERROR·시간 초과는 잠깐 뒤 다시 하면 된다. 키 오류 등은 바로 멈춘다
      if (auth) throw Object.assign(new Error(`게이트웨이 오류: ${auth.returnAuthMsg ?? auth.errMsg}`), { fatal: !gatewayTransient(auth.returnReasonCode, `${auth.errMsg} ${auth.returnAuthMsg}`) });
      const code = json.response?.header?.resultCode;
      // 03 = 자료 없음 (scripts/awards/apt.ts 와 같게 빈 결과)
      if (code === "03") return { items: [], total: 0 };
      if (code && code !== "00") throw Object.assign(new Error(`API 오류(${code}): ${json.response?.header?.resultMsg}`), { fatal: true });
      // 단지 기본정보처럼 한 건만 돌려주는 조회는 items 없이 body.item 에 바로 담는다
      const body = json.response?.body as { items?: unknown; item?: Item } | undefined;
      const raw = (body?.items ?? (body?.item ? { item: body.item } : undefined)) as { item?: Item | Item[] } | Item[] | undefined;
      const items = Array.isArray(raw) ? raw : raw?.item ? (Array.isArray(raw.item) ? raw.item : [raw.item]) : [];
      return { items, total: Number(json.response?.body?.totalCount) || items.length };
    } catch (e) {
      last = e;
      if ((e as { fatal?: boolean }).fatal) break;
    }
  }
  throw new Error(`공동주택 ${op}: ${(last as Error)?.message}`);
}

/** 한 조회의 모든 페이지 */
async function all(path: string, op: string, params: Record<string, string>, maxPages = 80, st?: { failed: number }): Promise<Item[]> {
  // 첫 쪽이 게이트웨이 오류로 실패하면 30초 쉬고 한 번 더, 그래도 안 되면 이 조회만 빈 결과로 넘긴다
  const first = await call(path, op, params)
    .catch(async () => { await new Promise((r) => setTimeout(r, 30_000)); return call(path, op, params); })
    .catch((e: Error) => { if (st) st.failed++; console.warn(`공동주택 ${op} ${JSON.stringify(params)}: 첫 쪽 실패, 건너뜀 (${e.message})`); return { items: [] as Item[], total: 0 }; });
  const items = [...first.items];
  const pages = Math.min(maxPages, Math.ceil(first.total / ROWS));
  // 999건 한 쪽이 몇 초씩 걸려 네 쪽씩 함께 받는다
  const rest = Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2);
  // 한 쪽이 끝내 실패해도 나머지는 쓴다 (낙찰 비교 자료가 조금 빠질 뿐)
  let failed = 0;
  const got = await mapLimit(rest, 4, async (p) => (await call(path, op, { ...params, pageNo: String(p) }).catch(() => { failed++; return { items: [] as Item[] }; })).items);
  if (st) st.failed += failed;
  if (failed) console.warn(`공동주택 ${op} ${JSON.stringify(params)}: ${pages}쪽 중 ${failed}쪽 받지 못함`);
  return items.concat(...got);
}

/* ---------- 변환 ---------- */

const s = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
/** "2026-12-01 17:00:00" (KST) → ISO */
function kstIso(v: unknown): string | undefined {
  const t = s(v);
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return undefined;
  const d = new Date(`${t.slice(0, 10)}T${(t.slice(11, 19) || "00:00:00").padEnd(8, ":00")}+09:00`);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}
const day = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(s(v)) ? s(v).slice(0, 10) : undefined);

/** 법정동 시·도 코드 → K-apt 지역 표기 (2026 전남·광주 통합은 12) */
const AREA: Record<string, string> = {
  "11": "서울", "26": "부산", "27": "대구", "28": "인천", "29": "전남광주", "30": "대전", "31": "울산", "36": "세종", "41": "경기",
  "42": "강원", "51": "강원", "43": "충북", "44": "충남", "45": "전북", "52": "전북", "46": "전남광주", "12": "전남광주", "47": "경북", "48": "경남", "50": "제주",
};
/** 공고명 앞 "[경기]" 같은 지역 표기 */
const PREFIX = /^\s*\[([^\]]{2,6})\]\s*/;

const STATE: Record<string, string> = { "1": "신규공고", "2": "수정공고", "3": "재공고" };
const KIND: Record<string, string> = { "01": "일반경쟁", "02": "제한경쟁", "03": "지명경쟁" };
const SUC: Record<string, string> = { "01": "최저(고)낙찰", "02": "적격심사", "03": "최저낙찰", "04": "최고낙찰", "05": "적격심사(최저)", "06": "적격심사(최고)" };
const SYSTEM: Record<string, string> = { "01": "K-APT", "02": "조달청", "03": "아파트비드포유", "04": "KG2B전자입찰", "05": "나이스아파트", "06": "이 아파트", "07": "주택관리공단", "08": "오픈매뉴얼", "09": "한국환경공단", "10": "아파트장터A2P" };
const CLS1: Record<string, string> = { "01": "주택관리업자", "02": "사업자" };
const CLS2: Record<string, string> = { "01": "위탁관리", "02": "공사", "03": "용역", "04": "물품", "05": "기타" };
const CLS3_SERVICE: Record<string, string> = { "04": "경비", "05": "청소", "06": "승강기유지", "07": "지능형홈네트워크", "08": "전기안전관리", "09": "정화조 청소·관리", "10": "저수조 청소", "11": "건축물 안전진단", "12": "기타 용역", "13": "소독", "14": "주민운동시설 위탁", "15": "회계감사" };

/** K-apt 입찰분류 → 화면 분야 */
export function aptCategory(c1: string, c2: string, c3: string): AptCategory {
  if (c1 === "01") return "주택관리(위탁)";
  if (c2 === "02") return "공사";
  if (c2 === "03") {
    switch (c3) {
      case "04": return "경비";
      case "05": return "청소";
      case "13": return "소독";
      case "06": return "승강기유지";
      case "08": return "전기안전관리";
      case "09": case "10": return "정화조·저수조";
      default: return "기타 용역";
    }
  }
  return "물품·기타";
}

function classLabel(c1: string, c2: string, c3: string): string {
  const parts = [CLS1[c1], c1 === "01" ? undefined : CLS2[c2], c2 === "03" ? CLS3_SERVICE[c3] : undefined].filter(Boolean);
  return parts.join(" · ");
}

/** 빈 값·"첨부 참조" 같은 안내 문구는 버린다 */
const meaningful = (v: unknown) => {
  const t = s(v).replace(/\s+/g, " ");
  return t && t.length > 1 && !/^(없음|-|null)$/i.test(t) ? t : undefined;
};

/** 공고 내용 최대 글자 수. 줄 끝에서 자른다 */
const CONTENT_MAX = 2500;
const CONTACT = /(\d{2,4}\s*[-.)]\s*\d{3,4}\s*[-.]\s*\d{4})|([\w.+-]+@[\w-]+\.[\w.-]+)/;
const CONTACT_ALL = new RegExp(CONTACT.source, "g");

/**
 * K-apt 공고 내용(bidContent)은 줄바꿈(\r\n)이 들어 있는 원문 그대로다. 줄은 살리고 읽기 편하게 다듬는다.
 * 줄 앞뒤·줄 안 겹친 공백 정리, 빈 줄은 한 줄까지만, 줄바꿈이 전혀 없는 공고는 항목 번호 앞에서 줄을 나눈다.
 * 전화번호·메일이 든 줄(관리사무소 문의처 등)은 뺀다 (공고 상세에 담당자 연락처를 보이지 않는다).
 * 사용자 요청 2026-12-20: 공동주택 공고 내용 줄바꿈
 */
export function noticeText(v: unknown): string | undefined {
  let t = s(v).replace(/\r\n?/g, "\n").replace(/[\t\u00a0\u3000]/g, " ");
  if (!t) return undefined;
  if (!t.includes("\n") && t.length > 120) {
    t = t
      .replace(/\s+(?=\d{1,2}\.\s*[가-힣])/g, "\n\n")
      .replace(/\s+(?=[가-하]\.\s)/g, "\n")
      .replace(/\s+(?=\d{1,2}\)\s)/g, "\n")
      .replace(/\s+(?=[①-⑳※▶])/g, "\n");
  }
  const out: string[] = [];
  for (const raw of t.split("\n")) {
    let l = raw.replace(/ {2,}/g, " ").trim();
    if (CONTACT.test(l)) {
      l = l.replace(CONTACT_ALL, "").replace(/\(\s*\)/g, "").replace(/ {2,}/g, " ").trim();
      // 연락처를 빼고 '문의 : 관리사무소' 같은 말만 남으면 줄째 뺀다
      if (l.replace(/[\s:：,/()☎~-]|전화|번호|연락처|문의처?|팩스|FAX|TEL|이메일|메일|관리사무소|담당자?/gi, "").length < 6) continue;
    }
    if (!l) { if (out.length && out[out.length - 1] !== "") out.push(""); continue; }
    out.push(l);
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  const text = out.join("\n");
  return meaningful(text) ? text : undefined;
}

function cutAtLine(t: string, max: number): string {
  if (t.length <= max) return t;
  const at = t.lastIndexOf("\n", max);
  return `${t.slice(0, at > max * 0.6 ? at : max).trimEnd()}\n…`;
}

export function toAptBid(it: Item): AptBid | null {
  const no = s(it.bidNum);
  const rawTitle = s(it.bidTitle);
  const closeAt = kstIso(it.bidDeadline);
  if (!no || !rawTitle || !closeAt) return null;
  const c1 = s(it.codeClassifyType1), c2 = s(it.codeClassifyType2), c3 = s(it.codeClassifyType3);
  const prefix = rawTitle.match(PREFIX)?.[1];
  const region = AREA[s(it.bidArea)] ?? (prefix && Object.values(AREA).includes(prefix) ? prefix : "");
  const content = noticeText(it.bidContent);
  return {
    no,
    aptCode: s(it.aptCode),
    apt: s(it.bidKaptname),
    region,
    title: rawTitle.replace(PREFIX, "") || rawTitle,
    content: content && !/^https?:\/\//.test(content) && !(content.length < 50 && /(참조|참고|바랍니다|확인)/.test(content)) ? cutAtLine(content, CONTENT_MAX) : undefined,
    // 민간 전자입찰(KG2B·아파트장터 등) 공고는 내용 칸에 그 시스템의 공고 주소만 들어 있다
    link: /^https?:\/\/\S+$/.test(content ?? "") ? content : undefined,
    category: aptCategory(c1, c2, c3),
    classLabel: classLabel(c1, c2, c3),
    postedAt: day(it.bidRegDate ?? it.bidRegdate) ?? closeAt.slice(0, 10),
    closeAt,
    state: STATE[s(it.bidState)] ?? "공고",
    kind: KIND[s(it.codeKind)],
    award: SUC[s(it.codeSucWay)],
    way: s(it.codeWay) === "01" ? "전자입찰" : s(it.codeWay) === "00" ? "직접입찰" : undefined,
    system: SYSTEM[s(it.codeAuth)],
    urgent: s(it.bidEmrgYn) === "Y" || undefined,
    briefingAt: kstIso(it.bidFieldDesDate),
    briefingPlace: meaningful(it.bidFieldDesLoc),
    docs: meaningful(it.bidReqDocs)?.slice(0, 500),
    docsBy: kstIso(it.bidDocsDeadline),
    guarantee: s(it.bidGuaranteeYn) === "Y" || undefined,
    payTerms: meaningful(it.bidTermsOfPayment)?.slice(0, 200),
    files: s(it.bidFileSeq).split(/[,\s]+/).filter((x) => /^\d+$/.test(x)),
  };
}

const kstYmd = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, "");

/**
 * 첨부파일 이름: K-apt 공고 API에는 파일 번호(bidFileSeq)만 있어, 내려받기 주소의 응답 머리(Content-Disposition)에서 파일명을 읽는다.
 * 머리만 읽고 본문은 받지 않는다(HEAD 는 403). 이름은 바뀌지 않으므로 .cache/apt/file-names.json 에 오래 둔다.
 * 빌드마다 시간 한도 안에서 모르는 번호만 묻는다 (사용자 요청 2026-12-08: '공고 첨부' 대신 파일명)
 */
export async function attachAptFileNames(items: AptBid[], budgetMs = 60_000): Promise<{ named: number; asked: number; failed: number }> {
  const cache = readCache<Record<string, string>>("file-names.json", 400 * DAY) ?? {};
  const want = [...new Set(items.flatMap((b) => b.files ?? []))].filter((n) => !(n in cache));
  const until = Date.now() + budgetMs;
  let asked = 0, failed = 0;
  await mapLimit(want, 6, async (n) => {
    if (Date.now() > until) return;
    asked++;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20_000);
    try {
      const r = await fetch(`https://www.k-apt.go.kr/bid/bidFileDownload.do?file_type=bid&file_num=${encodeURIComponent(n)}`, { signal: ctl.signal, headers: { "User-Agent": "Mozilla/5.0" } });
      const name = fileNameOf(r.headers.get("content-disposition"));
      await r.body?.cancel().catch(() => {});
      if (r.ok && name) cache[n] = name; else failed++;
    } catch { failed++; } finally { clearTimeout(timer); }
  });
  if (asked) writeCache("file-names.json", cache);
  let named = 0;
  for (const b of items) {
    if (!b.files?.length) continue;
    b.fileNames = b.files.map((n) => cache[n] ?? "");
    if (b.fileNames.some(Boolean)) named++;
  }
  return { named, asked, failed };
}

/**
 * 이번 계약기간(개월): 공고 내용에 없으면 공고문 첨부(HWP·PDF 등)를 받아 "계약기간 …"을 읽는다 (사용자 요청 2026-12-18: 계약기간 보정).
 * 직전 계약과 기간이 다르면(1년 → 2년 등) 예상 금액을 기간 비율로 맞춘다. 공고 하나에 첨부를 최대 4개, 같은 공고는 다시 읽지 않는다
 * (.cache/apt/notice-months.json, 못 찾으면 0). 받은 파일은 남기지 않고 개월 수만 둔다.
 */
export async function attachAptNoticeMonths(items: AptBid[], only: (b: AptBid) => boolean, budgetMs = 3 * 60_000): Promise<{ content: number; file: number; asked: number; failed: number }> {
  const cache = readCache<Record<string, number>>("notice-months.json", 120 * DAY) ?? {};
  const { textOfName } = await import("../nara/attachText");
  let content = 0, file = 0, asked = 0, failed = 0;
  const todo: AptBid[] = [];
  for (const b of items) {
    if (!only(b)) continue;
    const m = aptNoticeMonths(b.content);
    if (m) { b.months = m; b.monthsFrom = "공고 내용"; content++; continue; }
    if (b.no in cache) { if (cache[b.no]) { b.months = cache[b.no]; b.monthsFrom = "공고문 첨부"; file++; } continue; }
    if (b.files?.length) todo.push(b);
  }
  const until = Date.now() + budgetMs;
  // 공고문 이름이 붙은 첨부부터 (입찰공고문·공고서 > 과업지시서·내역서 > 나머지)
  const rank = (name: string) => (/공고/.test(name) ? 0 : /과업|지시|시방|내역/.test(name) ? 1 : 2);
  await mapLimit(todo, 4, async (b) => {
    if (Date.now() > until) return;
    asked++;
    const files = (b.files ?? []).map((n, i) => ({ n, name: b.fileNames?.[i] ?? "" })).sort((x, y) => rank(x.name) - rank(y.name)).slice(0, 4);
    let found = 0, ok = true;
    for (const f of files) {
      if (Date.now() > until) { ok = false; break; }
      try {
        const r = await fetch(`https://www.k-apt.go.kr/bid/bidFileDownload.do?file_type=bid&file_num=${encodeURIComponent(f.n)}`, { signal: AbortSignal.timeout(30_000), headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) { ok = false; continue; }
        const buf = Buffer.from(await r.arrayBuffer());
        if (!buf.length || buf.length > 30_000_000) continue;
        const name = f.name || fileNameOf(r.headers.get("content-disposition")) || "";
        const text = await textOfName(name, buf).catch(() => "");
        const m = aptNoticeMonths(text);
        if (m) { found = m; break; }
      } catch { ok = false; }
    }
    if (found) { b.months = found; b.monthsFrom = "공고문 첨부"; file++; cache[b.no] = found; }
    else if (ok) cache[b.no] = 0;
    else failed++;
  });
  if (asked) writeCache("notice-months.json", cache);
  return { content, file, asked, failed };
}

/** Content-Disposition 의 파일명 (filename*=UTF-8''… 또는 퍼센트 인코딩된 filename=…) */
export function fileNameOf(h: string | null): string | undefined {
  if (!h) return undefined;
  const star = h.match(/filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/);
  const raw = star?.[1] ?? h.match(/filename\s*=\s*"?([^";]+)"?/)?.[1];
  if (!raw) return undefined;
  let v = raw.trim();
  try { v = decodeURIComponent(v.replace(/\+/g, " ")); } catch { /* 그대로 */ }
  return v.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 200) || undefined;
}

/** 공고일이 최근 days일인 공고 중 아직 마감 전인 것 (마감 임박순) */
export async function fetchAptNotices(days = APT_NOTICE_DAYS, now = new Date()): Promise<AptBid[]> {
  return (await fetchAptNoticesAll(days, now)).open;
}

/** 공고일이 최근 days일인 공고 전부(마감 지난 것 포함, 정정 비교용)와 그중 마감 전인 것. complete 는 모든 쪽을 받았는지 */
export async function fetchAptNoticesAll(days = APT_NOTICE_DAYS, now = new Date()): Promise<{ open: AptBid[]; all: AptBid[]; complete: boolean }> {
  const st = { failed: 0 };
  const items = await all(NOTICE, "getPblAncDeSearchV3", { startDate: kstYmd(new Date(now.getTime() - days * 86400e3)), endDate: kstYmd(now) }, 80, st);
  const byNo = new Map<string, AptBid>();
  for (const it of items) { const b = toAptBid(it); if (b) byNo.set(b.no, b); }
  const allBids = [...byNo.values()];
  const open = allBids.filter((b) => new Date(b.closeAt).getTime() > now.getTime()).sort((a, b) => a.closeAt.localeCompare(b.closeAt));
  return { open, all: allBids, complete: !st.failed && items.length > 0 };
}

/** 낙찰·수의계약 한 건 (직전 계약 비교용) */
/** 낙찰·수의계약 한 건 (award = 낙찰방법, 낙찰 건만) */
export type AptAward = AptPriceRecord;

/** 올해와 작년 낙찰 건 (입찰결과공지, 상태 5 = 낙찰·계약완료) */
export async function fetchAptAwards(now = new Date()): Promise<AptAward[]> {
  const y = Number(kstYmd(now).slice(0, 4));
  const out: AptAward[] = [];
  // 아파트 용역은 2년 계약이 많아 3개 연도를 본다
  for (const year of [y - 2, y - 1, y]) {
    // 지난 연도는 거의 바뀌지 않아 7일 캐시, 올해는 매번 받되 게이트웨이가 끝내 실패하면 지난 빌드 자료를 쓴다
    const name = `awards-v3-${year}.json`;
    let rows = year < y ? readCache<AptAward[]>(name, 7 * DAY) : undefined;
    if (!rows) {
      const items = await all(RESULT, "getBidSttusSearchV3", { bidState: "5", searchYear: String(year) });
      rows = [];
      for (const it of items) {
        const amount = Number(s(it.amount).replace(/[^\d]/g, "")) || 0;
        const apt = s(it.aptCode);
        if (!amount || !apt) continue;
        const cat = aptCategory(s(it.codeClassifyType1), s(it.codeClassifyType2), s(it.codeClassifyType3));
        rows.push({
          no: s(it.bidNum),
          key: `${apt}|${cat}`,
          award: SUC[s(it.codeSucWay)],
          apt: s(it.bidKaptname) || undefined,
          area: AREA[s(it.bidArea)] || undefined,
          prior: { via: "낙찰", title: s(it.bidTitle).replace(PREFIX, ""), amount, start: day(it.contractPeriodSdate), end: day(it.contractPeriodEdate), closedAt: day(it.bidDeadline) },
        });
      }
      if (rows.length) writeCache(name, rows);
      else rows = readCache<AptAward[]>(name, 30 * DAY) ?? [];
    }
    out.push(...rows);
  }
  return out;
}

/**
 * 단지별 수의계약 (재계약 등). 등록일 조회는 소액 구매까지 하루 1천 건이 넘어 3년치를 받기 어렵고,
 * 단지코드 조회(kaptCode)는 그 단지의 모든 연도 계약을 한 번에 돌려주므로 진행 중 공고의 단지만 묻는다.
 * 업체는 이름만 남기고 대표자·주소·전화는 버린다. budgetMs 를 넘기면 남은 단지는 다음 빌드로 미룬다.
 */
export async function fetchAptPrivateContracts(aptCodes: string[], now = new Date(), budgetMs = 4 * 60_000): Promise<{ items: AptAward[]; asked: number; cached: number }> {
  const since = `${Number(kstYmd(now).slice(0, 4)) - 2}-01-01`;
  const started = Date.now();
  let asked = 0;
  // 단지 하나 묻는 데 1초 남짓이라 한 빌드에 다 못 묻는다. 3일 안에 물어본 단지는 캐시를 쓰고, 처음 보는 단지부터 묻는다
  const codes = [...new Set(aptCodes)].filter(Boolean);
  const cached = new Map<string, AptAward[]>();
  for (const c of codes) { const v = readCache<AptAward[]>(`private/${c}.json`, 3 * DAY); if (v) cached.set(c, v); }
  const todo = codes.filter((c) => !cached.has(c));
  const rows = await mapLimit(todo, 12, async (code) => {
    if (Date.now() - started > budgetMs) return [];
    asked++;
    let failed = false;
    const items = (await call(PRIVATE, "getHsmpCdSearchV3", { kaptCode: code }).catch(() => { failed = true; return { items: [] as Item[] }; })).items;
    const out: AptAward[] = [];
    for (const it of items) {
      const amount = Number(s(it.pcAmount).replace(/[^\d]/g, "")) || 0;
      const date = day(it.pcDate) ?? day(it.regDate);
      if (!amount || !date || date < since) continue;
      const cat = aptCategory(s(it.codeClassifyType1), s(it.codeClassifyType2), s(it.codeClassifyType3));
      out.push({
        no: s(it.pcNum),
        key: `${s(it.kaptCode) || code}|${cat}`,
        prior: { via: "수의계약", title: s(it.pcTitle).replace(PREFIX, ""), amount, company: s(it.companyName) || undefined, start: day(it.pcStDate), end: day(it.pcEdDate), closedAt: date },
      });
    }
    if (!failed) writeCache(`private/${code}.json`, out);
    return out;
  });
  return { items: [...[...cached.values()].flat(), ...rows.flat()], asked, cached: cached.size };
}

/**
 * 낙찰 건의 응찰 업체 (입찰결과공지 getBidEntrpsInfoSearchV3). 응답에는 담당자 이름·전화가 함께 오지만
 * 업체명과 낙찰 여부만 남기고 버린다. 끝난 입찰이라 바뀌지 않으므로 오래 캐시한다.
 * maxCalls·budgetMs 를 넘으면 남은 건은 다음 빌드로 미룬다 (앞쪽일수록 먼저 묻는다).
 */
/** bids·st·en: K-apt 공개 화면에서 모은 응찰금액·계약기간 (scripts/awards/aptBiddersStore.ts) */
export interface AptEntrants { n: number; winner?: string; names: string[]; bids?: import("../apt").AptBidLine[]; st?: string; en?: string }
export async function fetchAptEntrants(nos: string[], maxCalls = 2500, budgetMs = 6 * 60_000): Promise<{ map: Map<string, AptEntrants>; asked: number; cached: number; failed: number; error?: string }> {
  const map = new Map<string, AptEntrants>();
  const todo: string[] = [];
  for (const no of [...new Set(nos)].filter(Boolean)) {
    const v = readCache<AptEntrants>(`entrants/${no}.json`, 400 * DAY);
    if (v) map.set(no, v); else todo.push(no);
  }
  const cached = map.size;
  const started = Date.now();
  let asked = 0, failed = 0, error: string | undefined;
  await mapLimit(todo.slice(0, maxCalls), 3, async (no) => {
    if (Date.now() - started > budgetMs) return;
    asked++;
    try {
      const { items } = await call(RESULT, "getBidEntrpsInfoSearchV3", { bidNum: no, numOfRows: "200" });
      const names = [...new Set(items.map((it) => s(it.companyName)).filter(Boolean))];
      const winner = s(items.find((it) => s(it.bidSuccessfulYn) === "Y")?.companyName) || undefined;
      const v: AptEntrants = { n: names.length, winner, names };
      map.set(no, v);
      writeCache(`entrants/${no}.json`, v);
    } catch (e) { failed++; error ??= e instanceof Error ? e.message : String(e); }
  });
  return { map, asked, cached, failed, error };
}

/** 낙찰 한 건의 응찰 업체 (캐시 없이 한 번 묻는다, 업체명·낙찰 여부만). 응찰 업체 채우기(scripts/awards/aptEntrants.ts)가 쓴다 */
export async function askAptEntrants(no: string): Promise<AptEntrants> {
  const { items } = await call(RESULT, "getBidEntrpsInfoSearchV3", { bidNum: no, numOfRows: "200" });
  const names = [...new Set(items.map((it) => s(it.companyName)).filter(Boolean))];
  const winner = s(items.find((it) => s(it.bidSuccessfulYn) === "Y")?.companyName) || undefined;
  return { n: names.length, winner, names };
}

/** 직전 계약을 비교하는 분야 (공사·기타는 단지마다 일이 달라 비교하지 않는다) */
export const COMPARABLE: AptCategory[] = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"];

/** 같은 일을 다르게 부르는 낱말을 맞춘다 (미화용역 = 청소용역 등): 직전 계약이 다른 일인지 볼 때만 쓴다 */
const sameJob = (t: string) => t.replace(/미화/g, "청소").replace(/보안/g, "경비").replace(/방역/g, "소독").replace(/엘리베이터/g, "승강기");

/** 같은 단지·같은 분야의 가장 최근 낙찰·수의계약을 공고에 붙인다. 붙인 건수를 돌려준다 */
export function attachPriors(bids: AptBid[], awards: AptAward[]): number {
  // 광고물·재활용품 수거 같은 잡수입 계약은 관리·용역 계약과 따로 본다 (isSideDeal)
  // 같은 단지·업종 계약 중 공고명이 비슷한(0.3 이상) 가장 최근 계약, 없으면 가장 최근 계약 (aptPairs 와 같은 기준)
  const byKey = new Map<string, AptAward[]>();
  for (const a of awards) {
    if (!a.prior.closedAt) continue;
    const k = `${a.key}|${isSideDeal(a.prior.title) ? 1 : 0}`;
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(a);
  }
  for (const l of byKey.values()) l.sort((x, y) => (y.prior.closedAt ?? "").localeCompare(x.prior.closedAt ?? ""));
  let n = 0;
  for (const b of bids) {
    const list = (byKey.get(`${b.aptCode}|${b.category}|${isSideDeal(b.title) ? 1 : 0}`) ?? []).filter((x) => x.no !== b.no);
    // 비슷한 공고명이 없으면 가장 최근 계약을 쓰되, 공고명이 하나도 겹치지 않는 계약(주택관리 공고에 '외부회계감사'·'지붕 공사' 같은 수의계약)은
    // 다른 일이라 쓰지 않는다. 같은 계약을 고친 '계약변경 합의서'는 쓴다. 그런 공고는 비슷한 단지 기준 금액(refBase)으로 간다 (2026-12-19)
    const a = list.find((x) => aptTitleSim(x.prior.title, b.title) >= 0.3) ?? list.find((x) => aptTitleSim(sameJob(x.prior.title), sameJob(b.title)) > 0 || /변경/.test(x.prior.title));
    if (!a || a.no === b.no || !COMPARABLE.includes(b.category)) continue;
    b.prior = a.prior;
    n++;
  }
  return n;
}

/** 단지 기본정보 (세대수·시군구). 비슷한 단지를 찾는 데만 쓴다 */
export interface AptInfo {
  /** 세대수 */
  hh?: number;
  /** 법정동코드 앞 5자리 (시군구) */
  sgg?: string;
  /** 시군구 이름 (예: 강남구, 수원시 장안구) */
  sggName?: string;
}

/** "서울특별시 강남구 개포동 …" → "강남구", "경기도 수원시 장안구 …" → "수원시 장안구" */
function sggNameOf(addr: string): string | undefined {
  const t = addr.split(/\s+/).filter(Boolean);
  if (t.length < 2) return undefined;
  if (/(특별자치시|세종)/.test(t[0])) return undefined;
  return /[시군]$/.test(t[1]) && t[2] && /구$/.test(t[2]) ? `${t[1]} ${t[2]}` : t[1];
}

/**
 * 단지 기본정보 (공동주택 기본 정보제공 서비스 getAphusBassInfoV5, kaptCode). 세대수는 거의 바뀌지 않아 180일 캐시.
 * 서비스 활용 승인이 없으면 첫 호출이 키 오류로 끝나므로 바로 멈추고 빈 값을 돌려준다 (기준 금액은 지역 낙찰로 대신한다).
 */
export async function fetchAptInfo(codes: string[], maxCalls = 1500, budgetMs = 4 * 60_000): Promise<{ map: Map<string, AptInfo>; asked: number; cached: number; failed: number; error?: string }> {
  const map = new Map<string, AptInfo>();
  const todo: string[] = [];
  for (const c of [...new Set(codes)].filter(Boolean)) {
    const v = readCache<AptInfo>(`info/${c}.json`, 180 * DAY);
    if (v) map.set(c, v); else todo.push(c);
  }
  const cached = map.size;
  const started = Date.now();
  let asked = 0, failed = 0, error: string | undefined, stop = false;
  // 게이트웨이가 자주 'HTTP 에러'로 끊겨 한 건에 오래 매달리지 않는다: 두 번·20초까지만 묻고 실패한 단지는 다음 빌드에 다시 묻는다
  // 초당 한도(HTTP 429)가 있어 응찰업체 조회처럼 동시에 4건만 묻는다 (10건이면 절반 가까이 429)
  await mapLimit(todo.slice(0, maxCalls), 4, async (code) => {
    if (stop || Date.now() - started > budgetMs) return;
    asked++;
    try {
      const { items } = await call(BASIS, "getAphusBassInfoV5", { kaptCode: code }, { tries: 3, timeoutMs: 20_000 });
      const it = items[0];
      if (!it) { writeCache(`info/${code}.json`, {}); map.set(code, {}); return; }
      const hh = Number(s(it.kaptdaCnt).replace(/[^\d]/g, "")) || Number(s(it.hoCnt).replace(/[^\d]/g, "")) || undefined;
      const bjd = s(it.bjdCode);
      const v: AptInfo = { hh: hh && hh > 0 && hh < 20000 ? hh : undefined, sgg: /^\d{5}/.test(bjd) ? bjd.slice(0, 5) : undefined, sggName: sggNameOf(s(it.kaptAddr) || s(it.doroJuso)) };
      map.set(code, v);
      writeCache(`info/${code}.json`, v);
    } catch (e) {
      failed++;
      error ??= e instanceof Error ? e.message : String(e);
      // 활용 승인이 없는 키 등 다시 해도 안 되는 오류면 남은 조회를 멈춘다
      if (/등록되지|SERVICE_KEY|NO_OPENAPI|접근거부|API 오류/.test(error) && !map.size) stop = true;
    }
  });
  return { map, asked, cached, failed, error };
}
