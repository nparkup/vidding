// 임시: 러너 IP별 apis.data.go.kr 연결 (PR 전 삭제)
(async () => {
  const ip = await fetch("https://api.ipify.org").then((r) => r.text()).catch(() => "?");
  for (let i = 0; i < 6; i++) {
    const t = Date.now();
    try {
      const r = await fetch("https://apis.data.go.kr/1230000/ao/PubDataOpnStdService/getDataSetOpnStdBidPblancInfo", { signal: AbortSignal.timeout(15_000) });
      console.log(`IP ${ip} ${new Date().toISOString()} HTTP ${r.status} ${Date.now() - t}ms`);
    } catch (e) {
      console.log(`IP ${ip} ${new Date().toISOString()} 예외 ${(e as Error).message} ${(e as { cause?: { code?: string } }).cause?.code ?? ""}`);
    }
    await new Promise((r) => setTimeout(r, 10_000));
  }
  for (const h of ["https://www.data.go.kr/", "https://www.g2b.go.kr/", "https://apis.data.go.kr/"]) {
    const t = Date.now();
    try { const r = await fetch(h, { signal: AbortSignal.timeout(15_000) }); console.log(`IP ${ip} ${h} HTTP ${r.status} ${Date.now() - t}ms`); }
    catch (e) { console.log(`IP ${ip} ${h} 예외 ${(e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message}`); }
  }
})();
