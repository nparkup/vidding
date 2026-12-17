// 임시 확인용 (PR 전에 지움): 국방전자조달 사정율 표본 잇기 확인
import { d2bAssess, parseD2bXml } from "../../src/lib/nara/d2b";
const K = process.env.DATA_GO_KR_SERVICE_KEY!;
async function list(path: string, p: Record<string, string>) {
  const out: Record<string, string>[] = [];
  for (let page = 1; page < 30; page++) {
    const qs = new URLSearchParams({ serviceKey: K, pageNo: String(page), numOfRows: "500", ...p });
    let t = "";
    for (let a = 0; a < 5 && !t; a++) { try { t = await (await fetch(`https://apis.data.go.kr/1690000/${path}?${qs}`, { signal: AbortSignal.timeout(60000) })).text(); } catch { await new Promise((r) => setTimeout(r, 3000)); } }
    const r = parseD2bXml(t);
    out.push(...r.items);
    if (page * 500 >= r.total) break;
  }
  return out;
}
async function main() {
const ms = ["202509", "202510", "202511"];
const last = (m: string) => `${m}${new Date(+m.slice(0, 4), +m.slice(4), 0).getDate()}`;
const pd: Record<string, string>[] = [], pf: Record<string, string>[] = [], cd: Record<string, string>[] = [], cf: Record<string, string>[] = [];
for (const m of ["202507", "202508", ...ms]) {
  pd.push(...await list("BidPblancInfoService/getDmstcCmpetBidPblancList", { opengDateBegin: `${m}01`, opengDateEnd: last(m) }));
  pf.push(...await list("BidPblancInfoService/getFcltyCmpetBidPblancList", { opengDateBegin: `${m}01`, opengDateEnd: last(m) }));
}
for (const m of ms) {
  cd.push(...await list("CntrctInfoService/getDmstcCntrctInfoList", { cntrctDateBegin: `${m}01`, cntrctDateEnd: last(m) }));
  cf.push(...await list("CntrctInfoService/getFcltyCntrctInfoList", { cntrctDateBegin: `${m}01`, cntrctDateEnd: last(m) }));
}
console.log("공고", pd.length, pf.length, "계약", cd.length, cf.length, "경쟁 계약", cd.filter((x) => /경쟁/.test(x.cntrctMth ?? "")).length, cf.filter((x) => /경쟁/.test(x.cntrctMth ?? "")).length);
const all = new Set([...pd, ...pf].map((x) => (x.ornt ?? "").replace(/\s+/g, "")));
const r = d2bAssess(pd, pf, cd, cf, all);
console.log(r.log, JSON.stringify(r.all));
const top = Object.entries(r.assess).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
for (const [k, v] of top) console.log(k, v.length, v.slice(0, 6).map((x) => x[1]).join(" "));
const hist: Record<string, number> = {};
for (const v of Object.values(r.assess)) for (const x of v) { const b = Math.floor(x[1]); hist[b] = (hist[b] ?? 0) + 1; }
console.log("분포", JSON.stringify(hist));
}
main();
