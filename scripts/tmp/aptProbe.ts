/** 임시: 공동주택 계약기간 보정·업종별 방식 되짚어 보기 (집계 숫자만 출력, PR 전에 삭제) */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aptFit, aptPairs, contractMonths, gapMonths, ownMonths, SAME_SCALE, strictGap, type AptPair, type AptPriceRecord, type AptPriceStat } from "../../src/lib/aptPrice";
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

  // B. 업종별 방식 고르기
  const pairs = aptPairs(recs, { period: "own", sim: 0.3, fallback: true });
  const cut = "2026-01-01", split = "2025-01-01";
  const model = aptFit(pairs.filter((p) => p.at < cut));
  const pre = aptFit(pairs.filter((p) => p.at < split));
  const hold = pairs.filter((p) => p.at >= split && p.at < cut);
  const test = pairs.filter((p) => p.at >= cut);
  const cands = (st: AptPriceStat): [string, number][] => [["직전", 1], ["최빈", st.center ?? st.median], ["가운데", st.median], ["반", (1 + (st.center ?? st.median)) / 2]];
  const hit5 = (c: number, xs: number[]) => xs.filter((r) => Math.abs(c / r - 1) <= 0.05).length;
  const hit310 = (c: number, xs: number[]) => xs.reduce((v, r) => v + (Math.abs(c / r - 1) <= 0.03 ? 1 : 0) + (Math.abs(c / r - 1) <= 0.1 ? 1 : 0), 0);
  for (const [sname, score] of [["3+10", hit310], ["5", hit5]] as const) for (const margin of [0, 0.03, 0.1]) {
    const rows: string[] = [];
    let tA = 0, tN = 0, tS = 0, aA = 0, aN = 0, aS = 0;
    for (const cat of P) {
      const ps = pre.byCat[cat], ms = model.byCat[cat];
      if (!ps || !ms) continue;
      const h = hold.filter((p) => p.cat === cat).map((p) => p.raw);
      const pc0 = cands(ps), mc = cands(ms);
      const base = score(1, h);
      let bi = 0, bv = base;
      pc0.forEach(([, c], i) => { const v = score(c, h); if (v > bv * (1 + margin) && v > bv) { bi = i; bv = v; } });
      const c = mc[bi][1];
      const t = test.filter((p) => p.cat === cat);
      const tsame = t.filter((p) => ss(p.raw));
      const s5 = hit5(c, tsame.map((p) => p.raw)), n5 = hit5(1, tsame.map((p) => p.raw));
      const a5 = hit5(c, t.map((p) => p.raw)), an5 = hit5(1, t.map((p) => p.raw));
      tA += tsame.length; tS += s5; tN += n5; aA += t.length; aS += a5; aN += an5;
      rows.push(`${cat}:${mc[bi][0]}(${c.toFixed(3)}) 규모비슷 ${pc(s5, tsame.length)}/직전 ${pc(n5, tsame.length)}, 모든짝 ${pc(a5, t.length)}/직전 ${pc(an5, t.length)}`);
    }
    console.log(`RES B 점수${sname} 여유${margin}: 합 규모비슷 ${pc(tS, tA)}(직전 ${pc(tN, tA)}) 모든짝 ${pc(aS, aA)}(직전 ${pc(aN, aA)}) | ${rows.join(" | ")}`);
  }

  // C. 진행 중 공고: 이번 계약기간(공고 내용·첨부)과 직전 계약기간을 아는 비율
  const open = await fetchAptNotices();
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
