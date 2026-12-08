/**
 * 사업자정보설정에 저장한 기업 조회 결과 (사용자 요청 2026-12-08).
 * 마이페이지 사업자정보설정이 조회한 결과(국세청·나라장터·금융위원회·부정당제재·공공구매 확인서)를 회원별로 저장하고
 * (worker ?account=bizcorp, R2 bizcorp/{회원 ID}.json), 입찰점수 예측 1단계는 다시 조회하지 않고 이 값을 불러 쓴다.
 * 저장한 지 STALE_DAYS 가 지났으면 예측 화면이 새로 조회해 다시 저장한다 (부정당제재·사업자 상태가 바뀔 수 있어서).
 */
import { accountCall } from "./account";
import type { CorpLookup } from "./corpLookup";

export type SavedCorp = CorpLookup & { savedAt?: string };

export const STALE_DAYS = 30;

let memo: { bizno: string; p: Promise<SavedCorp | null> } | null = null;

/** 저장한 조회 결과 (없거나 다른 사업자번호면 null). 한 화면에서 여러 번 불러도 한 번만 받는다 */
export function loadSavedCorp(bizno: string): Promise<SavedCorp | null> {
  if (memo?.bizno === bizno) return memo.p;
  const p = accountCall<{ corp: SavedCorp | null }>("bizcorp")
    .then((j) => (j.corp && j.corp.bizno === bizno ? j.corp : null))
    .catch(() => null);
  memo = { bizno, p };
  return p;
}

/** 조회 결과 저장. 실패해도 화면은 조회 결과로 계속 쓴다 */
export async function saveCorp(corp: CorpLookup): Promise<SavedCorp | null> {
  if (!corp.corpName && !corp.nts?.registered) return null;
  try {
    const j = await accountCall<{ corp: SavedCorp }>("bizcorp", { corp });
    memo = { bizno: corp.bizno, p: Promise.resolve(j.corp) };
    return j.corp;
  } catch { return null; }
}

export const isStale = (c: SavedCorp) => !c.savedAt || Date.now() - Date.parse(c.savedAt) > STALE_DAYS * 86400e3;

export const savedDate = (c: SavedCorp) =>
  c.savedAt ? new Date(c.savedAt).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Seoul" }) : "";
