/**
 * 새로 정하는 비밀번호가 추측하기 쉬운지 본다 (OWASP ASVS 5.0 6.1.2·6.2.4·6.2.11·6.2.12). 글자 조합 규칙은 src/lib/password.ts.
 *
 * 1) 서비스 이름이나 본인 이메일·사업자번호·연락처가 들어간 비밀번호, 같은 글자만 되풀이한 비밀번호
 * 2) 다른 사이트에서 유출된 비밀번호 목록(Have I Been Pwned). 비밀번호는 보내지 않는다: SHA-1 지문 40자리 중 앞 5자리만 보내
 *    그 5자리로 시작하는 지문 수백 개를 받아 여기서 맞춰 본다. 그쪽에 닿지 못하면 1)과 흔한 비밀번호 목록만으로 판단한다
 */
const SERVICE = ["bidmatrix", "bidmate", "vidding", "비드매트릭스"];
const COMMON = ["password", "passw0rd", "password1", "qwer1234", "qwerty123", "asdf1234", "1q2w3e4r", "q1w2e3r4", "zxcv1234", "abcd1234", "abc12345", "admin1234", "test1234", "iloveyou1", "welcome1"];

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9가-힣]/g, "");

/** 쉬운 비밀번호면 안내 문구, 아니면 "" */
export async function weakPassword(pw: string, who: { email?: string; bizno?: string; phone?: string }): Promise<string> {
  const p = plain(pw);
  if (SERVICE.some((w) => p.includes(w))) return "비밀번호에 서비스 이름을 넣을 수 없습니다. 다르게 정해 주세요.";
  const local = plain((who.email ?? "").split("@")[0]);
  const digits = (s = "") => s.replace(/\D/g, "");
  const own = [local, digits(who.bizno), digits(who.phone).slice(-8)].filter((x) => x.length >= 4);
  if (own.some((w) => p.includes(w))) return "비밀번호에 이메일 아이디, 사업자등록번호, 연락처를 넣을 수 없습니다. 다르게 정해 주세요.";
  if (new Set(p).size < 4 || COMMON.includes(p)) return "너무 쉬운 비밀번호입니다. 다르게 정해 주세요.";
  return (await leaked(pw)) ? "다른 사이트에서 유출된 적이 있는 비밀번호입니다. 다르게 정해 주세요." : "";
}

async function leaked(pw: string): Promise<boolean> {
  try {
    const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(pw))), (x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
    const r = await fetch(`https://api.pwnedpasswords.com/range/${h.slice(0, 5)}`, { headers: { "Add-Padding": "true" }, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return false;
    const rest = h.slice(5);
    // 한 줄이 "나머지 35자리:횟수". 횟수 0 은 자리 채우기용 가짜 줄
    return (await r.text()).split("\n").some((l) => { const [k, n] = l.trim().split(":"); return k === rest && Number(n) > 0; });
  } catch { return false; }
}
