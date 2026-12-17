/** 임시: 공동주택 계약기간 보정 되짚어 보기 (집계 숫자만 출력, PR 전에 삭제) */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aptEarlyModel, aptPairs, aptTitleMonths, buildAptPriceModel, contractMonths, errOf, gapMonths, knownScale, type AptPair, type AptPriceRecord } from "../../src/lib/aptPrice";
import { buildAptPriceModel as oldBuild } from "./aptPriceOld";
import { fetchAptNotices } from "../../src/lib/kapt/client";
import { aptNoticeMonths } from "../../src/lib/apt";

const C = ".cache/apt";
const pc = (a: number, b: number) => `${b ? ((a / b) * 100).toFixed(1) : "-"}%`;

function load(): AptPriceRecord[] {
  const out: AptPriceRecord[] = [];
  for (const f of readdirSync(C).filter((f) => /^awards-v3-\d{4}\.json$/.test(f))) out.push(...JSON.parse(readFileSync(join(C, f), "utf8")));
  if (existsSync(join(C, "private"))) for (const f of readdirSync(join(C, "private"))) { try { out.push(...JSON.parse(readFileSync(join(C, "private", f), "utf8"))); } catch { /* */ } }
  return out;
}

function summarize(name: string, model: ReturnType<typeof aptEarlyModel>, pairs: AptPair[], scale: (p: AptPair) => number) {
  const by = new Map<string, { n: number; w3: number; w5: number; w10: number; n5: number }>();
  for (const p of pairs) {
    const [k] = [p.cat];
    const { st } = errOf(model, p);
    const err = Math.abs((scale(p) * (st.center ?? st.median)) / p.raw - 1), naive = Math.abs(1 / p.raw - 1);
    for (const g of [k, "전체"]) {
      const v = by.get(g) ?? { n: 0, w3: 0, w5: 0, w10: 0, n5: 0 };
      v.n++; if (err <= 0.03) v.w3++; if (err <= 0.05) v.w5++; if (err <= 0.1) v.w10++; if (naive <= 0.05) v.n5++;
      by.set(g, v);
    }
  }
  console.log(`RES ${name}: ` + [...by].sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${k} n${v.n} 3%안 ${pc(v.w3, v.n)} 5%안 ${pc(v.w5, v.n)} 10%안 ${pc(v.w10, v.n)} (직전그대로5% ${pc(v.n5, v.n)})`).join(" | "));
}

async function main() {
  const recs = load();
  const cutoff = "2026-01-01";
  console.log(`RES records ${recs.length} (낙찰 ${recs.filter((r) => r.prior.via === "낙찰").length}, 수의 ${recs.filter((r) => r.prior.via === "수의계약").length})`);
  const own = recs.filter((r) => contractMonths(r.prior.start, r.prior.end)).length;
  const ttl = recs.filter((r) => !contractMonths(r.prior.start, r.prior.end) && aptTitleMonths(r.prior.title)).length;
  console.log(`RES 기간: 공지 기간 ${pc(own, recs.length)} (낙찰 ${pc(recs.filter((r) => r.prior.via === "낙찰" && contractMonths(r.prior.start, r.prior.end)).length, recs.filter((r) => r.prior.via === "낙찰").length)}), 공고명 ${pc(ttl, recs.length)}`);
  const tm = new Map<number, number>();
  for (const r of recs) { const m = aptTitleMonths(r.prior.title); if (m) tm.set(m, (tm.get(m) ?? 0) + 1); }
  console.log(`RES 공고명 기간 분포 ${[...tm].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([m, n]) => `${m}개월 ${n}`).join(", ")}`);

  const pairs = aptPairs(recs);
  const after = pairs.filter((p) => p.at >= cutoff);
  console.log(`RES 짝 ${pairs.length}, ${cutoff} 이후 ${after.length}; 직전 기간 앎 ${pc(after.filter((p) => p.ma).length, after.length)}, 이번 기간 공고 때 앎 ${pc(after.filter((p) => p.mbKnown).length, after.length)}, 이번 기간(간격 포함) ${pc(after.filter((p) => p.mbFit).length, after.length)}, 공고 때 앎+바뀜 ${after.filter((p) => knownScale(p) !== 1).length}`);
  const gm = new Map<number, number>();
  for (const p of pairs) if (p.ma) gm.set(p.ma, (gm.get(p.ma) ?? 0) + 1);
  console.log(`RES 직전 기간 분포 ${[...gm].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([m, n]) => `${m}개월 ${n}`).join(", ")}`);
  const same = pairs.filter((p) => p.ma && p.mbFit);
  console.log(`RES 기간 둘 다 앎 ${same.length}: 같음 ${pc(same.filter((p) => p.ma === p.mbFit).length, same.length)}, 늘어남 ${pc(same.filter((p) => p.mbFit! > p.ma!).length, same.length)}, 줄어듦 ${pc(same.filter((p) => p.mbFit! < p.ma!).length, same.length)}`);
  const bucket = (xs: number[], name: string) => {
    const b = (lo: number, hi: number) => pc(xs.filter((x) => x >= lo && x < hi).length, xs.length);
    console.log(`RES ${name} 분포(${xs.length}): <0.4 ${b(0, 0.4)}, 0.4-0.6 ${b(0.4, 0.6)}, 0.6-0.75 ${b(0.6, 0.75)}, 0.75-1.33 ${b(0.75, 1.33)}, 1.33-1.7 ${b(1.33, 1.7)}, 1.7-2.4 ${b(1.7, 2.4)}, 2.4-5 ${b(2.4, 5)}, >=5 ${b(5, 1e9)}, 0.95-1.05 ${b(0.95, 1.05)}`);
  };
  bucket(pairs.map((p) => p.raw), "총액 비율");
  bucket(pairs.map((p) => p.r), "기간 맞춘 비율");
  bucket(same.map((p) => p.r), "기간 맞춘 비율(둘 다 앎)");

  // 예전 코드 그대로
  const old = oldBuild(recs, cutoff);
  console.log(`RES 예전 검증 n${old.check.all.n} 5%안 ${pc(old.check.all.within5, 1)} 10%안 ${pc(old.check.all.within10, 1)} 직전그대로5% ${pc(old.check.all.naive5, 1)} | ${Object.entries(old.check.byCat).map(([k, c]) => `${k} n${c.n} 5% ${pc(c.within5, 1)}(직전 ${pc(c.naive5, 1)})`).join(", ")}`);
  // 새 코드
  const nm = buildAptPriceModel(recs, cutoff);
  const ck = nm.check;
  console.log(`RES 새 검증 n${ck.all.n} 5%안 ${pc(ck.all.within5, 1)} 10%안 ${pc(ck.all.within10, 1)} 직전그대로5% ${pc(ck.all.naive5, 1)} | ${Object.entries(ck.byCat).map(([k, c]) => `${k} n${c.n} 5% ${pc(c.within5, 1)}(직전 ${pc(c.naive5, 1)})`).join(", ")}`);
  console.log(`RES 새 every n${ck.every?.n} 5% ${pc(ck.every?.within5 ?? 0, 1)} / changed n${ck.changed?.n} 5% ${pc(ck.changed?.within5 ?? 0, 1)} 10% ${pc(ck.changed?.within10 ?? 0, 1)} 직전그대로5% ${pc(ck.changed?.naive5 ?? 0, 1)} / periods ${JSON.stringify(ck.periods)}`);
  console.log(`RES 업종별 방식 ${Object.entries(nm.byCat).map(([k, s]) => `${k}:${s.method} c${s.center} med${s.median} n${s.n}`).join(", ")}`);

  // 같은 짝 집합으로 비교: 예전 방식(기간 안 맞춤) vs 새 방식
  const oldPairs = aptPairs(recs, false);
  const oldEarly = aptEarlyModel(oldPairs, cutoff);
  const newEarly = aptEarlyModel(pairs, cutoff);
  const one = () => 1;
  summarize("A 예전방식 모든짝", oldEarly, after, one);
  summarize("B 새방식(공고 때 아는 기간) 모든짝", newEarly, after, knownScale);
  summarize("C 새방식(이번 기간을 알면: 간격 포함) 모든짝", newEarly, after, (p) => (p.ma && p.mbFit ? p.mbFit / p.ma : 1));
  const changed = after.filter((p) => p.ma && p.mbFit && p.mbFit !== p.ma);
  summarize("A 예전방식 기간 바뀐 짝", oldEarly, changed, one);
  summarize("C 새방식 기간 바뀐 짝(기간 앎)", newEarly, changed, (p) => p.mbFit! / p.ma!);
  const keep = after.filter((p) => p.ma && p.mbFit && p.mbFit === p.ma);
  summarize("A 예전방식 기간 같은 짝", oldEarly, keep, one);
  summarize("B 새방식 기간 같은 짝", newEarly, keep, knownScale);

  // 같은 단지 지난 변화율 섞기 시험
  const byKey = new Map<string, AptPair[]>();
  for (const p of pairs) (byKey.get(p.key) ?? byKey.set(p.key, []).get(p.key)!).push(p);
  let nH = 0, wH = 0, wB = 0, wN = 0;
  for (const p of after) {
    const prev = (byKey.get(p.key) ?? []).filter((q) => q.at < p.at && q.ma && q.mbFit).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    if (!prev) continue;
    nH++;
    const { st } = errOf(newEarly, p);
    const c = st.center ?? st.median, k = knownScale(p);
    if (Math.abs((k * prev.r) / p.raw - 1) <= 0.05) wH++;
    if (Math.abs((k * Math.sqrt(prev.r * c)) / p.raw - 1) <= 0.05) wB++;
    if (Math.abs((k * c) / p.raw - 1) <= 0.05) wN++;
  }
  console.log(`RES 같은 단지 지난 변화율 있는 짝 ${nH}: 새방식 5% ${pc(wN, nH)}, 지난 변화율 그대로 ${pc(wH, nH)}, 섞기 ${pc(wB, nH)}`);

  // 진행 중 공고: 공고 내용·공고명에서 계약기간
  const open = await fetchAptNotices();
  const pr = open.filter((b) => ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"].includes(b.category));
  const mc = pr.filter((b) => aptNoticeMonths(b.content)).length, mt = pr.filter((b) => !aptNoticeMonths(b.content) && aptTitleMonths(b.title)).length;
  const kw = pr.filter((b) => /(계약|용역|과업|위탁|관리)\s*기간/.test(b.content ?? "")).length;
  console.log(`RES 진행 중 예측 업종 공고 ${pr.length}: 내용 있음 ${pr.filter((b) => b.content).length}, 내용에 기간 ${mc}, 공고명에 기간 ${mt}, 내용에 기간 낱말 ${kw}, 민간 링크 ${pr.filter((b) => b.link).length}`);
  console.log(`RES gap 예 ${gapMonths("2024-01-10", "2025-01-05")} ${gapMonths("2023-12-20", "2025-12-28")}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
