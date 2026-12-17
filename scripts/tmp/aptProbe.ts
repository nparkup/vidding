/** 임시: 공동주택 계약기간 보정·짝 맞추기 되짚어 보기 (집계 숫자만 출력, PR 전에 삭제) */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aptEarlyModel, aptPairs, buildAptPriceModel, errOf, knownScale, SAME_SCALE, type AptPair, type AptPairOpts, type AptPriceRecord } from "../../src/lib/aptPrice";
import { buildAptPriceModel as oldBuild } from "./aptPriceOld";

const C = ".cache/apt";
const P = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"];
const pc = (a: number, b: number) => `${b ? ((a / b) * 100).toFixed(1) : "-"}%`;
const ss = (r: number) => r >= SAME_SCALE[0] && r <= SAME_SCALE[1];

function load(): AptPriceRecord[] {
  const out: AptPriceRecord[] = [];
  for (const f of readdirSync(C).filter((f) => /^awards-v3-\d{4}\.json$/.test(f))) out.push(...JSON.parse(readFileSync(join(C, f), "utf8")));
  if (existsSync(join(C, "private"))) for (const f of readdirSync(join(C, "private"))) { try { out.push(...JSON.parse(readFileSync(join(C, "private", f), "utf8"))); } catch { /* */ } }
  return out;
}

const cutoff = "2026-01-01";
function variant(name: string, recs: AptPriceRecord[], opt: AptPairOpts, scale: (p: AptPair) => number = knownScale) {
  const pairs = aptPairs(recs, opt);
  const early = aptEarlyModel(pairs, cutoff);
  const after = pairs.filter((p) => p.at >= cutoff && P.includes(p.cat));
  const rows: string[] = [];
  for (const g of ["전체", ...P]) {
    const xs = after.filter((p) => g === "전체" || p.cat === g);
    let e5 = 0, e10 = 0, t = 0, t5 = 0, tn5 = 0, sc = 0;
    for (const p of xs) {
      const { st } = errOf(early, p);
      const k = scale(p);
      const err = Math.abs((k * (st.center ?? st.median)) / p.raw - 1);
      if (err <= 0.05) e5++;
      if (err <= 0.1) e10++;
      if (ss(p.raw / k)) { t++; if (err <= 0.05) t5++; if (Math.abs(1 / p.raw - 1) <= 0.05) tn5++; }
      if (ss(p.raw)) sc++;
    }
    rows.push(`${g} n${xs.length} 모든짝5% ${pc(e5, xs.length)} 10% ${pc(e10, xs.length)} 규모비슷 ${pc(t, xs.length)}→5% ${pc(t5, t)}(직전 ${pc(tn5, t)})`);
  }
  console.log(`RES [${name}] ${rows.join(" | ")}`);
  console.log(`RES [${name}] 방식 ${Object.entries(early.byCat).filter(([k]) => P.includes(k)).map(([k, s]) => `${k}:${s.method} ${s.center}`).join(", ")}`);
  return { pairs, early, after };
}

async function main() {
  const recs = load();
  const old = oldBuild(recs, cutoff);
  console.log(`RES 예전 코드 검증 ${Object.entries(old.check.byCat).filter(([k]) => P.includes(k)).map(([k, c]) => `${k} n${c.n} 5% ${pc(c.within5, 1)}(직전 ${pc(c.naive5, 1)})`).join(", ")}`);
  variant("V0 예전짝·기간없음", recs, { period: "none" });
  variant("V1 기간=공지·공고명", recs, { period: "own" });
  variant("V2 V1+간격(12/24/36)", recs, { period: "strict" });
  for (const sim of [0.3, 0.5, 0.7]) {
    variant(`V3 V1+공고명비슷${sim}(없으면 뺌)`, recs, { period: "own", sim });
    variant(`V4 V1+공고명비슷${sim}(없으면 최근)`, recs, { period: "own", sim, fallback: true });
  }
  const s5 = variant("V5 V2+공고명비슷0.5(없으면 뺌)", recs, { period: "strict", sim: 0.5 });
  // 이번 계약기간을 공고에서 읽었다고 치면 (간격으로 잰 다음 계약기간을 아는 값으로)
  variant("V6 V5 + 이번 기간 앎(간격)", recs, { period: "strict", sim: 0.5 }, (p) => (p.ma && p.mbFit ? p.mbFit / p.ma : 1));
  const ch = s5.after.filter((p) => p.ma && p.mbFit && p.ma !== p.mbFit);
  let a5 = 0, b5 = 0;
  for (const p of ch) { const { st } = errOf(s5.early, p); const c = st.center ?? st.median; if (Math.abs(c / p.raw - 1) <= 0.05) a5++; if (Math.abs((c * p.mbFit!) / p.ma! / p.raw - 1) <= 0.05) b5++; }
  console.log(`RES 기간 바뀐 짝(간격 기준) ${ch.length}건: 기간 안 맞춤 5% ${pc(a5, ch.length)}, 기간 맞춤 5% ${pc(b5, ch.length)}`);
  const nm = buildAptPriceModel(recs, cutoff, { period: "strict", sim: 0.5 });
  console.log(`RES V5 모델 검증 ${Object.entries(nm.check.byCat).filter(([k]) => P.includes(k)).map(([k, c]) => `${k} n${c.n} 5% ${pc(c.within5, 1)}(직전 ${pc(c.naive5, 1)})`).join(", ")} periods ${JSON.stringify(nm.check.periods)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
