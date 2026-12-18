/** 임시: 공동주택 최종 되짚어 보기 (집계 숫자만 출력, PR 전에 삭제) */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildAptPriceModel, type AptPriceRecord } from "../../src/lib/aptPrice";
import { buildAptPriceModel as oldBuild } from "./aptPriceOld";

const C = ".cache/apt";
const P = ["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"];
const pc = (a: number) => `${(a * 100).toFixed(1)}%`;
function load(): AptPriceRecord[] {
  const out: AptPriceRecord[] = [];
  for (const f of readdirSync(C).filter((f) => /^awards-v3-\d{4}\.json$/.test(f))) out.push(...JSON.parse(readFileSync(join(C, f), "utf8")));
  if (existsSync(join(C, "private"))) for (const f of readdirSync(join(C, "private"))) { try { out.push(...JSON.parse(readFileSync(join(C, "private", f), "utf8"))); } catch { /* */ } }
  return out;
}
const recs = load();
const cutoff = "2026-01-01";
const o = oldBuild(recs, cutoff), n = buildAptPriceModel(recs, cutoff);
for (const cat of P) {
  const a = o.check.byCat[cat], b = n.check.byCat[cat];
  console.log(`RES ${cat}: 예전 n${a?.n} 3% ${pc(a?.within3 ?? 0)} 5% ${pc(a?.within5 ?? 0)} 10% ${pc(a?.within10 ?? 0)} 구간 ${pc(a?.inRange ?? 0)} (직전그대로 5% ${pc(a?.naive5 ?? 0)}) → 새 n${b?.n} 3% ${pc(b?.within3 ?? 0)} 5% ${pc(b?.within5 ?? 0)} 10% ${pc(b?.within10 ?? 0)} 구간 ${pc(b?.inRange ?? 0)} (직전그대로 5% ${pc(b?.naive5 ?? 0)}) 방식 ${n.byCat[cat]?.method} ${n.byCat[cat]?.method === "최저임금" ? `×${n.byCat[cat]?.mw}` : n.byCat[cat]?.center}`);
}
console.log(`RES 전체: 예전 5% ${pc(o.check.all.within5)} n${o.check.all.n} → 새 5% ${pc(n.check.all.within5)} n${n.check.all.n}, 모든 짝 5% ${pc(n.check.every?.within5 ?? 0)} n${n.check.every?.n} (직전그대로 ${pc(n.check.every?.naive5 ?? 0)})`);
// 최종(올해 포함) 모델의 방식
console.log(`RES 최종 모델 ${Object.entries(buildAptPriceModel(recs, "2027-01-01").byCat).map(([k, v]) => `${k}:${v.method}${v.method === "최저임금" ? `×${v.mw}` : ` ${v.center}`}`).join(", ")}`);
// rerun
// rerun2
// rerun3
