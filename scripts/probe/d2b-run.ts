// 임시: 국방전자조달 수집기 실제 실행 (PR 전 삭제)
import { gzipSync } from "zlib";
import { writeFileSync } from "fs";
import { fetchD2bBids } from "../../src/lib/nara/d2b";
(async () => {
  const t0 = Date.now();
  const { file, log } = await fetchD2bBids(new Set());
  console.log(log);
  const j = JSON.stringify(file);
  writeFileSync("d2b-bids.json", j);
  console.log("파일", (j.length / 1e6).toFixed(2), "MB, gzip", (gzipSync(j).length / 1e6).toFixed(2), "MB,", Math.round((Date.now() - t0) / 1000), "초");
  console.log("공고 예", JSON.stringify(file.items.slice(0, 3)));
  console.log("품목 붙은 공고", file.items.filter((b) => b.items?.length).length);
  console.log("결과 예", JSON.stringify(file.results.filter((r) => r.ranks.length).slice(0, 3)));
  console.log("계약 예", JSON.stringify(file.contracts.slice(0, 2)));
  const kinds: Record<string, number> = {}; for (const b of file.items) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1; console.log("구분", JSON.stringify(kinds));
})().catch((e) => { console.error(e); process.exit(1); });
