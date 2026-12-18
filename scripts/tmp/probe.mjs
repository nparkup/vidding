// 임시 확인용 (PR 전에 지움): 국방 결과 상세·복수예비가격 요청 변수, 누리장터 refAmt
const K = process.env.D2B_SERVICE_KEY || process.env.DATA_GO_KR_SERVICE_KEY, NK = process.env.DATA_GO_KR_SERVICE_KEY;
async function get(url) { for (let a = 0; a < 4; a++) { try { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); return await r.text(); } catch (e) { await new Promise((r) => setTimeout(r, 3000)); } } return "ERR"; }
const d2b = (op, p) => get(`https://apis.data.go.kr/1690000/BidResultInfoService/${op}?${new URLSearchParams({ serviceKey: K, pageNo: "1", numOfRows: "20", ...p })}`);
const items = (x) => [...x.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<(\w+)>([\s\S]*?)<\/\1>/g)].map((y) => [y[1], y[2]])));
const show = (l, t) => console.log(`\n== ${l} ==\n${String(t).replace(/^<\?xml[^>]*>/, "").slice(0, 900)}`);
const m = { opengDateBegin: "20251101", opengDateEnd: "20251110" };
const dl = items(await d2b("getDmstcCmpetBidResultList", { ...m, numOfRows: "60" })).filter((x) => x.bidResult === "낙찰").slice(0, 2);
const fl = items(await d2b("getFcltyCmpetBidResultList", { ...m, numOfRows: "60" })).filter((x) => x.bidResult === "낙찰").slice(0, 2);
for (const x of dl) {
  console.log("\n#### 국내", JSON.stringify(x));
  const od = x.opengDate || x.opengDt.slice(0, 8);
  const sets = {
    a: { dcsNo: x.dcsNo, demandYear: x.demandYear, iemNo: x.iemNo, opengDate: od, orntCode: x.orntCode },
    b: { demandYear: x.demandYear, orntCode: x.orntCode, dcsNo: x.dcsNo, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr },
    c: { ordrYear: x.demandYear, ric: x.orntCode, dcsnNumb: x.dcsNo, dmstItnb: x.iemNo, bidxDate: od },
  };
  for (const [k, p] of Object.entries(sets)) { show(`Detail ${k}`, await d2b("getDmstcCmpetBidResultDetail", p)); show(`Bsic ${k}`, await d2b("getDmstcCmpetBidResultBsicList", p)); }
  show("Mnuf a", await d2b("getDmstcCmpetBidResultMnufList", { ...sets.a, numOfRows: "999" }));
}
for (const x of fl) {
  console.log("\n#### 시설", JSON.stringify(x));
  const od = x.opengDate || x.opengDt.slice(0, 8);
  const sets = {
    a: { orntCode: x.orntCode, cntrwkNo: x.cntrwkNo, ntatPlanDate: od },
    b: { orntCode: x.orntCode, cntrwkNo: x.cntrwkNo, opengDate: od, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr },
    c: { dprtCode: x.orntCode, csrtNumb: x.cntrwkNo, benfPldt: od },
  };
  for (const [k, p] of Object.entries(sets)) { show(`Detail ${k}`, await d2b("getFcltyCmpetBidResultDetail", p)); show(`Bsic ${k}`, await d2b("getFcltyCmpetBidResultBsicList", p)); }
}
// 누리장터 refAmt: 공개 여부별 값 있는 공고 수
const nuri = (op, p) => get(`https://apis.data.go.kr/1230000/ao/PrvtBidNtceService/${op}?${new URLSearchParams({ serviceKey: NK, type: "json", pageNo: "1", numOfRows: "999", ...p })}`);
const cnt = {};
for (const op of ["getPrvtBidPblancListInfoServc", "getPrvtBidPblancListInfoCnstwk", "getPrvtBidPblancListInfoThng"]) {
  try {
    const j = JSON.parse(await nuri(op, { inqryDiv: "1", inqryBgnDt: "202512010000", inqryEndDt: "202512072359" }));
    const it = j.response.body.items; const xs = Array.isArray(it) ? it : it?.item ?? [];
    for (const x of xs) { const k = `${op.slice(-5)} open=${x.refAmtOpenYn} use=${x.refAmtUseYn} amt=${Number(x.refAmt) > 0 ? "있음" : "없음"}`; cnt[k] = (cnt[k] ?? 0) + 1; }
  } catch (e) { cnt[op] = "ERR " + e; }
}
console.log("\n누리 refAmt", JSON.stringify(cnt, null, 1));
