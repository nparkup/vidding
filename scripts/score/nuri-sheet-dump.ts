/** 임시: 누리장터 배점표 표본 덤프 (PR 전 삭제) */
import { writeFileSync } from "fs";
import { gzipSync } from "zlib";
import { fetchNuriBids } from "../../src/lib/nara/nuri";
import { extractNuriSheets } from "../../src/lib/nara/nuriSheets";
import { hasTableSignal } from "../../src/lib/nara/aiSheet";
import type { TextCache } from "../../src/lib/nara/docExtract";

const mem = new Map<string, string>();
const cache: TextCache = { get: (u) => mem.get(u), set: (u, t) => void mem.set(u, t) };
(async () => {
  const r = await fetchNuriBids();
  const items = r.file.items;
  const texts: Record<string, string> = {};
  const st = await extractNuriSheets(items, cache, 20 * 60_000, (bid, text) => { texts[bid.id] = text; return hasTableSignal(text); });
  console.log(JSON.stringify({ ...st, docs: undefined }));
  const out = items.filter((b) => /^(적격심사|제안서)/.test(b.award ?? "") && new Date(b.closeAt).getTime() > Date.now()).map((b) => ({
    no: b.no, ord: b.ord, title: b.title, award: b.award, biz: b.biz, category: b.category, refAmount: b.refAmount, budget: b.budget,
    files: b.files.map((f) => ({ name: f.name, url: f.url, text: mem.get(f.url) ?? mem.get(`${f.url}#zip2`) })),
    sheet: b.sheet, aiSheet: b.aiSheet,
  }));
  const gz = gzipSync(JSON.stringify(out)).toString("base64");
  writeFileSync("nuri-dump.json.gz", gz);
  for (let i = 0; i < gz.length; i += 20000) console.log(`DUMP ${i / 20000} ${gz.slice(i, i + 20000)}`);
  console.log("dump", out.length);
})();
