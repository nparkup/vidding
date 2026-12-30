import { sidoShort } from "./awards/format";
import { agencyRegion } from "./agencyKind";

/**
 * 발주기관 지역(시·도) 추정. 발주처 분석 목록의 '지역' 칸이 기관 이름에 시·도가 없으면 빈칸이던 것을 채운다.
 * 근거(강한 순): 기관 주소 → 공고 담당 부서 전화의 지역번호 → 참가가능지역이 한 시·도로 제한된 공고.
 * 전화번호는 지역번호로 시·도만 뽑고 번호 자체는 저장하지 않는다 (담당자 연락처 저장 금지 규칙).
 */

/**
 * 이름만으로 아는 시·도: 이름에 든 시·도, 그리고 계룡대 기관.
 * 계룡대(육군·해군·공군본부)는 충남 계룡시에 있지만 전화 지역번호가 042(대전)라 전화로 보면 대전이 된다
 */
export function namedRegion(name: string): string | undefined {
  if (/(육군본부|해군본부|공군본부|계룡대|계룡시)/.test(name.replace(/\s+/g, ""))) return "충남";
  return agencyRegion(name);
}

const TEL: Record<string, string> = {
  "031": "경기", "032": "인천", "033": "강원", "041": "충남", "042": "대전", "043": "충북", "044": "세종",
  "051": "부산", "052": "울산", "053": "대구", "054": "경북", "055": "경남", "061": "전남", "062": "광주", "063": "전북", "064": "제주",
};

/** "043-719-8000" → "충북". 대표번호(1588)·인터넷전화(070)·휴대전화·가려진 번호는 모른다 */
export function regionOfTel(tel?: string): string | undefined {
  const d = (tel ?? "").replace(/\D/g, "");
  if (d.length < 9) return undefined;
  if (d.startsWith("02")) return "서울";
  return TEL[d.slice(0, 3)];
}

const SIDO_TOKEN = /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)$|(특별시|광역시|특별자치시|특별자치도|도)$/;

/** 주소·지역 이름 맨 앞의 시·도 ("경기도 화성시 …" → "경기", "[16] 경기도" → "경기"). 맨 앞이 시·도가 아니면 모른다 */
export function regionOfAddr(addr?: string): string | undefined {
  const t0 = (addr ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").trim().split(/\s+/)[0] ?? "";
  if (!t0 || !SIDO_TOKEN.test(t0)) return undefined;
  // "광주시"(경기 광주시)처럼 시로 끝나는 시·군 이름은 시·도가 아니다
  if (/시$/.test(t0) && !/(특별시|광역시|특별자치시)$/.test(t0)) return undefined;
  return sidoShort(t0) || undefined;
}

/** 참가가능지역 목록이 한 시·도뿐이면 그 시·도 */
export function regionOfLimits(list?: string[]): string | undefined {
  const set = new Set((list ?? []).map(regionOfAddr).filter(Boolean) as string[]);
  return set.size === 1 ? [...set][0] : undefined;
}

/** 기관마다 근거별 표를 모아 가장 많이 나온 시·도를 고른다 */
export class RegionVotes {
  private m = new Map<string, Map<string, number>>();
  add(agency: string | undefined, region: string | undefined, weight = 1) {
    if (!agency || !region) return;
    const v = this.m.get(agency) ?? this.m.set(agency, new Map()).get(agency)!;
    v.set(region, (v.get(region) ?? 0) + weight);
  }
  best(agency: string): string | undefined {
    const v = this.m.get(agency);
    if (!v) return undefined;
    let top: [string, number] | undefined;
    for (const e of v) if (!top || e[1] > top[1]) top = e;
    return top?.[0];
  }
  toRecord(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const k of this.m.keys()) { const b = this.best(k); if (b) out[k] = b; }
    return out;
  }
  get size() { return this.m.size; }
}

type RawItem = Record<string, string | undefined>;

/**
 * 나라장터: 지금 공고의 수요기관마다 시·도 표를 모은다.
 * - 공고기관 = 수요기관인 공고(기관이 직접 낸 공고)의 담당 부서 전화 지역번호 (3표). 조달청이 대신 낸 공고는 조달청 전화라 쓰지 않는다
 * - 참가가능지역이 한 시·도로 제한된 공고 (1표). 지역제한은 발주기관 소재지 기준이라 대개 그 기관의 시·도다
 */
export function g2bAgencyRegions(
  bids: { id: string; demandAgency: string }[],
  listItems: Map<string, { item: RawItem }>,
  quals: Record<string, { regions?: string[] } | undefined>,
): RegionVotes {
  const v = new RegionVotes();
  for (const b of bids) {
    const it = listItems.get(b.id)?.item;
    if (it && it.ntceInsttCd && it.ntceInsttCd === it.dminsttCd) v.add(b.demandAgency, regionOfTel(it.ntceInsttOfclTelNo), 3);
    v.add(b.demandAgency, regionOfLimits(quals[b.id]?.regions), 1);
  }
  return v;
}
