/**
 * 국방전자조달·누리장터 '같은 사업 잇기': 같은 발주기관의 지난 개찰 가운데 이 공고와 같은 사업(해마다·차수마다 다시 내는 같은 일)을 고른다.
 * 나라장터(src/lib/awards/analysis.ts)의 구분어(differentProject)·형제 사업(siblingProject) 규칙을 그대로 쓰고,
 * 두 출처에 많은 공고명 틀을 더 걸러 낸다:
 *   - 관리번호(26F220-B, 26-GC-174, A303, (1750))는 해마다 바뀌므로 비교에서 뺀다 (같은 사업을 형제로 잘못 가르지 않게)
 *   - 관리번호 앞머리 부서 글자(26-A- ↔ 26-M-)나 공종(시설·전기·기계·소방·통신·철거·토양오염정화 등)이 다르면 다른 사업
 *   - 두 공고명이 서로 상대에 없는 낱말을 하나씩 이상 가지면 다른 사업 (제15보병사단 ↔ 제7보병사단, 함평 ↔ 고양,포천, 정비사업 설계자 ↔ CM)
 * 공고명 비교는 입찰 안내 틀 문구(업체 선정·입찰공고·용역 등)를 뺀 뒤 다이스 0.5 이상.
 *
 * 되짚어 보기(2026-12-18, 국방전자조달 최근 60일 개찰 1,682건, 기관 5년 개찰에서 찾음):
 *   참가 예상 기업(실제 1~5위가 후보 12곳에 든 비율) 같은 기관 최근 30건 5.0% → 같은 사업 8.9%, 1순위가 후보 상위 5곳에 든 비율 3.6 → 7.1%.
 *   1순위 투찰률은 같은 사업 직전 값이 가까운 공고 20건 가중 가운데값보다 오차가 커서(0.14 vs 0.09%p) 투찰률에는 쓰지 않는다.
 */
import { differentProject, siblingProject } from "./awards/analysis";
import { similarity, titleKey } from "./textSim";

/** 관리번호·괄호 번호: 26F220-B, 26-GC-174, (A303), C061, (1750), 26-신영-30-3 같은 앞머리 */
const CODE_RE = /\(?\b\d{2}[A-Z]{1,2}\d{2,4}(?:-[A-Z])?\)?|\(\s*[A-Z]{0,2}\d{3,5}\s*\)|\b[A-Z]{1,2}\d{3,5}(?![가-힣\d])|\b\d{2}-[A-Z]{1,2}-\d{1,4}(?![가-힣\d])/g;
/** 입찰 안내 틀 문구 (누리장터 공고명에 많다) */
const FRAME_RE = /(?:업체|사업자)?\s*선정(?:을\s*위한)?|(?:전자\s*)?입찰\s*공고|입찰|공고/g;

/** 비교용 공고명: 관리번호·틀 문구를 뺀다 */
export function projectTitle(title: string): string {
  return title.replace(CODE_RE, " ").replace(FRAME_RE, " ").replace(/\s+/g, " ").trim();
}

const WORK: [string, RegExp][] = [
  ["시설", /시설\s*공사|본공사|신축\s*공사|건축/], ["전기", /전기/], ["기계", /기계|설비/], ["소방", /소방/], ["통신", /통신|정보통신/],
  ["철거", /철거/], ["정화", /토양\s*오염|정화/], ["오수", /오수|하수|폐수/], ["감리", /감리|건설사업관리/], ["폐기물", /폐기물/], ["설계", /설계/],
];
const works = (t: string) => new Set(WORK.filter(([, re]) => re.test(t)).map(([k]) => k));
/** 내용이 없는 낱말 (부대 이름 가림·흔한 말) */
const GENERIC = /^(0+|00부대|부대|사업|일대|관련|기타|일반|연간|단가|구매|제조|납품|설치|정비|수리|보수|유지|관리|운영|신축|증축|개선|리모델링|용역|공사)$/;
const words = (t: string) => t.replace(/[()[\]{}<>'"‘’“”·,./_~-]/g, " ").split(/\s+/)
  .map((w) => w.replace(/^(19|20)?\d{2}(년도|년|학년도)$|^\d+(차|회|분기)$/, ""))
  .filter((w) => w.length >= 2 && !/^\d+$/.test(w) && !/^\d+(종|품목|건|개|대|개소|식)$/.test(w) && w !== "등");
/** 관리번호 앞머리 "26-A-", "(25-Z-021", "26-신영-" 의 가운데 글자 */
const OFFICE_RE = /(?:^|[(\s\[])\d{2}-([A-Z]{1,2}|[가-힣]{1,2})-/;

/**
 * 국방전자조달·누리장터 공고명 두 개가 다른 사업인지. 나라장터 규칙(구분어·사업 종류·형제 사업)에 더해
 * 두 공고명이 서로 상대에 없는 낱말을 하나씩 이상 가지면 다른 사업으로 본다(나라장터보다 엄격).
 * 누리장터는 조합 하나가 한 정비사업의 설계·CM·법무사·감정평가를 따로 내고, 국방전자조달은 부대·권역·현장만 바꾼 공고가 많다.
 * 한쪽에만 덧붙은 말(차수·연도·'통합' 등)은 같은 사업으로 둔다.
 */
export function srcDifferentProject(a: string, b: string): boolean {
  // 관리번호 앞머리의 기관·지역 글자 (26-A-…, (25-Z-021-1), 26-신영-…)가 서로 다르면 다른 발주 부서의 사업
  const ca = a.match(OFFICE_RE)?.[1], cb = b.match(OFFICE_RE)?.[1];
  if (ca && cb && ca !== cb) return true;
  const pa = projectTitle(a), pb = projectTitle(b);
  if (differentProject(pa, pb) || siblingProject(pa, pb)) return true;
  const wa = works(pa), wb = works(pb);
  if (wa.size && wb.size && ![...wa].some((k) => wb.has(k))) return true;
  const ta = words(pa), tb = words(pb);
  const ja = ta.join(""), jb = tb.join("");
  const onlyA = ta.filter((x) => !jb.includes(x)), onlyB = tb.filter((x) => !ja.includes(x));
  if (onlyA.length && onlyB.length) return true;
  // 한쪽 공고명이 관리번호·흔한 말뿐인데 다른 쪽에 고유 낱말이 있으면 같은 사업인지 알 수 없다
  const content = (ws: string[]) => ws.filter((x) => !GENERIC.test(x)).length;
  return (onlyA.length > 0 && !content(tb)) || (onlyB.length > 0 && !content(ta));
}

/** 이만큼 공고명이 닮아야 같은 사업 후보로 본다 (관리번호·틀 문구를 뺀 공고명 다이스) */
export const SAME_MIN = 0.5;
/** 예정가격·기준금액이 이 배수보다 차이 나면 다른 사업 */
const AMOUNT_RATIO = 3;

/**
 * 같은 기관 지난 개찰 가운데 같은 사업 (최근 개찰 먼저). rows 는 같은 기관 것만 넘긴다.
 * opened 가 target 의 개찰일 이후인 것과 같은 공고번호는 뺀다.
 */
export function sameProjectOf<T>(
  t: { no?: string; title: string; base?: number; opened?: string },
  rows: T[],
  of: { no: (r: T) => string; title: (r: T) => string; opened: (r: T) => string; base?: (r: T) => number | undefined },
): T[] {
  const k = titleKey(projectTitle(t.title));
  if (k.length < 2) return [];
  return rows
    .filter((r) => {
      if (t.no && of.no(r) === t.no) return false;
      if (t.opened && of.opened(r) >= t.opened) return false;
      const title = of.title(r);
      if (similarity(k, titleKey(projectTitle(title))) < SAME_MIN) return false;
      if (srcDifferentProject(t.title, title)) return false;
      const x = t.base, y = of.base?.(r);
      return !(x && y && x > 0 && y > 0 && Math.max(x, y) / Math.min(x, y) > AMOUNT_RATIO);
    })
    .sort((a, b) => of.opened(b).localeCompare(of.opened(a)));
}
