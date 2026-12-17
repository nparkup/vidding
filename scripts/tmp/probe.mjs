// 임시 확인용 (PR 전에 지움): 누리장터·국방전자조달 개찰 자료에 기초금액·예정가격이 있는지
const NK = process.env.DATA_GO_KR_SERVICE_KEY, DK = process.env.D2B_SERVICE_KEY || NK;
async function get(url) { try { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); return await r.text(); } catch (e) { return "ERR " + e; } }
const nuri = async (svc, op, p) => { const qs = new URLSearchParams({ serviceKey: NK, type: "json", pageNo: "1", numOfRows: "5", ...p }); return get(`https://apis.data.go.kr/1230000/ao/${svc}/${op}?${qs}`); };
const d2b = async (path, p) => { const qs = new URLSearchParams({ serviceKey: DK, pageNo: "1", numOfRows: "3", ...p }); return get(`https://apis.data.go.kr/1690000/${path}?${qs}`); };
const show = (label, t, n = 2500) => console.log(`\n===== ${label} =====\n${String(t).slice(0, n)}`);
const wk = { inqryDiv: "1", inqryBgnDt: "202511010000", inqryEndDt: "202511072359" };
const res = await nuri("PrvtScsbidInfoService", "getPrvtOpengResultListInfo", wk);
show("nuri result list", res, 4000);
let it; try { const j = JSON.parse(res); const items = j.response.body.items; it = (Array.isArray(items) ? items : items.item ?? [])[0]; } catch {}
if (it) {
  const q = { bidNtceNo: it.bidNtceNo, bidNtceOrd: it.bidNtceOrd ?? "000", rbidNo: it.rbidNo ?? "000" };
  for (const op of ["getPrvtOpengResultListInfoOpengCompt", "getPrvtOpengResultListInfoPreparPcDetail", "getPrvtOpengResultListInfoServcPreparPcDetail", "getPrvtOpengResultListInfoThngPreparPcDetail", "getPrvtOpengResultListInfoCnstwkPreparPcDetail", "getPrvtOpengResultListInfoFailing", "getPrvtOpengResultListInfoRebid"]) show("nuri " + op, await nuri("PrvtScsbidInfoService", op, { ...q, inqryDiv: "2" }), 2000);
  for (const op of ["getPrvtBidPblancListInfoServc", "getPrvtBidPblancListInfoBsisAmount", "getPrvtBidPblancListInfoServcBsisAmount"]) show("nuri bid " + op, await nuri("PrvtBidNtceService", op, { inqryDiv: "2", bidNtceNo: it.bidNtceNo }), 2500);
}
show("nuri bid servc week", await nuri("PrvtBidNtceService", "getPrvtBidPblancListInfoServc", wk), 3000);
show("nuri scsbid list", await nuri("PrvtScsbidInfoService", "getPrvtScsbidListSttusServc", wk), 2000);
show("nuri cntrct", await nuri("PrvtCntrctInfoService", "getPrvtCntrctInfoList", wk), 3000);
const m = { opengDateBegin: "20250601", opengDateEnd: "20250630" };
show("d2b dmstc result", await d2b("BidResultInfoService/getDmstcCmpetBidResultList", m), 4000);
show("d2b fclty result", await d2b("BidResultInfoService/getFcltyCmpetBidResultList", m), 4000);
show("d2b dmstc notice past", await d2b("BidPblancInfoService/getDmstcCmpetBidPblancList", m), 3000);
show("d2b fclty notice past", await d2b("BidPblancInfoService/getFcltyCmpetBidPblancList", m), 3000);
show("d2b dmstc cntrct", await d2b("CntrctInfoService/getDmstcCntrctInfoList", { cntrctDateBegin: "20250601", cntrctDateEnd: "20250610" }), 3000);
show("d2b fclty cntrct", await d2b("CntrctInfoService/getFcltyCntrctInfoList", { cntrctDateBegin: "20250601", cntrctDateEnd: "20250610" }), 3000);
