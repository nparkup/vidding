import { isSideDeal } from "../apt";
import { corpKey } from "../srcAnalysis";

/**
 * 공동주택 응찰 업체별 '같은 업종 공고를 가장 최근에 낙찰받은 금액' (사용자 요청 2026-12-17).
 * K-apt는 떨어진 업체의 투찰금액·순위를 공개하지 않아, 업체마다 보여 줄 수 있는 금액은 그 업체가 낙찰받은 금액뿐이다.
 * 같은 단지·같은 업종 낙찰을 먼저 찾고, 없으면 다른 단지의 같은 업종 낙찰 중 가장 최근 것을 쓴다.
 * 광고물·재활용 수거 같은 잡수입 계약(isSideDeal)은 관리·용역 계약과 따로 본다.
 */

/** 낙찰·수의계약 한 건 (업체 하나 기준) */
export interface WinRec {
  name: string;
  /** 단지코드 */
  apt: string;
  aptName?: string;
  cat: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  no: string;
  via?: "낙찰" | "수의계약";
}

/** [날짜, 금액, 단지명 (같은 단지면 ""), 수의계약이면 1] */
export type LastWin = [string, number, string, 1?];

export class WinIndex {
  private by = new Map<string, WinRec[]>();
  constructor(recs: Iterable<WinRec>) {
    for (const r of recs) {
      if (!r.name || !(r.amount > 0) || !r.date) continue;
      const k = `${corpKey(r.name)}|${r.cat}|${isSideDeal(r.title) ? 1 : 0}`;
      (this.by.get(k) ?? this.by.set(k, []).get(k)!).push(r);
    }
    for (const l of this.by.values()) l.sort((a, b) => b.date.localeCompare(a.date));
  }

  /** 이 업체가 같은 업종 공고를 가장 최근에 낙찰받은 건: 같은 단지 먼저, 없으면 다른 단지 */
  last(name: string, apt: string, cat: string, title: string): LastWin | undefined {
    const l = this.by.get(`${corpKey(name)}|${cat}|${isSideDeal(title) ? 1 : 0}`);
    if (!l?.length) return undefined;
    const same = l.find((r) => r.apt === apt);
    const r = same ?? l[0];
    return [r.date, r.amount, same ? "" : r.aptName || "다른 단지", ...(r.via === "수의계약" ? [1 as const] : [])] as LastWin;
  }

  /** 여러 업체의 최근 낙찰 (찾은 업체만) */
  many(names: Iterable<string>, apt: string, cat: string, title: string): Record<string, LastWin> | undefined {
    const out: Record<string, LastWin> = {};
    for (const n of names) { const w = this.last(n, apt, cat, title); if (w) out[n] = w; }
    return Object.keys(out).length ? out : undefined;
  }
}

/** 화면 한 줄: "같은 단지 2025-03-02 낙찰 12,000,000원" 의 앞부분 */
export const lastWinWhere = (w: LastWin) => (w[2] ? w[2] : "같은 단지");
