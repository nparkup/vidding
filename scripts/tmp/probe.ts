// 임시 (PR 전에 지운다)
import { forecast, type AwardAnalysis } from "../../src/lib/awards/analysis";
async function main() {
  const site = "https://nparkup.github.io/vidding";
  const no = "R26BK01893278";
  const all = (await (await fetch(`${site}/bids-data.json`)).json()) as { bids?: any[] } | any[];
  const bids: any[] = Array.isArray(all) ? all : (all as any).bids ?? (all as any).items ?? [];
  console.log("PROBE keys", Array.isArray(all) ? "array" : Object.keys(all as object).join(","), bids.length);
  const hits = bids.filter((b) => String(b.bidNtceNo ?? b.id).startsWith(no));
  for (const b of hits) {
    const { title, id, baseAmount, estPrice, budget, contractMethod, bizType, lowerLimitRate, licenseRaw, cls } = b;
    console.log("PROBE bid", JSON.stringify({ title, id, baseAmount, estPrice, budget, contractMethod, bizType, lowerLimitRate, licenseRaw, cls, keys: Object.keys(b).join(",") }));
    const r = await fetch(`${site}/award-analysis/${id}.json`);
    console.log("PROBE analysis status", r.status);
    if (!r.ok) continue;
    const a = (await r.json()) as AwardAnalysis;
    console.log("PROBE history", JSON.stringify((a.history ?? []).slice(0, 6)).slice(0, 3000));
    const fc = forecast(a, { contractMethod: contractMethod ?? "" });
    console.log("PROBE fc", JSON.stringify({ likely: fc.likely, winRate: fc.winRate, suggestRate: fc.suggestRate, rival: fc.rival, competition: fc.competition }).slice(0, 3000));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
