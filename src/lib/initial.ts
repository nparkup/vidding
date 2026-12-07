/** 가나다 색인: 이름 첫 글자 초성 묶음 (쌍자음은 홑자음에 합침, 영문·숫자 시작은 한 묶음) */
export const INITIALS = ["ㄱ", "ㄴ", "ㄷ", "ㄹ", "ㅁ", "ㅂ", "ㅅ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"] as const;
/** 영문·숫자로 시작하는 이름 묶음 키 */
export const INITIAL_ETC = "A-Z";
export const INITIAL_KEYS: readonly string[] = [...INITIALS, INITIAL_ETC];

// 유니코드 한글 음절 초성 19개 순서 → 묶음
const CHO = ["ㄱ", "ㄱ", "ㄴ", "ㄷ", "ㄷ", "ㄹ", "ㅁ", "ㅂ", "ㅂ", "ㅅ", "ㅅ", "ㅇ", "ㅈ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
const JAMO: Record<string, string> = { ㄲ: "ㄱ", ㄸ: "ㄷ", ㅃ: "ㅂ", ㅆ: "ㅅ", ㅉ: "ㅈ" };

/** 앞의 괄호 머리(예: (재), (주))를 뺀 이름. 가나다 색인·이름순 정렬에 쓴다 */
export function sortName(name: string): string {
  return name.replace(/^[\s([{（［【〔<「『]*(?:재단법인|사단법인|주식회사|재|사|주|유|합|사복)?[)\]}）］】〕>」』]\s*/, "").trim();
}

/** 이름의 색인 묶음. 앞의 괄호 머리·공백·기호는 건너뛴다. 해당 없으면 "" */
export function initialOf(name: string): string {
  const s = sortName(name);
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) return CHO[Math.floor((c - 0xac00) / 588)];
    if (INITIALS.includes(ch as (typeof INITIALS)[number])) return ch;
    if (JAMO[ch]) return JAMO[ch];
    if (/[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]/.test(ch)) return INITIAL_ETC;
    if (/[\s\p{P}\p{S}]/u.test(ch)) continue;
    return "";
  }
  return "";
}
