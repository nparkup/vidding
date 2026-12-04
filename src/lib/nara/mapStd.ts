import type { Bid, BizType, ContractMethod } from "../types";
import { splitLicenses } from "../licenses";
import { mapRegions } from "../regions";
import { classify } from "../classify";

/**
 * 나라장터 공고 원본 한 줄 → Bid. 빌드(공고 수집, client.ts)와 중계 서버(worker, 마감 공고 상세 ?bidinfo=)가 같이 쓴다.
 * "server-only" 를 넣지 않는다 (Worker 번들에 들어간다).
 */
type Item = Record<string, string | undefined>;

export function toIso(date?: string, time?: string): string | undefined {
  if (!date) return undefined;
  const t = time && /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, "0") : "00:00";
  const d = new Date(`${date}T${t}:00+09:00`);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

function mapMethod(s?: string): ContractMethod {
  if (!s) return "적격심사";
  // 수의시담·수의시담(2인 이상)은 지정 업체와만 계약하는 건이라 소액수의견적과 따로 둔다
  if (s.includes("시담")) return "수의시담";
  if (s.includes("협상")) return "협상에 의한 계약";
  // 아래 셋은 평가 배점표가 없고 가격(규격 적합 여부 포함)으로 정한다. 예전엔 적격심사로 섞였다
  if (/규격\s*가격|규격.*동시/.test(s)) return "규격가격동시입찰";
  if (s.includes("2단계")) return "2단계경쟁";
  if (s.includes("제한적") && s.includes("최저가")) return "제한적최저가";
  if (s.includes("최저가")) return "최저가";
  if (s.includes("수의")) return "수의계약(소액)";
  return "적격심사";
}


export function mapBizType(s?: string): BizType {
  if (s === "공사" || s === "물품" || s === "외자") return s;
  return "용역";
}


function periodMonths(title: string): number {
  const m = title.match(/(20\d{2}|\d{2})\s*[~∼\-]\s*[‘’']?(20\d{2}|\d{2})/);
  if (m) {
    const a = Number(m[1].slice(-2)), b = Number(m[2].slice(-2));
    if (b >= a && b - a < 5) return (b - a + 1) * 12;
  }
  return 12;
}

export function mapStdItem(it: Item): Bid | null {
  const title = (it.bidNtceNm ?? "").trim();
  if (!title) return null;
  const bizType = mapBizType(it.bsnsDivNm);
  const category = classify(title, it.bidprcPsblIndstrytyNm, bizType);
  const closeAt = toIso(it.bidClseDate, it.bidClseTm) ?? toIso(it.opengDate, it.opengTm);
  if (!closeAt) return null;
  const regions = mapRegions(it.prtcptPsblRgnNm);
  const no = it.bidNtceNo ?? "";
  const ord = it.bidNtceOrd ?? "000";
  const amount = Number(it.asignBdgtAmt || it.presmptPrce || 0);
  const method = mapMethod(it.bidwinrDcsnMthdNm);
  const rate = it.bidwinrDcsnMthdNm?.includes("낙찰하한율") || method === "적격심사" ? 87.745 : undefined;
  return {
    id: `${no}-${ord}`,
    bidNtceNo: no,
    bidNtceOrd: ord,
    title,
    category,
    bizType,
    agency: it.ntceInsttNm ?? "",
    demandAgency: it.dmndInsttNm || it.ntceInsttNm || "",
    region: regions[0] ?? "전국",
    regions: regions.length ? regions : undefined,
    licenses: splitLicenses(it.bidprcPsblIndstrytyNm),
    licenseRaw: splitLicenses(it.bidprcPsblIndstrytyNm).join(", ") || undefined,
    baseAmount: amount,
    contractMethod: method,
    awardRaw: it.bidwinrDcsnMthdNm?.trim() || undefined,
    contractType: it.cntrctCnclsMthdNm?.trim() || undefined,
    lowerLimitRate: rate,
    jointContract: it.cmmnCntrctYn === "Y",
    smallBizOnly: false,
    periodMonths: periodMonths(title),
    postedAt: toIso(it.bidNtceDate, it.bidNtceBgn) ?? new Date().toISOString(),
    closeAt,
    openAt: toIso(it.opengDate, it.opengTm) ?? closeAt,
    briefingAt: it.presnatnOprtnYn === "Y" ? toIso(it.presnatnOprtnDate, it.presnatnOprtnTm) : undefined,
    detailUrl: it.bidNtceUrl || "https://www.g2b.go.kr",
    source: "g2b",
  };
}

