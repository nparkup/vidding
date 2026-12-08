/**
 * 공동주택(K-apt) 낙찰의 응찰 업체 저장소 (R2 apt/entrants.json.gz). 업체명과 낙찰 업체만 담고 담당자 이름·전화는 받지도 않는다.
 * 채우기: scripts/awards/aptEntrants.ts (.github/workflows/apt-entrants.yml). 읽기: scripts/fetch-bids.ts 가 입찰 분석(공동주택) 자료를 만들 때.
 * 형식: { [K-apt 입찰번호]: [낙찰 업체 또는 "", 응찰 업체 이름[]] } (응찰 업체가 없던 낙찰도 [ "", [] ] 로 남겨 다시 묻지 않는다)
 */
import { gunzipSync, gzipSync } from "zlib";
import type { AptEntrants } from "../../src/lib/kapt/client";
import { r2Get, r2Put } from "./r2";

export const APT_ENTRANTS_KEY = "apt/entrants.json.gz";
export type EntrantsStore = Record<string, [string, string[]]>;
export const canUseR2 = () => !!process.env.R2_LOCAL_DIR || (!!process.env.CLOUDFLARE_API_TOKEN && !!process.env.CLOUDFLARE_ACCOUNT_ID);

export async function loadEntrants(): Promise<EntrantsStore> {
  if (!canUseR2()) return {};
  const buf = await r2Get(APT_ENTRANTS_KEY);
  return buf ? (JSON.parse(gunzipSync(buf).toString()) as EntrantsStore) : {};
}

export async function saveEntrants(store: EntrantsStore): Promise<number> {
  const body = gzipSync(Buffer.from(JSON.stringify(store)));
  await r2Put(APT_ENTRANTS_KEY, body, "application/gzip");
  return body.length;
}

export const toEntrants = ([winner, names]: [string, string[]]): AptEntrants => ({ n: names.length, winner: winner || undefined, names });
