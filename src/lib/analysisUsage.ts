/**
 * 입찰 분석 조회 건수에 세는 항목 키 (worker/corp-lookup/account.ts USE_KEY 와 같은 모양).
 * - 기관: 발주처 분석에서 수요기관 하나를 연 것 (agency:기관id)
 * - 공고: 최근 낙찰 결과·발주처 분석에서 낙찰(유찰) 공고 상세 하나를 연 것 (bid:공고번호[.기관id])
 * - 낙찰 업체: 경쟁사 투찰 성향·우리 회사 진단에서 업체 하나를 조회한 것 (corp:사업자번호)
 * 같은 항목은 다시 열어도 차감하지 않는다 (이용권은 한 달 안, 무료 체험은 누적).
 */
export const agencyUseKey = (id: string) => `agency:${id.replace(/[^0-9A-Za-z]/g, "").slice(0, 50)}`;
export const corpUseKey = (bizno: string) => `corp:${bizno.replace(/\D/g, "").slice(0, 10)}`;
export const bidUseKey = (no: string, agency?: string) => `bid:${no.replace(/[^0-9A-Za-z-]/g, "").slice(0, 30)}${agency ? `.${agency.replace(/[^0-9A-Za-z]/g, "").slice(0, 25)}` : ""}`;

export type AnalysisTarget = "기관" | "공고" | "낙찰 업체";
export const analysisTarget = (k: string): AnalysisTarget => (k.startsWith("agency:") ? "기관" : k.startsWith("bid:") ? "공고" : "낙찰 업체");

/** 다른 출처(공동주택·국방전자조달·누리장터) 항목: agency:apt.{id} · bid:d2b.{공고번호} · corp:nuri.{id} */
const SRC_RE = /^(apt|d2b|nuri)\.(.+)$/;

/** 다시 열 주소 (유찰 공고처럼 기관 id 가 없으면 null) */
export function analysisHref(k: string): string | null {
  const v = k.slice(k.indexOf(":") + 1);
  const sm = v.match(SRC_RE);
  if (sm) {
    const [, src, id] = sm;
    if (k.startsWith("agency:")) return `/analysis/agency?src=${src}&id=${encodeURIComponent(id)}`;
    if (k.startsWith("corp:")) return `/analysis/rival?src=${src}&cid=${encodeURIComponent(id)}`;
    return `/awards/find?src=${src}&q=${encodeURIComponent(id)}`;
  }
  if (k.startsWith("agency:")) return `/analysis/agency?id=${encodeURIComponent(v)}`;
  if (k.startsWith("corp:")) return `/analysis/rival?bizno=${encodeURIComponent(v)}`;
  if (k.startsWith("bid:")) {
    const [no, agency] = v.split(".");
    return agency ? `/awards/view?agency=${encodeURIComponent(agency)}&no=${encodeURIComponent(no)}` : null;
  }
  return null;
}

/** 제목이 없을 때 보여 줄 이름 */
export function analysisLabel(k: string): string {
  const v = k.slice(k.indexOf(":") + 1);
  const sm = v.match(SRC_RE);
  if (sm) return k.startsWith("bid:") ? `공고번호 ${sm[2]}` : sm[2];
  if (k.startsWith("corp:")) return v.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3");
  if (k.startsWith("bid:")) return `공고번호 ${v.split(".")[0]}`;
  return v;
}
