// 임시 (PR 전에 지운다)
import { r2Get } from "../awards/r2";
import { searchCorps, normCorpName } from "../../src/lib/awards/corps";
import { readAwards } from "../../src/lib/awards/read";
import type { AwardAnalysis } from "../../src/lib/awards/analysis";
const bucket = { get: async (k: string) => { const b = await r2Get(k).catch(() => null); return b ? { body: new Response(b).body!, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer } : null; } };
async function main() {
  const a = (await (await fetch("https://nparkup.github.io/vidding/award-analysis/R26BK01872791-000.json")).json()) as AwardAnalysis;
  console.log("PROBE history", JSON.stringify((a.history ?? []).slice(0, 5)).slice(0, 2500));
  for (const name of ["이제너두 (주)", "(주)GC케어", "(사)정해복지부설 한신메디피아의원", "주식회사 한컴케어링크", "주식회사 비플러스헬스케어", "(주)에스씨엘사이언스"]) {
    const q = normCorpName(name);
    const hit = (await searchCorps(bucket as never, name)).hits.find((h) => normCorpName(h.name) === q);
    if (!hit) { console.log("PROBE", name, "색인 없음"); continue; }
    const wins = (await readAwards(bucket as never, hit.bizno, "")).wins.sort((x, y) => y.date.localeCompare(x.date));
    const by: Record<string, number> = {};
    for (const w of wins) by[`${w.method}|${w.biz}|rate${w.rate > 50 && w.rate <= 110 ? "ok" : w.rate}`] = (by[`${w.method}|${w.biz}|rate${w.rate > 50 && w.rate <= 110 ? "ok" : w.rate}`] ?? 0) + 1;
    console.log("PROBE", name, hit.bizno.slice(0, 3), "wins", wins.length, JSON.stringify(by).slice(0, 900));
    for (const w of wins.filter((w) => /검진/.test(w.title)).slice(0, 6)) console.log("PROBE   ", w.date, w.method, w.rate, w.amount, w.base, w.plnprc, w.bidders, w.title.slice(0, 40), JSON.stringify((w as any).top ?? []).slice(0, 200));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
