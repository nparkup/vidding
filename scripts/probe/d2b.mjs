// probe r12
const KEY = process.env.D2B_SERVICE_KEY || process.env.DATA_GO_KR_SERVICE_KEY;
const B = "https://apis.data.go.kr/1690000/";
const DROP = /^(rptrKore|chargerNm|chargerCttpc)$/;
let calls = 0;
console.log("키 형식: 길이", KEY.length, "16진수", /^[0-9a-f]+$/.test(KEY), "%포함", KEY.includes("%"), "+/=포함", /[+\/=]/.test(KEY));
async function call(path, params) {
  const u = new URL(B + path);
  u.searchParams.set("serviceKey", KEY);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  calls++;
  const t0 = Date.now();
  let txt = "";
  try { const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); txt = await r.text(); } catch (e) { return { err: String(e) }; }
  const ms = Date.now() - t0;
  const code = (txt.match(/<resultCode>([^<]*)/) || [])[1] ?? (txt.match(/"resultCode"\s*:\s*"([^"]*)/) || [])[1];
  const msg = (txt.match(/<resultMsg>([^<]*)/) || txt.match(/<returnAuthMsg>([^<]*)/) || txt.match(/<errMsg>([^<]*)/) || [])[1];
  const total = +((txt.match(/<totalCount>(\d+)/) || [])[1] ?? -1);
  const items = [...txt.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].filter((x) => !DROP.test(x[1])).map((x) => [x[1], x[2]])));
  return { code, msg, total, items, ms, bytes: txt.length, head: items.length ? undefined : txt.slice(0, 300) };
}
const show = (label, r) => console.log(`${label}: code=${r.code} msg=${r.msg} total=${r.total} items=${r.items?.length} ${r.ms}ms ${r.bytes}B${r.err ? " ERR " + r.err : ""}${r.head ? " HEAD " + r.head.replace(/\s+/g, " ") : ""}`);
const sample = (label, r, n = 1) => r.items?.slice(0, n).forEach((it, i) => console.log(`  ${label}#${i} ` + JSON.stringify(Object.fromEntries(Object.entries(it).map(([k, v]) => [k, v.slice(0, 60)])))));
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const now = new Date();
const ago = (days) => ymd(new Date(now.getTime() - days * 864e5));
const ahead = (days) => ymd(new Date(now.getTime() + days * 864e5));
const wins = { "7일": [ago(7), ymd(now)], "30일": [ago(30), ymd(now)], "1년": [ago(365), ymd(now)], "2016-03": ["20160301", "20160331"], "2020-03": ["20200301", "20200331"], "2010-03": ["20100301", "20100331"] };
const out = {};
async function lists(svc, op, b, e, extra = {}, winKeys = Object.keys(wins)) {
  for (const w of winKeys) {
    const r = await call(`${svc}/${op}`, { pageNo: 1, numOfRows: 100, [b]: wins[w][0], [e]: wins[w][1], ...extra });
    show(`${op} ${w}`, r);
    if (w === "30일" || (w === "1년" && !out[op])) { if (r.items?.length) out[op] = r.items; sample(op, r, 2); }
  }
}
// 0. 대조: 이미 쓰는 나라장터 API로 키 자체 확인
{ const u = new URL("https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/getBidPblancListInfoServc02"); u.searchParams.set("serviceKey", KEY); for (const [k,v] of Object.entries({pageNo:1,numOfRows:1,inqryDiv:1,inqryBgnDt:ago(1)+"0000",inqryEndDt:ymd(now)+"2359",type:"json"})) u.searchParams.set(k,v); const t = await (await fetch(u)).text(); console.log("대조 나라장터:", t.slice(0,200)); }
// 0b. http 로도
{ const u = "http://apis.data.go.kr/1690000/CodeInqireService/getOrntCodeList?serviceKey="+KEY+"&pageNo=1&numOfRows=5"; const t = await (await fetch(u)).text(); console.log("http 코드:", t.slice(0,300)); }
// 0d. 센터 안내 주소 그대로
{ const crypto = await import("node:crypto"); console.log("키 해시", crypto.createHash("sha256").update(KEY).digest("hex"), "D2B키 따로", !!process.env.D2B_SERVICE_KEY);
  const u = `https://apis.data.go.kr/1690000/BidPblancInfoService/getOutnatnCmpetBidPblancDetail?serviceKey=${KEY}&pageNo=1&numOfRows=10&pblancYear=2025&pblancNo=ELA0027&pblancOdr=1&dcsNo=DBAL5004&groupNo=001`;
  const t = await (await fetch(u)).text(); console.log("센터주소:", t.replace(/\s+/g," ").slice(0,400)); }
// 0c. 키 넣는 방식 변형
{ const base="https://apis.data.go.kr/1690000/CodeInqireService/getOrntCodeList";
  const vars = { "ServiceKey": `${base}?ServiceKey=${KEY}&pageNo=1&numOfRows=3`, "serviceKey-upper": `${base}?serviceKey=${KEY.toUpperCase()}&pageNo=1&numOfRows=3`, "type=json": `${base}?serviceKey=${KEY}&pageNo=1&numOfRows=3&type=json`, "_type=json": `${base}?serviceKey=${KEY}&pageNo=1&numOfRows=3&_type=json`, "header": base+"?pageNo=1&numOfRows=3", "입찰공고 ServiceKey": `https://apis.data.go.kr/1690000/BidPblancInfoService/getDmstcCmpetBidPblancList?ServiceKey=${KEY}&pageNo=1&numOfRows=2&anmtDateBegin=${ago(7)}&anmtDateEnd=${ymd(now)}`, "입찰공고 서비스명만": `https://apis.data.go.kr/1690000/BidPblancInfoService?serviceKey=${KEY}` };
  for (const [k,u] of Object.entries(vars)) { const t = await (await fetch(u, k==="header"?{headers:{Authorization:"Infuser "+KEY, serviceKey: KEY}}:{})).text(); console.log("변형", k, ":", t.replace(/\s+/g," ").slice(0,260)); } }
// 1. 코드
{ const r = await call("CodeInqireService/getOrntCodeList", { pageNo: 1, numOfRows: 1000 }); show("발주기관코드", r); sample("code", r, 5); }
// 2. 입찰공고
console.log("== 입찰공고 (공고일자 기준)");
await lists("BidPblancInfoService", "getDmstcCmpetBidPblancList", "anmtDateBegin", "anmtDateEnd");
await lists("BidPblancInfoService", "getFcltyCmpetBidPblancList", "anmtDateBegin", "anmtDateEnd");
await lists("BidPblancInfoService", "getOutnatnCmpetBidPblancList", "opengDateBegin", "opengDateEnd", {}, ["30일", "1년"]);
console.log("== 개찰일 미래(진행 중) 공고");
for (const op of ["getDmstcCmpetBidPblancList", "getFcltyCmpetBidPblancList"]) { const r = await call(`BidPblancInfoService/${op}`, { pageNo: 1, numOfRows: 100, opengDateBegin: ymd(now), opengDateEnd: ahead(60) }); show(`${op} 개찰 오늘~60일`, r); }
for (const op of ["getDmstcOthbcVltrnNtatPlanList", "getFcltyOthbcVltrnNtatPlanList"]) { const r = await call(`BidPblancInfoService/${op}`, { pageNo: 1, numOfRows: 100, prqudoPresentnClosDateBegin: ago(30), prqudoPresentnClosDateEnd: ahead(30) }); show(`${op} 견적마감 ±30일`, r); sample(op, r, 1); }
// g2b 중복
for (const op of ["getDmstcCmpetBidPblancList", "getFcltyCmpetBidPblancList"]) { const it = out[op] || []; console.log(`${op} G2B공고번호 있는 비율 ${it.filter((x) => x.g2bPblancNo).length}/${it.length}`); }
// 상세
const d = (out.getDmstcCmpetBidPblancList || [])[0];
if (d) { const r = await call("BidPblancInfoService/getDmstcCmpetBidPblancDetail", { demandYear: d.demandYear, orntCode: d.orntCode, dcsNo: d.dcsNo, pblancNo: d.pblancNo, pblancOdr: d.pblancOdr }); show("국내 공고 상세", r); sample("dDetail", r);
  const r2 = await call("BidPblancInfoService/getDmstcCmpetBidPblancItem", { demandYear: d.demandYear, orntCode: d.orntCode, dcsNo: d.dcsNo, numOfRows: 50 }); show("국내 품목명세서", r2); sample("item", r2); }
const f = (out.getFcltyCmpetBidPblancList || [])[0];
if (f) { const r = await call("BidPblancInfoService/getFcltyCmpetBidPblancDetail", { pblancYear: (f.pblancDate || "").slice(0, 4) || f.pblancYear, pblancSeCode: f.pblancSeCode, pblancNo: f.pblancNo, pblancOdr: f.pblancOdr, cntrwkNo: f.cntrwkNo, orntCode: f.orntCode }); show("시설 공고 상세", r); sample("fDetail", r); }
// 3. 입찰결과
console.log("== 입찰결과 (개찰일자 기준)");
await lists("BidResultInfoService", "getDmstcCmpetBidResultList", "opengDateBegin", "opengDateEnd");
await lists("BidResultInfoService", "getFcltyCmpetBidResultList", "opengDateBegin", "opengDateEnd");
await lists("BidResultInfoService", "getDmstcOthbcVltrnNtatResultList", "ntatComptDateBegin", "ntatComptDateEnd", {}, ["30일", "1년", "2016-03"]);
await lists("BidResultInfoService", "getFcltyOthbcVltrnNtatResultList", "ntatComptDateBegin", "ntatComptDateEnd", {}, ["30일", "1년", "2016-03"]);
const rd = (out.getDmstcCmpetBidResultList || []).find((x) => /낙찰/.test(x.bidResult || "")) || (out.getDmstcCmpetBidResultList || [])[0];
if (rd) { const p = { dcsNo: rd.dcsNo, demandYear: rd.demandYear, iemNo: rd.iemNo, opengDate: rd.opengDate, orntCode: rd.orntCode };
  const m = await call("BidResultInfoService/getDmstcCmpetBidResultMnufList", { ...p, numOfRows: 500 }); show("국내 참가업체", m); sample("mnuf", m, 3); console.log(`  참가업체 수 ${m.total}`);
  const b = await call("BidResultInfoService/getDmstcCmpetBidResultBsicList", { ...p, numOfRows: 50 }); show("국내 복수예비가격", b); sample("bsic", b, 2);
  const dt = await call("BidResultInfoService/getDmstcCmpetBidResultDetail", { ...p, pblancNo: rd.pblancNo, pblancOdr: rd.pblancOdr }); show("국내 결과 상세", dt); sample("rDetail", dt); }
// 참가업체 수 분포 (국내 5건)
const cnts = [];
for (const x of (out.getDmstcCmpetBidResultList || []).slice(1, 6)) { const m = await call("BidResultInfoService/getDmstcCmpetBidResultMnufList", { dcsNo: x.dcsNo, demandYear: x.demandYear, iemNo: x.iemNo, opengDate: x.opengDate, orntCode: x.orntCode, numOfRows: 1 }); cnts.push(m.total); }
console.log("국내 참가업체 수 표본", cnts.join(","));
const rf = (out.getFcltyCmpetBidResultList || [])[0];
if (rf) { const m = await call("BidResultInfoService/getFcltyCmpetBidResultMnufList", { orntCode: rf.orntCode, cntrwkNo: rf.cntrwkNo, ntatPlanDate: rf.opengDate, numOfRows: 500 }); show("시설 참가업체", m); sample("fmnuf", m, 3);
  const b = await call("BidResultInfoService/getFcltyCmpetBidResultBsicList", { orntCode: rf.orntCode, cntrwkNo: rf.cntrwkNo, ntatPlanDate: rf.opengDate, numOfRows: 50 }); show("시설 복수예비가격", b); sample("fbsic", b, 2);
  const dt = await call("BidResultInfoService/getFcltyCmpetBidResultDetail", { cntrwkNo: rf.cntrwkNo, opengDate: rf.opengDate, orntCode: rf.orntCode, pblancNo: rf.pblancNo, pblancOdr: rf.pblancOdr }); show("시설 결과 상세", dt); sample("frDetail", dt); }
// 4. 계약
console.log("== 계약");
await lists("CntrctInfoService", "getDmstcCntrctInfoList", "cntrctDateBegin", "cntrctDateEnd", {}, ["30일", "1년", "2016-03", "2010-03"]);
await lists("CntrctInfoService", "getFcltyCntrctInfoList", "cntrctDateBegin", "cntrctDateEnd", {}, ["30일", "1년", "2016-03"]);
// 5. 조달계획
console.log("== 조달계획");
for (const op of ["getDmstcPrcurePlanList", "getFcltyPrcurePlanList"]) { const r = await call(`PrcurePlanInfoService/${op}`, { pageNo: 1, numOfRows: 100, orderPrearngeMtBegin: ymd(now).slice(0, 6), orderPrearngeMtEnd: ahead(180).slice(0, 6) }); show(`${op} 이번달~6개월`, r); sample(op, r, 1); }
console.log("총 호출", calls);
