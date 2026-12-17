/** 임시: 공동주택 계약기간 보정·업종별 방식 되짚어 보기 (집계 숫자만 출력, PR 전에 삭제) */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aptFit, aptPairs, contractMonths, gapMonths, ownMonths, SAME_SCALE, strictGap, type AptPair, type AptPriceRecord } from "../../src/lib/aptPrice";
import { attachAptFileNames, attachAptNoticeMonths, attachPriors, COMPARABLE, fetchAptNotices } from "../../src/lib/kapt/client";

const C = ".cache/apt";
const P = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"];
const pc = (a: number, b: number) => `${b ? ((a / b) * 100).toFixed(1) : "-"}%`;
const ss = (r: number) => r >= SAME_SCALE[0] && r <= SAME_SCALE[1];
const DAY = 86_400_000;

function load(): AptPriceRecord[] {
  const out: AptPriceRecord[] = [];
  for (const f of readdirSync(C).filter((f) => /^awards-v3-\d{4}\.json$/.test(f))) out.push(...JSON.parse(readFileSync(join(C, f), "utf8")));
  if (existsSync(join(C, "private"))) for (const f of readdirSync(join(C, "private"))) { try { out.push(...JSON.parse(readFileSync(join(C, "private", f), "utf8"))); } catch { /* */ } }
  return out;
}

async function main() {
  const recs = load();
  // A. 계약기간이 둘 다 적힌 이어진 계약 (수의계약 포함): 금액이 기간에 비례하는지
  const byKey = new Map<string, AptPriceRecord[]>();
  for (const r of recs) if (r.prior.closedAt && r.prior.amount > 0) (byKey.get(r.key) ?? byKey.set(r.key, []).get(r.key)!).push(r);
  const diff: { raw: number; k: number; cat: string }[] = [], same: number[] = [];
  for (const [key, list] of byKey) {
    const cat = key.split("|")[1];
    if (!P.includes(cat)) continue;
    list.sort((a, b) => a.prior.closedAt!.localeCompare(b.prior.closedAt!));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (Date.parse(b.prior.closedAt!) - Date.parse(a.prior.closedAt!) < 120 * DAY) continue;
      const ma = contractMonths(a.prior.start, a.prior.end), mb = contractMonths(b.prior.start, b.prior.end);
      if (!ma || !mb) continue;
      const raw = b.prior.amount / a.prior.amount;
      if (ma === mb) same.push(raw); else diff.push({ raw, k: mb / ma, cat });
    }
  }
  const w = (xs: number[], e: number) => pc(xs.filter((x) => Math.abs(x - 1) <= e).length, xs.length);
  console.log(`RES A 기간 둘 다 적힌 이어진 계약: 같은 기간 ${same.length}건 (직전 그대로 5% ${w(same, 0.05)}, 25% ${w(same, 0.25)}) / 다른 기간 ${diff.length}건: 직전 그대로 5% ${w(diff.map((d) => 1 / d.raw), 0.05)}, 10% ${w(diff.map((d) => 1 / d.raw), 0.1)}, 25% ${w(diff.map((d) => 1 / d.raw), 0.25)} → 기간 맞춤 5% ${w(diff.map((d) => d.k / d.raw), 0.05)}, 10% ${w(diff.map((d) => d.k / d.raw), 0.1)}, 25% ${w(diff.map((d) => d.k / d.raw), 0.25)}`);
  const ks = new Map<string, number>();
  for (const d of diff) { const k = `${Math.round(d.k * 100) / 100}`; ks.set(k, (ks.get(k) ?? 0) + 1); }
  console.log(`RES A 기간 배율 분포 ${[...ks].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k}배 ${n}`).join(", ")}; 업종 ${P.map((c) => `${c} ${diff.filter((d) => d.cat === c).length}`).join(", ")}`);

  {
    const std = [6, 12, 24, 36];
    const d2 = diff.filter((d) => d.k >= 0.25 && d.k <= 4);
    console.log(`RES A2 배율 0.25~4배 ${d2.length}건: 직전 그대로 5% ${w(d2.map((d) => 1 / d.raw), 0.05)} 10% ${w(d2.map((d) => 1 / d.raw), 0.1)} 25% ${w(d2.map((d) => 1 / d.raw), 0.25)} → 기간 맞춤 5% ${w(d2.map((d) => d.k / d.raw), 0.05)} 10% ${w(d2.map((d) => d.k / d.raw), 0.1)} 25% ${w(d2.map((d) => d.k / d.raw), 0.25)}`);
    void std;
  }
  // B. 최저임금 인상률 후보
  const MW: Record<number, number> = { 2016: 6030, 2017: 6470, 2018: 7530, 2019: 8350, 2020: 8590, 2021: 8720, 2022: 9160, 2023: 9620, 2024: 9860, 2025: 10030, 2026: 10320, 2027: 10700 };
  const yOf = (d: string, lag: number) => new Date(Date.parse(d) + lag * DAY).getUTCFullYear();
  const pairs = aptPairs(recs, { period: "own", sim: 0.3, fallback: true });
  const cut = "2026-01-01", split = "2025-01-01";
  const atOf = new Map<AptPair, string>();
  // 직전 계약 날짜: 짝에는 없어 다시 찾는다 (같은 key, raw 로)
  const prevAt = (p: AptPair) => p.prevAt;
  const hit5 = (pred: number[], xs: number[]) => xs.filter((r, i) => Math.abs(pred[i] / r - 1) <= 0.05).length;
  const model = aptFit(pairs.filter((p) => p.at < cut));
  for (const lag of [0, 30, 60]) {
    const mwr = (p: AptPair) => { const a = MW[yOf(prevAt(p)!, lag)], b = MW[yOf(p.at, lag)]; return a && b ? b / a : 1; };
    // 업종별 잔차: 지난 짝에서 r ÷ 최저임금비 가운데값
    const resid: Record<string, number> = {};
    for (const cat of P) {
      const xs = pairs.filter((p) => p.at < cut && p.cat === cat && ss(p.raw)).map((p) => p.raw / mwr(p)).sort((a, b) => a - b);
      resid[cat] = xs.length ? xs[Math.floor(xs.length / 2)] : 1;
    }
    const rows: string[] = [];
    let T = 0, N = 0, M = 0, R = 0, Cc = 0;
    for (const cat of P) {
      const t = pairs.filter((p) => p.at >= cut && p.cat === cat && ss(p.raw));
      const raw = t.map((p) => p.raw);
      const n = hit5(t.map(() => 1), raw), m = hit5(t.map(mwr), raw), r = hit5(t.map((p) => mwr(p) * resid[cat]), raw), c = hit5(t.map(() => model.byCat[cat]?.center ?? 1), raw);
      T += t.length; N += n; M += m; R += r; Cc += c;
      rows.push(`${cat} n${t.length} 직전 ${pc(n, t.length)} 최빈 ${pc(c, t.length)} 최저임금비 ${pc(m, t.length)} 최저임금비×업종 ${pc(r, t.length)}(${resid[cat].toFixed(3)})`);
    }
    // 2025년 짝에서도 (방식 고르기 검증용)
    const h = pairs.filter((p) => p.at >= split && p.at < cut && ss(p.raw));
    const hm = hit5(h.map(mwr), h.map((p) => p.raw)), hn = hit5(h.map(() => 1), h.map((p) => p.raw));
    console.log(`RES B 늦춤${lag}일: 2026 규모비슷 합 직전 ${pc(N, T)} 최빈 ${pc(Cc, T)} 최저임금비 ${pc(M, T)} ×업종 ${pc(R, T)} | 2025 직전 ${pc(hn, h.length)} 최저임금비 ${pc(hm, h.length)} | ${rows.join(" | ")}`);
  }
  void atOf;

  // C. 진행 중 공고: 이번 계약기간(공고 내용·첨부)과 직전 계약기간을 아는 비율
  let open = await fetchAptNotices();
  if (!open.length) { await new Promise((r) => setTimeout(r, 30_000)); open = await fetchAptNotices(); }
  const pr = open.filter((b) => COMPARABLE.includes(b.category));
  attachPriors(pr, recs);
  await attachAptFileNames(pr, 60_000);
  const t0 = Date.now();
  const r = await attachAptNoticeMonths(pr, () => true, 5 * 60_000);
  console.log(`RES C 예측 업종 진행 중 ${pr.length}건 (첨부 있음 ${pr.filter((b) => b.files?.length).length}, 민간 링크 ${pr.filter((b) => b.link).length}): 공고 내용 ${r.content}, 첨부 ${r.file}, 첨부 읽은 공고 ${r.asked}, 실패 ${r.failed}, ${Math.round((Date.now() - t0) / 1000)}초`);
  const mm = new Map<number, number>();
  for (const b of pr) if (b.months) mm.set(b.months, (mm.get(b.months) ?? 0) + 1);
  console.log(`RES C 이번 기간 분포 ${[...mm].sort((a, b) => b[1] - a[1]).map(([m, n]) => `${m}개월 ${n}`).join(", ")}`);
  const wp = pr.filter((b) => b.prior);
  const own = wp.filter((b) => ownMonths(b.prior!)).length, st = wp.filter((b) => !ownMonths(b.prior!) && strictGap(b.prior!.closedAt, b.closeAt)).length, lg = wp.filter((b) => !ownMonths(b.prior!) && gapMonths(b.prior!.closedAt, b.closeAt)).length;
  console.log(`RES C 직전 계약 있음 ${wp.length}: 직전 기간 적힘 ${own} (수의 ${wp.filter((b) => b.prior!.via === "수의계약").length}), 간격 12/24/36 딱 맞음 ${st}, 간격으로라도 ${lg}; 둘 다 앎(적힘 또는 딱맞는 간격 + 이번 기간) ${wp.filter((b) => b.months && (ownMonths(b.prior!) || strictGap(b.prior!.closedAt, b.closeAt))).length}, 그중 기간 다름 ${wp.filter((b) => { const p = ownMonths(b.prior!) ?? strictGap(b.prior!.closedAt, b.closeAt); return b.months && p && p !== b.months; }).length}`);
  const ex = wp.filter((b) => b.months).slice(0, 12).map((b) => `${b.category} 이번${b.months}(${b.monthsFrom}) 직전${ownMonths(b.prior!) ?? "?"}/간격${gapMonths(b.prior!.closedAt, b.closeAt) ?? "?"}`);
  console.log(`RES C 예 ${ex.join(" ; ")}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
