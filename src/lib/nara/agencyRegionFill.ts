import "server-only";
import { call, mapLimit } from "./client";
import { readJsonCache, writeJsonCache } from "../net/cacheFile";
import { regionOfLimits, regionOfTel } from "../regionGuess";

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
