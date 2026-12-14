// 임시: 참가 예상 기업 확인 프롬프트를 실자료로 시험 (PR 전에 지운다)
import { gunzipSync } from "node:zlib";
import Anthropic from "@anthropic-ai/sdk";
import { r2Get } from "./r2";
import { checkLikelyWithAI, likelyCheckNames, likelyEvidence } from "../../src/lib/awards/likelyCheck";
import { forecast, type AwardAnalysis } from "../../src/lib/awards/analysis";
import type { NeighborFile } from "../../src/lib/awards/neighbors";

const bucket = { get: async (k: string) => { const b = await r2Get(k).catch(() => null); return b ? { body: new Response(b).body!, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer } : null; } };
async function main() {
  const site = (process.env.SITE_URL ?? "").replace(/\/$/, "");
  const ids = (process.env.LIKELY_CASES ?? "").split(",").filter(Boolean);
  const gz = await r2Get("idx/neighbors.json.gz");
  if (gz) { const keys = Object.keys((JSON.parse(gunzipSync(gz).toString()) as NeighborFile).items); const step = Math.floor(keys.length / 16) || 1; for (let i = 7; i < keys.length && ids.length < 20; i += step) ids.push(keys[i]); }
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
  let tin = 0, tout = 0, n = 0, asked = 0, dropped = 0;
  for (const id of ids) {
    let r = await fetch(`${site}/award-analysis/${id}.json`);
    for (const o of ["-000", "-001", "-002", "-003"]) { if (r.ok) break; r = await fetch(`${site}/award-analysis/${id}${o}.json`); }
    if (!r.ok) { console.log(`AI_PROBE ${id} 분석 파일 없음 ${r.status}`); continue; }
    const a = (await r.json()) as AwardAnalysis | null;
    const names = a?.subject ? likelyCheckNames(a) : [];
    if (!a || !names.length) { console.log(`AI_PROBE ${id} 물어볼 후보 없음`); continue; }
    const ev = await likelyEvidence(bucket, a.neighbors?.kinds, names.map((name) => ({ name })));
    const res = await checkLikelyWithAI(client, a.subject, ev);
    n++; tin += res.usage?.input ?? 0; tout += res.usage?.output ?? 0; asked += names.length; dropped += res.no.length;
    console.log(`AI_PROBE ${id} | ${a.subject!.title} | ${a.subject!.agency} | ${res.status} 입력 ${res.usage?.input} 출력 ${res.usage?.output}`);
    for (const e of ev) console.log(`AI_PROBE   후보 ${e.name} | ${e.kind ?? "-"} | 낙찰 ${e.wins} | ${e.titles.slice(0, 3).join(" / ")}`);
    console.log(`AI_PROBE   판정 ${res.reason}`);
    console.log(`AI_PROBE   전 ${(forecast(a, { contractMethod: "" }).likely ?? []).map((b) => `${b.name}(${b.from})`).join(", ")}`);
    console.log(`AI_PROBE   후 ${(forecast(res.status === "ok" ? { ...a, likelyOk: res.ok } : a, { contractMethod: "" }).likely ?? []).map((b) => `${b.name}(${b.from})`).join(", ")}`);
  }
  console.log(`AI_PROBE 합계 공고 ${n} 후보 ${asked} 뺌 ${dropped} 입력 ${tin} 출력 ${tout}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
