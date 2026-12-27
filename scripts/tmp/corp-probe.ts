// 임시 점검: 여러 유형 사업자번호로 lookupCompany 를 두 번씩 불러 출처별 결과·오류를 센다 (공개 로그라 번호·이름은 가린다)
import { lookupCompany } from "../../src/lib/corpLookup";
const KEY = process.env.KEY!;
const mask = (n: string) => `${n.slice(0, 3)}-**-***${n.slice(8)}`;
async function sample(): Promise<{ no: string; tag: string }[]> {
  const out: { no: string; tag: string }[] = [
    { no: "1248100998", tag: "대기업 법인" },
    { no: "3493901700", tag: "신규 개인(2026-04)" },
  ];
  const end = new Date(Date.now() + 9 * 3600e3);
  const fmt = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "");
  const bgn0 = new Date(end.getTime() - 6 * 86400e3);
  const old = [new Date("2017-03-06T00:00:00Z"), new Date("2017-03-12T00:00:00Z")];
  for (const [op, bgn, e2, cap] of [["Servc", bgn0, end, 12], ["Cnstwk", bgn0, end, 12], ["Thng", bgn0, end, 12], ["Servc", old[0], old[1], 14]] as [string, Date, Date, number][]) {
    const u = `https://apis.data.go.kr/1230000/as/ScsbidInfoService/getScsbidListSttus${op}?${new URLSearchParams({ serviceKey: KEY, type: "json", pageNo: "1", numOfRows: "200", inqryDiv: "1", inqryBgnDt: `${fmt(bgn)}0000`, inqryEndDt: `${fmt(e2)}2359` })}`;
    try {
      const txt = await (await fetch(u)).text();
      let j: { response?: { header?: unknown; body?: { items?: { bidwinnrBizno?: string }[] } } } = {};
      try { j = JSON.parse(txt); } catch { console.log("sample nonjson", op, txt.slice(0, 200)); }
      console.log("sample", op, (j.response?.body?.items ?? []).length, j.response ? "" : txt.slice(0, 400).replace(/serviceKey=[^&"]*/g, ""));
      const seen = new Set(out.map((x) => x.no));
      let k = 0;
      for (const it of j.response?.body?.items ?? []) {
        const no = (it.bidwinnrBizno ?? "").replace(/\D/g, "");
        if (no.length !== 10 || seen.has(no)) continue;
        seen.add(no); out.push({ no, tag: `낙찰업체(${op}${bgn.getFullYear() < 2020 ? " 2017" : ""})` });
        if (++k >= cap) break;
      }
    } catch (e) { console.log("sample fail", op, (e as Error).message); }
  }
  return out;
}
const kind = (no: string) => { const m = Number(no.slice(3, 5)); return m >= 81 && m <= 88 ? "법인" : m === 89 ? "법인아닌단체" : m >= 1 && m <= 79 ? "개인" : "기타"; };
const main = async () => {
  const list = await sample();
  const errCount: Record<string, number> = {};
  const errMsg: Record<string, Set<string>> = {};
  let noName = 0, rows = 0;
  for (const { no, tag } of list) {
    for (const round of [1, 2]) {
      const t0 = Date.now();
      const c = await lookupCompany(no, KEY);
      const ms = Date.now() - t0;
      rows++;
      for (const [k, m] of Object.entries(c.errors)) { errCount[k] = (errCount[k] ?? 0) + 1; (errMsg[k] ??= new Set()).add(m.slice(0, 120)); }
      if (!c.corpName) noName++;
      console.log([mask(no), tag, kind(no), `r${round}`, `${ms}ms`, `nts=${c.nts ? (c.nts.registered ? c.nts.state : "미등록") : "ERR"}`, `nara=${c.nara ? "Y" : c.errors.nara ? "ERR" : "-"}`, `ind=${c.nara?.industries.length ?? 0}`, `fsc=${c.fsc ? "Y" : c.errors.fsc ? "ERR" : "-"}`, `fin=${c.finance.length}`, `sanc=${c.sanctions ? c.sanctions.length : "ERR"}`, `cert=${c.certs?.disabled === undefined || c.certs?.women === undefined ? "ERR" : "ok"}`, `dp=${c.directProduction ? c.directProduction.length : "ERR"}`, `name=${c.corpName ? "Y" : "-"}`, `opened=${c.openedAt ? "Y" : "-"}`].join("\t"));
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  console.log("rows", rows, "noName", noName, "errors", JSON.stringify(errCount));
  for (const [k, s] of Object.entries(errMsg)) console.log("err", k, [...s].join(" | "));
};
main();
// rerun
