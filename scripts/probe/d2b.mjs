// probe r13 임시: 나라장터 중복 여부
const KEY = process.env.D2B_SERVICE_KEY || process.env.DATA_GO_KR_SERVICE_KEY;
const NKEY = process.env.DATA_GO_KR_SERVICE_KEY;
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
const now = new Date(); const ahead = (n) => ymd(new Date(now.getTime() + n * 864e5));
const items = (t) => [...t.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => Object.fromEntries([...m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((x) => [x[1], x[2]])));
const g = [];
for (const op of ["getDmstcCmpetBidPblancList", "getFcltyCmpetBidPblancList"]) {
  const u = `https://apis.data.go.kr/1690000/BidPblancInfoService/${op}?serviceKey=${KEY}&pageNo=1&numOfRows=500&opengDateBegin=${ymd(now)}&opengDateEnd=${ahead(60)}`;
  const t = await (await fetch(u)).text(); const it = items(t); console.log(op, "rows", it.length, (t.match(/<totalCount>(\d+)/)||[])[1]);
  console.log(" pblancSe", JSON.stringify(it.reduce((a, x) => (a[x.pblancSe] = (a[x.pblancSe] || 0) + 1, a), {})));
  console.log(" cntrctMth", JSON.stringify(it.reduce((a, x) => (a[x.cntrctMth] = (a[x.cntrctMth] || 0) + 1, a), {})));
  console.log(" busiDivs", JSON.stringify(it.reduce((a, x) => (a[x.busiDivs] = (a[x.busiDivs] || 0) + 1, a), {})));
  g.push(...it.slice(0, 6).map((x) => x.g2bPblancNo));
}
for (const no of g) {
  for (const [div, extra] of [["2", `&bidNtceNo=${no}`]]) {
    const u = `https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/getBidPblancListInfoServc02?serviceKey=${NKEY}&pageNo=1&numOfRows=3&inqryDiv=${div}${extra}&type=json`;
    const t = await (await fetch(u)).text();
    let j; try { j = JSON.parse(t); } catch { console.log(no, "비JSON", t.slice(0, 150)); continue; }
    const b = j.response?.body; const its = b?.items || [];
    console.log(no, "나라장터 용역 total", b?.totalCount, its[0] ? JSON.stringify({ no: its[0].bidNtceNo, nm: its[0].bidNtceNm, org: its[0].ntceInsttNm, sys: its[0].bidNtceUrl?.slice(0, 80) }) : "");
  }
}
// 나라장터 공사·물품도
for (const no of g.slice(0, 12)) for (const op of ["getBidPblancListInfoCnstwk02", "getBidPblancListInfoThng02"]) {
  const u = `https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/${op}?serviceKey=${NKEY}&pageNo=1&numOfRows=3&inqryDiv=2&bidNtceNo=${no}&type=json`;
  const t = await (await fetch(u)).text(); let j; try { j = JSON.parse(t); } catch { continue; }
  const b = j.response?.body; if (+b?.totalCount) console.log(no, op, b.totalCount, b.items[0].bidNtceNo, b.items[0].bidNtceNm, b.items[0].bidNtceUrl?.slice(0, 80));
}
