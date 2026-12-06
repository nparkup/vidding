import CODES from "./industryCodes.json";
import type { NoticeReq } from "./noticeReqs";

/**
 * 나라장터 업종코드 → 업종명 (조달청 나라장터 업종 및 근거법규서비스 getIndstrytyBaseLawrgltInfoList).
 * 표(industryCodes.json)는 정기 배포가 fetch-bids.ts 에서 새로 받아 쓰고, 수동으로는 scripts/nara/industry-codes.ts 로 받는다.
 * 빌드·중계 서버 쪽에서만 쓴다 (화면 번들에 표를 싣지 않도록 화면은 미리 붙인 이름만 읽는다).
 */
const TABLE = CODES as Record<string, string>;

export function industryName(code?: string): string | undefined {
  return code ? TABLE[code.trim()] : undefined;
}

/** 공고서가 업종코드만 적은 요건에 업종명을 붙인다. 이름을 못 읽어 '업종코드 6906' 으로 둔 이름은 업종명으로 바꾼다 */
export function nameReqCodes(reqs?: NoticeReq[]): void {
  for (const r of reqs ?? []) {
    if (!r.codes?.length) continue;
    const names = Object.fromEntries(r.codes.flatMap((c) => { const n = industryName(c); return n ? [[c, n]] : []; }));
    if (!Object.keys(names).length) continue;
    r.names = names;
    if (/^업종코드 [\d, ]+$/.test(r.label)) r.label = r.codes.map((c) => names[c] ?? `업종코드 ${c}`).join(r.anyCode ? " 또는 " : "·");
  }
}
