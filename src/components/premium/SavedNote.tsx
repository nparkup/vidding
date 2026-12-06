"use client";

import { predExpiryDay, PRED_KEEP_MONTHS } from "@/lib/predSave";

const kst = (iso: string) => {
  const d = new Date(Date.parse(iso) + 9 * 3600_000).toISOString();
  return `${d.slice(0, 10)} ${d.slice(11, 16)}`;
};

/**
 * 입찰점수 예측 저장 안내 (src/lib/predSave.ts).
 * - restored: 저장한 결과를 불러와 보여 주는 중. onRecalc 가 있으면 지금 자료로 다시 계산하는 버튼
 * - savedAt : 방금 저장함
 */
export function SavedNote({ restored, savedAt, closeAt, onRecalc, refetchNote }: {
  restored?: { savedAt: string; closeAt?: string } | null;
  savedAt?: string | null;
  closeAt?: string;
  onRecalc?: () => void;
  /** 다시 조회하는 값 설명 (예: 나라장터 유사 실적) */
  refetchNote?: string;
}) {
  const saved = savedAt ? (
    <p className="mt-2 text-xs text-ink-500">
      {restored ? "고친 값을 저장했습니다" : "예측 결과를 저장했습니다"}({kst(savedAt)}). 같은 공고를 다시 열면 저장한 결과를 보여 주고, 마감일 기준 {PRED_KEEP_MONTHS}개월 뒤({predExpiryDay(closeAt, savedAt)}) 자동으로 지워집니다.
    </p>
  ) : null;
  if (!restored) return saved;
  return (
    <div className="mt-3 rounded-xl border border-mint-100 bg-mint-50 px-3 py-2.5 text-sm text-ink-700">
      <p><b className="text-mint-700">{kst(restored.savedAt)}에 저장한 예측 결과</b>를 불러왔습니다.</p>
      <p className="mt-1 text-xs text-ink-500">
        저장 당시의 공고 자료·평가 기준·낙찰 분석과 입력값으로 보여 줍니다.{refetchNote ? ` ${refetchNote}은 다시 조회합니다.` : ""}
        {" "}마감일 기준 {PRED_KEEP_MONTHS}개월 뒤({predExpiryDay(restored.closeAt, restored.savedAt)}) 자동으로 지워집니다.
      </p>
      {saved}
      {onRecalc && <button type="button" onClick={onRecalc} className="btn-ghost btn-sm mt-2">지금 자료로 다시 계산</button>}
    </div>
  );
}
