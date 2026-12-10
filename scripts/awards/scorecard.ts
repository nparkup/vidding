/**
 * 예측 성적표 계산 (화면: /accuracy, 자료 형식: src/lib/scorecard.ts).
 *
 * 지난 8주(개찰일 기준, 지난 일요일까지) 낙찰 공고를 하나씩 '지금 공고'로 놓고, 개찰 2주 전까지의 낙찰 자료만으로
 * 사이트와 같은 함수(analyzeBid·forecast·assessStats·criteriaSheet·predict)로 예측한 값을 실제 결과와 비교한다.
 * - 같은 수요기관 이력·공고명 핵심어: analyzeBid 가 공고일(=개찰일 − 2주) 앞의 낙찰만 쓴다
 * - 비슷한 공고 통계: 호출하는 쪽(collect.ts)이 기간 시작 2주 앞까지의 낙찰로 따로 만든 것을 넘긴다
 * 고르지 않고 기간 안 공고 전체를 센다. 1곳 수의계약·기타 계약방법·낙찰률이 비정상인 공고만 뺀다.
 *
 * 이 파일은 계산만 한다 (R2 읽기·쓰기는 collect.ts).
 */
import { analyzeBid, forecast, methodCode, METHOD_NAME, quantile, agencyBucket, type AgencyIndexFile, type KwLookup, type SimilarStat } from "../../src/lib/awards/analysis";
import { assessHit, assessSamples, assessStats, usesAssess } from "../../src/lib/awards/assess";
import type { ShardRow } from "../../src/lib/awards/format";
import { criteriaSheet, tableCheck, usableLwlt, type EvalBasis } from "../../src/lib/criteria";
import { predict, DEFAULT_COMPANY } from "../../src/lib/evalscore";
import { classify } from "../../src/lib/classify";
import { buildLwltTable, lwltKey, sucsOf } from "../../src/lib/awards/lwltTable";
import type { ExampleRow, KindRow, Scorecard, WeekRow } from "../../src/lib/scorecard";

/** 예측에 쓰는 자료의 끝: 개찰일보다 이만큼 앞선 낙찰까지 (공고가 나와 개찰까지 보통 2~3주) */
export const CUTOFF_DAYS = 14;
/** 되짚어 보는 기간 (주) */
export const WINDOW_WEEKS = 8;
/** 예 개수 */
const EXAMPLES = 24;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const mondayOfDay = (day: string) => { const d = new Date(`${day}T00:00:00Z`); return shiftDay(day, -((d.getUTCDay() + 6) % 7)); };
const r2 = (n: number) => Math.round(n * 100) / 100;
const med = (v: number[]) => (v.length ? r2(quantile([...v].sort((a, b) => a - b), 0.5)) : 0);
/** 업체명 비교용: 법인 표기·띄어쓰기를 뺀다 */
const corpKey = (s: string) => s.replace(/\(주\)|\(유\)|\(합\)|\(재\)|\(사\)|㈜|주식회사|유한회사|합자회사|재단법인|사단법인|\s/g, "");

/** 기간: 이번 주 월요일(KST, YYYY-MM-DD) 앞의 WINDOW_WEEKS 주 */
export function scorecardWindow(thisMonday: string): { from: string; to: string } {
  return { from: shiftDay(thisMonday, -7 * WINDOW_WEEKS), to: shiftDay(thisMonday, -1) };
}

export function computeScorecard(
  ix: { rows: ShardRow[]; buckets: AgencyIndexFile[]; kw: KwLookup },
  groups: Record<string, SimilarStat>,
  window: { from: string; to: string },
): Scorecard {
  const range = { from: "", to: "" };
  type Acc = { n: number; amt: number[]; rate: number[]; band: number; bandN: number; bidIn: number; bidN: number; bidErr: number[]; likely: number; likelyN: number };
  const accs = new Map<string, Acc>();
  const acc = (k: string) => accs.get(k) ?? accs.set(k, { n: 0, amt: [], rate: [], band: 0, bandN: 0, bidIn: 0, bidN: 0, bidErr: [], likely: 0, likelyN: 0 }).get(k)!;
  const weeks = new Map<string, number[]>();
  const pre: number[] = [];
  const assess = { n: 0, top1: 0, top3: 0, base: 0 };
  const table = { compared: 0, matched: 0, winners: 0, inside: 0, byKind: new Map<string, { compared: number; matched: number }>() };
  const covered: ExampleRow[] = [];
  const best = { ...DEFAULT_COMPANY, creditGrade: "AAA" as const, pqScore: 100, techGrade: "T1", techStaff: 99, smallFirm: true, equityRatio: 999, currentRatio: 999 };

  // 공고에 하한율 값이 없을 때 쓰는 낙찰방법명별 실제 하한율 (기간 시작 CUTOFF_DAYS 앞까지 180일)
  const lwUntil = shiftDay(window.from, -CUTOFF_DAYS);
  const lwTable = process.env.LWLT_OFF ? {} : buildLwltTable(ix.rows, shiftDay(lwUntil, -180), lwUntil);
  let lwFilled = 0;
  for (const r of ix.rows) {
    const date = r[9];
    if (date > window.to) continue;
    if (date < window.from) break;
    const m = methodCode(r[11]);
    if (!r[6] || m === "O" || r[10] === 1 || !(r[8] > 50 && r[8] <= 110) || !(r[7] > 0)) continue;
    const biz: "공사" | "물품" | "용역" = r[4] === "공사" || r[4] === "물품" ? r[4] : "용역";
    const kind = `${biz} ${METHOD_NAME[m]}`;
    const posted = shiftDay(date, -CUTOFF_DAYS);
    const base = r[20];
    const target = {
      id: r[2], bidNtceNo: r[2], title: r[5], demandAgency: r[6], bizType: biz, contractMethod: METHOD_NAME[m], baseAmount: base || r[12],
      postedAt: `${posted}T00:00:00+09:00`, licenseRaw: r[19], cls: { no: r[13] || undefined, nm: r[14] || undefined, work: r[17] || undefined }, regionRaw: r[18],
    };
    const agencyRows = ix.buckets[Number(agencyBucket(r[6]))].agencies[r[6]];
    const a = analyzeBid(target, agencyRows, groups, range, { kw: ix.kw });
    const lwFill = !(r[22] > 0) && m === "Q" ? lwTable[lwltKey(biz, sucsOf(r[11]))]?.v : undefined;
    if (lwFill) lwFilled++;
    if (process.env.RATE_TRIAL && m === "Q" && !(r[22] > 0) && NOLW.length < 60 && Math.random() < 0.05) NOLW.push(JSON.stringify([r[2], r[4], r[5].slice(0, 30), r[11], r[8], r[10], r[12], r[20], r[21], r[23], r[24]]));
    const fc = forecast(a, { contractMethod: target.contractMethod, lowerLimitRate: r[22] || lwFill || undefined });
    const ks = [kind, "전체"];
    for (const k of ks) acc(k).n++;

    // 낙찰률·낙찰금액 (금액은 기초금액이 있는 공고만: 예상 낙찰금액 = 기초금액 × 예상 사정율 × 예상 낙찰률)
    let predAmount = 0;
    if (fc.winRate) {
      const e = Math.abs(fc.winRate.value - r[8]);
      for (const k of ks) acc(k).rate.push(e);
      if (base > 0 && !(r[21] > 0 && r[21] < base * 0.5)) {
        predAmount = Math.round(base * ((fc.pre?.value ?? 100) / 100) * (fc.winRate.value / 100));
        const ae = (Math.abs(predAmount - r[7]) / r[7]) * 100;
        for (const k of ks) acc(k).amt.push(ae);
        const w = mondayOfDay(date);
        (weeks.get(w) ?? weeks.set(w, []).get(w)!).push(ae);
      }
    }
    if (process.env.RATE_TRIAL && m === "Q" && fc.winRate && base > 0) {
      const e = (Math.abs(Math.round(base * ((fc.pre?.value ?? 100) / 100) * (fc.winRate.value / 100)) - r[7]) / r[7]) * 100;
      for (const k of [`${kind}|${r[22] > 0 ? "공고값" : lwFill ? "표로채움" : "없음"}`]) tpush(k, "now", Math.abs(fc.winRate.value - r[8]), e);
    }
    // 적격심사 추천 투찰률 범위
    if (m === "Q" && fc.suggestRate) for (const k of ks) { const x = acc(k); x.bandN++; if (r[8] >= fc.suggestRate.low - 1e-9 && r[8] <= fc.suggestRate.high + 1e-9) x.band++; }
    // 참가업체 수
    if (fc.bidders && r[10] > 0) {
      const [lo, mid, hi] = fc.bidders.q;
      for (const k of ks) { const x = acc(k); x.bidN++; if (r[10] >= lo && r[10] <= hi) x.bidIn++; x.bidErr.push((Math.abs(mid - r[10]) / r[10]) * 100); }
    }
    // 참가 예상 기업에 실제 낙찰업체
    let winnerLikely: boolean | undefined;
    if (fc.likely?.length && r[1]) {
      const w = corpKey(r[1]);
      winnerLikely = fc.likely.some((x) => corpKey(x.name) === w);
      for (const k of ks) { const x = acc(k); x.likelyN++; if (winnerLikely) x.likely++; }
    }
    // 예정가격 (기초금액 대비 %)
    if (fc.pre && base > 0 && r[21] > 0) {
      const actual = (r[21] / base) * 100;
      if (actual > 90 && actual < 110) pre.push(Math.abs(fc.pre.value - actual));
    }
    // 사정율 '낙찰이 많이 몰린 구간' (가격 경쟁 공고)
    if (usesAssess(m) && base > 0 && r[21] > 0) {
      const actual = (r[21] / base) * 100;
      const mm = r[23].match(/^([+-]?\d+(?:\.\d+)?)~([+-]?\d+(?:\.\d+)?)$/);
      const st = actual > 90 && actual < 110 ? assessStats(assessSamples(agencyRows, biz, r[2], posted), mm ? [Number(mm[1]), Number(mm[2])] : undefined, posted) : undefined;
      if (st) {
        const h = assessHit(st, actual);
        assess.n++; if (h.top1) assess.top1++; if (h.top3) assess.top3++; assess.base += st.baseline;
      }
    }
    // 입찰점수 예측 기준표 (적격심사): 낙찰하한율 일치, 실제 낙찰자가 통과 구간 안
    const sucs = (r[11].split(" / ")[1] ?? "").trim();
    if (/^적격심사/.test(sucs)) {
      const basis: EvalBasis = { method: sucs, lwlt: r[22] || undefined, presmpt: r[12] || undefined };
      const bid = { contractMethod: "적격심사" as const, bizType: biz, baseAmount: r[12] || base, category: classify(r[5], r[19], biz), lowerLimitRate: undefined };
      const chk = tableCheck(bid, basis);
      const lwlt = usableLwlt(basis.lwlt);
      if (lwlt !== undefined && chk.lowerLimit !== undefined) {
        const ok = Math.abs(lwlt - chk.lowerLimit) <= 0.02;
        table.compared++; if (ok) table.matched++;
        if (process.env.RATE_TRIAL) { const key = `${chk.kind}|${ok ? "ok" : "ng"}|${biz}|${sucs.slice(0, 60)}|${lwlt}|${chk.lowerLimit}`; MIS.set(key, (MIS.get(key) ?? 0) + 1); }
        const bk = table.byKind.get(chk.kind) ?? table.byKind.set(chk.kind, { compared: 0, matched: 0 }).get(chk.kind)!;
        bk.compared++; if (ok) bk.matched++;
      }
      const pr = predict(criteriaSheet(bid, basis), { baseAmount: bid.baseAmount, lowerLimitRate: lwlt }, { ...best, pastPerformance: (bid.baseAmount || 0) * 10 });
      if (pr.rateWindow) { table.winners++; if (r[8] >= pr.rateWindow.low - 0.01 && r[8] <= pr.rateWindow.high + 0.01) table.inside++; }
    }
    if (predAmount && fc.winRate) {
      covered.push({
        no: r[2], title: r[5], agency: r[6], date, kind, base, predAmount, amount: r[7], predRate: fc.winRate.value, rate: r[8],
        predBidders: fc.bidders?.q, bidders: r[10], winnerLikely,
      });
    }
  }

  if (process.env.RATE_TRIAL) { console.log(`LWLT_TABLE ${Object.keys(lwTable).length}개 기준, 채운 공고 ${lwFilled}건`); printRateTrial(); }
  const order = ["전체", ...["공사", "용역", "물품"].flatMap((b) => (["Q", "N", "L", "S"] as const).map((m) => `${b} ${METHOD_NAME[m]}`))];
  const kinds: KindRow[] = order.filter((k) => accs.has(k)).map((key) => {
    const x = accs.get(key)!;
    const amtIn = (lim: number) => x.amt.filter((e) => e <= lim).length;
    const row: KindRow = {
      key, n: x.n,
      amount: { n: x.amt.length, med: med(x.amt), in: [amtIn(1), amtIn(3), amtIn(5)] },
      rate: { n: x.rate.length, med: med(x.rate), in: [x.rate.filter((e) => e <= 0.5).length, x.rate.filter((e) => e <= 1).length] },
      bidders: { n: x.bidN, in: x.bidIn, med: med(x.bidErr) },
      likely: { n: x.likelyN, in: x.likely },
    };
    if (x.bandN) row.band = { n: x.bandN, in: x.band };
    return row;
  });
  const weekRows: WeekRow[] = [...weeks].sort((a, b) => a[0].localeCompare(b[0])).map(([from, v]) => ({ from, n: v.length, med: med(v), in3: v.filter((e) => e <= 3).length }));
  // 예: 최근 순 목록에서 일정 간격으로 (좋은 예만 고르지 않게)
  const step = Math.max(1, Math.floor(covered.length / EXAMPLES));
  const examples = covered.filter((_, i) => i % step === 0).slice(0, EXAMPLES);
  return {
    v: 1, builtAt: new Date().toISOString(), window, cutoffDays: CUTOFF_DAYS, kinds, weeks: weekRows,
    pre: { n: pre.length, med: med(pre), in: [pre.filter((e) => e <= 0.5).length, pre.filter((e) => e <= 1).length] },
    assess: { n: assess.n, top1: assess.top1, top3: assess.top3, base: r2(assess.base) },
    table: { compared: table.compared, matched: table.matched, winners: table.winners, inside: table.inside, byKind: [...table.byKind].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.compared - a.compared) },
    examples,
  };
}

// ---- 임시 시험: 적격심사 낙찰률을 '지금 공고 하한율 + 과거 낙찰자가 하한율보다 높게 쓴 폭'으로 ----
const TR = new Map<string, Map<string, { rate: number[]; amt: number[] }>>();
function tpush(k: string, v: string, re: number, ae: number) {
  const g = TR.get(k) ?? TR.set(k, new Map()).get(k)!;
  const x = g.get(v) ?? g.set(v, { rate: [], amt: [] }).get(v)!;
  x.rate.push(re); x.amt.push(ae);
}
function rateTrial(kind: string, r: ShardRow, a: NonNullable<ReturnType<typeof analyzeBid>>, fc: ReturnType<typeof forecast>, base: number) {
  const lw = r[22];
  const h = a.history.filter((x) => x.bidders !== 1);
  const conf = new Set(a.confirmed ?? []);
  const withLw = h.filter((x) => x.lwlt > 0 && x.rate > 0 && x.rate - x.lwlt >= 0 && x.rate - x.lwlt < 10);
  const gaps = withLw.map((x) => x.rate - x.lwlt).sort((x, y) => x - y);
  const latestGap = withLw.filter((x) => !conf.has(x.no))[0];
  const st = a.similar?.stat;
  const simGap = st?.gap && st.gap.n >= 5 ? st.gap.q[1] : undefined;
  const cur = fc.winRate!.value;
  const lastLw = h.find((x) => x.lwlt > 0)?.lwlt;
  const sameLw = lastLw === undefined ? "이력하한율없음" : Math.abs(lastLw - lw) < 0.01 ? "하한율같음" : "하한율다름";
  const pre = (fc.pre?.value ?? 100) / 100;
  const v: Record<string, number> = { cur };
  v.medGap = gaps.length ? lw + quantile(gaps, 0.5) : simGap !== undefined ? lw + simGap : cur;
  v.latestGap = latestGap ? lw + (latestGap.rate - latestGap.lwlt) : v.medGap;
  v.simGap = simGap !== undefined ? lw + simGap : v.medGap;
  v.mix = gaps.length >= 3 ? lw + quantile(gaps, 0.5) : simGap !== undefined ? lw + simGap : v.latestGap;
  v.clampCur = Math.max(cur, lw);
  v.floor = lw;
  const amtBand = base < 1e8 ? "1억미만" : base < 3e8 ? "1~3억" : base < 1e9 ? "3~10억" : "10억이상";
  for (const [name, val] of Object.entries(v)) {
    const re = Math.abs(val - r[8]);
    const ae = (Math.abs(Math.round(base * pre * (val / 100)) - r[7]) / r[7]) * 100;
    for (const k of [kind, `${kind}|${sameLw}`, `${kind}|${amtBand}`, `${kind}|lw${lw.toFixed(3)}`, "적격 전체"]) tpush(k, name, re, ae);
  }
}
const MIS = new Map<string, number>();
const NOLW: string[] = [];
function printRateTrial() {
  for (const x of NOLW) console.log(`NOLW ${x}`);
  for (const [k, n] of [...MIS].sort((a, b) => b[1] - a[1]).slice(0, 150)) console.log(`TABLE_TRIAL ${n} ${k}`);
  const md = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? Math.round(quantile(s, 0.5) * 100) / 100 : 0; };
  const pct = (v: number[], lim: number) => (v.length ? Math.round((v.filter((e) => e <= lim).length / v.length) * 1000) / 10 : 0);
  for (const [k, g] of [...TR].sort((x, y) => x[0].localeCompare(y[0]))) {
    const n = [...g.values()][0].rate.length;
    if (n < 30) continue;
    const out: Record<string, string> = {};
    for (const [name, x] of g) out[name] = `rate${md(x.rate)} in1:${pct(x.rate, 1)} amt${md(x.amt)} in3:${pct(x.amt, 3)}`;
    console.log(`RATE_TRIAL ${k} n=${n} ${JSON.stringify(out)}`);
  }
}
