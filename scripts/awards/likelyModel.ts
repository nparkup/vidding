/**
 * 참가 예상 기업: 업체 쪽에서 거꾸로 보는 예측 (사용자 요청 2026-12-09)
 *
 * 공고마다 후보 업체를 모은다: 같은 수요기관·같은 세부품명·같은 업종(지역 제한 공고면 그 지역 이력이 있는 업체)에서
 * 지난 3년 낙찰받거나 개찰 1~5위에 든 업체 + 공고 특징 코사인(neighbors.ts)으로 찾은 업체.
 * 후보마다 업체 특징(사업 내용이 같은 과거 낙찰에서의 횟수·유사도·그중 같은 기관, 세부품명·업종·지역·금액대 이력, 최근 활동, 낙찰 비율, 코사인 목록 순위)을 만들고,
 * 최근 8주 낙찰로 학습한 로지스틱 회귀(낙찰자 = 1)로 순위를 매긴다. 색인 실행마다 새로 학습한다.
 *
 * 되짚어 보기(최근 8주 2,000건, 그 앞 8주로 학습, 2026-12-09 run 48315519309): 목록 업체 수를 맞췄을 때
 * 실제 낙찰자 포함 25.3% → 28.4%, 업체 1곳당 낙찰·1~5위 적중 9.3% → 9.8%, 목록 업체 중 실제 참가(표본 400건) 36.9% → 42.7%.
 * 공사 적격심사는 2% → 3%로 거의 그대로(참가 수백 곳·추첨), 물품 협상 42% → 66%.
 * 개찰 참가업체 전체(raw/part)가 3년치 모이면 참가 이력을 특징에 더해 다시 잰다.
 */
import { addDays, iso, type ShardRow } from "../../src/lib/awards/format";
import { bandOfAmount, methodCode, provinceKey } from "../../src/lib/awards/analysis";
import { buildNeighborIndex, type NeighborCorp, type NeighborLikely, type NeighborPast, type NeighborTarget } from "../../src/lib/awards/neighbors";

const D = 2 ** 22;
/** 목록에 올릴 업체 수 (화면은 같은 사업 업체 다음에 8곳까지) */
const MAX = 12;
/** 공고당 후보 업체 수 (가벼운 점수로 먼저 자른다) */
const CAND = 300;
/** 후보를 모을 사업 내용이 같은 과거 낙찰 수·업체 수 */
const WIDE = 200, WIDE_CORPS = 400;
/** 학습 공고 수 */
const TRAIN = 3000;

const dayNum = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400e3);
const licNames = (raw: string) => [...new Set((raw || "").split(/\s*,\s*/).map((x) => x.replace(/\(.*?\)/g, "").trim()).filter(Boolean))].slice(0, 4);
const provs = (raw: string) => { const k = provinceKey(raw); return k === "전국" ? [] : k.split("+"); };
const bizOf = (b: string) => (b === "공사" || b === "물품" ? b : "용역");
const back3 = (d: string) => iso(addDays(d.replace(/-/g, ""), -365 * 3));

/** 업체 이름 ↔ 번호 */
class Firms {
  private ids = new Map<string, number>();
  readonly names: string[] = [];
  id(n: string) { let v = this.ids.get(n); if (v === undefined) { v = this.names.length; this.ids.set(n, v); this.names.push(n); } return v; }
}

/** 기간 [from, until) 낙찰로 업체별 이력 통계 (rows 는 최근 날짜 먼저) */
function buildStats(rows: ShardRow[], from: string, until: string, firms: Firms) {
  const dims = new Map<string, number>();
  const dim = (k: string) => dims.get(k) ?? (dims.set(k, dims.size), dims.size - 1);
  // Map 하나는 약 1,670만 칸이 한도라 특징 종류(첫 글자)마다 나눈다
  const cnts = new Map<string, Map<number, number>>();
  const cntOf = (k: string) => { const c = k[0]; return cnts.get(c) ?? cnts.set(c, new Map()).get(c)!; };
  const inv = new Map<number, number[]>();
  const last = new Map<number, number>();
  const add = (f: number, k: string, invert: boolean) => {
    const cnt = cntOf(k), d = dim(k), key = f * D + d, v = cnt.get(key);
    if (v === undefined) { cnt.set(key, 1); if (invert) (inv.get(d) ?? inv.set(d, []).get(d)!).push(f); } else cnt.set(key, v + 1);
  };
  for (const r of rows) {
    if (r[9] >= until) continue;
    if (r[9] < from) break;
    if (!r[1]) continue;
    const biz = bizOf(r[4]);
    const ls = licNames(r[19]), ps = provs(r[18]), band = bandOfAmount(r[20] || r[12] || r[7]), dn = dayNum(r[9]);
    for (const name of new Set([r[1], ...r[25].slice(0, 5).map((x) => x[2]).filter(Boolean)])) {
      const f = firms.id(name), win = name === r[1];
      add(f, `t:${biz}`, false);
      if (win) add(f, `w:${biz}`, false);
      if (r[6]) { add(f, `a:${r[6]}`, true); if (win) add(f, `A:${r[6]}`, false); }
      if (r[13]) { add(f, `c:${r[13]}`, true); if (win) add(f, `C:${r[13]}`, false); }
      for (const l of ls) { add(f, `l:${l}`, true); if (win) add(f, `L:${l}`, false); }
      for (const p of ps) add(f, `p:${biz}:${p}`, false);
      add(f, `n:${biz}:${band}`, false);
      const lk = f * 4 + (biz === "공사" ? 0 : biz === "물품" ? 1 : 2);
      if ((last.get(lk) ?? 0) < dn) last.set(lk, dn);
    }
  }
  const getter = (k: string) => { const d = dims.get(k); if (d === undefined) return () => 0; const m = cntOf(k); return (f: number) => m.get(f * D + d) ?? 0; };
  const list = (k: string) => { const d = dims.get(k); return d === undefined ? [] : inv.get(d) ?? []; };
  const lastOf = (f: number, biz: string) => last.get(f * 4 + (biz === "공사" ? 0 : biz === "물품" ? 1 : 2)) ?? 0;
  return { getter, list, lastOf };
}
type Stats = ReturnType<typeof buildStats>;

/** 지금 공고 (낙찰 줄 또는 사이트 공고) */
export interface LikelyTarget extends NeighborTarget { region: string; amount: number; date: string }

/**
 * 공고 하나의 후보 업체·특징, 화면에 보일 낙찰·상위 횟수.
 * 후보는 사업 내용이 같은 과거 낙찰에서만 모은다: 공고 특징 코사인(기관 이름 뺀 공고명 핵심어 코사인 0.5 이상) 이웃 WIDE건의 업체,
 * 공사는 같은 업종(지역 제한이면 그 지역 이력 있는 업체), 물품은 같은 세부품명.
 * 같은 기관 이력만으로는 후보에 넣지 않는다 (사용자 사례 R26BK01872791 IBK기업은행 건강검진에 같은 은행 IT·카드 사업 업체가 나왔다).
 * 같은 기관 이력도 사업 내용이 같은 과거 낙찰 안에서만 센다 (같은 은행의 다른 사업 낙찰은 세지 않는다).
 */
/** 사업 내용이 같은 과거 낙찰 WIDE건: 후보 업체와 업체별 낙찰·상위 횟수, 유사도 합, 그중 같은 기관 횟수 */
interface Wide { corps: NeighborLikely["corps"]; by: Map<string, { w: number; t: number; s: number; ag: number }> }
function wideOf(nbIx: ReturnType<typeof buildNeighborIndex>, t: LikelyTarget): Wide {
  const by = new Map<string, { w: number; t: number; s: number; ag: number }>();
  const add = (n: string, win: boolean, sim: number, ag: boolean) => { const v = by.get(n) ?? by.set(n, { w: 0, t: 0, s: 0, ag: 0 }).get(n)!; if (win) v.w++; else v.t++; v.s += sim; if (ag) v.ag++; };
  const q = nbIx.query(t, WIDE_CORPS, undefined, WIDE, (p, sim) => {
    const ag = !!t.agency && p.agency === t.agency;
    if (p.winner) add(p.winner, true, sim, ag);
    for (const n of p.top) if (n && n !== p.winner) add(n, false, sim, ag);
  });
  return { corps: q?.corps ?? [], by };
}

function candidates(t: LikelyTarget, st: Stats, firms: Firms, nb: NeighborLikely | undefined, wide: Wide) {
  const biz = bizOf(t.biz), ls = licNames(t.lic), ps = provs(t.region), band = bandOfAmount(t.amount), dn = dayNum(t.date);
  const gC = t.cls ? st.getter(`c:${t.cls}`) : () => 0, gCw = t.cls ? st.getter(`C:${t.cls}`) : () => 0;
  const gT = st.getter(`t:${biz}`), gW = st.getter(`w:${biz}`), gN = st.getter(`n:${biz}:${band}`);
  const gP = ps.map((p) => st.getter(`p:${biz}:${p}`)), gL = ls.map((l) => st.getter(`l:${l}`)), gLw = ls.map((l) => st.getter(`L:${l}`));
  const pool = new Map<number, number>();
  const bump = (f: number, s: number) => pool.set(f, (pool.get(f) ?? 0) + s);
  wide.corps.forEach(([name, w, tp], i) => bump(firms.id(name), 5 + Math.log1p(w * 2 + tp) - Math.log1p(i)));
  if (biz === "물품" && t.cls) for (const f of st.list(`c:${t.cls}`)) bump(f, 2 * Math.log1p(gC(f)));
  if (biz === "공사") ls.forEach((l, li) => { for (const f of st.list(`l:${l}`)) {
    let s = Math.log1p(gL[li](f));
    if (ps.length) { const pv = gP.reduce((m, g) => m + g(f), 0); if (!pv) continue; s += Math.log1p(pv); }
    bump(f, s);
  } });
  // 업무구분(용역·공사·물품)이 다른 이력만 있는 업체는 뺀다
  const ranked = [...pool].filter(([f]) => gT(f) > 0).sort((a, b) => b[1] - a[1]).slice(0, CAND).map(([f]) => f);
  const have = new Set(ranked);
  const nbList = (nb?.corps ?? []).map((c) => c[0]);
  for (const n of nbList) { const f = firms.id(n); if (!have.has(f)) { have.add(f); ranked.push(f); } }
  const nbRank = new Map(nbList.map((n, i) => [n, i]));
  const X: number[][] = [];
  const shown: [number, number][] = [];
  for (const f of ranked) {
    const tot = gT(f), cl = gC(f), wd = wide.by.get(firms.names[f]);
    const li = gL.reduce((m, g) => Math.max(m, g(f)), 0);
    const pv = gP.reduce((m, g) => m + g(f), 0);
    const lastD = st.lastOf(f, biz);
    const cr = nbRank.get(firms.names[f]);
    X.push([
      Math.log1p(wd?.ag ?? 0), Math.log1p(cl), Math.log1p(li), ps.length ? Math.log1p(pv) : 0, ps.length && !pv ? 1 : 0,
      Math.log1p(tot), Math.log1p(lastD ? Math.max(0, dn - lastD) : 2000), Math.log1p(gN(f)),
      tot ? gW(f) / tot : 0, cr === undefined ? 0 : 1 / (1 + cr),
      wd ? wd.ag / Math.max(1, wd.w + wd.t) : 0, tot ? cl / tot : 0, ps.length && tot ? pv / tot : 0, ps.length ? 1 : 0,
      Math.log1p((wd?.w ?? 0) * 2 + (wd?.t ?? 0)), wd?.s ?? 0,
    ]);
    // 화면: 사업 내용이 같은 과거 낙찰에서의 낙찰·상위 횟수, 없으면 같은 세부품명 → 같은 업종
    const li0 = gL.findIndex((g) => g(f) > 0);
    if (wd) shown.push([wd.w, wd.t]);
    else { const [n, w] = cl ? [cl, gCw(f)] : li0 >= 0 ? [gL[li0](f), gLw[li0](f)] : [0, 0]; shown.push([w, Math.max(0, n - w)]); }
  }
  return { firms: ranked, X, shown };
}

/** 로지스틱 회귀 (표준화 + 경사 하강, L2). 낙찰(양성)이 드물어 양성에 무게를 준다 */
function trainLR(X: number[][], y: number[], iters = 300, lr = 0.5, l2 = 1e-4) {
  const k = X[0].length;
  const mu = Array(k).fill(0), sd = Array(k).fill(0);
  for (const x of X) x.forEach((v, j) => (mu[j] += v));
  mu.forEach((_, j) => (mu[j] /= X.length));
  for (const x of X) x.forEach((v, j) => (sd[j] += (v - mu[j]) ** 2));
  sd.forEach((_, j) => (sd[j] = Math.sqrt(sd[j] / X.length) || 1));
  const Z = X.map((x) => Float64Array.from(x, (v, j) => (v - mu[j]) / sd[j]));
  const w = new Float64Array(k);
  let b = 0;
  const pos = y.reduce((s, v) => s + v, 0), wp = (y.length - pos) / Math.max(1, pos);
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(k);
    let gb = 0, wsum = 0;
    for (let i = 0; i < Z.length; i++) {
      let s = b;
      for (let j = 0; j < k; j++) s += w[j] * Z[i][j];
      const sw = y[i] ? wp : 1, e = (1 / (1 + Math.exp(-s)) - y[i]) * sw;
      for (let j = 0; j < k; j++) g[j] += e * Z[i][j];
      gb += e; wsum += sw;
    }
    for (let j = 0; j < k; j++) w[j] -= lr * (g[j] / wsum + l2 * w[j]);
    b -= lr * gb / wsum;
  }
  return (x: number[]) => { let s = b; for (let j = 0; j < k; j++) s += w[j] * (x[j] - mu[j]) / sd[j]; return s; };
}

const pastOf = (rows: ShardRow[], from: string, until: string) => {
  const past: NeighborPast[] = [];
  for (const x of rows) {
    if (x[9] >= until) continue;
    if (x[9] < from) break;
    if (!x[1]) continue;
    past.push({ biz: x[4], title: x[5], agency: x[6], lic: x[19], cls: x[13], winner: x[1], top: x[25].slice(0, 5).map((y) => y[2]).filter(Boolean) });
  }
  return past;
};
const targetOf = (r: ShardRow): LikelyTarget => ({ biz: r[4], title: r[5], agency: r[6], lic: r[19], cls: r[13], region: r[18], amount: r[20] || r[12] || r[7], date: r[9] });

/** [from, until) 낙찰 공고(최대 TRAIN건)로 학습: 특징은 from 앞 3년 이력으로 만든다 */
function train(rows: ShardRow[], from: string, until: string) {
  const firms = new Firms();
  const st = buildStats(rows, back3(from), from, firms);
  const nbIx = buildNeighborIndex(pastOf(rows, back3(from), from));
  const X: number[][] = [], y: number[] = [];
  let n = 0;
  for (const r of rows) {
    if (r[9] >= until) continue;
    if (r[9] < from || n >= TRAIN) break;
    if (!r[6] || !r[1] || methodCode(r[11]) === "O") continue;
    n++;
    const t = targetOf(r);
    const cd = candidates(t, st, firms, nbIx.query(t, MAX), wideOf(nbIx, t));
    cd.firms.forEach((f, i) => { X.push(cd.X[i]); y.push(firms.names[f] === r[1] ? 1 : 0); });
  }
  return { score: trainLR(X, y), cases: n, rowsX: X.length };
}

/**
 * 참가 예상 기업 모델: 최근 8주 낙찰로 학습하고 지금까지 3년 이력으로 지금 공고를 본다.
 * check: 그 앞 8주로 학습해 최근 8주를 되짚어 본 결과를 찍는다 (로그 LIKELY_CHECK)
 */
export function buildLikelyModel(rows: ShardRow[], today: string, opt: { check?: boolean } = {}) {
  const t0 = Date.now();
  const since = iso(addDays(today.replace(/-/g, ""), -56));
  if (opt.check) {
    const T = iso(addDays(today.replace(/-/g, ""), -112));
    const m = train(rows, T, since);
    const firms = new Firms();
    const st = buildStats(rows, back3(since), since, firms);
    const nbIx = buildNeighborIndex(pastOf(rows, back3(since), since));
    let n = 0, a = 0, b = 0, an = 0, bn = 0;
    for (const r of rows) {
      if (r[9] < since || n >= 2000) break;
      if (!r[6] || !r[1] || methodCode(r[11]) === "O") continue;
      n++;
      const t = targetOf(r), nb = nbIx.query(t, MAX);
      const cd = candidates(t, st, firms, nb, wideOf(nbIx, t));
      const top = cd.firms.map((f, i) => [firms.names[f], m.score(cd.X[i])] as const).sort((x, y) => y[1] - x[1]).slice(0, 8).map((x) => x[0]);
      const old = (nb?.corps ?? []).slice(0, 8).map((c) => c[0]);
      if (old.includes(r[1])) a++;
      if (top.includes(r[1])) b++;
      an += old.length; bn += top.length;
    }
    console.log(`LIKELY_CHECK 최근 8주 ${n}건: 낙찰자 포함 코사인 ${(a / n * 100).toFixed(1)}%(평균 ${(an / n).toFixed(1)}곳) → 업체 쪽 ${(b / n * 100).toFixed(1)}%(평균 ${(bn / n).toFixed(1)}곳)`);
  }
  const m = train(rows, since, "9999");
  const firms = new Firms();
  const st = buildStats(rows, back3(today), "9999", firms);
  const nbIx = buildNeighborIndex(pastOf(rows, back3(today), "9999"));
  console.log(`참가 예상 기업 모델: 학습 공고 ${m.cases.toLocaleString()}건·후보 ${m.rowsX.toLocaleString()}줄, ${Math.round((Date.now() - t0) / 1000)}초`);
  /** 지금 공고의 참가 예상 기업 (점수 높은 순, 없으면 undefined) */
  function query(t: LikelyTarget): NeighborLikely | undefined {
    const nb = nbIx.query(t, MAX);
    const cd = candidates(t, st, firms, nb, wideOf(nbIx, t));
    if (!cd.firms.length) return undefined;
    const corps = cd.firms.map((f, i) => ({ f, s: m.score(cd.X[i]), sh: cd.shown[i] })).sort((x, y) => y.s - x.s).slice(0, MAX)
      .map(({ f, sh }) => [firms.names[f], sh[0], sh[1]] as NeighborCorp);
    return { n: nb?.n ?? 0, corps };
  }
  /** 확인용: 이름에 sub 가 든 업체가 낙찰·1~5위로 나온 '사업 내용이 같은 과거 낙찰' 목록 */
  function why(t: LikelyTarget, sub: string): string[] {
    const out: string[] = [];
    nbIx.query(t, WIDE_CORPS, undefined, WIDE, (p, sim) => { if ([p.winner, ...p.top].some((n) => n && n.includes(sub))) out.push(`${p.title} (${p.agency}, ${sim.toFixed(2)})`); });
    return out;
  }
  return { query, why, size: nbIx.size, features: nbIx.features };
}
