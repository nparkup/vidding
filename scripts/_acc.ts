/* 임시 측정: 최근 가중·비슷한 개찰 k건·참가 업체 수·분위 범위. 머지하지 않는다 */
import { gunzipSync } from "node:zlib";
import { r2Get } from "./awards/r2";
import { similarTitled, similarity, titleKey } from "../src/lib/textSim";
import { rateStats, rateDefault, type RateSample } from "../src/lib/rateStats";
import { assessSamples, assessStats, assessHit } from "../src/lib/awards/assess";
import type { AgencyIndexFile, AgencyRow } from "../src/lib/awards/analysis";

const SITE = "https://nparkup.github.io/vidding";
const part = process.argv[2] ?? "src";
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (a: number, n: number) => `${(a / n * 100).toFixed(1)}%`;
type R = { no: string; title: string; agency: string; at: string; kind: string; award: string; rate: number; base: number; bidders: number };

function evalSrc(name: string, rows: R[], nuri: boolean) {
  rows.sort((a, b) => a.at.localeCompare(b.at));
  const last = rows[rows.length - 1].at;
  const from = new Date(new Date(last).getTime() - Number(process.env.DAYS || 60) * 864e5).toISOString();
  const T = rows.filter((r) => r.at >= from);
  const old = (t: R, pool: R[]) => { const mine = pool.filter((r) => r.agency === t.agency); const tiers = nuri ? [mine.filter((r) => r.kind === t.kind), mine, pool.filter((r) => r.kind === t.kind && r.award === t.award), pool.filter((r) => r.kind === t.kind), pool] : [mine.filter((r) => r.kind === t.kind), mine, pool.filter((r) => r.kind === t.kind), pool]; return tiers.find((x) => x.length >= 5) ?? tiers.find((x) => x.length) ?? []; };
  const now = (t: R, pool: R[]) => { const k = pool.filter((r) => r.kind === t.kind); const a = similarTitled(t.title, k.filter((r) => r.agency === t.agency), (r) => r.title); if (a.length >= 2) return a; const b = similarTitled(t.title, k, (r) => r.title); return b.length >= 2 ? b : old(t, pool); };
  const knn = (k: number) => (t: R, pool: R[]) => {
    const c = pool.filter((r) => r.kind === t.kind); if (!c.length) return old(t, pool);
    const lb = Math.log10(t.base), tk = titleKey(t.title);
    return c.map((r) => ({ r, d: Math.abs(Math.log10(r.base) - lb) / 0.5 - (r.agency === t.agency ? 0.5 : 0) + (1 - similarity(tk, titleKey(r.title))) * 1.5 })).sort((a, b) => a.d - b.d).slice(0, k).map((x) => x.r);
  };
  const pools: Record<string, (t: R, p: R[]) => R[]> = { "예전": old, "지금(PR412)": now, knn3: knn(3), knn5: knn(5), knn10: knn(10), knn20: knn(20) };
  pools["지금, 이름 비슷한 것 없으면 knn10"] = (t, p) => { const k = p.filter((r) => r.kind === t.kind); const a = similarTitled(t.title, k.filter((r) => r.agency === t.agency), (r) => r.title); if (a.length >= 2) return a; const b = similarTitled(t.title, k, (r) => r.title); return b.length >= 2 ? b : knn(10)(t, p); };
  const hls = [0, 365, 180, 90, 60, 30];
  // 표본별 무게 가운데 값 (표본 1~4건)
  const wmed = (xs: R[], at: string, hl: number) => { if (!hl) return med(xs.map((r) => r.rate)); const ws = xs.map((r) => ({ v: r.rate, w: Math.pow(0.5, (Date.parse(at) - Date.parse(r.at)) / 864e5 / hl) })).sort((a, b) => a.v - b.v); const tot = ws.reduce((a, b) => a + b.w, 0); let c = 0; for (const x of ws) { c += x.w; if (c >= tot / 2) return x.v; } return ws[ws.length - 1].v; };
  console.log(`${name} 개찰 ${rows.length} · 시험 ${T.length}`);
  const prior = T.map((t) => rows.filter((r) => r.at < t.at && r.no !== t.no));
  for (const [pn, pf] of Object.entries(pools)) {
    const picks = T.map((t, i) => pf(t, prior[i]));
    for (const hl of hls) {
      const e: number[] = []; let cov = 0, covN = 0, pin = 0;
      T.forEach((t, i) => {
        const s = picks[i]; if (!s.length) return;
        const samples: RateSample[] = s.slice().sort((a, b) => b.at.localeCompare(a.at)).map((r) => [r.at.slice(0, 10), r.rate]);
        const st = rateStats(samples, { halfLifeDays: hl || undefined, asOf: t.at });
        const pred = st ? rateDefault(st) : wmed(s, t.at, hl);
        e.push(Math.abs(pred - t.rate));
        if (st) { covN++; if (t.rate >= st.q[0] && t.rate <= st.q[4]) cov++; const L = (q: number, p: number) => (t.rate - q) * (p - (t.rate < q ? 1 : 0)); pin += L(st.q[0], 0.1) + L(st.q[4], 0.9); }
      });
      console.log(`${name} ${pn.padEnd(22)} 반감 ${String(hl || "-").padStart(3)} n=${e.length} 오차중앙 ${med(e).toFixed(3)} 평균 ${mean(e).toFixed(3)} 0.5안 ${pct(e.filter((x) => x <= 0.5).length, e.length)} 1안 ${pct(e.filter((x) => x <= 1).length, e.length)} | 10~90% 범위 적중 ${covN ? pct(cov, covN) : "-"} (n=${covN}) 핀볼 ${covN ? (pin / covN).toFixed(3) : "-"}`);
    }
  }
  // 3) 물품 참가 업체 수: 같은 구분 지난 개찰로 낙찰율 ~ log(참가수) 기울기, 예상 참가수(같은 기관·구분 지난 가운데값)로 보정
  const goods = (k: string) => nuri ? k === "물품" : k === "물품";
  for (const mode of ["예상 참가수", "실제 참가수(상한)"]) {
    for (const hl of [0, 90]) {
      const e0: number[] = [], e1: number[] = [];
      T.forEach((t, i) => {
        if (!goods(t.kind) || !(t.bidders > 0)) return;
        const p = prior[i].filter((r) => r.kind === t.kind && r.bidders > 0); if (p.length < 30) return;
        const x = p.map((r) => Math.log(r.bidders)), y = p.map((r) => r.rate); const mx = mean(x), my = mean(y);
        const slope = x.reduce((a, v, j) => a + (v - mx) * (y[j] - my), 0) / x.reduce((a, v) => a + (v - mx) ** 2, 0);
        const s = now(t, prior[i]); if (!s.length) return;
        const samples: RateSample[] = s.slice().sort((a, b) => b.at.localeCompare(a.at)).map((r) => [r.at.slice(0, 10), r.rate]);
        const st = rateStats(samples, { halfLifeDays: hl || undefined, asOf: t.at });
        const base = st ? rateDefault(st) : wmed(s, t.at, hl);
        const sb = s.filter((r) => r.bidders > 0); if (!sb.length) return;
        const poolLog = mean(sb.map((r) => Math.log(r.bidders)));
        const ag = prior[i].filter((r) => r.agency === t.agency && r.kind === t.kind && r.bidders > 0);
        const est = mode.startsWith("실제") ? Math.log(t.bidders) : ag.length >= 3 ? Math.log(med(ag.map((r) => r.bidders))) : poolLog;
        e0.push(Math.abs(base - t.rate)); e1.push(Math.abs(base + slope * (est - poolLog) - t.rate));
      });
      if (e0.length) console.log(`${name} 물품 ${mode} 반감 ${hl || "-"} n=${e0.length} 보정 전 오차중앙 ${med(e0).toFixed(3)} 평균 ${mean(e0).toFixed(3)} → 보정 후 ${med(e1).toFixed(3)} 평균 ${mean(e1).toFixed(3)}`);
    }
  }
}

async function src() {
  const d = await fetch(`${SITE}/d2b-bids-data.json`).then((r) => r.json());
  evalSrc("D2B", (d.results as any[]).filter((r) => r.ranks?.[0]?.rate > 50 && r.ranks[0].rate < 120 && r.ranks[0].amount > 0)
    .map((r) => ({ no: r.no, title: r.title, agency: (r.agency ?? "").replace(/\s/g, ""), at: r.openedAt, kind: r.kind, award: r.award ?? "", rate: r.ranks[0].rate, base: r.ranks[0].amount / (r.ranks[0].rate / 100), bidders: r.bidders ?? 0 })), false);
  const n = await fetch(`${SITE}/nuri-bids-data.json`).then((r) => r.json());
  evalSrc("NURI", (n.results as any[]).filter((r) => r.state === "개찰완료" && r.ranks?.[0]?.rate > 50 && r.ranks[0].rate < 120)
    .map((r) => ({ no: `${r.no}-${r.ord}`, title: r.title, agency: (r.agency ?? "").replace(/\s/g, ""), at: r.openedAt, kind: r.biz ?? "", award: r.award ?? "", rate: r.ranks[0].rate, base: r.base || (r.ranks[0].amount ? r.ranks[0].amount / (r.ranks[0].rate / 100) : 1e8), bidders: r.bidders ?? 0 })), true);
}

async function nara() {
  const rows: AgencyRow[][] = [];
  for (let i = 0; i < 64; i += 4) {
    const gz = await r2Get(`idx/agency/${String(i).padStart(2, "0")}.json.gz`); if (!gz) continue;
    const f = JSON.parse(gunzipSync(gz).toString("utf8")) as AgencyIndexFile;
    for (const rs of Object.values(f.agencies)) rows.push(rs);
  }
  let maxD = ""; for (const rs of rows) for (const r of rs) if (r[2] > maxD) maxD = r[2];
  const since = new Date(Date.parse(maxD) - 56 * 864e5).toISOString().slice(0, 10);
  console.log(`NARA 기관 ${rows.length} · 최신 ${maxD} · 시험 시작 ${since}`);
  // 사정율 추천 구간
  const hls = [730, 365, 180, 90];
  const acc = new Map<number, { n: number; t1: number; t3: number; err: number[] }>(hls.map((h) => [h, { n: 0, t1: 0, t3: 0, err: [] }]));
  // 같은 수요기관 비슷한 공고 낙찰률
  const pr = new Map<string, number[]>();
  const add = (k: string, v: number) => (pr.get(k) ?? pr.set(k, []).get(k)!).push(v);
  let seen = 0;
  for (const rs of rows) for (const r of rs) {
    const [no, title, date, biz, , rate, , method, , base, plnprc] = r;
    if (date < since) continue;
    if (base > 0 && plnprc > 0 && method !== "N") {
      const actual = (plnprc / base) * 100;
      if (actual > 90 && actual < 110) {
        const data = assessSamples(rs, biz, no, date);
        for (const h of hls) { const st = assessStats(data, undefined, date, 5, h); if (!st) continue; const a = acc.get(h)!; const hit = assessHit(st, actual); a.n++; if (hit.top1) a.t1++; if (hit.top3) a.t3++; a.err.push(Math.abs((st.windows[0] ? (st.windows[0].lo + st.windows[0].hi) / 2 : st.q[2]) - actual)); }
      }
    }
    if (rate > 50 && rate <= 110 && seen < 8000) {
      const key = titleKey(title);
      const cand = rs.filter((x) => x[2] < date && x[0] !== no && x[5] > 50 && x[5] <= 110 && x[3] === biz).map((x) => ({ x, s: similarity(key, titleKey(x[1])) })).filter((c) => c.s >= 0.6);
      if (!cand.length) continue;
      seen++;
      const top3 = [...cand].sort((a, b) => b.s - a.s || b.x[2].localeCompare(a.x[2])).slice(0, 3);
      add("지금 top3 평균", Math.abs(mean(top3.map((c) => c.x[5])) - rate));
      add("최근 3건 평균", Math.abs(mean([...cand].sort((a, b) => b.x[2].localeCompare(a.x[2])).slice(0, 3).map((c) => c.x[5])) - rate));
      add("최근 1건", Math.abs([...cand].sort((a, b) => b.x[2].localeCompare(a.x[2]))[0].x[5] - rate));
      for (const h of [365, 180, 90]) { const ws = cand.map((c) => ({ v: c.x[5], w: c.s * Math.pow(0.5, (Date.parse(date) - Date.parse(c.x[2])) / 864e5 / h) })); const tot = ws.reduce((a, b) => a + b.w, 0); add(`전체 가중평균 반감${h}`, Math.abs(ws.reduce((a, b) => a + b.v * b.w, 0) / tot - rate)); }
    }
  }
  for (const [h, a] of acc) console.log(`NARA 사정율 반감 ${h}일 n=${a.n} 1순위 구간 ${pct(a.t1, a.n)} 3구간 ${pct(a.t3, a.n)} 기본값 오차중앙 ${med(a.err).toFixed(3)}`);
  for (const [k, v] of pr) console.log(`NARA 낙찰률 ${k.padEnd(16)} n=${v.length} 오차중앙 ${med(v).toFixed(3)} 평균 ${mean(v).toFixed(3)} 0.5안 ${pct(v.filter((x) => x <= 0.5).length, v.length)}`);
}

(async () => { if (part === "src") await src(); else await nara(); })();
