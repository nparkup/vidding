/**
 * 참가 예측 모델: 개찰 참가업체 전체(raw/part, collect.ts rankMode)로 '이 공고에 실제로 참가할 업체'를 고른다.
 * 사용자 목표(2026-12-09): 목록에 올린 업체가 실제로 참가하는 비율을 높인다 (낙찰자 맞히기가 아님).
 * 사용자 선택(2026-12-10): 공고마다 보여 줄 업체 수를 '상위 12곳 참가 확률 합'만큼(1~12곳)으로 정한다.
 *
 * 관계 공고: 같은 세부품명 · 같은 업종(지역 제한이면 같은 시·도) · 사업 내용이 같은 공고(기관 이름 뺀 공고명 핵심어 idf 코사인 0.5 이상) ·
 * 같은 기관(특징만) · 같은 사업(같은 기관·사업 내용 같음·형제 사업 제외).
 * 후보는 사업 내용이 같은 공고·같은 사업의 참가업체, 공사는 같은 업종(지역)·물품은 같은 세부품명 참가업체도. 특징 14개, 로지스틱 회귀.
 * 학습: 8~4주 전 낙찰 공고(최대 3,000건), 특징은 20~8주 전 참가 기록. 지금 공고: 최근 12주 참가 기록.
 *
 * 되짚어 보기(2026-12-10, 25주 9만 공고 중 최근 4주 2,000건, 후보를 넓게 잡았을 때):
 * 고정 8곳 실제 참가 40.0% → 확률 합만큼(평균 4.8곳) 65.2%. 확률 0.9 이상만 보이면 84.3%지만 공고 81%가 빈 목록.
 * 그 후보로는 건강검진 공고(R26BK01872791)에 정보시스템 업체가 나와, 후보를 사업 내용이 같은 공고로 좁혔다:
 * 확률 합만큼 70.9%(공사 78.2·물품 50.1·용역 54.9), 목록 없음 29.9%(용역 65.5%) → 목록이 없거나 확률이 낮으면 낙찰 이력 모델(likelyModel.ts)이 채운다.
 */
import { gunzipSync } from "node:zlib";
import { addDays, iso, type ShardRow } from "../../src/lib/awards/format";
import { keywords, provinceKey, siblingProject } from "../../src/lib/awards/analysis";
import { isOrgKeyword, specificKws, type NeighborCorp, type NeighborLikely } from "../../src/lib/awards/neighbors";
import type { PartFile } from "./collect";
import { r2Get } from "./r2";

/** 참가 기록 파일을 읽는 기간 (주). 학습 20주 + 여유 */
const LOAD_WEEKS = 26;
const SHOW_MAX = 12;
const CAND_MAX = 500;
const RECENT = 400;
const CONTENT_MIN = 0.5;
/** 참가 확률 합이 이보다 작거나 1위 확률이 TOP_MIN 보다 낮으면 참가 예측 목록을 내지 않는다 (낙찰 이력 모델에 맡김) */
const SUM_MIN = 1;
const TOP_MIN = 0.3;

interface Notice { title: string; date: string; biz: string; agency: string; cls: string; lics: string[]; provs: string[]; kws: string[]; firms: Int32Array; winner: string }
/** 지금 공고 */
export interface PartTarget { title: string; biz: string; agency: string; cls: string; lic: string; region: string; date: string; licGroups?: string[][][] }

const licNames = (raw: string) => [...new Set((raw || "").split(/\s*,\s*/).map((x) => x.replace(/\(.*?\)/g, "").replace(/\/\d+$/, "").trim()).filter(Boolean))].slice(0, 4);
const provs = (raw: string) => { const k = provinceKey(raw); return k === "전국" ? [] : k.split("+"); };
const bizOf = (b: string) => (b === "공사" || b === "물품" ? b : "용역");
const dayNum = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86400e3);
// 넓은 낱말(서비스·임직원 등)은 다른 핵심어가 있으면 사업 내용 비교에서 뺀다 (neighbors.ts GENERIC_KW)
const kwsOf = (title: string, agency: string) => { const k = keywords(title).filter((x) => !isOrgKeyword(x, agency)); return (process.env.GENERIC_KW_OFF ? k : specificKws(k)).slice(0, 10); };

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
  for (let it = 0; it < iters; it++) {
    const g = new Float64Array(k);
    let gb = 0;
    for (let i = 0; i < Z.length; i++) {
      let s = b;
      for (let j = 0; j < k; j++) s += w[j] * Z[i][j];
      const e = 1 / (1 + Math.exp(-s)) - y[i];
      for (let j = 0; j < k; j++) g[j] += e * Z[i][j];
      gb += e;
    }
    for (let j = 0; j < k; j++) w[j] -= lr * (g[j] / Z.length + l2 * w[j]);
    b -= lr * gb / Z.length;
  }
  return (x: number[]) => { let s = b; for (let j = 0; j < k; j++) s += w[j] * (x[j] - mu[j]) / sd[j]; return 1 / (1 + Math.exp(-s)); };
}

/**
 * 참가 기록을 읽고 모델을 학습한다. 참가 기록이 모자라면 undefined (그때는 낙찰 이력 모델만 쓴다).
 * ind: 업체 등록 업종(사업자번호 → 업종 코드). 업종 제한 공고에서 자격이 안 맞는 업체를 뺀다.
 */
export async function buildPartModel(rows: ShardRow[], today: string, ind: Map<string, Set<string>>) {
  const t0 = Date.now();
  const st = JSON.parse((await r2Get("rank-state.json").catch(() => null))?.toString() ?? "{}") as { parts?: Record<string, unknown> };
  const day = (n: number) => iso(addDays(today.replace(/-/g, ""), n));
  const from = day(-7 * LOAD_WEEKS).replace(/-/g, "");
  const keys = Object.keys(st.parts ?? {}).filter((k) => (k.match(/(\d{8})\.json\.gz$/)?.[1] ?? "") >= from).sort();
  const ids = new Map<string, number>(), biznos: string[] = [], names: string[] = [];
  const fid = (bz: string) => { let v = ids.get(bz); if (v === undefined) { v = biznos.length; ids.set(bz, v); biznos.push(bz); names.push(""); } return v; };
  const byNo = new Map<string, ShardRow>();
  const since = day(-7 * LOAD_WEEKS - 14);
  for (const r of rows) { if (r[9] < since) break; byNo.set(`${r[2]}|${r[3]}`, r); }
  const notices: Notice[] = [];
  for (const k of keys) {
    const b = await r2Get(k).catch(() => null);
    if (!b) continue;
    const f = JSON.parse(gunzipSync(b).toString("utf8")) as PartFile;
    for (const [no, ord, biz] of f.rows) {
      const r = byNo.get(`${no}|${ord}`);
      if (!r || biz.length < 20) continue;
      const arr = new Int32Array(biz.length / 10);
      for (let i = 0; i < arr.length; i++) { const bz = biz.slice(i * 10, i * 10 + 10); const id = fid(bz); arr[i] = id; if (!names[id]) names[id] = f.names[bz] ?? ""; }
      notices.push({ title: r[5], date: r[9], biz: bizOf(r[4]), agency: r[6], cls: r[13], lics: licNames(r[19]), provs: provs(r[18]), kws: kwsOf(r[5], r[6]), firms: arr, winner: r[1] });
    }
  }
  notices.sort((a, b) => a.date.localeCompare(b.date));
  const wk = (n: number) => day(-7 * n);
  const trainSet: Notice[] = [];
  for (let i = notices.length - 1; i >= 0 && trainSet.length < 3000; i--) { const x = notices[i]; if (x.date >= wk(8) && x.date < wk(4) && x.firms.length >= 2) trainSet.push(x); }
  console.log(`참가 예측 모델: 참가 파일 ${keys.length}개, 참가 기록 있는 낙찰 ${notices.length.toLocaleString()}건 (${notices[0]?.date ?? "-"}~${notices.at(-1)?.date ?? "-"}), 업체 ${biznos.length.toLocaleString()}곳, 학습 공고 ${trainSet.length}건`);
  if (trainSet.length < 500) return undefined;

  function index(from: string, until: string) {
    const inv = new Map<string, number[]>();
    const put = (k: string, i: number) => (inv.get(k) ?? inv.set(k, []).get(k)!).push(i);
    const last = new Map<number, number>(), cnt = new Map<number, number>(), wins = new Map<string, number>();
    notices.forEach((n, i) => {
      if (n.date < from || n.date >= until) return;
      if (n.cls) put(`c:${n.biz}:${n.cls}`, i);
      for (const l of n.lics) { put(`l:${n.biz}:${l}`, i); for (const p of n.provs) put(`L:${n.biz}:${l}:${p}`, i); }
      for (const k of n.kws) put(`k:${n.biz}:${k}`, i);
      if (n.agency) put(`a:${n.biz}:${n.agency}`, i);
      const dn = dayNum(n.date);
      for (const f of n.firms) { if ((last.get(f) ?? 0) < dn) last.set(f, dn); cnt.set(f, (cnt.get(f) ?? 0) + 1); }
      if (n.winner) wins.set(n.winner, (wins.get(n.winner) ?? 0) + 1);
    });
    // 핵심어 무게(idf): 드문 낱말일수록 크다. 공고명 내용 유사도(코사인)에 쓴다
    const nBiz = new Map<string, number>();
    notices.forEach((n) => { if (n.date >= from && n.date < until) nBiz.set(n.biz, (nBiz.get(n.biz) ?? 0) + 1); });
    const idf = (biz: string, k: string) => Math.log(1 + (nBiz.get(biz) ?? 1) / ((inv.get(`k:${biz}:${k}`)?.length ?? 0) + 1));
    return { inv, last, cnt, wins, idf };
  }
  type Idx = ReturnType<typeof index>;
  type T = Pick<Notice, "title" | "date" | "biz" | "agency" | "cls" | "lics" | "provs" | "kws">;
  function cands(t: T, I: Idx) {
    const rel = (keysOf: string[], need = 1) => {
      const m = new Map<number, number>();
      for (const k of keysOf) for (const i of I.inv.get(k) ?? []) m.set(i, (m.get(i) ?? 0) + 1);
      return [...m].filter(([, c]) => c >= need).map(([i]) => i).sort((a, b) => b - a).slice(0, RECENT);
    };
    const rC = t.cls ? rel([`c:${t.biz}:${t.cls}`]) : [];
    const rL = t.provs.length ? rel(t.lics.flatMap((l) => t.provs.map((p) => `L:${t.biz}:${l}:${p}`))) : rel(t.lics.map((l) => `l:${t.biz}:${l}`));
    // 사업 내용이 같은 공고: 기관 이름을 뺀 공고명 핵심어의 idf 코사인 CONTENT_MIN 이상
    // ('위탁운영 서비스'처럼 흔한 낱말만 겹치는 공고는 뺀다: 사용자 사례 R26BK01872791 건강검진 공고에 정보시스템 업체)
    const tw = new Map(t.kws.map((k) => [k, I.idf(t.biz, k)]));
    const tn = Math.sqrt([...tw.values()].reduce((s, v) => s + v * v, 0)) || 1;
    const cos = (i: number) => {
      const n = notices[i];
      let dot = 0, nn = 0;
      for (const k of n.kws) { const w = I.idf(t.biz, k); nn += w * w; const a = tw.get(k); if (a) dot += a * w; }
      return dot / (tn * (Math.sqrt(nn) || 1));
    };
    const rK = rel(t.kws.map((k) => `k:${t.biz}:${k}`)).filter((i) => cos(i) >= CONTENT_MIN);
    const rA = t.agency ? rel([`a:${t.biz}:${t.agency}`]) : [];
    const rS = rA.filter((i) => cos(i) >= CONTENT_MIN && !siblingProject(t.title, notices[i].title));
    const rels = [rC, rL, rK, rA, rS];
    const sets = rels.map((r) => { const m = new Map<number, number>(); for (const i of r) for (const f of notices[i].firms) m.set(f, (m.get(f) ?? 0) + 1); return { m, n: r.length }; });
    const pool = new Map<number, number>();
    // 후보: 사업 내용이 같은 공고·같은 사업의 참가업체. 공사는 같은 업종(지역), 물품은 같은 세부품명 참가업체도 (용역 세부품명·업종은 넓어 특징으로만 쓴다)
    const src = t.biz === "공사" ? [sets[1], sets[2], sets[4]] : t.biz === "물품" ? [sets[0], sets[2], sets[4]] : [sets[2], sets[4]];
    for (const s of src) for (const [f, c] of s.m) pool.set(f, (pool.get(f) ?? 0) + c / Math.max(1, s.n));
    const list = [...pool].sort((a, b) => b[1] - a[1]).slice(0, CAND_MAX).map(([f]) => f);
    const dn = dayNum(t.date);
    const X = list.map((f) => {
      const v: number[] = [];
      for (const s of sets) { const c = s.m.get(f) ?? 0; v.push(Math.log1p(c), s.n ? c / s.n : 0); }
      const ld = I.last.get(f);
      v.push(Math.log1p(I.cnt.get(f) ?? 0), Math.log1p(ld ? Math.max(0, dn - ld) : 400), Math.log1p(sets[0].n + sets[1].n + sets[2].n), Math.log1p(I.wins.get(names[f]) ?? 0));
      return v;
    });
    // 화면: 관계 공고(세부품명·업종·핵심어·같은 사업)에서의 참가·낙찰 횟수
    const relAll = new Set(t.biz === "공사" ? [...rL, ...rK, ...rS] : t.biz === "물품" ? [...rC, ...rK, ...rS] : [...rK, ...rS]);
    return { list, X, relAll, nRel: relAll.size };
  }

  const trainIdx = index(wk(20), wk(8));
  const X: number[][] = [], y: number[] = [];
  for (const t of trainSet) {
    const parts = new Set(t.firms);
    const c = cands(t, trainIdx);
    c.list.forEach((f, i) => { X.push(c.X[i]); y.push(parts.has(f) ? 1 : 0); });
  }
  if (!X.length) return undefined;
  const score = trainLR(X, y);
  const sumOf = (ps: number[]) => ps.slice(0, SHOW_MAX).reduce((s, x) => s + x, 0);
  const sure = (ps: number[]) => ps.length > 0 && ps[0] >= TOP_MIN && sumOf(ps) >= SUM_MIN;
  const showOf = (ps: number[]) => Math.max(1, Math.min(SHOW_MAX, Math.round(ps.slice(0, SHOW_MAX).reduce((s, x) => s + x, 0))));
  // 되짚어 보기 (로그 PART_CHECK): 최근 4주 공고를 16~4주 전 참가 기록으로 예측해 실제 참가와 비교
  {
    const testIdx = index(wk(16), wk(4));
    const acc = new Map<string, { cases: number; empty: number; names: number; hit: number; win: number }>();
    const put = (k: string, list: number[], t: Notice, parts: Set<number>) => {
      for (const key of [k, `${k} ${t.biz}`]) {
        const x = acc.get(key) ?? acc.set(key, { cases: 0, empty: 0, names: 0, hit: 0, win: 0 }).get(key)!;
        x.cases++; if (!list.length) { x.empty++; continue; }
        x.names += list.length; x.hit += list.filter((f) => parts.has(f)).length; if (list.some((f) => names[f] === t.winner)) x.win++;
      }
    };
    let n = 0;
    for (let i = notices.length - 1; i >= 0 && n < 2000; i--) {
      const t = notices[i];
      if (t.date < wk(4) || t.firms.length < 2) continue;
      n++;
      const parts = new Set(t.firms), c = cands(t, testIdx);
      const ranked = c.list.map((f, j) => [f, score(c.X[j])] as const).sort((a, b) => b[1] - a[1]);
      put("고정 8곳", ranked.slice(0, 8).map((x) => x[0]), t, parts);
      put("확률 합만큼", ranked.slice(0, ranked.length ? showOf(ranked.map((x) => x[1])) : 0).map((x) => x[0]), t, parts);
      put("확률 합만큼, 확률 낮으면 넘김(적용)", ranked.slice(0, sure(ranked.map((x) => x[1])) ? showOf(ranked.map((x) => x[1])) : 0).map((x) => x[0]), t, parts);
    }
    for (const [k, x] of [...acc].sort()) console.log(`PART_CHECK ${k} | 공고 ${x.cases} | 빈 목록 ${(x.empty / x.cases * 100).toFixed(1)}% | 평균 ${(x.names / Math.max(1, x.cases - x.empty)).toFixed(1)}곳 | 실제 참가 ${(x.hit / Math.max(1, x.names) * 100).toFixed(1)}% | 낙찰자 포함 ${(x.win / x.cases * 100).toFixed(1)}%`);
  }
  const nowIdx = index(wk(12), "9999");
  console.log(`참가 예측 모델: 후보 ${X.length.toLocaleString()}줄 학습, ${Math.round((Date.now() - t0) / 1000)}초`);

  /** 지금 공고의 참가 예상 기업: 참가 확률 높은 순, 상위 12곳 확률 합만큼 (1~12곳) */
  function query(p: PartTarget): NeighborLikely | undefined {
    const t: T = { title: p.title, date: today, biz: bizOf(p.biz), agency: p.agency, cls: p.cls, lics: licNames(p.lic), provs: provs(p.region), kws: kwsOf(p.title, p.agency) };
    const c = cands(t, nowIdx);
    const ok = (f: number) => {
      const reg = ind.get(biznos[f]);
      return !reg || !p.licGroups?.length || p.licGroups.some((g) => g.every((q) => q.some((x) => reg.has(x))));
    };
    const ranked = c.list.map((f, i) => [f, score(c.X[i])] as const).filter(([f]) => names[f] && ok(f)).sort((a, b) => b[1] - a[1]);
    // 참가 확률이 낮으면(한 곳도 참가할 것 같지 않음) 낙찰 이력 모델에 맡긴다
    if (!sure(ranked.map((x) => x[1]))) return undefined;
    const show = showOf(ranked.map((x) => x[1]));
    const top = ranked.slice(0, SHOW_MAX);
    const parts = new Map<number, number>(), wins = new Map<string, number>();
    const want = new Set(top.map((x) => x[0]));
    for (const i of c.relAll) {
      const n = notices[i];
      for (const f of n.firms) if (want.has(f)) parts.set(f, (parts.get(f) ?? 0) + 1);
      if (n.winner) wins.set(n.winner, (wins.get(n.winner) ?? 0) + 1);
    }
    const corps = top.map(([f, pr]): NeighborCorp => [names[f], wins.get(names[f]) ?? 0, 0, Math.round(pr * 100), parts.get(f) ?? 0]);
    return { n: c.nRel, corps, show, part: 1 };
  }
  return { query, size: notices.length };
}
