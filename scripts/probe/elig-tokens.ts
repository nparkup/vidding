/** 임시 측정: 공고 첨부 전체 텍스트 길이와 참가자격 부분 길이(토큰). PR 전 삭제 */
import Anthropic from "@anthropic-ai/sdk";
import type { BidAttachment } from "../../src/lib/types";
import { download, textOf, READABLE } from "../../src/lib/nara/attachText";

type Item = Record<string, string | undefined>;
const KEY = process.env.DATA_GO_KR_SERVICE_KEY ?? "";
const PER = Number(process.argv[2] || 40);

async function list(op: string, day: string): Promise<Item[]> {
  const out: Item[] = [];
  for (let page = 1; page <= 20; page++) {
    const q = new URLSearchParams({ type: "json", numOfRows: "999", pageNo: String(page), inqryDiv: "1", inqryBgnDt: `${day}0000`, inqryEndDt: `${day}2359` });
    try {
      const j = await (await fetch(`https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/getBidPblancListInfo${op}02?serviceKey=${KEY}&${q}`, { signal: AbortSignal.timeout(90_000) })).json();
      const items: Item[] = j?.response?.body?.items ?? [];
      out.push(...items);
      if (items.length < 999) break;
    } catch { break; }
  }
  return out;
}
const filesOf = (it: Item): BidAttachment[] => {
  const files: BidAttachment[] = [];
  for (let n = 1; n <= 10; n++) if (it[`ntceSpecDocUrl${n}`]) files.push({ name: it[`ntceSpecFileNm${n}`] || `첨부${n}`, url: it[`ntceSpecDocUrl${n}`]!, kind: "규격서·기타" });
  return files;
};
const QRE = /입\s*찰\s*참\s*가\s*자\s*격|참\s*가\s*자\s*격|자\s*격\s*요\s*건|참가\s*제한|공동\s*수급|공동\s*도급/g;
function qualPart(t: string, win = 2500): string {
  const spans: [number, number][] = [];
  for (const m of t.matchAll(QRE)) {
    const s = Math.max(0, m.index! - 200), e = Math.min(t.length, m.index! + win);
    const last = spans[spans.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e); else spans.push([s, e]);
  }
  return spans.map(([s, e]) => t.slice(s, e)).join("\n…\n");
}
function shuffle<T>(a: T[]): T[] { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

async function main() {
  const client = new Anthropic();
  const days: string[] = [];
  for (let back = 1; days.length < 5; back++) { const d = new Date(Date.now() + 9 * 3600_000 - back * 86400_000); if (d.getUTCDay() % 6 === 0) continue; days.push(d.toISOString().slice(0, 10).replace(/-/g, "")); }
  const rows: Record<string, unknown>[] = [];
  for (const [biz, op] of [["용역", "Servc"], ["공사", "Cnstwk"], ["물품", "Thng"]] as const) {
    const all: Item[] = [];
    for (const day of days) { const items = await list(op, day); console.log(`목록 ${biz} ${day}: ${items.length}행, 공고 ${new Set(items.map((i) => i.bidNtceNo)).size}`); all.push(...items); }
    const byNo = new Map<string, Item>();
    for (const it of all) { const p = byNo.get(it.bidNtceNo!); if (!p || (it.bidNtceOrd ?? "") > (p.bidNtceOrd ?? "")) byNo.set(it.bidNtceNo!, it); }
    const withFiles = [...byNo.values()].filter((i) => filesOf(i).length);
    console.log(`${biz}: 5영업일 공고 ${byNo.size}건, 첨부 있는 ${withFiles.length}건`);
    for (const it of shuffle(withFiles).slice(0, PER)) {
      const seen = new Set<string>(); let full = "", notice = "", nFiles = 0, failed = 0, unreadable = 0, bytes = 0;
      for (const f of filesOf(it)) {
        if (seen.has(f.name)) continue; seen.add(f.name);
        if (!READABLE.test(f.name)) { unreadable++; continue; }
        const buf = await download(f.url, 60_000).catch(() => null);
        if (!buf) { failed++; continue; }
        bytes += buf.length;
        const t = (await textOf(f, buf).catch(() => "")).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
        nFiles++; full += `\n--- ${f.name}\n${t}`;
        if (/공고/.test(f.name)) notice += t;
      }
      const q = qualPart(full);
      let tokFull = 0, tokQual = 0, tokNotice = 0;
      try {
        const ct = async (s: string) => s.trim() ? (await client.messages.countTokens({ model: "claude-haiku-5-5", messages: [{ role: "user", content: s.slice(0, 1_500_000) }] })).input_tokens : 0;
        tokFull = await ct(full); tokQual = await ct(q); tokNotice = await ct(notice);
      } catch (e) { console.log("count 실패", String(e).slice(0, 200)); }
      const r = { biz, no: it.bidNtceNo, method: it.sucsfbidMthdNm, files: filesOf(it).length, read: nFiles, failed, unreadable, bytes, charsFull: full.length, charsQual: q.length, charsNotice: notice.length, tokFull, tokQual, tokNotice };
      rows.push(r); console.log(JSON.stringify(r));
    }
  }
  const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0; };
  for (const biz of ["전체", "용역", "공사", "물품"]) {
    const rs = rows.filter((r) => biz === "전체" || r.biz === biz) as Record<string, number>[];
    for (const k of ["tokFull", "tokQual", "tokNotice", "charsFull", "charsQual"]) {
      const a = rs.map((r) => r[k]);
      console.log(`요약 ${biz} ${k}: n=${a.length} 평균 ${Math.round(a.reduce((x, y) => x + y, 0) / a.length)} 중앙 ${pct(a, 0.5)} p90 ${pct(a, 0.9)} 최대 ${pct(a, 1)}`);
    }
  }
}
main();
