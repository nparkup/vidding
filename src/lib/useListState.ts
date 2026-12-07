"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/**
 * 목록 화면의 검색 조건·정렬·더 보기 수처럼, 상세 화면에 갔다가 뒤로 가기로 돌아왔을 때 그대로 있어야 하는 값.
 * 브라우저에 bidmate.list.* 로 저장해서, 다른 메뉴로 옮기거나 새로고침하면 PageReset·resetOnReload 가 지운다
 * (목록 ↔ 상세(…/view) 사이 이동에서는 지우지 않는다).
 */
export function useListState<T>(key: string, init: T): [T, Dispatch<SetStateAction<T>>] {
  const k = `bidmate.list.${key}`;
  const [v, setV] = useState<T>(init);
  const first = useRef(true);
  useEffect(() => {
    try {
      const s = localStorage.getItem(k);
      if (s !== null) setV(JSON.parse(s) as T);
    } catch { /* 저장 값을 못 읽으면 처음 값 */ }
  }, [k]);
  useEffect(() => {
    // 처음 그릴 때는 저장하지 않는다 (처음 값으로 저장 값을 덮지 않게, 다른 화면에서 온 첫 방문엔 남기지 않게)
    if (first.current) { first.current = false; return; }
    try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 못 해도 화면은 그대로 */ }
  }, [k, v]);
  return [v, setV];
}

/** 이 목록(ns)에 뒤로 가기로 되살릴 값이 있는지. 있으면 '조건 저장' 값으로 덮어쓰지 않는다 */
export function hasListState(ns: string): boolean {
  try {
    const p = `bidmate.list.${ns}.`;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith(p)) return true;
  } catch { /* 무시 */ }
  return false;
}

/** 처음 그릴 때 저장 값을 되살리며 생긴 조건 변화에는 '더 보기' 수를 처음으로 돌리지 않도록, 되살리기가 끝났는지 알려 준다 */
export function useRestored() {
  const done = useRef(false);
  useEffect(() => {
    const t = setTimeout(() => { done.current = true; }, 50);
    return () => clearTimeout(t);
  }, []);
  return done;
}
