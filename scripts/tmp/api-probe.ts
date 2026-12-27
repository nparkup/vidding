// 임시: apis.data.go.kr 연결 상태를 30초마다 10분 동안 (PR 전 삭제)
const KEY = process.env.KEY ?? "";
const day = new Date(Date.now() + 9 * 3600e3 - 86400e3).toISOString().slice(0, 10).replace(/-/g, "");
const url = `https://apis.data.go.kr/1230000/ao/PubDataOpnStdService/getDataSetOpnStdBidPblancInfo?${new URLSearchParams({ serviceKey: KEY, type: "json", numOfRows: "1", pageNo: "1", bidNtceBgnDt: `${day}0000`, bidNtceEndDt: `${day}2359` })}`;
(async () => {
  const ip = await fetch("https://api.ipify.org").then((r) => r.text()).catch(() => "?");
  console.log(`러너 IP ${ip}`);
  for (let i = 0; i < 20; i++) {
    const t = Date.now();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      const s = await r.text();
      console.log(`${new Date().toISOString()} HTTP ${r.status} ${Date.now() - t}ms ${s.slice(0, 120).replace(/\s+/g, " ")}`);
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      console.log(`${new Date().toISOString()} 예외 ${err.message} ${err.cause?.code ?? ""} ${Date.now() - t}ms`);
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
})();
