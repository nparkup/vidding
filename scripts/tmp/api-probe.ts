// 임시: API 응답 모양·오류 점검 (PR 전 삭제)
const KEY = process.env.KEY ?? "";
const red = (s: string) => s.split(KEY).join("***").split(encodeURIComponent(KEY)).join("***");
const day = new Date(Date.now() + 9 * 3600e3 - 86400e3).toISOString().slice(0, 10).replace(/-/g, "");
async function hit(label: string, url: string, init?: RequestInit) {
  const t = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30_000), ...init });
    const text = await r.text();
    const h = ["cache-control", "x-cache", "content-type"].map((k) => `${k}=${r.headers.get(k) ?? ""}`).join(" ");
    console.log(`\n## ${label} | HTTP ${r.status} | ${Date.now() - t}ms | ${h}\n${red(text.slice(0, 400)).replace(/\s+/g, " ")}`);
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    console.log(`\n## ${label} | 예외 ${err.name} ${err.message} ${err.cause?.code ?? ""} | ${Date.now() - t}ms`);
  }
}
const q = (p: Record<string, string>) => new URLSearchParams({ serviceKey: KEY, ...p }).toString();
const N = "https://apis.data.go.kr/1230000";
const K = "https://apis.data.go.kr/1613000";
const D = "https://apis.data.go.kr/1690000";
const W = "https://api.bidmatrix.co.kr/";
(async () => {
  // 1) 공공데이터포털
  await hit("나라장터 표준 공고 1건", `${N}/ao/PubDataOpnStdService/getDataSetOpnStdBidPblancInfo?${q({ type: "json", numOfRows: "1", pageNo: "1", bidNtceBgnDt: `${day}0000`, bidNtceEndDt: `${day}2359` })}`);
  await hit("나라장터 공고번호 없음(용역)", `${N}/ad/BidPublicInfoService02/getBidPblancListInfoServc02?${q({ type: "json", numOfRows: "5", pageNo: "1", inqryDiv: "2", bidNtceNo: "R99ZZ99999999" })}`);
  await hit("나라장터 개찰 순위 없음", `${N}/as/ScsbidInfoService/getOpengResultListInfoOpengCompt?${q({ type: "json", numOfRows: "5", pageNo: "1", bidNtceNo: "R99ZZ99999999" })}`);
  await hit("나라장터 잘못된 키", `${N}/ad/BidPublicInfoService02/getBidPblancListInfoServc02?${new URLSearchParams({ serviceKey: "abc", type: "json", inqryDiv: "2", bidNtceNo: "R99ZZ99999999" })}`);
  await hit("공동주택 응찰업체 없음", `${K}/ApHusBidResultNoticeInfoOfferServiceV3/getBidEntrpsInfoSearchV3?${q({ _type: "json", numOfRows: "200", pageNo: "1", bidNum: "99999999999999" })}`);
  await hit("공동주택 단지 기본정보 없음", `${K}/AptBasisInfoServiceV5/getAphusBassInfoV5?${q({ _type: "json", kaptCode: "A99999999" })}`);
  await hit("공동주택 공고 하루", `${K}/ApHusBidPblAncInfoOfferServiceV3/getPblAncDeSearchV3?${q({ _type: "json", numOfRows: "1", pageNo: "1", startDate: day, endDate: day })}`);
  await hit("누리장터 용역 하루", `${N}/ao/PrvtBidNtceService/getPrvtBidPblancListInfoServc?${q({ type: "json", numOfRows: "1", pageNo: "1", inqryDiv: "1", inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` })}`);
  await hit("국방 결과 목록 하루", `${D}/BidResultInfoService/getDmstcCmpetBidResultList?${q({ numOfRows: "1", pageNo: "1", opengDateBegin: day, opengDateEnd: day })}`);
  await hit("특허 등록원부 없음", `https://apis.data.go.kr/1430000/PttRgstRtInfoInqSvc/getBusinessRightList?${q({ type: "json", pageNo: "1", numOfRows: "5", searchType: "1", searchVal: "000-00-00000" })}`);
  // 2) 중계 서버 (공개 엔드포인트)
  for (const p of ["health", "config", "awardmeta", "corps=%EC%82%BC%EC%84%B1", "corps=", "trial=1248100998", "bidinfo=R25BK00000001", "bidinfo=R26BK01839142", "opening=R25BK00000001&biz=%EC%9A%A9%EC%97%AD", "ntce=R26BK01839142&biz=%EC%9A%A9%EC%97%AD", "bizno=1248100998", "bizno=1234567890", "find=meta.json", "patents=1248100998", "awards=1248100998"]) {
    await hit(`중계 ?${p}`, `${W}?${p}`, { headers: { Origin: "https://bidmatrix.co.kr" } });
  }
})();
