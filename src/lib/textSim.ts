/**
 * 공고명 비교 (서버·브라우저 공용, 외부 모듈 없음). 글자 두 개 묶음(바이그램) 다이스 계수.
 * 2026-12-09 TF-IDF 코사인과 되짚어 보기로 비교했으나 나라장터 같은 수요기관 낙찰률·국방전자조달·누리장터 투찰률 모두
 * 다이스 쪽 오차가 작거나 같아 다이스를 쓴다.
 */

/** 공고명 비교용: 연도·차수·괄호 기호·공백을 빼서 해마다 반복되는 같은 사업이 같은 이름이 되게 한다 */
export function titleKey(title: string) {
  return title
    .replace(/(19|20)\d{2}\s*(년도|년)?/g, "")
    .replace(/\d{2}\s*(년도|년)/g, "")
    .replace(/제?\d+\s*(차|회|분기)/g, "")
    .replace(/[\s()\[\]{}<>「」『』【】〔〕·,.\-_/'"‘’“”]/g, "");
}

/** 공고명 유사도: 두 글자 묶음(bigram)의 Dice 계수, 0~1 */
export function similarity(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ga = bigrams(a), gb = bigrams(b);
  let common = 0;
  for (const [g, c] of ga) common += Math.min(c, gb.get(g) ?? 0);
  return (2 * common) / (Math.max(1, a.length - 1) + Math.max(1, b.length - 1));
}

/**
 * 지난 개찰 가운데 공고명이 비슷한 것 (titleKey 다이스 0.4 이상, 비슷한 순 상위 top건).
 * 누리장터·국방전자조달 투찰률 기준 표본에 쓴다(같은 기관 → 출처 전체 순). 2026-12-09 되짚어 보기:
 * 국방전자조달 최근 30·60일 개찰 540·751건 1순위 낙찰율 오차 가운데값 1.73→1.23%p·1.76→1.58%p,
 * 누리장터(투찰률 있는 개찰 57건 중 29·35건) 9.87→8.29%p·9.00→7.13%p. TF-IDF 코사인은 같은 조건에서 다이스보다 오차가 컸다.
 */
export function similarTitled<T>(title: string, rows: T[], titleOf: (r: T) => string, top = 3, min = 0.4): T[] {
  const k = titleKey(title);
  if (k.length < 2) return [];
  const memo = new Map<string, number>();
  return rows
    .map((r) => { const t = titleOf(r); let s = memo.get(t); if (s === undefined) { s = similarity(k, titleKey(t)); memo.set(t, s); } return { r, s }; })
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s)
    .slice(0, top)
    .map((x) => x.r);
}

export function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  if (s.length === 1) m.set(s, 1);
  return m;
}

/**
 * 지난 개찰 가운데 이 공고와 가까운 k건. 거리 = 금액 차이(10배 차이가 2) + 공고명 다름(1 − 다이스) × 1.5 − 같은 기관 0.5.
 * 금액을 모르면 금액 항은 뺀다. 국방전자조달 낙찰율 기준 표본(최근 가중과 함께)에 쓴다.
 * 2026-12-09 되짚어 보기(국방 최근 60일 개찰 762건): 20건 + 90일 반감 가중이 1순위 낙찰율 오차 가운데값 1.52 → 0.26%p,
 * 0.5%p 안 36 → 63%, 10~90% 범위 적중 63 → 71%로 가장 좋았다.
 */
export function nearestOpenings<T>(
  t: { title: string; agency: string; base?: number },
  rows: T[],
  of: { title: (r: T) => string; agency: (r: T) => string; base: (r: T) => number | undefined },
  k = 20,
): T[] {
  const tk = titleKey(t.title);
  const lb = t.base && t.base > 0 ? Math.log10(t.base) : undefined;
  const memo = new Map<string, number>();
  return rows
    .map((r) => {
      const title = of.title(r);
      let s = memo.get(title);
      if (s === undefined) { s = similarity(tk, titleKey(title)); memo.set(title, s); }
      const b = of.base(r);
      const amt = lb !== undefined && b && b > 0 ? Math.abs(Math.log10(b) - lb) / 0.5 : 0;
      return { r, d: amt + (1 - s) * 1.5 - (of.agency(r) === t.agency ? 0.5 : 0) };
    })
    .sort((a, b) => a.d - b.d)
    .slice(0, k)
    .map((x) => x.r);
}
