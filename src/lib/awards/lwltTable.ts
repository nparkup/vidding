/**
 * 낙찰하한율 표 (자료 기반): 낙찰방법 이름·금액대마다 최근 낙찰 공고에 실제로 적힌 하한율 가운데 가장 많은 값.
 *
 * 내장 기준표(src/lib/criteria.ts)는 조달청 표다. 행정안전부(지방자치단체)·기관 자체 기준 공고는 하한율이 달라
 * (예: 지자체 물품 고시금액 미만 84.245% vs 조달청 86.245%) 내장 표 값이 공고와 맞지 않았다 (2026-12-10 되짚어 보기, 8주 9,734건:
 * 행정안전부 59.3% → 97.8%, 기관 자체 28.7% → 70.4%, 조달청은 공식 표 97.3% 그대로).
 * 규정이 바뀌면 옛 값이 섞이므로 최근 90일만 쓴다 (1년으로 넓히면 2026년 개정 전 값 때문에 조달청이 33%로 떨어졌다).
 *
 * 공고에 하한율이 적혀 있으면 늘 그 값이 먼저다. 이 표는 공고 값이 없을 때와 성적표의 기준표 대조에 쓴다.
 * 만들기: scripts/awards/collect.ts (R2 stats/lwlt-names.json.gz), 쓰기: scripts/fetch-bids.ts, scripts/awards/scorecard.ts
 */
export const LWLT_TABLE_KEY = "stats/lwlt-names.json.gz";
export const LWLT_TABLE_DAYS = 90;
/** 이 건수 이상 모인 이름만 쓴다 */
const MIN_N = 3;

export interface LwltTable {
  v: 1;
  /** 자료 기간 (개찰일) */
  from: string;
  to: string;
  /** 키 → [하한율, 그 값 건수, 전체 건수] */
  names: Record<string, [number, number, number]>;
}

/** 키: 업무 | 낙찰방법 이름 | 내장 표 하한율(금액대를 가르는 값) */
export const lwltKey = (biz: string, method: string, tableLower?: number) => `${biz}|${method.replace(/^적격심사제-/, "").trim()}|${tableLower ?? "-"}`;

export function buildLwltTable(samples: Iterable<{ key: string; lwlt: number }>, from: string, to: string): LwltTable {
  const by = new Map<string, Map<number, number>>();
  for (const s of samples) { const m = by.get(s.key) ?? by.set(s.key, new Map()).get(s.key)!; m.set(s.lwlt, (m.get(s.lwlt) ?? 0) + 1); }
  const names: LwltTable["names"] = {};
  for (const [k, m] of by) {
    const tot = [...m.values()].reduce((a, b) => a + b, 0);
    if (tot < MIN_N) continue;
    const [v, c] = [...m].sort((a, b) => b[1] - a[1])[0];
    names[k] = [v, c, tot];
  }
  return { v: 1, from, to, names };
}

/**
 * 공고 값이 없을 때 쓸 하한율.
 * 조달청 기준은 공식 표, 행정안전부는 이름별 최근 값, 기관 자체는 같은 기관 직전 값 → 이름별 최근 값. 없으면 내장 표.
 */
export function learnedLwlt(t: LwltTable | undefined, kind: string, key: string, tableLower?: number, agencyLast?: number): number | undefined {
  if (kind === "조달청" || kind === "모름") return tableLower;
  const named = t?.names[key]?.[0];
  if (kind === "기관 자체") return agencyLast ?? named ?? tableLower;
  return named ?? tableLower;
}
