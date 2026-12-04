import type { BidQual, LicenseReq } from "../eligibility";
import { evalBasisOf } from "../criteria";
import { baseAmountOf, noticeInfoOf } from "../noticeInfo";

/**
 * 입찰공고정보서비스 원본(목록·면허제한·참가가능지역·기초금액) → BidQual.
 * 빌드(qualification.ts)와 중계 서버(worker, 마감 공고 상세 ?bidinfo=)가 같이 쓴다. "server-only" 를 넣지 않는다.
 */
type Item = Record<string, string | undefined>;

/** "[고압가스특정제조/1473],[가스도매사업/4601]" 또는 "토목공사업/0001" → { name, code } */
export function parseLicense(s: string): { name: string; code: string } {
  const t = s.replace(/^\[|\]$/g, "").trim();
  const m = t.match(/^(.*)\/(\d{4})$/);
  return m ? { name: m[1].trim(), code: m[2] } : { name: t, code: "" };
}

export function parseAllowed(s?: string): { name: string; code: string }[] {
  if (!s?.trim()) return [];
  return (s.match(/\[[^\]]+\]/g) ?? []).map(parseLicense).filter((x) => x.name || x.code);
}

/** 면허제한 행 → 그룹 (같은 lmtGrpNo 는 '모두', 그룹끼리는 '또는'). 같은 업종이 한 그룹에 두 번 오면 하나로 */
export function groupLicenses(rows: Item[]): LicenseReq[][] {
  const groups = new Map<string, Map<string, LicenseReq>>();
  const sorted = [...rows].sort((a, b) => Number(a.lmtGrpNo ?? 0) - Number(b.lmtGrpNo ?? 0) || Number(a.lmtSno ?? 0) - Number(b.lmtSno ?? 0));
  for (const r of sorted) {
    if (!r.lcnsLmtNm?.trim()) continue;
    const g = groups.get(r.lmtGrpNo ?? "1") ?? new Map<string, LicenseReq>();
    const lic = parseLicense(r.lcnsLmtNm);
    const key = lic.code || lic.name;
    const prev = g.get(key);
    const alt = parseAllowed(r.permsnIndstrytyList);
    if (prev) for (const a of alt) { if (!prev.alt.some((x) => x.code === a.code)) prev.alt.push(a); }
    else g.set(key, { ...lic, alt });
    groups.set(r.lmtGrpNo ?? "1", g);
  }
  return [...groups.values()].map((g) => [...g.values()]).filter((g) => g.length);
}

/** 용역·공사·물품별 기초금액 오퍼레이션 */
export const BASE_OPS = ["getBidPblancListInfoServcBsisAmount02", "getBidPblancListInfoCnstwkBsisAmount02", "getBidPblancListInfoThngBsisAmount02"];
export const baseOpOf = (bizType: string) => BASE_OPS[bizType === "공사" ? 1 : bizType === "물품" ? 2 : 0];

/** 목록 원본 + 면허제한 행 + 지역 행 (+ 기초금액 행) → BidQual. 자료를 못 받은 쪽은 null(모름) */
export function buildQual(it: Item, licRows: Item[] | null, rgnRows: Item[] | null, baseRows: Item[] = []): BidQual {
  const groups = licRows ? groupLicenses(licRows) : [];
  // 용역·공사는 목록에 업종제한 여부(Y/N)가 있다. 물품은 비어 있어 면허제한 행이 있는지로 본다
  const flag = it.indstrytyLmtYn;
  const licenseLimited = flag === "Y" ? (licRows === null ? null : true) : flag === "N" && !groups.length ? false : licRows === null ? null : groups.length > 0;
  const regions = rgnRows ? [...new Set(rgnRows.map((r) => r.prtcptPsblRgnNm?.trim() ?? "").filter(Boolean))] : [];
  return {
    licenseLimited,
    licenseGroups: groups,
    regionLimited: rgnRows === null ? null : regions.length > 0,
    regions,
    regionBasis: it.rgnLmtBidLocplcJdgmBssNm?.trim() || undefined,
    registerBy: it.bidQlfctRgstDt?.trim() || undefined,
    basis: evalBasisOf(it),
    info: withBase(noticeInfoOf(it), baseRows),
  };
}

function withBase(info: ReturnType<typeof noticeInfoOf>, rows: Item[]) {
  const b = baseAmountOf(rows);
  return b ? { ...info, ...b } : info;
}

