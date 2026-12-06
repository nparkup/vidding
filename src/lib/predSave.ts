/**
 * 입찰점수 예측 결과 저장·불러오기 (사용자 요청 2026-12-06).
 * 로그인 회원이 예측한 공고는 중계 서버(worker/corp-lookup/predsave.ts)에 저장하고, 같은 공고를 다시 열면 저장한 결과를 보여 준다.
 * - common: 공고 공용 결과(공고 자료·평가 기준·낙찰 분석). 저장할 때 자료가 그대로 다시 쓰여 마감 뒤에도 같은 화면을 그린다
 * - mine  : 회원이 넣은 값과 그때 나온 점수 요약
 * 마감일 기준 3개월이 지나면 서버가 지운다(매일 한 번). 로그인하지 않았으면 저장하지 않는다.
 */
import { ACCOUNT_API, accountCall, authToken } from "./account";

export const PRED_KEEP_MONTHS = 3;

export interface SavedPrediction<C = unknown, M = unknown> {
  savedAt: string;
  closeAt?: string;
  common: C | null;
  mine: M;
}

/** 저장 결과를 쓸 수 있는지 (정적 배포 + 로그인) */
export const predSaveOn = () => !!ACCOUNT_API && !!authToken();

const cache = new Map<string, Promise<SavedPrediction | null>>();

/** 저장 결과 (없으면 null). 같은 공고는 한 화면에서 한 번만 묻는다 */
export function loadPrediction<C = unknown, M = unknown>(k: string): Promise<SavedPrediction<C, M> | null> {
  if (!predSaveOn()) return Promise.resolve(null);
  if (!cache.has(k)) {
    cache.set(k, accountCall<{ saved: SavedPrediction | null }>(`pred&k=${encodeURIComponent(k)}`)
      .then((r) => r.saved ?? null)
      .catch(() => { cache.delete(k); return null; }));
  }
  return cache.get(k) as Promise<SavedPrediction<C, M> | null>;
}

/** 저장한다. common 은 처음 한 번만 보내면 된다 (보내지 않으면 지난번 공용 결과를 그대로 쓴다) */
export async function savePrediction(k: string, closeAt: string | undefined, mine: unknown, common?: unknown): Promise<string | null> {
  if (!predSaveOn()) return null;
  try {
    const r = await accountCall<{ savedAt?: string }>("pred", { k, closeAt, mine, ...(common !== undefined ? { common } : {}) });
    cache.delete(k);
    return r.savedAt ?? null;
  } catch {
    return null;
  }
}

/** '새로 계산': 저장한 결과를 지운다 */
export async function removePrediction(k: string): Promise<void> {
  cache.delete(k);
  if (!predSaveOn()) return;
  await accountCall("pred", { k, remove: true }).catch(() => undefined);
}

/** 저장 결과가 지워지는 날 (마감일 + 3개월, 한국 날짜 YYYY-MM-DD) */
export function predExpiryDay(closeAt: string | undefined, savedAt: string): string {
  const base = Date.parse(closeAt ?? "") || Date.parse(savedAt) || Date.now();
  const d = new Date(base);
  d.setUTCMonth(d.getUTCMonth() + PRED_KEEP_MONTHS);
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}
