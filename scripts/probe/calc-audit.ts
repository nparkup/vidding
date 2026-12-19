/**
 * 임시 점검: 실사이트 자료(정적 JSON)로 입찰 예측 계산을 화면과 같은 순서로 돌려 빈 값·NaN·0%·항상 같은 값을 센다.
 * 네 출처(나라장터·공동주택·누리장터·국방전자조달). 결과는 calc-audit.json
 */
import { writeFileSync } from "node:fs";
import { forecast, winChance, methodCode, type AwardAnalysis } from "@/lib/awards/analysis";
import { predict, templateSheet, levelNeedOf, DEFAULT_COMPANY, type CompanyInput, type EvalSheet } from "@/lib/evalscore";
import { bidSheet } from "@/lib/criteria";
import { estimateRival, type AwardStats } from "@/lib/rivalRate";
import { methodProfile } from "@/lib/bidMethod";
import { nuriListBid, nuriRateOf, nuriQual } from "@/lib/nuriPredict";
import { d2bToBid, d2bRateOf, d2bAssessOf, d2bQual } from "@/lib/d2bPredict";
import { forecastAptPrice, aptPeriods } from "@/lib/aptPrice";
import type { Bid } from "@/lib/types";
import { recommendRate as recReal } from "@/lib/recommendRate";
import { aptTitleSim } from "@/lib/aptPrice";

const SITE = (process.env.SITE_URL ?? "").replace(/\/$/, "");
const N_NARA = Number(process.env.N_NARA ?? 1500);
const out: Record<string, unknown> = { site: SITE, at: new Date().toISOString() };

const status: Record<string, number> = {};
async function j<T>(p: string): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try {
      const r = await fetch(`${SITE}/${p}`);
      const k = `${p.split("/")[0]}:${r.status}`; status[k] = (status[k] ?? 0) + 1;
      if (r.status === 404) return null;
      if (r.status === 429) { await new Promise((s) => setTimeout(s, 3000 * (i + 1))); continue; }
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as T;
    } catch { await new Promise((s) => setTimeout(s, 500 * (i + 1))); }
  }
  return null;
}
async function pool<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const res: R[] = new Array(xs.length);
  let k = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (k < xs.length) { const i = k++; res[i] = await f(xs[i]); } }));
  return res;
}
const bad = (v: unknown) => typeof v === "number" && !Number.isFinite(v);
/** 객체 안의 NaN·Infinity 경로 */
function nanPaths(o: unknown, path = "", acc: string[] = []): string[] {
  if (acc.length > 5) return acc;
  if (bad(o)) acc.push(path);
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) if (k !== "sheet") nanPaths(v, `${path}.${k}`, acc);
  return acc;
}
class Tally {
  c: Record<string, number> = {};
  ex: Record<string, string[]> = {};
  hit(k: string, e?: string) { this.c[k] = (this.c[k] ?? 0) + 1; if (e) { (this.ex[k] ??= []); if (this.ex[k].length < 6) this.ex[k].push(e); } }
}
const hist = (xs: number[]) => { const m = new Map<string, number>(); for (const x of xs) m.set(String(x), (m.get(String(x)) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8); };
const isNego = (m?: string) => m === "협상에 의한 계약" || m === "종합심사";
const r3 = (n: number) => Math.round(n * 1000) / 1000;
function recommendRate(x: { nego: boolean; floor?: number; suggest?: number; rival: number }) {
  if (x.nego) return r3(x.rival);
  if (x.suggest !== undefined) return Math.min(100, r3(Math.max(x.floor ?? 0, x.suggest)));
  if (x.floor !== undefined) return Math.min(100, r3(x.floor + 0.25));
  return r3(x.rival);
}
/** 실적·신용이 넉넉한 보통 회사 */
const good = (bid: Bid): CompanyInput => ({ ...DEFAULT_COMPANY, years: 12, employees: 40, techStaff: 8, creditGrade: "A0" as CompanyInput["creditGrade"], pastPerformance: Math.max(1, bid.baseAmount) * 3, perfWins: [{ amount: Math.max(1, bid.baseAmount) * 3, date: "2025-06-01" }], patents: [] });

interface Docs { files?: unknown[]; sheet?: EvalSheet; notice?: Parameters<typeof bidSheet>[2]["notice"]; quant?: Parameters<typeof bidSheet>[2]["quant"]; qual?: { basis?: Parameters<typeof bidSheet>[1] } }

/** ScorePredictor 계산 순서를 따라 한 공고 계산 */
function runPredict(t: Tally, src: string, bid: Bid, docs: Docs | null, analysis: AwardAnalysis | null, extra: { rivalFallback?: number; nuri?: boolean; awardStats?: AwardStats | null }) {
  const tag = `${src}|${bid.bizType}|${bid.contractMethod}`;
  const ex = `${bid.id} ${bid.title.slice(0, 40)}`;
  const prof = methodProfile(bid);
  if (!prof.open) { t.hit("참가 불가 방식(제외)"); return; }
  const basis = docs?.qual?.basis;
  const template = templateSheet(bid, basis);
  const crit = docs ? bidSheet(bid, basis, { extracted: docs.sheet, notice: docs.notice, quant: docs.quant, trusted: extra.nuri }) : null;
  const active = extra.nuri ? (docs?.sheet ? crit : null) : crit ?? template;
  if (!active) { t.hit(`${src}: 평가표 없음 → 점수 계산 안 됨`, ex); return; }
  if (!active.items.length) t.hit(`${src}: 평가 항목 0개`, ex);
  const sum = active.items.reduce((a, i) => a + (i.kind === "bonus" || i.kind === "penalty" ? 0 : i.max), 0);
  if (Math.abs(sum - 100) > 0.6 && active.method !== "적격심사") t.hit(`${src}: 배점 합 100 아님(${active.method})`, `${ex} 합=${sum}`);
  const floor = active.lowerLimit;
  const fc = forecast(analysis, bid, floor);
  const rivalEst = extra.awardStats ? estimateRival(extra.awardStats, bid) : undefined;
  const rivalDefault = fc.rival?.value ?? rivalEst?.rate ?? extra.rivalFallback;
  const rivalRate = rivalDefault ? Math.min(100, Math.max(50, Math.round(rivalDefault * 100) / 100)) : DEFAULT_COMPANY.rivalRate;
  if (!rivalDefault && isNego(active.method)) t.hit(`${src}: 협상인데 예상 최저 경쟁 투찰률 없음(기본 86%)`, ex);
  const nego = isNego(active.method);
  const rate = recommendRate({ nego, floor: nego ? undefined : floor ?? bid.lowerLimitRate, suggest: nego ? undefined : fc.suggestRate?.value, rival: rivalRate });
  if (active.method === "적격심사" && floor === undefined && bid.lowerLimitRate === undefined) t.hit(`${src}: 적격인데 하한율 없음`, ex);
  if (active.method !== bid.contractMethod) t.hit(`${src}: 평가표 방식≠공고 방식 (${bid.contractMethod}→${active.method})`, ex);
  if (!bid.baseAmount) t.hit(`${src}: 기초금액 0(금액 표시 안 됨)`, ex);
  const goodWin = !nego ? predict(active, bid, { ...good(bid), bidRate: rate, rivalRate }).rateWindow : undefined;
  const rate2 = recReal({ nego, floor: nego ? undefined : floor ?? bid.lowerLimitRate, suggest: nego ? undefined : fc.suggestRate?.value, rival: rivalRate, window: goodWin }).rate;
  for (const [name, co] of [["기본값", { ...DEFAULT_COMPANY, bidRate: rate, rivalRate }], ["좋은 회사", { ...good(bid), bidRate: rate2, rivalRate }]] as const) {
    let res;
    try { res = predict(active, bid, co); } catch (e) { t.hit(`${src}: predict 오류`, `${ex} ${(e as Error).message}`); continue; }
    const np = nanPaths({ total: res.total, max: res.max, tech: res.techScore, w: res.rateWindow, items: res.items.map((i) => i.score) });
    if (np.length) t.hit(`${src}: 점수 NaN (${name})`, `${ex} ${np.join(",")}`);
    if (name === "좋은 회사") {
      t.hit(`${tag}: 통과 ${res.passed === undefined ? "판정없음" : res.passed ? "예" : "아니오"}`);
      if (res.passed === false) t.hit(`${src}: 좋은 회사도 미달(${active.method})`, `${ex} ${res.total}/${res.max} ${res.passLabel ?? ""} gap ${res.gap}`);
      if (res.pending > 0) t.hit(`${src}: 확인 필요 점수 있음`, `${ex} ${res.pending}점`);
      if (active.method === "적격심사" && !res.rateWindow) t.hit(`${src}: 적격인데 통과 투찰 구간 없음`, `${ex} 하한율 ${floor} 점수 ${res.total}`);
      if (res.rateWindow && res.rateWindow.low > res.rateWindow.high) t.hit(`${src}: 통과 구간 거꾸로`, `${ex} ${JSON.stringify(res.rateWindow)}`);
      if (rate2 !== rate) t.hit(`${src}: 추천 투찰률을 통과 구간으로 옮김`, `${ex} ${rate} → ${rate2}`);
      if (res.rateWindow && (rate2 < res.rateWindow.low - 1e-9 || rate2 > res.rateWindow.high + 1e-9)) t.hit(`${src}: 추천 투찰률이 통과 구간 밖`, `${ex} 추천 ${rate2} 구간 ${res.rateWindow.low}~${res.rateWindow.high}`);
      if (res.rateWindow && res.passed === false) t.hit(`${src}: 통과 구간 안인데 미달`, `${ex} ${res.total}`);
      if (!analysis) continue;
      const price = res.items.find((i) => i.kind === "price");
      const ch = winChance({ method: bid.contractMethod, fc, similar: analysis.similar?.stat, history: analysis.history, bidRate: rate2, floor: floor ?? bid.lowerLimitRate, passed: res.passed, proposal: co.proposal, priceRatio: price ? price.ratio : undefined, levelNeed: levelNeedOf(res) });
      if (!ch) t.hit(`${src}: 낙찰 가능성 없음(예상 참가 수 없음)`, ex);
      else {
        if (nanPaths(ch).length) t.hit(`${src}: 낙찰 가능성 NaN`, ex);
        if (ch.high === 0) t.hit(`${src}: 낙찰 가능성 0% (좋은 회사)`, `${ex} ${ch.basis.at(-1)?.slice(0, 80)}`);
        (out as any)._chance ??= {}; ((out as any)._chance[tag] ??= []).push(ch.high);
      }
    }
  }
  // 예측값 범위
  if (analysis) {
    if (!fc.bidders) t.hit(`${src}: 예상 참가 업체 수 없음`, ex);
    else if (fc.bidders.q.some((n) => !(n >= 1))) t.hit(`${src}: 예상 참가 0곳/NaN`, `${ex} ${fc.bidders.q}`);
    if (fc.winRate && (fc.winRate.value < 50 || fc.winRate.value > 110)) t.hit(`${src}: 낙찰률 범위 밖`, `${ex} ${fc.winRate.value}`);
    if (fc.suggestRate && floor && fc.suggestRate.value < floor) t.hit(`${src}: 추천 투찰률 < 하한율`, `${ex} ${fc.suggestRate.value} < ${floor}`);
    if (fc.pre && (fc.pre.value < 95 || fc.pre.value > 105)) t.hit(`${src}: 예정가격 비율 이상`, `${ex} ${fc.pre.value}`);
    if (methodCode(bid.contractMethod) === "Q" && !fc.suggestRate) t.hit(`${src}: 적격인데 과거 낙찰자 투찰률 없음`, ex);
    const np = nanPaths(fc);
    if (np.length) t.hit(`${src}: forecast NaN`, `${ex} ${np.join(",")}`);
  }
}

async function nara(t: Tally) {
  const bids = (await j<Bid[]>("bids-data.json")) ?? [];
  const now = Date.now();
  const live = bids.filter((b) => new Date(b.closeAt).getTime() > now);
  out.nara = { total: bids.length, live: live.length };
  const stats = await j<AwardStats>("award-stats.json");
  const sample = live.sort(() => Math.random() - 0.5).slice(0, N_NARA);
  let withA = 0, withD = 0;
  await pool(sample, 3, async (bid) => {
    const [a, d] = await Promise.all([j<AwardAnalysis>(`award-analysis/${encodeURIComponent(bid.id)}.json`), j<Docs | unknown[]>(`attachments/${encodeURIComponent(bid.id)}.json`)]);
    if (a) withA++; else t.hit("nara: 낙찰 분석 파일 없음", `${bid.id} ${bid.bizType} ${bid.contractMethod}`);
    if (d) withD++;
    const docs = Array.isArray(d) ? { files: d } : (d as Docs | null);
    try { runPredict(t, "nara", bid, docs, a, { awardStats: stats }); } catch (e) { t.hit("nara: 계산 중 오류", `${bid.id} ${(e as Error).stack?.split("\n").slice(0, 3).join(" | ")}`); }
  });
  Object.assign(out.nara as object, { sample: sample.length, withAnalysis: withA, withDocs: withD });
}

async function nuri(t: Tally) {
  const f = await j<any>("nuri-bids-data.json");
  const d = (await j<Record<string, any>>("nuri-docs-data.json")) ?? {};
  if (!f) { t.hit("nuri: 자료 파일 없음"); return; }
  const now = Date.now();
  const live = f.items.filter((b: any) => new Date(b.closeAt).getTime() > now);
  const inPredict = live.filter((b: any) => d[`${b.no}-${b.ord}`]);
  out.nuri = { total: f.items.length, live: live.length, inPredictList: inPredict.length, rates: f.rates?.length, results: f.results?.length, awards: hist(live.map((b: any) => b.award ?? "(없음)")) };
  for (const b of inPredict) {
    const bid = nuriListBid(b);
    const x = d[bid.id];
    const docs: Docs = { files: [], sheet: x.sheet, notice: x.notice, qual: nuriQual(b) as any };
    if (!x.sheet) t.hit(x.ai ? "nuri: 평가표 없음, 즉석 판독 대상" : "nuri: 평가표 없음, 즉석 판독도 없음", `${bid.id} ${b.award}`);
    const rate = nuriRateOf(f.rates, b);
    if (!rate) t.hit("nuri: 지난 개찰 투찰률 자료 없음", `${bid.id} ${b.biz} ${b.award}`);
    if (/최저/.test(b.award ?? "")) t.hit("nuri: 최저가 공고를 적격심사로 계산", `${bid.id} ${b.award}`);
    try { runPredict(t, "nuri", bid, docs, null, { nuri: true, rivalFallback: bid.contractMethod === "협상에 의한 계약" ? rate?.p50 : undefined }); } catch (e) { t.hit("nuri: 계산 중 오류", `${bid.id} ${(e as Error).message}`); }
  }
}

async function d2b(t: Tally) {
  const f = await j<any>("d2b-bids-data.json");
  if (!f) { t.hit("d2b: 자료 파일 없음"); return; }
  const now = Date.now();
  const live = f.items.filter((b: any) => b.kind !== "공개수의" && new Date(b.closeAt).getTime() > now);
  out.d2b = { total: f.items.length, live: live.length, results: f.results?.length, kinds: hist(live.map((b: any) => `${b.kind}/${b.award ?? "-"}`)) };
  for (const b of live) {
    const bid = d2bToBid(b);
    const rate = d2bRateOf(f.results, b);
    if (!rate) t.hit("d2b: 지난 개찰 투찰률 자료 없음", `${bid.id} ${b.kind}`);
    const as = d2bAssessOf(f, b);
    if (!as.data && !as.similar) t.hit("d2b: 사정율 표본 없음", `${bid.id} ${b.kind}`);
    const docs: Docs = { files: [], qual: d2bQual(b) as any };
    try { runPredict(t, "d2b", bid, docs, null, { rivalFallback: rate?.p50 }); } catch (e) { t.hit("d2b: 계산 중 오류", `${bid.id} ${(e as Error).message}`); }
  }
}

const PRICEABLE = new Set<string>(["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"]);
async function apt(t: Tally) {
  const f = await j<any>("apt-bids-data.json");
  const h = (await j<Record<string, any>>("apt-history-data.json")) ?? {};
  if (!f) { t.hit("apt: 자료 파일 없음"); return; }
  const now = Date.now();
  const open = f.items.filter((b: any) => PRICEABLE.has(b.category) && new Date(b.closeAt).getTime() > now);
  out.apt = { total: f.items.length, open: open.length, model: !!f.pricing, cats: hist(open.map((b: any) => b.category)) };
  const rates: number[] = [];
  for (const b of open) {
    const ex = `${b.no} ${b.category} ${b.title.slice(0, 30)}`;
    const sj = (x: string) => x.replace(/미화/g, "청소").replace(/보안/g, "경비").replace(/방역/g, "소독").replace(/엘리베이터/g, "승강기");
    if (b.prior && aptTitleSim(sj(b.prior.title), sj(b.title)) === 0) t.hit("apt: 직전 계약 공고명이 전혀 다른 일(고친 뒤 비슷한 단지 기준으로)", `${ex} ← ${b.prior.title} ${b.prior.amount}`);
    const ref = !b.prior ? b.ref : undefined;
    const prior = b.prior ?? (ref ? { amount: ref.amount } : undefined);
    if (!prior) { t.hit("apt: 직전 계약·기준 금액 없음 → 예상 낙찰금액 계산 안 됨", ex); continue; }
    if (!(prior.amount > 0)) t.hit("apt: 직전 금액 0", ex);
    const p = aptPeriods(b.prior, b);
    if (b.months) { p.now = b.months; p.nowFrom = b.monthsFrom; }
    const pm = p.prior, nm = p.nowFrom === "직전과 같다고 봄" ? pm : p.now;
    const k = pm && nm ? nm / pm : 1;
    if (k > 3 || k < 0.33) t.hit("apt: 계약기간 보정 배수 과함", `${ex} ${pm}→${nm} (${p.priorFrom}/${p.nowFrom}) 직전 ${prior.amount} ${b.prior?.start}~${b.prior?.end} ${b.prior?.title?.slice(0, 30)} | 이번 ${b.monthsFrom}`);
    const fc = f.pricing ? forecastAptPrice(f.pricing, b.category, b.award, prior, k, b.closeAt) : undefined;
    if (!fc) { t.hit("apt: 예측 함수가 값 없음", ex); continue; }
    if (nanPaths(fc).length) t.hit("apt: 예측 NaN", `${ex} ${nanPaths(fc)}`);
    if (!(fc.mid > 0)) t.hit("apt: 예상 낙찰금액 0 이하", ex);
    if (fc.rate > 1.6 || fc.rate < 0.6) t.hit("apt: 직전 대비 변화율 과함", `${ex} ${fc.rate.toFixed(3)} 직전 ${prior.amount} k=${k.toFixed(2)}`);
    rates.push(Math.round(fc.rate * 1000) / 1000);
    const hh = h[b.no];
    if (!hh) t.hit("apt: 낙찰 기록(history) 없음", ex);
    else if (!hh.competition) t.hit("apt: 경쟁 강도 없음", ex);
  }
  (out.apt as any).rateHist = hist(rates);
}

async function main() {
  const t = new Tally();
  for (const [n, f] of [["nara", nara], ["nuri", nuri], ["d2b", d2b], ["apt", apt]] as const) {
    try { await f(t); } catch (e) { t.hit(`${n}: 단계 오류`, (e as Error).stack?.split("\n").slice(0, 3).join(" | ")); }
    console.log(n, "done");
  }
  const ch = (out as any)._chance ?? {};
  delete (out as any)._chance;
  out.chanceHist = Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, { n: (v as number[]).length, top: hist(v as number[]) }]));
  out.status = status;
  out.counts = Object.fromEntries(Object.entries(t.c).sort());
  out.examples = t.ex;
  writeFileSync("calc-audit.json", JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out.counts, null, 1));
}
main();
