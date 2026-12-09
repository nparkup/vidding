/* 임시 측정 2: 실제 적용 함수로 확인 + 공동주택 변화율 최근 가중. 머지하지 않는다 */
import { gunzipSync } from "node:zlib";
import { r2Get } from "./awards/r2";
import { similarity, titleKey } from "../src/lib/textSim";
import { rateStats, rateDefault, wquant, type RateSample } from "../src/lib/rateStats";
import { d2bNear, d2bRateOf } from "../src/lib/d2bPredict";
import type { D2bBid, D2bResult } from "../src/lib/d2b";

const SITE = "https://nparkup.github.io/vidding";
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length ? (s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) : NaN; };
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const pct = (a: number, n: number) => `${(a / n * 100).toFixed(1)}%`;
const line = (k: string, e: number[]) => console.log(`${k} n=${e.length} 오차중앙 ${med(e).toFixed(3)} 평균 ${mean(e).toFixed(3)} 0.5안 ${pct(e.filter((x) => x <= 0.5).length, e.length)} 1안 ${pct(e.filter((x) => x <= 1).length, e.length)}`);

async function d2b() {
  const d = await fetch(`${SITE}/d2b-bids-data.json`).then((r) => r.json());
  const res = (d.results as D2bResult[]).slice().sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  const ok = (r: D2bResult) => !!r.ranks[0]?.rate && r.ranks[0].rate > 50 && r.ranks[0].rate < 120 && (r.ranks[0].amount ?? 0) > 0;
  const last = res[res.length - 1].openedAt;
  const from = new Date(Date.parse(last) - 60 * 864e5).toISOString();
  const T = res.filter((r) => r.openedAt >= from && ok(r));
  const eDetail: number[] = [], eRate: number[] = []; let cov = 0, covN = 0;
  for (const t of T) {
    const pool = res.filter((r) => r.openedAt < t.openedAt);
    const b = { no: t.no, title: t.title, agency: t.agency, kind: t.kind, base: t.ranks[0].amount! / (t.ranks[0].rate! / 100) } as unknown as D2bBid;
    const near = d2bNear(pool, b);
    const samples: RateSample[] = near.slice().sort((x, y) => y.openedAt.localeCompare(x.openedAt)).map((r) => [r.openedAt.slice(0, 10), r.ranks[0].rate!]);
    const st = rateStats(samples, { halfLifeDays: 90, asOf: t.openedAt });
    if (st) { eDetail.push(Math.abs(rateDefault(st) - t.ranks[0].rate!)); covN++; if (t.ranks[0].rate! >= st.q[0] && t.ranks[0].rate! <= st.q[4]) cov++; }
    const rs = d2bRateOf(pool, b, Date.parse(t.openedAt));
    if (rs) eRate.push(Math.abs(rs.p50 - t.ranks[0].rate!));
  }
  line("CHK D2B 상세 기본값(가까운 20건+90일)", eDetail);
  console.log(`CHK D2B 상세 10~90% 범위 적중 ${pct(cov, covN)}`);
  line("CHK D2B 예측 화면 p50(가까운 20건+90일)", eRate);
}

async function naraPrior() {
  const gz = await r2Get("stats/agency.json.gz");
  const agency = JSON.parse(gunzipSync(gz!).toString("utf8")) as Record<string, [string, string, number, "Q" | "N", string][]>;
  let maxD = ""; for (const rows of Object.values(agency)) for (const r of rows) if (r[4] > maxD) maxD = r[4];
  const since = new Date(Date.parse(maxD.slice(0, 10)) - 56 * 864e5).toISOString().slice(0, 10);
  const e0: number[] = [], e1: number[] = []; let n = 0;
  for (const rows of Object.values(agency)) for (const t of rows) {
    if (t[4] < since || !(t[2] > 50 && t[2] <= 110) || n >= 8000) continue;
    const key = titleKey(t[1]);
    const all = rows.filter((a) => a[4] < t[4] && a[0] !== t[0]).map((a) => ({ a, s: similarity(key, titleKey(a[1])) })).filter((x) => x.s >= 0.6);
    if (!all.length) continue; n++;
    const top3 = [...all].sort((x, y) => y.s - x.s || y.a[4].localeCompare(x.a[4])).slice(0, 3);
    e0.push(Math.abs(mean(top3.map((x) => x.a[2])) - t[2]));
    const ok = all.filter((x) => x.a[2] > 50 && x.a[2] <= 110);
    if (!ok.length) { e1.push(e0[e0.length - 1]); continue; }
    const ws = ok.map((x) => ({ v: x.a[2], w: x.s * Math.pow(0.5, Math.max(0, Date.parse(t[4].slice(0, 10)) - Date.parse(x.a[4].slice(0, 10))) / (90 * 864e5)) }));
    const tot = ws.reduce((a, b) => a + b.w, 0);
    e1.push(Math.abs((tot > 0 ? ws.reduce((a, b) => a + b.v * b.w, 0) / tot : mean(top3.map((x) => x.a[2]))) - t[2]));
  }
  line("CHK NARA 낙찰률 지금 top3 평균", e0);
  line("CHK NARA 낙찰률 유사도×최근 가중(90일)", e1);
}

async function apt() {
  type Row = [string, string, string, string, string, string, string, number, string, string, string];
  const rows: Row[] = [];
  for (let y = 2016; y <= 2026; y++) { const gz = await r2Get(`apt/award/${y}.json.gz`).catch(() => null); if (gz) rows.push(...(JSON.parse(gunzipSync(gz).toString("utf8")) as Row[])); }
  console.log(`APT 낙찰 ${rows.length}`);
  const months = (a: string, b: string) => { if (!a || !b) return 0; const m = (Date.parse(b) - Date.parse(a)) / (30.44 * 864e5); return m > 1 && m < 61 ? Math.round(m) : 0; };
  const by = new Map<string, Row[]>();
  for (const r of rows) { if (!(r[7] > 0) || !r[10] || !r[1]) continue; const k = `${r[1]}|${r[3]}${r[4]}${r[5]}`; (by.get(k) ?? by.set(k, []).get(k)!).push(r); }
  type P = { cat: string; aw: string; ratio: number; at: string };
  const pairs: P[] = [];
  for (const [k, l] of by) { l.sort((a, b) => a[10].localeCompare(b[10])); for (let i = 1; i < l.length; i++) { const a = l[i - 1], b = l[i]; if (Date.parse(b[10]) - Date.parse(a[10]) < 120 * 864e5) continue; const ma = months(a[8], a[9]), mb = months(b[8], b[9]); pairs.push({ cat: k.split("|")[1], aw: b[6], ratio: (b[7] / a[7]) * (ma && mb ? ma / mb : 1), at: b[10] }); } }
  const same = (r: number) => r >= 0.75 && r <= 1.33;
  const cutoff = "2026-01-01";
  const train = pairs.filter((p) => p.at < cutoff && same(p.ratio)), test = pairs.filter((p) => p.at >= cutoff && same(p.ratio));
  console.log(`APT 짝 ${pairs.length} · 학습 ${train.length} · 시험 ${test.length}`);
  for (const hl of [0, 1460, 730, 365, 180]) {
    const w = (p: P) => (hl ? Math.pow(0.5, (Date.parse(cutoff) - Date.parse(p.at)) / 864e5 / hl) : 1);
    const statOf = (ps: P[]) => { const xs = ps.map((p) => ({ v: p.ratio, w: w(p) })); return { n: ps.length, med: wquant(xs, 0.5), lo: wquant(xs, 0.1), hi: wquant(xs, 0.9) }; };
    const g = (f: (p: P) => string) => { const m = new Map<string, P[]>(); for (const p of train) (m.get(f(p)) ?? m.set(f(p), []).get(f(p))!).push(p); return new Map([...m].map(([k, v]) => [k, statOf(v)])); };
    const ca = g((p) => `${p.cat}|${p.aw}`), c = g((p) => p.cat), all = statOf(train);
    const e: number[] = []; let w10 = 0, inR = 0;
    for (const t of test) { const s = (ca.get(`${t.cat}|${t.aw}`)?.n ?? 0) >= 30 ? ca.get(`${t.cat}|${t.aw}`)! : (c.get(t.cat)?.n ?? 0) >= 30 ? c.get(t.cat)! : all; const err = Math.abs(s.med / t.ratio - 1); e.push(err); if (err <= 0.1) w10++; if (t.ratio >= s.lo && t.ratio <= s.hi) inR++; }
    console.log(`APT 반감 ${hl || "-"} 오차율 가운데 ${(med(e) * 100).toFixed(2)}% · 10% 안 ${pct(w10, e.length)} · 10~90% 범위 적중 ${pct(inR, e.length)}`);
  }
}

(async () => { await d2b().catch((e) => console.log("D2B 실패", e)); await naraPrior().catch((e) => console.log("NARA 실패", e)); await apt().catch((e) => console.log("APT 실패", e)); })();
