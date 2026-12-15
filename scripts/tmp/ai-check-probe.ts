// 임시 (PR 전에 지운다): 유사 실적 판정·참가자격 요건 판정·공고서 기준 값 판독 실자료 시험
import Anthropic from "@anthropic-ai/sdk";
import { gunzipSync } from "node:zlib";
import { r2Get } from "../awards/r2";
import { corpIndBucket, corpIndKey, type CorpIndFile } from "../awards/corpInd";
import { searchCorps, normCorpName } from "../../src/lib/awards/corps";
import { readAwards } from "../../src/lib/awards/read";
import { forecast, type AwardAnalysis } from "../../src/lib/awards/analysis";
import { judgeSimilarity, perfBizOf, type NtceClass } from "../../src/lib/perfLookup";
import { firstLicense } from "../../src/lib/awards/format";
import { checkPerfWithAI, PERF_CHECK_MAX } from "../../src/lib/perfCheck";
import { checkReqWithAI, reqsToAsk } from "../../src/lib/reqCheck";
import { industryCandidates } from "../../src/lib/industryCodes";
import { readSheetWithAI, type AiInput } from "../../src/lib/nara/aiSheet";
import { readNoticeCriteria, type NoticeCriteria } from "../../src/lib/noticeCriteria";
import type { Bid } from "../../src/lib/types";
import type { EvalSheet } from "../../src/lib/evalscore";

const SITE = "https://nparkup.github.io/vidding";
const bucket = { get: async (k: string) => { const b = await r2Get(k).catch(() => null); return b ? { body: new Response(b).body!, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer } : null; } };
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
const getJson = async <T,>(u: string): Promise<T | null> => { try { const r = await fetch(u); return r.ok ? ((await r.json()) as T) : null; } catch { return null; } };
interface Docs { sheet?: EvalSheet; notice?: NoticeCriteria; ai?: string }
const usage = { perf: [0, 0, 0], req: [0, 0, 0], facts: [0, 0, 0] };
const corpInd = new Map<string, CorpIndFile>();
async function industries(bizno: string) {
  const b = corpIndBucket(bizno);
  if (!corpInd.has(b)) { const buf = await r2Get(corpIndKey(b)).catch(() => null); corpInd.set(b, buf ? JSON.parse(gunzipSync(buf).toString()) : { v: 1, at: {}, ind: {} }); }
  return (corpInd.get(b)!.ind[bizno] ?? []).map(([code, name]) => ({ code, name }));
}
function shuffle<T>(xs: T[], seed = 7): T[] { const a = [...xs]; let s = seed; for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) % 2147483648; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }

async function main() {
  const bids = (await getJson<Bid[]>(`${SITE}/bids-data.json`)) ?? [];
  const now = new Date().toISOString();
  const pool = shuffle(bids.filter((b) => (b.closeAt ?? "") > now && /적격|협상/.test(b.contractMethod ?? "")));
  console.log("PROBE bids", bids.length, "pool", pool.length);
  let perfN = 0, reqN = 10, factN = 10;
  const totals = { rule: 0, ai: 0, both: 0, ruleOnly: 0, aiOnly: 0, wins: 0 };
  const reqTotals: Record<string, number> = {};
  const factTotals = { inputs: 0, regexRef: 0, aiRef: 0, aiRefNew: 0, regexLow: 0, aiLow: 0, aiLowNew: 0, regexRecog: 0, aiRecog: 0, aiRecogNew: 0 };
  for (const bid of pool) {
    if (perfN >= 12 && reqN >= 10 && factN >= 10) break;
    const d = await getJson<Docs>(`${SITE}/attachments/${encodeURIComponent(bid.id)}.json`);
    if (!d) continue;
    const a = await getJson<AwardAnalysis>(`${SITE}/award-analysis/${encodeURIComponent(bid.id)}.json`);
    const names = (forecast(a, { contractMethod: bid.contractMethod ?? "" }).likely ?? []).map((l) => l.name).slice(0, 3);
    const corps: { name: string; bizno: string }[] = [];
    for (const n of names) {
      const hit = (await searchCorps(bucket as never, n.slice(0, 40))).hits.find((h) => normCorpName(h.name) === normCorpName(n));
      if (hit) corps.push({ name: n, bizno: hit.bizno });
    }
    // 1. 유사 실적
    const perfItems = (d.sheet?.items ?? []).filter((i) => i.kind === "performance");
    if (perfN < 12 && perfItems.length && corps.length) {
      const c = corps[0];
      const biz = perfBizOf(bid.bizType);
      const from = new Date(Date.now() - 5 * 365 * 864e5).toISOString().slice(0, 10);
      const wins = (await readAwards(bucket as never, c.bizno, biz)).wins.filter((w) => w.date >= from && w.bidNtceNo !== bid.bidNtceNo).sort((x, y) => y.date.localeCompare(x.date)).slice(0, PERF_CHECK_MAX);
      if (wins.length >= 3) {
        perfN++;
        const target = { title: bid.title, cls: { bidNtceNo: bid.bidNtceNo, clsfcNo: bid.cls?.no, clsfcNm: bid.cls?.nm, midNm: bid.cls?.mid, lrgNm: bid.cls?.lrg, mainWork: bid.cls?.work, lic: firstLicense(bid.licenseRaw) || undefined } as NtceClass };
        const rules = [...perfItems.flatMap((i) => [`${i.label}${i.max ? ` (${i.max}점)` : ""}${i.basis ? `: ${i.basis}` : ""}`, ...(i.recognition ?? []), ...(i.criteria ?? [])]), ...(d.sheet?.recognition ?? []), ...(d.notice?.recognition ?? []), ...(d.notice?.qualify ?? []).filter((q) => /실적/.test(q))].map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t.length >= 4).slice(0, 12);
        const cls = (x?: NtceClass) => [x?.clsfcNm, x?.midNm, x?.mainWork, x?.lic].filter(Boolean).join(" / ");
        const t0 = Date.now();
        const r = await checkPerfWithAI(client, { subject: { title: bid.title, agency: bid.agency, biz, item: [bid.cls?.nm, bid.cls?.mid, bid.cls?.work, firstLicense(bid.licenseRaw)].filter(Boolean).join(" / ") }, rules, wins: wins.map((w) => ({ t: w.title, a: w.agency, c: cls(w.cls) })) });
        const ms = Date.now() - t0;
        if (r.usage) { usage.perf[0] += r.usage.input; usage.perf[1] += r.usage.output; usage.perf[2]++; }
        console.log(`PROBE PERF ${bid.id} ${bid.contractMethod} ${biz} "${bid.title.slice(0, 50)}" corp=${c.name} wins=${wins.length} status=${r.status} ${ms}ms rules=${rules.length}`);
        rules.slice(0, 4).forEach((x) => console.log(`PROBE PERF   rule: ${x.slice(0, 140)}`));
        if (r.status === "ok") {
          wins.forEach((w, i) => {
            const rule = !!judgeSimilarity(target, { title: w.title, cls: w.cls }).level;
            const ai = r.items![i].ok;
            totals.wins++; if (rule) totals.rule++; if (ai) totals.ai++; if (rule && ai) totals.both++; if (rule && !ai) totals.ruleOnly++; if (!rule && ai) totals.aiOnly++;
            if (rule !== ai) console.log(`PROBE PERF   ${rule ? "규칙만" : "판정만"}: ${w.title.slice(0, 60)} | ${cls(w.cls).slice(0, 40)} | ${r.items![i].why}`);
          });
        } else console.log("PROBE PERF   reason", r.reason);
      }
    }
    // 2. 참가자격 요건
    if (reqN < 10 && d.notice?.reqs?.length) {
      for (const c of corps.slice(0, 2)) {
        const held = await industries(c.bizno);
        const ask = reqsToAsk(d.notice.reqs, new Set(held.map((h) => h.code)));
        if (!ask.length || !held.length) continue;
        reqN++;
        const input = { reqs: ask.map((x) => ({ kind: x.kind as "permit" | "bizscope", label: x.label, quote: x.quote.slice(0, 400) })), held };
        const t0 = Date.now();
        const r = await checkReqWithAI(client, input, industryCandidates(input.reqs.map((x) => x.quote).join(" ")));
        if (r.usage) { usage.req[0] += r.usage.input; usage.req[1] += r.usage.output; usage.req[2]++; }
        console.log(`PROBE REQ ${bid.id} "${bid.title.slice(0, 40)}" corp=${c.name} held=${held.slice(0, 6).map((h) => h.name).join(",")} status=${r.status} ${Date.now() - t0}ms`);
        (r.items ?? []).forEach((j, i) => { reqTotals[j.verdict] = (reqTotals[j.verdict] ?? 0) + 1; console.log(`PROBE REQ   [${j.verdict}] ${input.reqs[i].label} | ${input.reqs[i].quote.slice(0, 90)} | ${j.codes.map((x, k) => `${x} ${j.names[k]}`).join(",")} | ${j.why}`); });
        break;
      }
    }
    // 3. 공고서 기준 값
    if (factN < 10 && d.ai) {
      const input = await getJson<AiInput>(`${SITE}/ai-input/${encodeURIComponent(bid.id)}.json`);
      if (input?.text) {
        factN++;
        const rx = readNoticeCriteria(input.text);
        const t0 = Date.now();
        const r = await readSheetWithAI(client, input.bid, input.text, { techRatio: input.techRatio, priceRatio: input.priceRatio });
        if (r.usage) { usage.facts[0] += r.usage.input; usage.facts[1] += r.usage.output; usage.facts[2]++; }
        const f = r.facts;
        factTotals.inputs++;
        if (rx?.refAmount) factTotals.regexRef++; if (f?.refAmount) { factTotals.aiRef++; if (!rx?.refAmount) factTotals.aiRefNew++; }
        if (rx?.lowerLimit) factTotals.regexLow++; if (f?.lowerLimit) { factTotals.aiLow++; if (!rx?.lowerLimit) factTotals.aiLowNew++; }
        if (rx?.recognition?.length) factTotals.regexRecog++; if (f?.recognition?.length) { factTotals.aiRecog++; if (!rx?.recognition?.length) factTotals.aiRecogNew++; }
        console.log(`PROBE FACT ${bid.id} status=${r.status} ${Date.now() - t0}ms regex ref=${rx?.refAmount?.value ?? "-"} low=${rx?.lowerLimit?.value ?? "-"} recog=${rx?.recognition?.length ?? 0} | ai ref=${f?.refAmount?.value ?? "-"} low=${f?.lowerLimit?.value ?? "-"} recog=${(f?.recognition ?? []).map((x) => x.slice(0, 70)).join(" / ")}`);
        if (f?.refAmount) console.log(`PROBE FACT   ref quote: ${f.refAmount.quote}`);
      }
    }
  }
  console.log("PROBE SUMMARY perf", JSON.stringify(totals), "usage", JSON.stringify(usage.perf));
  console.log("PROBE SUMMARY req", JSON.stringify(reqTotals), "usage", JSON.stringify(usage.req));
  console.log("PROBE SUMMARY facts", JSON.stringify(factTotals), "usage", JSON.stringify(usage.facts));
}
main().catch((e) => { console.error(e); process.exit(1); });
