// 임시: 공공구매 확인서 응답 항목 이름 확인 (공개 로그라 값은 길이만)
const KEY = process.env.KEY!;
const BASE = "https://apis.data.go.kr/B550598/smppCertInfo";
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, "");
for (const no of ["3493901700", "6078600093"]) for (const op of ["getFnrssList", "getDspsnList", "getDPrductList"]) {
  const r = await fetch(`${BASE}/${op}?${new URLSearchParams({ serviceKey: KEY, pageNo: "1", numOfRows: "3", bsnmNo: no, stdrDate: today })}`);
  const t = await r.text();
  const item = t.match(/<item>([\s\S]*?)<\/item>/)?.[1] ?? "";
  const fields = [...item.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => `${m[1]}(${m[2].length})`);
  console.log(no.slice(0, 3), op, t.match(/<resultCode>([^<]*)/)?.[1], fields.join(" "));
  const nm = [...item.matchAll(/<(\w*(?:Nm|nm|Name))>([^<]*)<\//g)].map((m) => `${m[1]}=${m[2] === "비비디그라운드" ? "MATCH" : m[2].length}`);
  console.log("  names", nm.join(" "));
}
