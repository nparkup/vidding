/**
 * 주소의 동작 이름 규칙 (OWASP ASVS 5.0 15.3.7: 같은 이름을 되풀이하거나 여러 동작을 섞어 검사를 피하는 일 막기).
 * 동작은 주소의 이름(?account=…, ?bizno=…)으로 정하므로, 한 요청에 둘을 섞으면 앞 검사(차단 IP·요청 한도)와 실제 처리가
 * 서로 다른 동작을 볼 수 있다. 정해 둔 조합만 받고 나머지는 거절한다. 새 동작을 만들면 ROUTES 에 더한다.
 */
const ROUTES = [
  "account", "admin", "adminlogin", "members", "smartro-return", "mailing", "mailoff", "aisheet", "relate", "likelycheck", "perfcheck", "reqcheck", "sheetverify",
  "awards", "awardmeta", "find", "corps", "perf", "ntce", "patents", "opening", "bidinfo", "trial", "config", "presence", "pv", "health", "ipcheck",
];
/** 사업자번호(bizno)는 혼자면 기업 조회이고, 아래 동작에서는 대상 번호로 쓴다 */
const WITH_BIZNO = ["admin", "members", "perf"];

export function badQuery(url: URL): boolean {
  const on = ROUTES.filter((k) => url.searchParams.has(k));
  // 간편 로그인 복귀 주소에는 동작 이름을 붙일 수 없다. 제공자가 붙이는 값(code·state 등)은 그대로 둔다
  if (url.pathname.startsWith("/oauth/")) return on.length > 0;
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length || on.length > 1) return true;
  return on.length === 1 && url.searchParams.has("bizno") && !WITH_BIZNO.includes(on[0]);
}
