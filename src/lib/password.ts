/**
 * 회원 비밀번호 규칙 (사용자 요청 2026-12-28): 8~64자, 영문·숫자·특수문자를 모두 넣는다.
 * 화면(가입·비밀번호 변경·관리자 회원 등록)과 중계 서버(worker account.ts)가 같이 쓴다.
 * 새로 정할 때만 확인한다. 예전에 정한 비밀번호로도 그대로 로그인할 수 있다.
 */
export const PW_HINT = "영문·숫자·특수문자를 함께 넣어 8자 이상";
const SPECIAL = /[!-/:-@[-`{-~]/;

/** 규칙에 맞지 않으면 안내 문구, 맞으면 "" */
export function pwProblem(pw: string): string {
  if (pw.length < 8 || pw.length > 64) return "비밀번호는 8자 이상 64자 이하로 정해 주세요.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw) || !SPECIAL.test(pw)) return "비밀번호에 영문, 숫자, 특수문자(예: ! @ # $)를 모두 넣어 주세요.";
  return "";
}
