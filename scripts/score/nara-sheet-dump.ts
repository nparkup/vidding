/** 임시: 나라장터 배점표 회귀 표본 덤프 (PR 전 삭제) */
import { gzipSync } from "zlib";
import type { BidAttachment } from "../../src/lib/types";
import { download, textOf } from "../../src/lib/nara/docExtract";
import { mapLimit } from "../../src/lib/nara/client";
type Item = Record<string, string | undefined>;
const KEY = process.env.DATA_GO_KR_SERVICE_KEY ?? "";
async function list(op: string, day: string): Promise<Item[]> {
  const out: Item[] = [];
  for (let p = 1; p < 6; p++) {
    const q = new URLSearchParams({ type: "json", numOfRows: "999", pageNo: String(p), inqryDiv: "1", inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` });
    let j: any = {};
    for (let t = 0; t < 4; t++) { try { j = await (await fetch(`https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/getBidPblancListInfo${op}02?serviceKey=${KEY}&${q}`, { signal: AbortSignal.timeout(90_000) })).json(); break; } catch { await new Promise((r) => setTimeout(r, 4000)); } }
    const b = j.response?.body; const items: Item[] = Array.isArray(b?.items) ? b.items : [];
    out.push(...items); if (!items.length || out.length >= Number(b?.totalCount)) break;
  }
  return out;
}
(async () => {
  const days = ["20261203", "20261204", "20261207", "20261208"];
  const rows: { biz: string; it: Item }[] = [];
  for (const [biz, op] of [["용역", "Servc"], ["공사", "Cnstwk"], ["물품", "Thng"]]) for (const d of days) for (const it of await list(op, d)) rows.push({ biz, it });
  const cands = rows.filter((r) => /^(적격|협상)/.test(r.it.sucsfbidMthdNm ?? "") && r.it.ntceSpecDocUrl1);
  const pick = cands.filter((_, i) => i % Math.max(1, Math.floor(cands.length / 260)) === 0).slice(0, 260);
  console.log("cands", cands.length, "pick", pick.length);
  const out: any[] = [];
  const until = Date.now() + 25 * 60_000;
  await mapLimit(pick, 6, async ({ biz, it }) => {
    if (Date.now() > until) return;
    const texts: { name: string; text: string }[] = [];
    for (let n = 1; n <= 10; n++) {
      const url = it[`ntceSpecDocUrl${n}`]; if (!url) continue;
      const f: BidAttachment = { name: it[`ntceSpecFileNm${n}`] || `첨부 ${n}`, url, kind: "규격서·기타" };
      if (!/\.(pdf|hwpx|hwp|docx|zip)$/i.test(f.name)) continue;
      try { const b = await download(f.url, 30_000); if (b) texts.push({ name: f.name, text: await textOf(f, b) }); } catch { /* skip */ }
    }
    out.push({ biz, it, texts });
  });
  const gz = gzipSync(JSON.stringify(out)).toString("base64");
  for (let i = 0; i < gz.length; i += 20000) console.log(`NDUMP ${i / 20000} ${gz.slice(i, i + 20000)}`);
  console.log("done", out.length);
})();
