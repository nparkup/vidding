/**
 * 발주처 분석 → 낙찰·유찰 상세 → '발주처 분석으로' 돌아올 때 보던 자리 그대로.
 * 상세로 가는 링크를 누를 때 기관·조회 기간·업종·스크롤 위치·펼친 업체를 sessionStorage 에 적어 두고,
 * 상세의 돌아가기 버튼이 그 값으로 주소(?id=&period=&cat=&back=1)를 만든다. 발주처 화면은 back=1 이면 스크롤을 되돌린다.
 * bidmate.* 가 아니므로 화면 이동 때 지우는 저장 값(PageReset)에 들지 않는다.
 */
const KEY = "bm-agency-return";

export interface AgencyReturn { id: string; period: string; cat: string; y: number; firm: string }

export function saveAgencyReturn(r: AgencyReturn) {
  try { sessionStorage.setItem(KEY, JSON.stringify(r)); } catch { /* 저장 못 해도 이동은 된다 */ }
}

export function readAgencyReturn(id: string): AgencyReturn | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as AgencyReturn | null;
    return r && r.id === id ? r : null;
  } catch { return null; }
}

/** 상세 화면의 '발주처 분석으로' 주소 */
export function agencyBackHref(id: string): string {
  const r = readAgencyReturn(id);
  const p = new URLSearchParams({ id });
  if (r) {
    if (r.period) p.set("period", r.period);
    if (r.cat) p.set("cat", r.cat);
    p.set("back", "1");
  }
  return `/analysis/agency?${p.toString()}`;
}
