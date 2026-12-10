/**
 * 낙찰방법명(나라장터 sucsfbidMthdNm, 예: "적격심사제-추정가격이 고시금액 미만인 물품의 평가기준(물품구매)")별 실제 낙찰하한율 표.
 * 공고에 하한율 값이 없을 때(물품 적격의 약 절반) 같은 이름 기준의 최근 실제 하한율로 채운다.
 * 기준이 개정되면 값이 바뀌므로 최근 낙찰부터 세어 가장 많은 값을 쓴다 (수집이 매일 다시 만든다).
 */
import type { ShardRow } from "./format";

export type LwltTable = Record<string, { v: number; n: number; share: number }>;

/** 표 열쇠: 업무 | 낙찰방법명 (앞뒤 공백·여러 칸 공백 정리) */
export const lwltKey = (biz: string, method: string) => `${biz === "공사" || biz === "물품" ? biz : "용역"}|${method.replace(/\s+/g, " ").trim()}`;

/** ShardRow 계약방법 칸("일반경쟁 / 적격심사제-…")에서 낙찰방법명 */
export const sucsOf = (method: string) => (method.split(" / ")[1] ?? "").trim();

/**
 * rows 는 최근 순. from~to(YYYY-MM-DD, to 미포함) 낙찰에서 낙찰방법명마다 하한율 최빈값.
 * 같은 이름 안에서 값이 갈리면(개정 전후) 최근 recent 건만 센다. 한 값이 minShare 이상일 때만 싣는다.
 */
export function buildLwltTable(rows: Iterable<ShardRow>, from: string, to: string, opts: { recent?: number; minN?: number; minShare?: number } = {}): LwltTable {
  const recent = opts.recent ?? 60, minN = opts.minN ?? 5, minShare = opts.minShare ?? 0.6;
  const seen = new Map<string, number[]>();
  for (const r of rows) {
    if (r[9] >= to || r[9] < from) continue;
    const lw = r[22];
    if (!(lw >= 70 && lw <= 95)) continue;
    const s = sucsOf(r[11]);
    if (!/^적격/.test(s)) continue;
    const k = lwltKey(r[4], s);
    const a = seen.get(k) ?? seen.set(k, []).get(k)!;
    if (a.length < recent) a.push(Math.round(lw * 1000) / 1000);
  }
  const out: LwltTable = {};
  for (const [k, a] of seen) {
    if (a.length < minN) continue;
    const c = new Map<number, number>();
    for (const v of a) c.set(v, (c.get(v) ?? 0) + 1);
    const [v, n] = [...c].sort((x, y) => y[1] - x[1])[0];
    const share = n / a.length;
    if (share >= minShare) out[k] = { v, n: a.length, share: Math.round(share * 100) / 100 };
  }
  return out;
}
