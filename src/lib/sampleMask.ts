/** 예시 화면(메인·보고서 샘플)에 실제 공고를 쓸 때 거르는 규칙 */

/** 예시 화면에 쓰지 않을 공고명 ("AI·인공지능"이 들어간 공고명은 쓰지 않는다, 사이트 문구 규칙) */
export const NO_SAMPLE = /(^|[^A-Za-z])AI([^A-Za-z]|$)|인공지능/i;

/** 학교 이름을 "OOO 초등학교"처럼 가린다. "기초·최초·당초" 같은 낱말은 건드리지 않는다 */
export function maskSchool(text: string): string {
  return text.replace(/(^|[\s(])([가-힣]{1,6}?)(초등학교|초|중학교|고등학교)(?=[\s)]|$)/g, (m, pre: string, name: string, kind: string) => {
    if (kind === "초" && /^(기|최|당|연|월|년)$/.test(name)) return m;
    const label = kind === "초" || kind === "초등학교" ? "초등학교" : kind;
    return `${pre}OOO ${label}`;
  }).replace(/(^|[\s(])([가-힣]{1,6}?)고(?=\s)/g, (m, pre: string, name: string) => {
    // "초월고 고교학점제"처럼 줄인 고등학교 이름. "최고·공고·광고·창고·재고" 같은 낱말(앞 글자로 판단)은 건드리지 않는다
    if (/(최|제|재|공|참|광|경|보|특|신|사|원|수|마|입|출|금|잔|창|재)$/.test(name)) return m;
    return `${pre}OOO 고등학교`;
  });
}
