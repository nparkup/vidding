/**
 * 입찰 달력: 나라장터·공동주택(K-apt)·누리장터·국방전자조달 공고의 입찰 마감·개찰·현장설명 일정.
 * 빌드 때 /calendar-data.json 하나로 줄여 내려준다 (공고 전체 파일보다 훨씬 작게, 달력에 필요한 칸만).
 * 서버(route)와 브라우저(달력 화면)가 함께 쓰므로 "use client" 를 두지 않는다.
 */
import type { AptBid } from "./apt";
import { aptBidHref, bidHref, d2bBidHref, nuriBidHref } from "./links";
import { d2bPredId, type D2bBid } from "./d2b";
import type { NuriBid } from "./nuri";
import { closedLabel } from "./bidMethod";
import { aptClosedLabel, nuriClosedLabel } from "./openBid";
import type { Bid } from "./types";

export type CalSrc = "g" | "a" | "n" | "d";
export type CalKind = "close" | "open" | "brief";

export const CAL_SRC_LABEL: Record<CalSrc, string> = { g: "나라장터", a: "공동주택", n: "누리장터", d: "국방전자조달" };
export const CAL_KIND_LABEL: Record<CalKind, string> = { close: "입찰 마감", open: "개찰", brief: "현장설명" };
/** 달력 칸 안의 짧은 이름 (모바일 폭) */
export const CAL_KIND_SHORT: Record<CalKind, string> = { close: "마감", open: "개찰", brief: "현설" };

/** 달력 한 공고 (키를 짧게 해서 파일 크기를 줄인다) */
export interface CalItem {
  s: CalSrc;
  /** 나라장터 공고 id(번호-차수), 공동주택 입찰번호, 누리장터 공고번호, 국방전자조달 공고 키(d2bPredId) */
  k: string;
  t: string;
  /** 수요기관·공고기관·단지명 */
  ag: string;
  /** 용역·공사·물품 등 */
  b: string;
  /** 업종 */
  c: string;
  /** 기초금액·배정예산(원). 없으면 빠짐 */
  m?: number;
  cl: string;
  op?: string;
  br?: string;
  /** 참가 불가(수의시담·지명경쟁 등) */
  x?: 1;
}

export interface CalFile {
  builtAt: string;
  items: CalItem[];
}

/** 이 날짜(ISO) 이후 일정이 하나라도 있는 공고만 담는다: 지난 45일 */
const KEEP_DAYS = 45;

export function buildCalendar(nara: Bid[], apt: AptBid[], nuri: NuriBid[], d2b: D2bBid[] = [], now = Date.now()): CalFile {
  const from = now - KEEP_DAYS * 86400e3;
  const keep = (...xs: (string | undefined)[]) => xs.some((x) => x && Date.parse(x) >= from);
  const items: CalItem[] = [];
  const seen = new Set<string>();
  for (const b of nara) {
    if (!b.closeAt || !keep(b.closeAt, b.openAt, b.briefingAt)) continue;
    // 같은 공고의 여러 차수는 마지막 것만 (목록 파일은 최신 차수만 담지만 혹시 몰라)
    if (seen.has(`g${b.bidNtceNo}`)) continue;
    seen.add(`g${b.bidNtceNo}`);
    items.push(clean({ s: "g", k: b.id, t: b.title, ag: b.demandAgency || b.agency, b: b.bizType ?? "용역", c: b.category, m: b.baseAmount || undefined, cl: b.closeAt, op: b.openAt || undefined, br: b.briefingAt, x: closedLabel(b) ? 1 : undefined }));
  }
  for (const b of apt) {
    if (!b.closeAt || !keep(b.closeAt, b.briefingAt)) continue;
    items.push(clean({ s: "a", k: b.no, t: b.title, ag: b.apt, b: b.category === "공사" ? "공사" : b.category === "물품·기타" ? "물품" : "용역", c: b.category, cl: b.closeAt, br: b.briefingAt, x: aptClosedLabel(b) ? 1 : undefined }));
  }
  for (const b of nuri) {
    if (!b.closeAt || !keep(b.closeAt, b.openAt)) continue;
    if (seen.has(`n${b.no}`)) continue;
    seen.add(`n${b.no}`);
    items.push(clean({ s: "n", k: b.no, t: b.title, ag: b.agency, b: b.biz, c: b.category, m: b.budget || undefined, cl: b.closeAt, op: b.openAt && b.openAt !== b.closeAt ? b.openAt : undefined, x: nuriClosedLabel(b) ? 1 : undefined }));
  }
  for (const b of d2b) {
    if (!b.closeAt || !keep(b.closeAt, b.openAt)) continue;
    const k = d2bPredId(b);
    if (seen.has(`d${k}`)) continue;
    seen.add(`d${k}`);
    // 업무 구분은 d2bPredict.ts d2bToBid 와 같은 규칙 (그 파일은 브라우저 전용이라 여기서 부르지 않는다)
    const biz = b.kind === "시설공사" ? "공사" : b.kind === "물품" ? "물품" : "용역";
    items.push(clean({ s: "d", k, t: b.title, ag: b.agency, b: biz, c: b.category, m: b.base ?? b.budget ?? b.estPrice ?? undefined, cl: b.closeAt, op: b.openAt && b.openAt !== b.closeAt ? b.openAt : undefined }));
  }
  return { builtAt: new Date(now).toISOString(), items };
}

function clean(x: CalItem): CalItem {
  for (const k of Object.keys(x) as (keyof CalItem)[]) if (x[k] === undefined || x[k] === "") delete x[k];
  return x;
}

/** 상세 화면 주소 */
export function calHref(x: Pick<CalItem, "s" | "k">): string {
  return x.s === "g" ? bidHref(x.k) : x.s === "a" ? aptBidHref(x.k) : x.s === "d" ? d2bBidHref(x.k) : nuriBidHref(x.k);
}

/** 즐겨찾기(공고 보관함) 번호: 나라장터 공고번호, 공동주택 "apt:번호", 누리장터 "nuri:번호", 국방전자조달 "d2b:키" (lib/favorites 와 같은 규칙) */
export function calFavNo(x: Pick<CalItem, "s" | "k">): string {
  return x.s === "g" ? x.k.replace(/-[^-]*$/, "") : x.s === "a" ? `apt:${x.k}` : x.s === "d" ? `d2b:${x.k}` : `nuri:${x.k}`;
}

/** 한국 날짜 YYYY-MM-DD */
export const kstYmd = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(0, 10);
/** 한국 시각 HH:MM */
export const kstHm = (iso: string) => new Date(Date.parse(iso) + 9 * 3600e3).toISOString().slice(11, 16);

export interface CalEvent {
  kind: CalKind;
  at: string;
  item: CalItem;
}

/** 공고 하나의 일정들 */
export function eventsOf(x: CalItem): CalEvent[] {
  const ev: CalEvent[] = [];
  if (x.br) ev.push({ kind: "brief", at: x.br, item: x });
  ev.push({ kind: "close", at: x.cl, item: x });
  if (x.op && x.op !== x.cl) ev.push({ kind: "open", at: x.op, item: x });
  return ev.filter((e) => Number.isFinite(Date.parse(e.at)));
}
