/**
 * 지난 개찰 표본(날짜, 투찰률·낙찰율 %) → 분위수·그래프 칸·많이 몰린 구간. 공동주택·누리장터·국방전자조달 투찰금액 분석(SrcPriceAnalysis)과
 * 되짚어 보기 스크립트가 같이 쓴다. 서버·브라우저 공용.
 */
export type RateSample = [date: string, rate: number];

export const MIN_N = 5;

export interface RateStats {
  n: number;
  from: string;
  to: string;
  q: [number, number, number, number, number];
  recent: number;
  range: [number, number];
  bins: number[];
  binWidth: number;
  windows: { lo: number; hi: number; n: number; share: number }[];
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function quant(sorted: number[], p: number) {
  if (!sorted.length) return 0;
  const i = (sorted.length - 1) * p;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** 가중 분위수: 값 순으로 무게를 쌓아 p 지점 (무게가 모두 같으면 quant 와 같은 값) */
export function wquant(xs: { v: number; w: number }[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a.v - b.v);
  if (s.length === 1) return s[0].v;
  // 각 표본을 무게 가운데 지점에 두고 그 사이를 이어 quant 와 같은 방식으로 보간
  const total = s.reduce((a, b) => a + b.w, 0);
  let c = 0;
  const pos = s.map((x) => { const at = c + x.w / 2; c += x.w; return at; });
  const first = pos[0], last = pos[pos.length - 1];
  const t = first + (last - first) * p;
  for (let i = 1; i < s.length; i++) {
    if (t <= pos[i]) { const f = pos[i] === pos[i - 1] ? 0 : (t - pos[i - 1]) / (pos[i] - pos[i - 1]); return s[i - 1].v + (s[i].v - s[i - 1].v) * f; }
  }
  return total ? s[s.length - 1].v : 0;
}

/**
 * 표본 → 통계와 그래프 범위(가운데 90%를 넉넉히), 많이 몰린 구간(그래프 폭의 1/10) 3개.
 * halfLifeDays를 주면 asOf(기본 오늘)에서 먼 표본일수록 가볍게 쳐서 분위수·몰린 구간을 고른다(그래프 칸·건수는 실제 건수).
 */
export function rateStats(samples: RateSample[], opts: { halfLifeDays?: number; asOf?: string } = {}): RateStats | undefined {
  if (samples.length < MIN_N) return undefined;
  const now = opts.asOf ? Date.parse(opts.asOf.length > 10 ? opts.asOf : `${opts.asOf}T00:00:00Z`) : Date.now();
  const hl = opts.halfLifeDays;
  const wOf = (d: string) => (hl ? Math.pow(0.5, Math.max(0, now - Date.parse(`${d.slice(0, 10)}T00:00:00Z`)) / (hl * 86400e3)) : 1);
  const ws = samples.map((s) => ({ v: s[1], w: wOf(s[0]) }));
  const sorted = samples.map((s) => s[1]).sort((a, b) => a - b);
  const p5 = quant(sorted, 0.05), p95 = quant(sorted, 0.95);
  const pad = Math.max(0.5, (p95 - p5) * 0.15);
  let lo = Math.floor((p5 - pad) * 2) / 2, hi = Math.ceil((p95 + pad) * 2) / 2;
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const xs = ws.filter((s) => s.v >= lo && s.v <= hi);
  const total = xs.reduce((a, b) => a + b.w, 0);
  const nb = 20;
  const binWidth = (hi - lo) / nb;
  const bins = new Array<number>(nb).fill(0);
  for (const s of xs) bins[Math.min(nb - 1, Math.max(0, Math.floor((s.v - lo) / binWidth)))]++;
  const width = (hi - lo) / 10;
  const cand: RateStats["windows"] = [];
  for (let a = lo; a + width <= hi + 1e-9; a = r3(a + width / 5)) {
    const b = r3(a + width);
    let n = 0, w = 0;
    for (const x of xs) if (x.v >= a && x.v < b) { n++; w += x.w; }
    cand.push({ lo: r3(a), hi: b, n, share: total ? w / total : 0 });
  }
  cand.sort((a, b) => b.share - a.share);
  const windows: RateStats["windows"] = [];
  for (const c of cand) {
    if (windows.length >= 3 || c.n === 0) break;
    if (windows.some((x) => c.lo < x.hi && c.hi > x.lo)) continue;
    windows.push(c);
  }
  const recent = samples.slice(0, 10).map((s) => s[1]);
  return {
    n: samples.length,
    from: samples[samples.length - 1][0],
    to: samples[0][0],
    q: [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => r3(hl ? wquant(ws, p) : quant(sorted, p))) as RateStats["q"],
    recent: r3(recent.reduce((a, b) => a + b, 0) / recent.length),
    range: [lo, hi],
    bins,
    binWidth,
    windows,
  };
}

/** 계산기 기본값: 가장 많이 몰린 구간 가운데, 없으면 가운데 값 */
export const rateDefault = (st: RateStats) => r3(st.windows[0] ? (st.windows[0].lo + st.windows[0].hi) / 2 : st.q[2]);
