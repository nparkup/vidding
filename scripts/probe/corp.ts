// 임시 확인 (PR 전 삭제): 공고 참가자격과 업체 등록 업종 API 동작
import { lookupBid } from "../../src/lib/nara/bidLookup";
const key = process.env.DATA_GO_KR_SERVICE_KEY!;
const U = "https://apis.data.go.kr/1230000/ao/UsrInfoService02";
const stamp = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-T:]/g, "");
async function call(op: string, p: Record<string, string>) {
  const q = new URLSearchParams({ ServiceKey: key, type: "json", pageNo: "1", numOfRows: "100", ...p });
  const r = await fetch(`${U}/${op}?${q}`);
  const t = await r.text();
  try { const j = JSON.parse(t); const b = j.response?.body; return { total: b?.totalCount, items: b?.items ?? [], head: j.response?.header }; } catch { return { raw: t.slice(0, 300) }; }
}
(async () => {
  for (const no of (process.env.NOTICES ?? "").split(",").filter(Boolean)) {
    const b = await lookupBid(key, no);
    console.log("NOTICE", no, JSON.stringify({ title: b?.bid.title, lic: b?.bid.licenseRaw, qual: b?.qual, method: b?.bid.awardRaw, lw: b?.bid.lowerLimitRate }));
  }
  for (const nm of (process.env.CORPS ?? "").split(",").filter(Boolean)) {
    for (const div of ["1", "2", "3"]) {
      const r = await call("getPrcrmntCorpBasicInfo02", { inqryDiv: div, corpNm: nm });
      console.log("BASIC", nm, div, JSON.stringify(r).slice(0, 600));
    }
  }
  for (const bz of (process.env.BIZNOS ?? "").split(",").filter(Boolean)) {
    const now = new Date();
    for (const days of [28, 3650]) {
      const r = await call("getPrcrmntCorpIndstrytyInfo02", { inqryDiv: "1", bizno: bz, inqryBgnDt: stamp(new Date(now.getTime() - days * 864e5)), inqryEndDt: stamp(now) });
      console.log("IND", bz, days, JSON.stringify(r).slice(0, 1500));
    }
    const r2 = await call("getPrcrmntCorpIndstrytyInfo02", { inqryDiv: "2", bizno: bz });
    console.log("IND div2", bz, JSON.stringify(r2).slice(0, 1500));
  }
  // 날짜 범위만으로 전체 업체 업종 변경을 받을 수 있는지
  const now = new Date();
  const r = await call("getPrcrmntCorpIndstrytyInfo02", { inqryDiv: "1", inqryBgnDt: stamp(new Date(now.getTime() - 864e5)), inqryEndDt: stamp(now) });
  console.log("IND bulk 1day", JSON.stringify({ total: r.total, head: r.head, first: (r.items as unknown[])?.slice?.(0, 3), raw: (r as { raw?: string }).raw }));
})();
