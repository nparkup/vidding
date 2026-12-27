import type { Bid, BidAttachment, BizType } from "../types";
import type { BidQual } from "../eligibility";
import { mapStdItem } from "./mapStd";
import { baseOpOf, buildQual } from "./qualBuild";

/**
 * 공고번호 하나로 나라장터 공고를 바로 조회한다 (입찰공고정보서비스 BidPublicInfoService02, inqryDiv=2).
 * 사이트의 공고 목록(bids-data.json)에는 마감 전 공고만 있어서, 마감·취소된 공고 상세는
 * 중계 서버(worker/corp-lookup ?bidinfo=공고번호&ord=차수)가 이 함수로 그때그때 받아 보여 준다.
 * Worker 번들에 들어가므로 "server-only"·fs 를 쓰지 않는다. 서비스키는 호출하는 쪽이 넘긴다.
 */

const BASE = "https://apis.data.go.kr/1230000/ad/BidPublicInfoService02";
const LIST_OPS: [BizType, string][] = [
  ["용역", "getBidPblancListInfoServc02"],
  ["공사", "getBidPblancListInfoCnstwk02"],
  ["물품", "getBidPblancListInfoThng02"],
  ["외자", "getBidPblancListInfoFrgcpt02"],
];

type Item = Record<string, string | undefined>;

export interface BidLookup {
  bid: Bid;
  files: BidAttachment[];
  qual?: BidQual;
  /** 공고 종류 (등록공고·변경공고·취소공고 등, 가장 최근 차수 기준) */
  kind?: string;
  /** 가장 최근 차수가 취소공고인지 */
  cancelled: boolean;
  /** 가장 최근 차수 (예: "001") */
  latestOrd: string;
  /** 면허·지역·기초금액 조회 중 일부가 실패함 (캐시하지 않는다) */
  partial?: boolean;
}

async function items(key: string, op: string, params: Record<string, string>): Promise<Item[]> {
  const qs = new URLSearchParams({ serviceKey: key, type: "json", pageNo: "1", numOfRows: "100", ...params });
  let last: unknown;
  // 화면이 기다리는 조회라 한 번 15초까지, 두 번만 묻는다 (공공데이터포털 연결이 안 될 때 1분 넘게 붙잡지 않게)
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, 800));
    try {
      const r = await fetch(`${BASE}/${op}?${qs}`, { signal: AbortSignal.timeout(15_000) });
      const text = await r.text();
      let j: { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: { items?: unknown } }; OpenAPI_ServiceResponse?: { cmmMsgHeader?: { returnAuthMsg?: string } } };
      try { j = JSON.parse(text); } catch { throw new Error(`응답 형식 오류 (HTTP ${r.status})`); }
      const auth = j.OpenAPI_ServiceResponse?.cmmMsgHeader;
      if (auth) throw new Error(auth.returnAuthMsg ?? "인증 오류");
      const code = j.response?.header?.resultCode;
      if (code && code !== "00") throw new Error(`API 오류(${code}): ${j.response?.header?.resultMsg ?? ""}`);
      const raw = j.response?.body?.items as Item[] | { item?: Item | Item[] } | undefined;
      return !raw ? [] : Array.isArray(raw) ? raw : raw.item ? (Array.isArray(raw.item) ? raw.item : [raw.item]) : [];
    } catch (e) {
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("조회 실패");
}

/** 공고 첨부파일 목록 (공고서·규격서) */
export function attachmentsOf(it: Item): BidAttachment[] {
  // stdNtceDocUrl 은 대개 첨부 중 하나(공고문)를 가리킨다: 같은 파일이면 그 파일을 공고서로 표시한다
  const std = it.stdNtceDocUrl;
  const files: BidAttachment[] = [];
  for (let n = 1; n <= 10; n++) {
    const url = it[`ntceSpecDocUrl${n}`];
    if (url) files.push({ name: it[`ntceSpecFileNm${n}`] || `첨부파일 ${n}`, url, kind: url === std ? "공고서" : "규격서·기타" });
  }
  if (std && !files.some((f) => f.url === std)) files.unshift({ name: "표준 공고서", url: std, kind: "공고서" });
  return files;
}

/** "2026-11-24 10:00:00" → ["2026-11-24", "10:00"] */
const split = (v?: string): [string | undefined, string | undefined] => {
  const m = v?.match(/^(\d{4}-\d\d-\d\d)(?:\s+(\d{1,2}:\d\d))?/);
  return m ? [m[1], m[2]] : [undefined, undefined];
};

/** 입찰공고정보서비스 목록 원본 → 표준서비스 필드 이름으로 바꿔 mapStdItem 에 넘긴다 */
function toBid(it: Item, biz: BizType, licRows: Item[] | null, rgnRows: Item[] | null): Bid | null {
  const [clDate, clTm] = split(it.bidClseDt);
  const [opDate, opTm] = split(it.opengDt);
  const [ntDate, ntTm] = split(it.bidNtceDt);
  const lic = [...new Set((licRows ?? []).map((r) => (r.lcnsLmtNm ?? "").replace(/^\[|\]$/g, "").replace(/\/\d{4}$/, "").trim()).filter(Boolean))];
  const rgn = [...new Set((rgnRows ?? []).map((r) => r.prtcptPsblRgnNm?.trim() ?? "").filter(Boolean))];
  return mapStdItem({
    ...it,
    bsnsDivNm: biz,
    bidClseDate: clDate, bidClseTm: clTm,
    opengDate: opDate, opengTm: opTm,
    bidNtceDate: ntDate, bidNtceBgn: ntTm,
    bidprcPsblIndstrytyNm: lic.join(", ") || undefined,
    prtcptPsblRgnNm: rgn.join(",") || undefined,
    asignBdgtAmt: it.asignBdgtAmt || it.bdgtAmt,
    bidwinrDcsnMthdNm: it.sucsfbidMthdNm,
    dmndInsttNm: it.dminsttNm,
    bidNtceUrl: it.bidNtceDtlUrl || it.bidNtceUrl || `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${it.bidNtceNo}&bidPbancOrd=${it.bidNtceOrd ?? "000"}`,
  });
}

/** 공고번호(+차수)로 공고 한 건. 없으면 null. ord 가 없거나 그 차수가 없으면 가장 최근 차수 */
export async function lookupBid(key: string, no: string, ord?: string): Promise<BidLookup | null> {
  const found = await Promise.all(LIST_OPS.map(async ([biz, op]) => {
    try { return { biz, rows: (await items(key, op, { inqryDiv: "2", bidNtceNo: no, numOfRows: "20" })).filter((r) => r.bidNtceNo === no) }; }
    catch (e) { return { biz, rows: [] as Item[], err: (e as Error).message }; }
  }));
  const hit = found.find((f) => f.rows.length);
  // 못 찾았는데 조회가 하나라도 실패했으면 '없는 공고'가 아니라 일시 장애다: 던져서 '찾지 못했습니다'가 캐시되지 않게 한다
  const failed = found.find((f) => "err" in f && f.err);
  if (!hit && failed) throw new Error(`나라장터 공고 조회가 잠시 실패했습니다. 잠시 뒤 다시 시도해 주세요. (${"err" in failed ? failed.err : ""})`);
  if (!hit) return null;
  const rows = hit.rows.sort((a, b) => (b.bidNtceOrd ?? "").localeCompare(a.bidNtceOrd ?? ""));
  const latest = rows[0];
  const it = (ord && rows.find((r) => (r.bidNtceOrd ?? "000") === ord)) || latest;
  const o = it.bidNtceOrd ?? "000";
  const byNo = { inqryDiv: "2", bidNtceNo: no, bidNtceOrd: o, numOfRows: "100" };
  const same = (rs: Item[] | null) => rs && rs.filter((r) => r.bidNtceNo === no && (r.bidNtceOrd ?? "000") === o);
  const [lic, rgn, base] = await Promise.all([
    items(key, "getBidPblancListInfoLicenseLimit02", byNo).catch(() => null),
    items(key, "getBidPblancListInfoPrtcptPsblRgn02", byNo).catch(() => null),
    items(key, baseOpOf(hit.biz), byNo).catch(() => null),
  ]);
  const bid = toBid(it, hit.biz, same(lic), same(rgn));
  if (!bid) return null;
  // 면허·지역·기초금액 조회 중 실패한 것이 있으면 표시해 중계 서버가 캐시하지 않게 한다 (빈 면허 제한이 하루 남지 않게)
  const partial = lic === null || rgn === null || base === null;
  // 낙찰하한율: mapStdItem 은 낙찰방법으로 임시값(87.745)만 넣는다. 공고에 적힌 값이 있으면 그 값으로 (목록 수집 fetch-bids.ts 와 같게)
  // criteria.ts usableLwlt 와 같은 범위(70~95%). Worker 번들이 커지지 않게 여기서 바로 본다
  const lw = Number(it.sucsfbidLwltRate);
  if (lw >= 70 && lw <= 95) bid.lowerLimitRate = lw;
  const kind = latest.ntceKindNm?.trim() || undefined;
  return {
    bid,
    files: attachmentsOf(it),
    qual: buildQual(it, same(lic), same(rgn), same(base) ?? []),
    kind,
    cancelled: !!kind && kind.includes("취소"),
    latestOrd: latest.bidNtceOrd ?? "000",
    ...(partial ? { partial: true } : {}),
  };
}
