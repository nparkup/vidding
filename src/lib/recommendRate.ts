const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * 추천 투찰률 하나 (조절바 처음 값).
 * - 협상·종합심사: 예상 최저 경쟁 투찰률 (이 금액 이하면 가격 점수 만점)
 * - 적격심사·최저가 계열: 과거 낙찰자 투찰률 가운데 값 (하한율 아래면 하한율), 자료가 없으면 하한율 + 0.25%p,
 *   하한율도 없으면 예상 최저 경쟁 투찰률
 */
export function recommendRate(x: { nego: boolean; floor?: number; suggest?: number; rival: number; window?: { low: number; high: number } }): { rate: number; why: string } {
  if (x.nego) return { rate: r3(x.rival), why: "예상 최저 경쟁 금액입니다. 이 금액 이하면 가격 점수 만점입니다." };
  const w = x.window;
  if (w && w.low <= w.high) {
    const r = recommendRate({ ...x, window: undefined });
    if (r.rate < w.low - 1e-9) return { rate: r3(w.low), why: "과거 낙찰자 투찰률로는 이 회사 점수가 통과 기준에 못 미쳐, 통과 가능한 가장 낮은 투찰률로 올렸습니다." };
    if (r.rate > w.high + 1e-9) return { rate: r3(w.high), why: "과거 낙찰자 투찰률이 이 회사의 통과 구간보다 높아, 통과 가능한 가장 높은 투찰률로 낮췄습니다." };
    return r;
  }
  if (x.suggest !== undefined) return { rate: Math.min(100, r3(Math.max(x.floor ?? 0, x.suggest))), why: "같은 사업·비슷한 공고 낙찰자가 쓴 투찰률의 가운데 값입니다." };
  if (x.floor !== undefined) return { rate: Math.min(100, r3(x.floor + 0.25)), why: "과거 낙찰 자료가 없어 낙찰하한선 위 0.25%p로 잡았습니다." };
  return { rate: r3(x.rival), why: "하한율이 없어 예상 최저 경쟁 금액으로 잡았습니다." };
}
