/**
 * 유찰·재입찰: 낙찰정보서비스 개찰결과 목록(getOpengResultListInfo{op}, raw/open)으로 수요기관·업종별 개찰 공고 수, 유찰 수, 재입찰 수,
 * 유찰 사유, 최근 유찰 공고를 만든다 (2026-11-29 사용자 요청).
 * 낙찰 수집(scripts/awards/collect.ts)이 R2 idx/fail/{00~63}.json.gz (수요기관 이름 해시, idx/agency 와 같은 나눔)와
 * 업종별 분석(stats/industry.json.gz 의 fail)에 싣고, 빌드가 발주처 분석에 붙인다.
 * 이 파일은 Node 전용 모듈을 쓰지 않는다.
 */
import type { AwardBiz, OpenRawRow } from "./format";

/** 유찰 공고 한 줄: [공고번호, 차수, 공고명, 개찰일, 업무, 유찰 사유(묶음), 개찰 결과 내용 원문(줄임), 참가업체 수] */
export type FailRow = [no: string, ord: string, title: string, date: string, biz: AwardBiz, reason: string, text: string, bidders: number];

/** 수요기관 하나 (또는 업종 하나)의 유찰 자료 */
export interface FailStat {
  /** 연도별 [연도, 개찰한 공고 수, 유찰로 끝난 공고 수, 재입찰을 한 공고 수] (오래된 순) */
  years: [number, number, number, number][];
  /** 최근 FAIL_YEARS년 유찰 사유 [사유, 건수] (많은 순) */
  reasons: [string, number][];
  /** 최근 FAIL_YEARS년 업무별 [업무, 개찰 공고 수, 유찰 수] */
  biz: [AwardBiz, number, number][];
  /** 최근 유찰 공고 (새 것부터, 최대 FAIL_KEEP건) */
  recent: FailRow[];
}

export interface FailIndexFile { v: 1; agencies: Record<string, FailStat> }

/** 유찰률·사유를 보는 기간(년). 발주처 분석의 '최근 3년'과 같다 */
export const FAIL_YEARS = 3;
/** 담는 최근 유찰 공고 수 */
export const FAIL_KEEP = 30;

/**
 * 개찰 결과 내용(자유 문장)과 참가업체 수로 유찰 사유를 묶는다.
 * 실제 문구 예 (2026-11-29 확인): "무응찰", "단독응찰", "단일응찰", "1개업체 참여", "입찰참가업체가 1개사로 경쟁입찰이 성립되지 않아 유찰됨."
 */
export function failReason(text: string, bidders: number): string {
  const t = text.replace(/\s+/g, "");
  if (/적격|부적격|심사/.test(t)) return "적격심사 부적격";
  if (/협상|제안/.test(t)) return "협상 부적격";
  if (/하한|미달|예정가격초과|예가초과|초과/.test(t)) return "가격 조건 미달";
  if (/취소|중지|연기/.test(t)) return "입찰 취소·중지";
  if (/무응찰|응찰(자|업체)?없|참가(자|업체)?없/.test(t)) return "무응찰";
  if (/단독|단일|1개(사|업체)|1인|1者/.test(t)) return "단독 응찰";
  if (bidders === 0) return "무응찰";
  if (bidders === 1) return "단독 응찰";
  if (bidders >= 2) return "기타";
  return t ? "기타" : "사유 미기재";
}

/** 공고 단위로 묶는다: 같은 공고번호·분류의 여러 줄(재입찰·정정 차수)은 마지막 줄로 결과를 본다 */
function byNotice(rows: OpenRawRow[]): { last: OpenRawRow; rebid: boolean }[] {
  const m = new Map<string, { last: OpenRawRow; rebid: boolean }>();
  for (const r of rows) {
    const k = `${r[0]}|${r[2]}`;
    const p = m.get(k);
    const rebid = r[3] !== "000" && r[3] !== "";
    if (!p) { m.set(k, { last: r, rebid }); continue; }
    if (rebid) p.rebid = true;
    if (`${r[1]}|${r[3]}|${r[6]}` > `${p.last[1]}|${p.last[3]}|${p.last[6]}`) p.last = r;
  }
  return [...m.values()];
}

/** 개찰결과 원자료 줄들(한 기관 또는 한 업종)로 유찰 자료를 만든다. bizOf는 줄의 업무 */
export function failStat(rows: OpenRawRow[], bizOf: (r: OpenRawRow) => AwardBiz, today: string): FailStat | undefined {
  const xs = byNotice(rows);
  if (!xs.length) return undefined;
  const since = `${Number(today.slice(0, 4)) - FAIL_YEARS}${today.slice(4)}`;
  const years = new Map<number, [number, number, number]>();
  const reasons = new Map<string, number>();
  const biz = new Map<AwardBiz, [number, number]>();
  const recent: FailRow[] = [];
  for (const { last: r, rebid } of xs) {
    const y = Number(r[6].slice(0, 4));
    if (!y) continue;
    const v = years.get(y) ?? years.set(y, [0, 0, 0]).get(y)!;
    const failed = r[8] === 1;
    v[0]++;
    if (failed) v[1]++;
    if (rebid) v[2]++;
    if (r[6] < since) continue;
    const b = bizOf(r);
    const bv = biz.get(b) ?? biz.set(b, [0, 0]).get(b)!;
    bv[0]++;
    if (!failed) continue;
    bv[1]++;
    const why = failReason(r[9], r[7]);
    reasons.set(why, (reasons.get(why) ?? 0) + 1);
    recent.push([r[0], r[1], r[4], r[6], b, why, r[9].slice(0, 60), r[7]]);
  }
  recent.sort((a, b) => b[3].localeCompare(a[3]));
  return {
    years: [...years.entries()].sort((a, b) => a[0] - b[0]).map(([y, [o, f, rb]]) => [y, o, f, rb]),
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    biz: [...biz.entries()].sort((a, b) => b[1][0] - a[1][0]).map(([k, [o, f]]) => [k, o, f]),
    recent: recent.slice(0, FAIL_KEEP),
  };
}

/** 최근 FAIL_YEARS년 유찰률 0~1 (개찰 공고가 없으면 undefined) */
export function failRate(s: FailStat | undefined, today: string): { rate: number; opens: number; fails: number; rebids: number } | undefined {
  if (!s) return undefined;
  const y0 = Number(today.slice(0, 4)) - FAIL_YEARS;
  let opens = 0, fails = 0, rebids = 0;
  for (const [y, o, f, rb] of s.years) if (y >= y0) { opens += o; fails += f; rebids += rb; }
  return opens ? { rate: fails / opens, opens, fails, rebids } : undefined;
}
