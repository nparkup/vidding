/** 임시: 공동주택 계약기간 보정 되짚어 보기용 자료 묶기 (PR 전에 삭제) */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchAptNotices } from "../../src/lib/kapt/client";
import { aptNoticeMonths } from "../../src/lib/apt";

async function main() {
  const out = "probe-out";
  mkdirSync(out, { recursive: true });
  const C = ".cache/apt";
  const files = existsSync(C) ? readdirSync(C) : [];
  console.log("cache files:", files.join(", "));
  for (const f of files.filter((f) => /^awards-v3-\d{4}\.json$/.test(f))) writeFileSync(join(out, f), readFileSync(join(C, f)));
  const priv: unknown[] = [];
  if (existsSync(join(C, "private"))) for (const f of readdirSync(join(C, "private"))) {
    try { for (const r of JSON.parse(readFileSync(join(C, "private", f), "utf8"))) { delete r.prior.company; priv.push(r); } } catch { /* */ }
  }
  writeFileSync(join(out, "privates.json"), JSON.stringify(priv));
  console.log("privates", priv.length);
  const open = await fetchAptNotices();
  const rows = open.map((b) => ({ no: b.no, aptCode: b.aptCode, category: b.category, award: b.award, title: b.title, closeAt: b.closeAt, hasContent: !!b.content, link: !!b.link, months: aptNoticeMonths(`${b.title}\n${b.content ?? ""}`), monthsTitle: aptNoticeMonths(b.title),
    // 기간 낱말 주변만 (연락처 빼고)
    snip: (b.content ?? "").match(/(계약\s*기간|용역\s*기간|과업\s*기간|위탁\s*기간|관리\s*기간)[^\n]{0,60}/)?.[0] }));
  writeFileSync(join(out, "notices.json"), JSON.stringify(rows));
  const n = rows.length, wc = rows.filter((r) => r.hasContent).length, wm = rows.filter((r) => r.months).length;
  console.log(`notices ${n}, content ${wc}, months ${wm}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
