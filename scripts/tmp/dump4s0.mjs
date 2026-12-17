import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { gunzipSync } from "zlib";
mkdirSync("/tmp/out", { recursive: true });
const nb = JSON.parse(readFileSync("/tmp/site/nuri-bids-data.json", "utf8"));
const nd = JSON.parse(readFileSync("/tmp/site/nuri-docs-data.json", "utf8"));
const root = ".cache/attach-text/v1";
const txt = (url) => { const f = `${root}/${createHash("sha1").update(url).digest("hex")}.txt.gz`; return existsSync(f) ? gunzipSync(readFileSync(f)).toString("utf8") : null; };
const out = [];
let miss = 0;
for (const b of nb.items) {
  if (!/^(적격심사|제안서)/.test(b.award ?? "") || !b.files?.length) continue;
  const id = `${b.no}-${b.ord}`;
  const d = nd[id];
  const files = b.files.map((f) => { const t = txt(f.url); if (t == null) miss++; return { name: f.name, url: f.url, text: t }; });
  out.push({ id, title: b.title, award: b.award, biz: b.biz, closeAt: b.closeAt, refAmount: b.refAmount, budget: b.budget, category: b.category, status: d ? (d.ai ? "ai" : "sheet") : "none", files });
}
console.log("nuri targets", out.length, "missing texts", miss);
writeFileSync("/tmp/out/nuri-texts.json", JSON.stringify(out));
const { items, ...rest } = nb;
writeFileSync("/tmp/out/nuri-bids-meta.json", JSON.stringify({ ...rest, items: items.map(({ files, ...x }) => x) }));
writeFileSync("/tmp/out/nuri-docs.json", JSON.stringify(nd));
import { cpSync } from "fs";
cpSync("/tmp/site/src-analysis", "/tmp/out/src-analysis", { recursive: true });
cpSync("/tmp/site/d2b-bids-data.json", "/tmp/out/d2b-bids-data.json");
