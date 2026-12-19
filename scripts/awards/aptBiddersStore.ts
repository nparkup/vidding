/**
 * 공동주택 응찰 금액 저장소 읽기 (R2 apt/bidders/{마감 연도}.json.gz, 채우기는 scripts/awards/aptBidders.ts).
 * 사이트 빌드(scripts/fetch-bids.ts)가 낙찰 건의 응찰 업체·응찰금액·평가점수·계약기간을 붙일 때 쓴다.
 * 사업자번호는 화면 자료로 넘기지 않는다.
 */
import { gunzipSync } from "zlib";
import type { AptBidLine } from "../../src/lib/apt";
import type { AptEntrants } from "../../src/lib/kapt/client";
import type { AptBidRec } from "./aptBidders";
import { canUseR2 } from "./aptEntrantsStore";
import { r2Get } from "./r2";

const KEY = (year: number) => `apt/bidders/${year}.json.gz`;

/** 응찰 업체가 있는 저장 한 건 → AptEntrants (bids 포함). 응찰 표가 없으면 undefined */
export function recToEntrants(r: AptBidRec): AptEntrants | undefined {
  if (!r.b?.length) return undefined;
  const bids: AptBidLine[] = r.b.map(([name, , amount, score, win, bad]) => [name, amount ?? 0, score ?? 0, win, bad]);
  const winner = bids.find((b) => b[3] === 1 && !b[4])?.[0] ?? bids.find((b) => b[3] === 1)?.[0];
  return { n: bids.length, winner, names: bids.map((b) => b[0]), bids, ...(r.st ? { st: r.st } : {}), ...(r.en ? { en: r.en } : {}) };
}

/** years 해(마감 연도)의 저장분 중 응찰 업체가 있는 것. 없는 해·읽기 실패는 건너뛴다 */
export async function loadAptBids(years: number[]): Promise<{ map: Map<string, AptEntrants>; read: number[]; total: number }> {
  const map = new Map<string, AptEntrants>();
  const read: number[] = [];
  let total = 0;
  if (!canUseR2()) return { map, read, total };
  for (const y of years) {
    try {
      const buf = await r2Get(KEY(y));
      if (!buf) continue;
      const shard = JSON.parse(gunzipSync(buf).toString()) as Record<string, AptBidRec>;
      read.push(y);
      for (const [no, r] of Object.entries(shard)) {
        total++;
        const e = recToEntrants(r);
        if (e) map.set(no, e);
      }
    } catch (e) {
      console.warn(`공동주택 응찰 금액 ${y}년 읽기 실패:`, e instanceof Error ? e.message : e);
    }
  }
  return { map, read, total };
}
