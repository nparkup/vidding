/**
 * 공고별 사정율 표본(AwardAnalysis.assess)은 공개 파일(/award-analysis/*.json)에 넣지 않고
 * R2 assess/{샤드}.json 에 모아 두며, 로그인 회원만 worker(?account=assess&id=)로 받는다.
 * 빌드(scripts/fetch-bids.ts)와 worker(account.ts)가 같은 규칙으로 샤드를 고른다
 */
export const ASSESS_SHARDS = 256;
export const ASSESS_PREFIX = "assess/";

/** 공고 id(공고번호-차수) → 샤드 이름 (00~ff). FNV-1a 32비트 */
export function assessShard(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h % ASSESS_SHARDS).toString(16).padStart(2, "0");
}

export const assessKey = (id: string) => `${ASSESS_PREFIX}${assessShard(id)}.json`;
