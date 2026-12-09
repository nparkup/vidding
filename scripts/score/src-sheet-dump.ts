/** 임시: 누리장터·국방전자조달 배점표 시험 표본 덤프 (PR 전 삭제) */
import { gzipSync } from "zlib";
import { parseD2bXml } from "../../src/lib/nara/d2b";
import { download, textOf, rankFiles } from "../../src/lib/nara/attachText";
import { mapLimit } from "../../src/lib/nara/client";
const KEY = process.env.DATA_GO_KR_SERVICE_KEY ?? "";
const emit = (tag: string, v: unknown) => { const gz = gzipSync(JSON.stringify(v)).toString("base64"); for (let i = 0; i < gz.length; i += 20000) console.log(`${tag} ${i / 20000} ${gz.slice(i, i + 20000)}`); };
const ymd = (t: number) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, "");
async function d2b(path: string, p: Record<string, string | number>) {
  const qs = new URLSearchParams({ serviceKey: process.env.D2B_SERVICE_KEY || KEY, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });
  for (let t = 0; t < 3; t++) { try { return parseD2bXml(await (await fetch(`https://apis.data.go.kr/1690000/${path}?${qs}`, { signal: AbortSignal.timeout(60000) })).text()); } catch { await new Promise((r) => setTimeout(r, 2000)); } }
  return { items: [], total: 0 };
}
async function allPages(path: string, p: Record<string, string | number>) {
  const out: Record<string, string>[] = [];
  for (let pg = 1; pg < 30; pg++) { const r = await d2b(path, { ...p, pageNo: pg, numOfRows: 500 }); if (pg === 1) console.log(path, (r as any).code, (r as any).msg, r.total); out.push(...(r.items as any)); if (!r.items.length || out.length >= r.total) break; }
  return out;
}
/** 고루 뽑기: 묶음 키별로 돌아가며 하나씩 */
function spread<T>(xs: T[], key: (x: T) => string, n: number): T[] {
  const g = new Map<string, T[]>();
  for (const x of xs) { const k = key(x); if (!g.has(k)) g.set(k, []); g.get(k)!.push(x); }
  for (const a of g.values()) a.sort(() => Math.random() - 0.5);
  const out: T[] = []; const lists = [...g.values()];
  while (out.length < n && lists.some((l) => l.length)) for (const l of lists) { const x = l.shift(); if (x && out.length < n) out.push(x); }
  return out;
}
(async () => {
  // 국방전자조달: 진행 공고 목록 + 상세 (첨부 필드 확인)
  const now = Date.now(), today = ymd(now), ahead = ymd(now + 120 * 864e5);
  const dom = await allPages("BidPblancInfoService/getDmstcCmpetBidPblancList", { opengDateBegin: today, opengDateEnd: ahead });
  const fac = await allPages("BidPblancInfoService/getFcltyCmpetBidPblancList", { opengDateBegin: today, opengDateEnd: ahead });
  console.log("d2b list", dom.length, fac.length);
  const rows = [...dom.map((x) => ({ side: "국내", x })), ...fac.map((x) => ({ side: "시설", x }))];
  const pickD = spread(rows, (r) => `${r.side}|${r.x.bidWinrDcsnMthd ?? r.x.sucsfbidMthdNm ?? ""}|${r.x.cntrctMth ?? ""}`, 300);
  const d2bOut: any[] = [];
  await mapLimit(pickD, 4, async ({ side, x }) => {
    const r = side === "국내"
      ? await d2b("BidPblancInfoService/getDmstcCmpetBidPblancDetail", { demandYear: x.demandYear, orntCode: x.orntCode, dcsNo: x.dcsNo, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr })
      : await d2b("BidPblancInfoService/getFcltyCmpetBidPblancDetail", { pblancYear: x.pblancYear || (x.pblancDate || "").slice(0, 4), pblancSeCode: x.pblancSeCode, pblancNo: x.pblancNo, pblancOdr: x.pblancOdr, cntrwkNo: x.cntrwkNo, orntCode: x.orntCode });
    const det = (r.items[0] ?? {}) as Record<string, string>;
    const urls = Object.entries({ ...x, ...det }).filter(([, v]) => /^https?:\/\//.test(v ?? ""));
    const texts: { name: string; text: string; url: string }[] = [];
    for (const [k, u] of urls.slice(0, 8)) {
      try { const b = await download(u, 30000); if (b) { const name = det[k.replace(/Url$/i, "Nm")] || det[k.replace(/Url/i, "FileNm")] || k; texts.push({ name, url: u, text: await textOf({ name: /\.\w{2,4}$/.test(name) ? name : `${name}.pdf`, url: u, kind: "규격서·기타" }, b) }); } } catch (e) { texts.push({ name: k, url: u, text: `ERR ${(e as Error).message}` }); }
    }
    d2bOut.push({ side, x, det, texts });
  });
  emit("D2B", d2bOut);
  console.log("done", d2bOut.length);
})();
