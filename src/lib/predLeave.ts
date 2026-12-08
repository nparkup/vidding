"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * 입찰점수 예측 화면을 떠날 때 예측 결과를 저장한다 (사용자 요청 2026-12-08).
 * - 예측 결과가 화면에 있고 로그인한 회원이면 예측 화면이 '이탈 안내'를 켠다(setLeaveGuard).
 * - 사이트 안 다른 화면 링크를 누르면 components/PredLeaveGuard.tsx 가 "예측 결과를 저장합니다" 창을 띄우고,
 *   확인을 누르면 저장이 끝난 뒤 이동한다.
 * - 뒤로 가기처럼 막을 수 없는 이동은 화면이 닫힐 때 남은 저장을 바로 보낸다.
 * - 탭 닫기·새로고침은 저장이 끝나지 않았을 때만 브라우저 기본 경고를 띄운다.
 */
export interface LeaveGuard {
  /** 남은 저장을 바로 보내고 끝날 때까지 기다린다. 저장했거나 저장할 것이 없으면 true */
  flush: () => Promise<boolean>;
}

let guard: LeaveGuard | null = null;
export const leaveGuard = () => guard;

/**
 * 예측 결과 저장 예약 + 이탈 안내.
 * shown: 예측 결과가 화면에 있고 저장할 수 있는 상태(로그인)인지.
 * schedule(save): 2.5초 뒤 저장을 예약한다 (전에 예약한 저장은 바뀐다). cancel(): 예약을 지운다.
 */
export function usePredSaver(shown: boolean) {
  const pending = useRef<(() => Promise<boolean>) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const inflight = useRef<Promise<boolean> | null>(null);

  const run = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current);
    const f = pending.current;
    pending.current = null;
    if (!f) return inflight.current ?? Promise.resolve(true);
    const p: Promise<boolean> = f().catch(() => false).finally(() => { if (inflight.current === p) inflight.current = null; });
    inflight.current = p;
    return p;
  }, []);
  const schedule = useCallback((f: () => Promise<boolean>, ms = 2500) => {
    clearTimeout(timer.current);
    pending.current = f;
    timer.current = setTimeout(run, ms);
  }, [run]);
  const cancel = useCallback(() => { clearTimeout(timer.current); pending.current = null; }, []);

  // 이탈 안내 켜기
  useEffect(() => {
    if (!shown) return;
    const g: LeaveGuard = { flush: run };
    guard = g;
    return () => { if (guard === g) guard = null; };
  }, [shown, run]);

  // 탭 닫기·새로고침: 저장이 남았으면 보내고 브라우저 기본 경고
  useEffect(() => {
    if (!shown) return;
    const h = (e: BeforeUnloadEvent) => {
      if (!pending.current && !inflight.current) return;
      void run();
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [shown, run]);

  // 화면이 닫힐 때(뒤로 가기 등) 남은 저장을 바로 보낸다
  useEffect(() => () => { if (pending.current) void run(); }, [run]);

  return useMemo(() => ({ schedule, cancel }), [schedule, cancel]);
}
