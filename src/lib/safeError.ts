/**
 * 화면에 돌려줄 오류 문구 (OWASP ASVS 5.0 16.5.1). 우리가 쓴 한국어 안내만 그대로 보내고,
 * 라이브러리·외부 서버가 만든 문구(주소·키·내부 정보가 섞일 수 있다)는 일반 안내로 바꾼다.
 * 원래 내용은 서버 기록에 남긴다 (주소에 든 인증키 값은 가린다)
 */
export function safeError(e: unknown, fallback = "자료를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요."): string {
  const m = String((e as Error)?.message ?? e ?? "").slice(0, 200);
  if (/[가-힣]/.test(m) && !/https?:|[A-Za-z0-9+/=_-]{24,}/.test(m)) return m;
  console.error(`오류: ${m.replace(/([?&][\w-]*key=)[^&\s]+/gi, "$1***")}`);
  return fallback;
}
