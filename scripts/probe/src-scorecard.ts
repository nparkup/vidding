/** 임시: 출처별 성적표 숫자 확인 (PR 전 삭제) */
import { gunzipSync } from "zlib";
import { writeFileSync } from "fs";
import { d2bResults } from "../../src/lib/nara/d2b";
import { rateStats } from "../../src/lib/nara/nuri";
import { fetchAptAwards } from "../../src/lib/kapt/client";
import { r2Get } from "../awards/r2";
import { aptScorecard, d2bScorecard, nuriScorecard, srcScoreLog, srcWindow } from "../../src/lib/srcScorecard";
import type { NuriResult } from "../../src/lib/nuri";

(async () => {
  const w = srcWindow();
  console.log("window", w);
  const out: Record<string, unknown> = { window: w };
  try {
    const t = Date.now();
    const r = await d2bResults(0, 0);
    const s = d2bScorecard(r.results, w); out.d2b = s;
    console.log(`(d2b ${r.results.length} results, ${Math.round((Date.now() - t) / 1000)}s)`, srcScoreLog("국방전자조달", s));
  } catch (e) { console.log("d2b fail", e); }
  try {
    const buf = await r2Get("nuri/results.json.gz");
    const all: NuriResult[] = buf ? JSON.parse(gunzipSync(buf).toString()) : [];
    const s = nuriScorecard(all, w, rateStats); out.nuri = s;
    console.log(`(nuri ${all.length} results, from ${all.at(-1)?.openedAt})`, srcScoreLog("누리장터", s));
  } catch (e) { console.log("nuri fail", e); }
  try {
    const a = await fetchAptAwards();
    const s = aptScorecard(a, w); out.apt = s;
    console.log(`(apt ${a.length} records)`, srcScoreLog("공동주택", s));
  } catch (e) { console.log("apt fail", e); }
  writeFileSync("src-scorecard-probe.json", JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out).slice(0, 60000));
})();
