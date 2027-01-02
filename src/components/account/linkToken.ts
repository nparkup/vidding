/** 메일 링크의 값(#t=). 읽자마자 주소창에서 지워 방문 기록·화면 공유에 남지 않게 한다 */
export function takeLinkToken(): string {
  const t = /^#t=([0-9a-f]{48})$/.exec(window.location.hash)?.[1] ?? "";
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
  return t;
}
