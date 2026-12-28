/**
 * 본문으로 받은 로그인 토큰 (화면과 중계 서버 도메인이 다를 때만, worker account.ts cookieMode).
 * 브라우저 저장소에 적지 않고 이 화면의 메모리에만 둔다: 새로고침하면 사라져 다시 로그인한다.
 * 운영 사이트(bidmatrix.co.kr ↔ api.bidmatrix.co.kr)는 HttpOnly 쿠키를 써서 이 값이 늘 비어 있다.
 */
let token = "";
export const memoryToken = () => token;
export function setMemoryToken(t: string) { token = t; }
