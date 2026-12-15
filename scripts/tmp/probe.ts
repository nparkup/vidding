// 임시 (PR 전에 지운다)
import { gunzipSync } from "node:zlib";
import Anthropic from "@anthropic-ai/sdk";
import { r2Get } from "../awards/r2";
import { checkLikelyWithAI, likelyCheckNames, likelyEvidence, sameProjectBids } from "../../src/lib/awards/likelyCheck";
import { forecast, type AwardAnalysis } from "../../src/lib/awards/analysis";
import type { NeighborFile } from "../../src/lib/awards/neighbors";
const bucket = { get: async (k: string) => { const b = await r2Get(k).catch(() => null); return b ? { body: new Response(b).body!, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer } : null; } };
async function main() {
  const site = "https://nparkup.github.io/vidding";
  const all = (await (await fetch(`${site}/bids-data.json`)).json()) as any[];
  const byNo = new Map(all.map((b) => [b.bidNtceNo, b]));
  const ids = ["R26BK01872791", "R26BK01839142", "R26BK01893278"];
  const gz = await r2Get("idx/neighbors.json.gz");
  if (gz) { const keys = Object.keys((JSON.parse(gunzipSync(gz).toString()) as NeighborFile).items); const step = Math.floor(keys.length / 9) || 1; for (let i = 11; i < keys.length && ids.length < 11; i += step) ids.push(keys[i]); }
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 90_000 });
  let tin = 0, tout = 0, n = 0;
  for (const no of ids) {
    const bid = byNo.get(no);
    if (!bid) { console.log("PROBE", no, "사이트 공고 아님"); continue; }
    const r = await fetch(`${site}/award-analysis/${bid.id}.json`);
    const a = r.ok ? ((await r.json()) as AwardAnalysis | null) : null;
    const names = a?.subject ? likelyCheckNames(a) : [];
    if (!a || !names.length) { console.log("PROBE", no, "후보 없음 / subject", !!a?.subject); continue; }
    const method = bid.contractMethod ?? "";
    const fc = forecast(a, { contractMethod: method });
    const ref = (/협상|종합/.test(method) ? fc.rival ?? fc.winRate : fc.suggestRate ?? fc.winRate)?.value;
    const subject = { ...a.subject!, method, floor: bid.lowerLimitRate || undefined, refRate: ref };
    const ev = await likelyEvidence(bucket, a.neighbors?.kinds, names.map((x) => ({ ...x, bids: sameProjectBids(a, x.name) })), subject.title);
    const res = await checkLikelyWithAI(client, subject, ev);
    n++; tin += res.usage?.input ?? 0; tout += res.usage?.output ?? 0;
    console.log(`PROBE ${no} | ${subject.title} | ${method} | 기초 ${subject.baseAmount} | 하한 ${subject.floor} | 참고 ${ref} | ${res.status} ${res.reason?.slice(0, 40) ?? ""} 입력 ${res.usage?.input} 출력 ${res.usage?.output}`);
    for (const e of ev) console.log(`PROBE   ${e.same ? "[같은 사업] " : ""}${e.name} | ${res.no.includes(e.name) ? "뺌" : JSON.stringify(res.est?.[e.name] ?? {})} | 기록 ${e.bids?.length ?? 0}줄 ${(e.bids ?? []).slice(0, 2).join(" // ").slice(0, 330)}`);
  }
  console.log(`PROBE 합계 공고 ${n} 입력 ${tin} 출력 ${tout}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
