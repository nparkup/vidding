/**
 * 공공데이터포털(apis.data.go.kr) 일시 장애 판정과 다시 부르기 간격.
 *
 * 2026-12-22~27 실측: GitHub Actions 에서 apis.data.go.kr 연결이 10초 넘게 안 되는 일(ConnectTimeout, "fetch failed")이
 * 하루 한두 번 있었고, 1~3초 쉬고 세 번만 부르던 수집이 그때마다 통째로 실패했다 (Pages 배포 7회, 국방 순위 채우기 5회).
 * 게이트웨이의 'HTTP 에러·서비스 시간 초과' 응답도 잠깐 뒤엔 정상으로 돌아온다. 키 오류·하루 한도 초과는 다시 불러도 같다.
 */

/** 실패 뒤 쉬는 시간 (차례대로). 빌드용은 모두 합쳐 약 1분 반까지 기다린다 */
export const BUILD_WAITS_MS = [2_000, 5_000, 10_000, 20_000, 40_000];

/** 게이트웨이 오류 응답(OpenAPI_ServiceResponse)의 사유 코드·글이 잠깐 끊긴 것인지.
 * 01 APPLICATION_ERROR · 04 HTTP_ERROR · 05 SERVICE_TIME_OUT 은 일시 장애,
 * 12 서비스 없음 · 20 접근 거부 · 22 하루 한도 초과 · 30 등록되지 않은 키 · 31 기한 만료 · 32 등록되지 않은 IP 는 다시 해도 같다 */
export function gatewayTransient(reasonCode: string | undefined, msg: string | undefined): boolean {
  const c = (reasonCode ?? "").trim();
  if (["01", "04", "05"].includes(c)) return true;
  if (["12", "20", "22", "30", "31", "32"].includes(c)) return false;
  const m = msg ?? "";
  if (/SERVICE_KEY|등록되지|LIMITED_NUMBER|ACCESS_DENIED|DEADLINE|UNREGISTERED|NO_OPENAPI/i.test(m)) return false;
  return /HTTP|TIME_?OUT|시간|APPLICATION|ROUTING|에러|ERROR/i.test(m);
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 쉬는 시간에 조금 흔들림을 섞는다 (여러 호출이 같은 순간에 다시 몰리지 않게) */
export const jitter = (ms: number) => ms + Math.floor(Math.random() * Math.min(1000, ms / 2));

/**
 * 공공데이터포털에 연결될 때까지 기다린다 (빌드·정기 수집 시작 전). 키 없이 불러 아무 응답이나 오면 연결된 것으로 본다.
 * 2026-12-27 실측: GitHub 러너에서 apis.data.go.kr 연결이 수십 분 안 되는 때가 있는데, 같은 시각 다른 러너(IP)는 연결됐다.
 * 그래서 시작 전에 maxMs 까지만 30초마다 확인하고, 돌아오지 않으면 false (Pages 는 새 러너로 다시 실행한다).
 */
export async function waitForDataGoKr(maxMs = 10 * 60_000, log: (s: string) => void = console.log): Promise<boolean> {
  const started = Date.now();
  for (let i = 0; ; i++) {
    try {
      await fetch("https://apis.data.go.kr/1230000/ao/PubDataOpnStdService/getDataSetOpnStdBidPblancInfo", { signal: AbortSignal.timeout(15_000) });
      if (i) log(`공공데이터포털 연결 돌아옴 (${Math.round((Date.now() - started) / 1000)}초 기다림)`);
      return true;
    } catch (e) {
      if (Date.now() - started > maxMs) { log(`공공데이터포털 연결 안 됨: ${Math.round(maxMs / 60_000)}분 기다렸으나 돌아오지 않음`); return false; }
      if (i === 0) log(`공공데이터포털 연결 안 됨 (${(e as Error).message} ${(e as { cause?: { code?: string } }).cause?.code ?? ""}): 30초마다 다시 확인 (최대 ${Math.round(maxMs / 60_000)}분)`);
      await sleep(30_000);
    }
  }
}
