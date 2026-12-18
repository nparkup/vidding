/**
 * 데이터 보관 기간 (사용자 요청 2026-12-18): 나라장터·공동주택·누리장터·국방전자조달 네 출처 모두 같은 규칙.
 *
 * - 보관은 최대 RETAIN_YEARS(10)년. 공고마다 유사 실적 인정 기간이 다르고 최대 10년이라 최대치를 남긴다.
 * - 기준은 해(KST 달력 연도) 단위다. 2027년에는 2017-01-01 이후 자료를, 2028년이 되면 2018-01-01 이후 자료만 남긴다.
 *   2027년 어느 날 올라온 공고든 최근 10년 실적은 2017-01-01 이후에 있으므로 그 해 내내 쓸모 있는 자료가 다 남는다.
 * - 수집 기간(오늘부터 거꾸로 N년 등)은 늘 이 보관 시작일보다 뒤에서 시작하므로, 지운 자료를 다시 받지 않는다.
 * - 처음부터 더 짧게 모으기로 한 자료(나라장터 참가업체 전체 명단 5년)는 그 기간을 보관 기간으로 쓴다.
 * 새로 쌓는 저장소도 keepFrom()으로 자를 것.
 */
export const RETAIN_YEARS = 10;

/** 올해(KST) 연도 */
export const kstYear = (now = Date.now()) => new Date(now + 9 * 3600e3).getUTCFullYear();

/** 보관 시작 연도: 이 해 1월 1일 이후 자료만 남긴다 (2027년 → 2017) */
export const keepFromYear = (years = RETAIN_YEARS, now = Date.now()) => kstYear(now) - years;

/** 보관 시작일 YYYY-MM-DD (2027년 → "2017-01-01") */
export const keepFrom = (years = RETAIN_YEARS, now = Date.now()) => `${keepFromYear(years, now)}-01-01`;

/** 보관 시작일 YYYYMMDD (주·달 파일 이름 비교용) */
export const keepFromYmd = (years = RETAIN_YEARS, now = Date.now()) => keepFrom(years, now).replace(/-/g, "");

/** 날짜가 보관 기간 안인가. 날짜는 YYYY(해 파일)·YYYY-MM(달 파일)·YYYY-MM-DD·YYYYMMDD·일시 모두 받는다.
 * 해·달만 있으면 그 해·달의 마지막 날로 본다 (보관 시작 해의 파일은 남긴다). 날짜를 모르면 남긴다 */
export function isKept(date: string | undefined, years = RETAIN_YEARS, now = Date.now()): boolean {
  const d = (date ?? "").replace(/[^\d]/g, "").slice(0, 8);
  if (d.length < 4) return true;
  return d.padEnd(8, "9") >= keepFromYmd(years, now);
}
