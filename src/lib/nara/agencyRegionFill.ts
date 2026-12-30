import "server-only";
import { call, mapLimit } from "./client";
import { readJsonCache, writeJsonCache } from "../net/cacheFile";
import { regionOfAddr, regionOfLimits, regionOfTel } from "../regionGuess";

/**
 * 나라장터 발주처 분석 지역 채우기 (지난 공고): 지금 공고로 지역을 못 정한 수요기관마다 최근 낙찰 공고를
 * 공고번호로 다시 조회한다 (입찰공고정보서비스02, inqryDiv=2). 최근 것부터 최대 PER_AGENCY 건.
 * - 기관이 직접 낸 공고(공고기관 코드 = 수요기관 코드)면 담당 부서 전화 지역번호
 * - 아니면 그 공고의 참가가능지역이 한 시·도일 때 그 시·도
 * 공고번호별 결과("" = 모름)는 캐시해 다음 빌드가 다시 부르지 않는다. 전화번호는 시·도만 남긴다.
 */

const PATH = "/ad/BidPublicInfoService02";
const LIST_OP: Record<string, string> = { 용역: "getBidPblancListInfoServc02", 공사: "getBidPblancListInfoCnstwk02", 물품: "getBidPblancListInfoThng02", 외자: "getBidPblancListInfoFrgcpt02" };
const RGN_OP = "getBidPblancListInfoPrtcptPsblRgn02";
const PER_AGENCY = 3;
/** 빌드 한 번에 공고 조회 수 한도 (공고 하나에 목록·지역 최대 2회) */
const BUDGET = 900;

export async function fillG2bRegions(
  agencies: { name: string; bids: [string, string][] }[],
  cacheFile: string,
): Promise<{ found: Record<string, string>; calls: number }> {
  const memo = readJsonCache<Record<string, string>>(cacheFile) ?? {};
  const found: Record<string, string> = {};
  let calls = 0;
  const lookup = async (no: string, biz: string): Promise<string | undefined> => {
    if (no in memo) return memo[no];
    if (calls >= BUDGET) return undefined;
    calls++;
    const list = await call(PATH, LIST_OP[biz] ?? LIST_OP.용역, { inqryDiv: "2", bidNtceNo: no, numOfRows: "20" });
    const rows = list.items.filter((r) => r.bidNtceNo === no).sort((a, b) => (b.bidNtceOrd ?? "").localeCompare(a.bidNtceOrd ?? ""));
    const it = rows[0];
    let rg = it && it.ntceInsttCd && it.ntceInsttCd === it.dminsttCd ? regionOfTel(it.ntceInsttOfclTelNo) : undefined;
    if (!rg && it) {
      calls++;
      const r = await call(PATH, RGN_OP, { inqryDiv: "2", bidNtceNo: no, bidNtceOrd: it.bidNtceOrd ?? "000", numOfRows: "100" });
      rg = regionOfLimits(r.items.filter((x) => x.bidNtceNo === no).map((x) => x.prtcptPsblRgnNm ?? ""));
    }
    memo[no] = rg ?? "";
    return memo[no];
  };
  await mapLimit(agencies, 4, async (a) => {
    for (const [no, biz] of a.bids.slice(0, PER_AGENCY)) {
      try {
        const rg = await lookup(no.split("-")[0], biz);
        if (rg === undefined) return;
        if (rg) { found[a.name] = rg; return; }
      } catch { return; }
    }
  });
  writeJsonCache(cacheFile, memo);
  return { found, calls };
}

/* ---------- 조달청 수요기관 정보 (주소) ---------- */

const DIR_PATH = "/ao/UsrInfoService02";
const DIR_OP = "getDminsttInfo02";
const DIR_ROWS = 999;
/** 수요기관 목록을 처음부터 거슬러 받는 해 */
const DIR_FROM_YEAR = 2000;
/** 지난 해 목록 캐시를 다시 받는 주기 (기관 주소가 바뀌는 일은 드물다) */
const DIR_MAX_AGE_MS = 30 * 864e5;

/** 법정동 코드 앞 두 자리 → 시·도 */
const SIDO_CODE: Record<string, string> = {
  "11": "서울", "26": "부산", "27": "대구", "28": "인천", "29": "광주", "30": "대전", "31": "울산", "36": "세종", "41": "경기",
  "42": "강원", "51": "강원", "43": "충북", "44": "충남", "45": "전북", "52": "전북", "46": "전남", "47": "경북", "48": "경남", "50": "제주",
};

type Item = Record<string, string | undefined>;
const dirRegion = (it: Item) => SIDO_CODE[(it.rgnCd ?? "").slice(0, 2)] ?? regionOfAddr(it.adrs) ?? regionOfAddr(it.rgnNm);

/**
 * 나라장터 수요기관 정보(사용자정보서비스 getDminsttInfo02, 등록일 기간 조회)를 해마다 받아 기관 이름 → 시·도.
 * 해마다 [이름, 시·도] 만 캐시한다 (주소·전화는 남기지 않는다). 올해는 매번, 지난 해는 DIR_MAX_AGE_MS 마다 다시 받는다.
 */
export async function agencyDirectory(cacheDir: string): Promise<{ map: Map<string, string>; calls: number; years: number; failed: number }> {
  const now = new Date(Date.now() + 9 * 3600e3);
  const thisYear = now.getUTCFullYear();
  const map = new Map<string, string>();
  let calls = 0, failed = 0, years = 0;
  const yearsList = Array.from({ length: thisYear - DIR_FROM_YEAR + 1 }, (_, i) => DIR_FROM_YEAR + i);
  const got = await mapLimit(yearsList, 3, async (y) => {
    const file = `${cacheDir}/dminstt-${y}.json`;
    const cached = readJsonCache<[string, string][]>(file, y === thisYear ? 0 : DIR_MAX_AGE_MS);
    if (cached) return cached;
    try {
      const params = { inqryDiv: "1", inqryBgnDt: `${y}01010000`, inqryEndDt: `${y}12312359`, numOfRows: String(DIR_ROWS) };
      const first = await call(DIR_PATH, DIR_OP, { ...params, pageNo: "1" });
      calls++;
      const items = [...first.items];
      for (let p = 2; p <= Math.ceil(first.total / DIR_ROWS); p++) { items.push(...(await call(DIR_PATH, DIR_OP, { ...params, pageNo: String(p) })).items); calls++; }
      const rows = items.filter((it) => it.dltYn !== "Y").map((it) => [(it.dminsttNm ?? "").trim(), dirRegion(it) ?? ""] as [string, string]).filter(([n, r]) => n && r);
      writeJsonCache(file, rows);
      return rows;
    } catch (e) {
      failed++;
      // 받지 못한 해는 예전 캐시가 있으면 그것을 쓴다
      return readJsonCache<[string, string][]>(file) ?? (console.warn(`수요기관 정보 ${y}년 실패:`, e instanceof Error ? e.message : e), null);
    }
  });
  for (const rows of got) if (rows) { years++; for (const [n, r] of rows) map.set(n, r); }
  return { map, calls, years, failed };
}
