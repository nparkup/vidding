/**
 * 임시 측정 스크립트 (PR 전에 지운다): 입찰점수 예측 결과를 저장할 때 공고 하나·회원 하나당 크기를 잰다.
 * 실사이트의 공고 자료로 화면과 같은 계산(평가표·예상점수·낙찰 예측)을 돌려 JSON 크기(원본·gzip)를 찍는다.
 */
import { gzipSync } from "zlib";
import { DEFAULT_COMPANY, predict, templateSheet } from "../src/lib/evalscore";
import { bidSheet } from "../src/lib/criteria";
import { forecast, winChance } from "../src/lib/awards/analysis";
import type { Bid } from "../src/lib/types";

const SITE = "https://nparkup.github.io/vidding";
const sz = (o: unknown) => { const s = Buffer.from(JSON.stringify(o)); return { raw: s.length, gz: gzipSync(s).length }; };
const get = async (p: string) => { const r = await fetch(`${SITE}/${p}`); if (!r.ok) return null; return r.json(); };
const stat = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return { n: s.length, avg: Math.round(s.reduce((a, b) => a + b, 0) / (s.length || 1)), p50: q(0.5), p90: q(0.9), max: s[s.length - 1] ?? 0 };
};
const perDay = (dates: string[]) => {
  const m = new Map<string, number>();
  for (const d of dates) { const k = d.slice(0, 10); m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].sort().slice(-20);
};

async function nara() {
  const bids = (await get("bids-data.json")) as Bid[];
  console.log(`나라장터 bids-data: ${bids.length}건`);
  console.log("나라장터 공고일별 건수(최근 20일):", JSON.stringify(perDay(bids.map((b) => b.postedAt))));
  // 고르게 표본: 앞에서부터 간격을 두고 60건
  const step = Math.max(1, Math.floor(bids.length / 60));
  const sample = bids.filter((_, i) => i % step === 0).slice(0, 60);
  const rows: Record<string, number[]> = {};
  const add = (k: string, v: number) => (rows[k] ??= []).push(v);
  for (const bid of sample) {
    try {
      const docsRaw = await get(`attachments/${encodeURIComponent(bid.id)}.json`);
      const docs = Array.isArray(docsRaw) ? { files: docsRaw } : (docsRaw ?? { files: [] });
      const analysis = await get(`award-analysis/${encodeURIComponent(bid.id)}.json`);
      const basis = docs?.qual?.basis;
      const active = bidSheet(bid, basis, { extracted: docs.sheet, notice: docs.notice, quant: docs.quant }) ?? templateSheet(bid, basis);
      const result = predict(active, bid, DEFAULT_COMPANY);
      const fc = forecast(analysis, bid, active.lowerLimit);
      const chance = analysis ? winChance({ method: bid.contractMethod, fc, similar: analysis.similar?.stat, history: analysis.history, bidRate: DEFAULT_COMPANY.bidRate, floor: active.lowerLimit ?? bid.lowerLimitRate, passed: result.passed, proposal: DEFAULT_COMPANY.proposal }) : undefined;
      const docsS = sz(docs), anS = sz(analysis), sheetS = sz(active), resS = sz(result), fcS = sz({ fc, chance }), coS = sz(DEFAULT_COMPANY);
      const full = sz({ co: DEFAULT_COMPANY, sheet: active, result, fc, chance, analysis });
      const slim = sz({ co: DEFAULT_COMPANY, sheet: active, result, fc, chance });
      const mine = sz({ co: DEFAULT_COMPANY, result, chance });
      add("docs.raw", docsS.raw); add("docs.gz", docsS.gz);
      add("analysis.raw", anS.raw); add("analysis.gz", anS.gz);
      add("sheet.raw", sheetS.raw); add("sheet.gz", sheetS.gz);
      add("result.raw", resS.raw); add("result.gz", resS.gz);
      add("forecast.raw", fcS.raw); add("forecast.gz", fcS.gz);
      add("company.raw", coS.raw); add("company.gz", coS.gz);
      add("FULL.raw", full.raw); add("FULL.gz", full.gz);
      add("SLIM.raw", slim.raw); add("SLIM.gz", slim.gz);
      add("MEMBER.raw", mine.raw); add("MEMBER.gz", mine.gz);
    } catch (e) { console.log("skip", bid.id, String(e).slice(0, 120)); }
  }
  for (const [k, v] of Object.entries(rows)) console.log(`나라장터 ${k}`, JSON.stringify(stat(v)));
}

async function apt() {
  const f = await get("apt-bids-data.json");
  const h = (await get("apt-history-data.json")) ?? {};
  const items = f?.items ?? [];
  console.log(`공동주택 apt-bids-data: ${items.length}건, history 키 ${Object.keys(h).length}`);
  console.log("공동주택 공고일별(최근 20일):", JSON.stringify(perDay(items.map((b: { postedAt: string }) => b.postedAt ?? ""))));
  const bidS: number[] = [], hisS: number[] = [], fullS: number[] = [], fullR: number[] = [];
  for (const b of items.slice(0, 400)) {
    const hist = h[b.no] ?? h[b.aptCode] ?? null;
    bidS.push(sz(b).gz); if (hist) hisS.push(sz(hist).gz);
    const s = sz({ bid: b, history: hist }); fullS.push(s.gz); fullR.push(s.raw);
  }
  console.log("공동주택 bid.gz", JSON.stringify(stat(bidS)), "history.gz", JSON.stringify(stat(hisS)), "FULL.raw", JSON.stringify(stat(fullR)), "FULL.gz", JSON.stringify(stat(fullS)));
  console.log("공동주택 history 키 예:", Object.keys(h).slice(0, 3));
}

async function nuri() {
  const f = await get("nuri-bids-data.json");
  const d = (await get("nuri-docs-data.json")) ?? {};
  const items = f?.items ?? [];
  console.log(`누리장터 nuri-bids-data: ${items.length}건, docs 키 ${Object.keys(d).length}`);
  console.log("누리장터 공고일별(최근 20일):", JSON.stringify(perDay(items.map((b: { postedAt: string }) => b.postedAt ?? ""))));
  const docR: number[] = [], docG: number[] = [];
  for (const v of Object.values(d)) { const s = sz(v); docR.push(s.raw); docG.push(s.gz); }
  console.log("누리장터 docs.raw", JSON.stringify(stat(docR)), "docs.gz", JSON.stringify(stat(docG)));
}


// R2 에 이미 공고별로 저장되는 판독 결과(ai-sheets·ai-relate)와 이용 기록(usage) 크기
async function r2() {
  const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!acc || !tok) { console.log("R2 키 없음"); return; }
  for (const prefix of ["ai-sheets/", "ai-relate/", "usage/", "trial/", "patents/v2/"]) {
    let cursor = "", n = 0, bytes = 0; const sizes: number[] = [];
    for (let page = 0; page < 50; page++) {
      const u = `https://api.cloudflare.com/client/v4/accounts/${acc}/r2/buckets/bidmate-awards/objects?prefix=${encodeURIComponent(prefix)}&per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await fetch(u, { headers: { Authorization: `Bearer ${tok}` } });
      if (!r.ok) { console.log("R2 list", prefix, r.status, (await r.text()).slice(0, 200)); break; }
      const j = (await r.json()) as { result?: { key: string; size: number; last_modified?: string }[]; result_info?: { cursor?: string; is_truncated?: boolean | string } };
      for (const o of j.result ?? []) { n++; bytes += o.size; sizes.push(o.size); }
      const ci = j.result_info; if (!ci?.cursor || String(ci.is_truncated) !== "true") break; cursor = ci.cursor;
    }
    console.log(`R2 ${prefix} 객체 ${n}개, 합계 ${bytes} B`, JSON.stringify(stat(sizes)));
  }
}
async function main() {
  for (const fn of [r2, nara, apt, nuri]) {
    try { await fn(); } catch (e) { console.log(fn.name, "실패", String(e).slice(0, 300)); }
  }
}
main();
