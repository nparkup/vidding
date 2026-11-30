/**
 * 낙찰 한 건의 상세: 개찰에 참가한 모든 업체의 순위·투찰금액·투찰률·비고와 복수예비가격.
 * 중계 서버(worker/corp-lookup ?opening=공고번호&biz=업무)가 공공데이터포털을 그때그때 불러 하루 캐시한다.
 * - 개찰 순위: 낙찰정보서비스 getOpengResultListInfoOpengCompt (공고번호마다, 999곳씩 최대 3쪽)
 * - 복수예비가격: getOpengResultListInfo{업무}PreparPcDetail (조회구분 2 = 공고번호)
 * 화면은 src/components/analysis/AwardDetailView.tsx. 이 파일은 Node 전용 모듈을 쓰지 않는다.
 */

const SCSBID = "https://apis.data.go.kr/1230000/as/ScsbidInfoService";
const OP: Record<string, string> = { 공사: "Cnstwk", 용역: "Servc", 물품: "Thng", 외자: "Frgcpt" };
const ROWS = 999;

/** 참가 업체 한 줄: [순위(0 순위 없음), 업체명, 사업자번호, 투찰금액(원), 투찰률(%), 비고(정상이면 ""), 투찰 일시, 추첨 번호 2개, 가격 점수, 기술 점수, 합계 점수] */
export type OpeningRow = [rank: number, name: string, bizno: string, amount: number, rate: number, note: string, at: string, d1: number, d2: number, price: number, tech: number, total: number];

export interface OpeningDetail {
  no: string;
  /** 가장 최근 차수·재입찰 번호 (이 결과의 기준) */
  ord: string;
  rbid: string;
  /** 참가 업체 (순위 있는 업체 먼저, 순위 순) */
  rows: OpeningRow[];
  /** 개찰 순위 API가 알려 준 참가 업체 수 (rows가 한도로 잘렸으면 더 크다) */
  total: number;
  /** 복수예비가격 [번호, 금액, 추첨 여부] (없으면 빈 목록) */
  prices: [number, number, boolean][];
  /** 예비가격 상세의 예정가격·기초금액·낙찰자 선정 기준 (모르면 0, "") */
  plnprc: number;
  base: number;
  basis: string;
  /** 일부 호출이 실패했으면 그 이유 (캐시하지 않는다) */
  error?: string;
}

type Item = Record<string, string | undefined>;
const t = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const n = (v: unknown) => { const x = Number(t(v).replace(/,/g, "")); return Number.isFinite(x) ? x : 0; };

async function items(url: string): Promise<{ items: Item[]; total: number }> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => setTimeout(r, 800 * i));
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      const text = await r.text();
      let j: { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: unknown; totalCount?: number | string } }; OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnAuthMsg?: string } } };
      try { j = JSON.parse(text); } catch { throw new Error(`응답 형식 오류 (HTTP ${r.status})`); }
      const auth = j.OpenAPI_ServiceResponse?.cmmMsgHeader;
      if (auth) throw new Error(auth.returnAuthMsg ?? "인증 오류");
      const code = j.response?.header?.resultCode;
      if (code && code !== "00") throw new Error(j.response?.header?.resultMsg ?? `오류 ${code}`);
      const b = j.response?.body;
      const raw = b?.items as unknown;
      const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? ([] as Item[]).concat((raw as { item?: Item | Item[] }).item ?? []) : [];
      return { items: list as Item[], total: n(b?.totalCount) };
    } catch (e) { last = e; }
  }
  throw last;
}

const qs = (key: string, p: Record<string, string>) => new URLSearchParams({ serviceKey: key, type: "json", ...p }).toString();
/** 차수·재입찰 번호를 비교할 수 있게 */
const order = (i: Item) => `${t(i.bidNtceOrd) || "000"}|${t(i.rbidNo) || "000"}`;

export async function fetchOpening(key: string, no: string, biz: string): Promise<OpeningDetail> {
  const out: OpeningDetail = { no, ord: "000", rbid: "000", rows: [], total: 0, prices: [], plnprc: 0, base: 0, basis: "" };
  const errs: string[] = [];

  const ranks = (async () => {
    const p = { bidNtceNo: no, numOfRows: String(ROWS) };
    const first = await items(`${SCSBID}/getOpengResultListInfoOpengCompt?${qs(key, { ...p, pageNo: "1" })}`);
    const all = [...first.items];
    const pages = Math.min(3, Math.ceil(first.total / ROWS));
    for (let pg = 2; pg <= pages; pg++) all.push(...(await items(`${SCSBID}/getOpengResultListInfoOpengCompt?${qs(key, { ...p, pageNo: String(pg) })}`)).items);
    return { all, total: first.total };
  })().catch((e) => { errs.push(`개찰 순위: ${(e as Error).message}`); return { all: [] as Item[], total: 0 }; });

  const op = OP[biz];
  const plan = op
    ? items(`${SCSBID}/getOpengResultListInfo${op}PreparPcDetail?${qs(key, { inqryDiv: "2", bidNtceNo: no, numOfRows: "100", pageNo: "1" })}`)
      .then((r) => r.items)
      .catch((e) => { errs.push(`예비가격: ${(e as Error).message}`); return [] as Item[]; })
    : Promise.resolve([] as Item[]);

  const [{ all, total }, pl] = await Promise.all([ranks, plan]);

  // 재입찰·재공고가 있으면 가장 최근 것만
  const last = all.reduce((m, i) => (order(i) > m ? order(i) : m), "");
  const cur = all.filter((i) => order(i) === last);
  if (cur.length) { out.ord = t(cur[0].bidNtceOrd) || "000"; out.rbid = t(cur[0].rbidNo) || "000"; }
  // 분류(bidClsfcNo)가 여럿이면 가장 많은 쪽
  const byCls = new Map<string, Item[]>();
  for (const i of cur) { const k = t(i.bidClsfcNo); (byCls.get(k) ?? byCls.set(k, []).get(k)!).push(i); }
  const main = [...byCls.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  out.rows = main.map((i): OpeningRow => [
    n(i.opengRank), t(i.prcbdrNm), t(i.prcbdrBizno).replace(/\D/g, ""), n(i.bidprcAmt), n(i.bidprcrt),
    t(i.rmrk) === "정상" ? "" : t(i.rmrk), t(i.bidprcDt).slice(0, 16), n(i.drwtNo1), n(i.drwtNo2),
    n(i.bidPrceEvlVal), n(i.techEvlVal), n(i.totalEvlAmtVal),
  ]).sort((a, b) => (a[0] || 1e9) - (b[0] || 1e9) || b[11] - a[11] || b[4] - a[4]);
  // 999곳씩 3쪽 한도를 넘으면 API가 알려 준 전체 수를 남긴다
  out.total = total > all.length ? total : main.length;

  const plLast = pl.reduce((m, i) => (order(i) > m ? order(i) : m), "");
  const plCur = pl.filter((i) => order(i) === plLast);
  const seen = new Set<number>();
  for (const i of plCur) {
    const sno = n(i.compnoRsrvtnPrceSno);
    if (!out.plnprc && n(i.plnprc)) out.plnprc = n(i.plnprc);
    if (!out.base && n(i.bssamt)) out.base = n(i.bssamt);
    if (!out.basis && t(i.bidwinrSlctnAplBssCntnts)) out.basis = t(i.bidwinrSlctnAplBssCntnts).replace(/\s+/g, " ");
    if (!sno || seen.has(sno)) continue;
    seen.add(sno);
    out.prices.push([sno, n(i.bsisPlnprc), t(i.drwtYn) === "Y"]);
  }
  out.prices.sort((a, b) => a[0] - b[0]);
  if (errs.length) out.error = errs.join(" / ");
  return out;
}
