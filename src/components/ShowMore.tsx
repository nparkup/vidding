"use client";

import { useEffect, useState } from "react";
import { MoreButton } from "@/components/analysis/MoreList";

/**
 * 최근 순 목록을 처음엔 first건만 보이고, 더 보기로 step건씩 펼친다 (사용자 요청 2026-12-09: 같은 기관 지난 개찰 결과 최근 3건).
 * 다 펼치면 접기 버튼으로 처음 상태로 돌아간다.
 */
export function useShowMore<T>(rows: T[], first = 3, step = 10) {
  const [limit, setLimit] = useState(first);
  useEffect(() => { setLimit(first); }, [rows.length, first]); // 부모가 매번 새 배열을 넘겨도 펼친 상태가 풀리지 않게 길이로만 되돌린다
  const left = Math.max(0, rows.length - limit);
  const button = left > 0
    ? <MoreButton left={left} step={step} unit="건" onClick={() => setLimit((l) => l + step)} />
    : rows.length > first
      ? <button type="button" onClick={() => setLimit(first)} className="btn-ghost btn-sm mt-3 w-full">접기 (최근 {first}건만 보기)</button>
      : null;
  return { visible: rows.slice(0, limit), button };
}
