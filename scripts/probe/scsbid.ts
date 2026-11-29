// 임시: 낙찰정보서비스 항목 확인 (PR 전에 지운다)
import { r2BucketBytes, r2Get } from "../awards/r2";
const KEY = process.env.DATA_GO_KR_SERVICE_KEY!;
const B = "https://apis.data.go.kr/1230000";
async function call(path: string, op: string, p: Record<string, string>) {
  const qs = new URLSearchParams({ serviceKey: KEY, type: "json", numOfRows: "5", pageNo: "1", ...p });
  try {
    const r = await fetch(`${B}${path}/${op}?${qs}`, { signal: AbortSignal.timeout(60000) });
    const t = await r.text();
    let j: any; try { j = JSON.parse(t); } catch { return { op, err: t.slice(0, 200) }; }
    const body = j.response?.body; const raw = body?.items;
    const items = !raw ? [] : Array.isArray(raw) ? raw : raw.item ? [].concat(raw.item) : [];
    return { op, code: j.response?.header?.resultCode, msg: j.response?.header?.resultMsg, total: body?.totalCount, auth: j.OpenAPI_ServiceResponse?.cmmMsgHeader, items };
  } catch (e) { return { op, err: String(e) }; }
}
const wk = { inqryDiv: "1", inqryBgnDt: "202611160000", inqryEndDt: "202611222359" };
const wk2 = { ...wk, inqryDiv: "2" };
function show(r: any, n = 2) {
  console.log(`\n=== ${r.op} code=${r.code} total=${r.total} ${r.msg ?? ""} ${r.err ?? ""} ${r.auth ? JSON.stringify(r.auth) : ""}`);
  for (const i of (r.items ?? []).slice(0, n)) console.log(JSON.stringify(i));
}
(async () => {
  const S = "/as/ScsbidInfoService";
  for (const op of ["Servc", "Cnstwk", "Thng", "Frgcpt"]) {
    show(await call(S, `getOpengResultListInfo${op}`, wk), 3);
    show(await call(S, `getOpengResultListInfo${op}`, wk2), 1);
  }
  show(await call(S, "getScsbidListSttusServc", wk), 1);
  show(await call(S, "getScsbidListSttusFrgcpt", wk), 2);
  show(await call(S, "getOpengResultListInfoFrgcptPreparPcDetail", wk), 2);
  for (const op of ["getOpengResultListInfoFailing", "getOpengResultListInfoRebid", "getOpengResultListInfoFailingServc", "getOpengResultListInfoServcFailing"]) show(await call(S, op, wk), 2);
  show(await call("/ad/BidPublicInfoService02", "getBidPblancListInfoFrgcpt02", wk), 1);
  // 유찰 공고 하나 순위 + 낙찰 공고 순위 비고
  const sv = await call(S, "getOpengResultListInfoServc", { ...wk, numOfRows: "200" });
  const states: Record<string, number> = {};
  for (const i of sv.items ?? []) states[i.progrsDivCdNm] = (states[i.progrsDivCdNm] ?? 0) + 1;
  console.log("\n진행구분 분포(용역 200건):", JSON.stringify(states));
  const fail = (sv.items ?? []).find((i: any) => i.progrsDivCdNm === "유찰");
  if (fail) show(await call(S, "getOpengResultListInfoOpengCompt", { bidNtceNo: fail.bidNtceNo, bidNtceOrd: fail.bidNtceOrd, numOfRows: "10" }), 5);
  const done = (sv.items ?? []).filter((i: any) => Number(i.prtcptCnum) > 3).slice(0, 3);
  for (const d of done) { const r = await call(S, "getOpengResultListInfoOpengCompt", { bidNtceNo: d.bidNtceNo, bidNtceOrd: d.bidNtceOrd, numOfRows: "8" }); show(r, 8); }
  // rmrk 분포: 공사 공고 몇 개
  const cn = await call(S, "getOpengResultListInfoCnstwk", { ...wk, numOfRows: "30" });
  const rm: Record<string, number> = {};
  for (const d of (cn.items ?? []).slice(0, 20)) {
    const r: any = await call(S, "getOpengResultListInfoOpengCompt", { bidNtceNo: d.bidNtceNo, bidNtceOrd: d.bidNtceOrd, numOfRows: "10" });
    for (const i of r.items ?? []) rm[String(i.rmrk ?? "")] = (rm[String(i.rmrk ?? "")] ?? 0) + 1;
  }
  console.log("\n공사 1~10위 비고 분포:", JSON.stringify(rm));
  console.log("\nR2 bytes", await r2BucketBytes());
  const rs = await r2Get("rank-state.json");
  if (rs) { const s = JSON.parse(rs.toString()); const w = Object.values(s.weeks) as any[]; console.log("rank weeks", w.length, "done", w.filter((x) => x.awardAt).length, "bids", w.reduce((a, x) => a + x.bids, 0), "bytes", w.reduce((a, x) => a + x.bytes, 0), "days", JSON.stringify(Object.entries(s.days).slice(-5))); }
  const m = await r2Get("manifest.json");
  if (m) { const j = JSON.parse(m.toString()); const raw = Object.entries(j.raw) as any[]; const byKind: Record<string, [number, number, number]> = {}; for (const [k, v] of raw) { const kk = k.split("/")[1]; const b = byKind[kk] ?? (byKind[kk] = [0, 0, 0]); b[0]++; b[1] += v.bytes; b[2] += v.calls; } console.log("raw by kind [files,bytes,calls]", JSON.stringify(byKind)); }
  const meta = await r2Get("stats/meta.json"); if (meta) console.log("meta", meta.toString().slice(0, 600));
})();
