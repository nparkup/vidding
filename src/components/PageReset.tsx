"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { clearSavedState } from "@/lib/resetOnReload";
import { agencyBackHref, readAgencyReturn } from "@/lib/agencyReturn";
import { readSnap, restoreSnapStorage, saveSnap, snapUrl } from "@/lib/backSnap";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
/** 공고·낙찰·계약·정정 상세 화면 (/bids/view, /apt-bids/view, /nuri-bids/view, /d2b-bids/view, /awards/view, /changes/view, /contracts/view) */
const isDetail = (p: string) => /\/view$/.test(p);

const SCROLL_KEY = "bm-back-scroll";
/** 목록에서 상세로 들어갈 때 적은 목록 주소·위치·들어간 상세 주소 (상세의 '목록으로' 버튼용, components/BackToList.tsx) */
export const LIST_KEY = "bm-back-list";

/**
 * 상세 화면에서 뒤로 온 목록을 보던 위치로: 상세 링크를 누를 때 적은 위치(없으면 fallbackY)로 맞춘다.
 * 자료가 늦게 그려질 수 있어 잠시 동안 다시 맞춘다. 사용자가 스크롤하면 멈춘다
 */
export function restoreScroll(at: string, fallbackY?: number) {
  let y: number | undefined = fallbackY;
  try {
    const s = [SCROLL_KEY, LIST_KEY].map((k) => JSON.parse(sessionStorage.getItem(k) ?? "null") as { at: string; y: number } | null).find((v) => v?.at === at);
    if (s) y = s.y;
  } catch { /* 무시 */ }
  if (y !== undefined) scrollBackTo(y);
}

/** 뒤로 가기로 돌아온 화면을 y 위치로 (자료가 늦게 그려져 밀리면 3초 동안 다시 맞춤, 사용자가 스크롤하면 멈춤) */
export function scrollBackTo(y: number) {
  if (!(y > 0)) return;
  let stop = false;
  const quit = () => { stop = true; };
  window.addEventListener("wheel", quit, { once: true, passive: true });
  window.addEventListener("touchstart", quit, { once: true, passive: true });
  window.addEventListener("keydown", quit, { once: true });
  const t0 = Date.now();
  let held = 0;
  const tick = () => {
    if (stop) return;
    if (Math.abs(window.scrollY - y) > 2) { window.scrollTo(0, y); held = 0; } else held++;
    // 제자리에 세 번 연속 있으면 끝 (자료가 늦게 그려져 밀리면 다시 맞춤)
    if (held < 3 && Date.now() - t0 < 3000) setTimeout(tick, 100);
    else { window.removeEventListener("wheel", quit); window.removeEventListener("touchstart", quit); window.removeEventListener("keydown", quit); }
  };
  setTimeout(tick, 0);
}

/**
 * 다른 화면으로 옮기면 떠난 화면을 처음 상태로 돌린다.
 * - 화면 안의 선택·입력(예: 입찰점수 예측에서 고른 공고)은 화면을 옮기면 React가 지운다.
 * - 화면마다 브라우저에 저장해 둔 마지막 조회 조건(bidmate.*)은 여기서 지운다.
 *   새 화면이 저장 값을 읽기 전에 지워야 해서, 화면 내용보다 앞에 두고 그리는 중에 지운다.
 * - 뒤로·앞으로 가기로 다른 화면에 돌아가면 떠날 때 모습 그대로 보여 준다 (사용자 요청 2026-12-28):
 *   주소의 조건(?…)은 지우지 않고, 떠날 때 적어 둔 저장 값·스크롤 위치(src/lib/backSnap.ts)를 되살린다.
 *   Next 라우터보다 먼저 저장 값을 되살려야 해서 popstate 를 캡처 단계에서 받는다.
 *   낙찰·유찰 상세(/awards/view)에서 발주처 분석으로 뒤로 가면 '발주처 분석으로' 버튼과 같게 보던 기관·기간·업종·스크롤을 되살린다 (src/lib/agencyReturn.ts).
 *   상세 화면(…/view)에서 뒤로 가기로 목록에 돌아가면 상세 링크를 누를 때 적은 위치로 스크롤한다 (사용자 요청 2026-12-07).
 * - 같은 화면 안에서 조건을 바꾸며 생긴 뒤로 가기(예: 공고 검색 조건)는 그대로 둔다.
 */
/** 뒤로·앞으로 가기로 옮기는 중이면 true: popstate 에서 저장 값을 이미 맞춰 두었으니 화면을 그릴 때 지우지 않는다 */
let popping = false;
/** 지금 보고 있는 화면 주소 (popstate 때는 이미 새 주소라 떠난 화면 주소를 따로 들고 있는다) */
let lastUrl = "";

export function PageReset({ children }: { children: React.ReactNode }) {
  const path = clean(usePathname() || "/");
  const prev = useRef(path);
  if (prev.current !== path) {
    // 목록 → 상세, 상세 → (뒤로 가기) 목록 사이에는 목록의 조회 조건을 남긴다
    const keep = isDetail(path) || isDetail(prev.current);
    prev.current = path;
    if (typeof window !== "undefined") {
      if (popping) popping = false;
      else {
        // 링크·메뉴로 옮길 때: 새 주소가 기록되기 전이라 지금 주소가 떠나는 화면이다. 저장 값·위치를 적어 두고 지운다
        saveSnap(snapUrl(location.pathname, location.search));
        if (!keep) clearSavedState();
      }
    }
  }
  const shown = useRef(path);
  shown.current = path;

  useEffect(() => {
    lastUrl = snapUrl(location.pathname, location.search);
    popping = false;
  }, [path]);

  useEffect(() => {
    // 같은 화면 안에서 조건을 바꿔 주소가 바뀌어도(router.replace 등) 떠날 때 주소를 알 수 있게 따라간다
    const track = () => { lastUrl = snapUrl(location.pathname, location.search); };
    const timer = window.setInterval(track, 400);
    const onPop = () => {
      const now = location.pathname;
      const rel = clean(base && now.startsWith(base) ? now.slice(base.length) || "/" : now);
      const from = lastUrl;
      if (rel === shown.current) { track(); return; }
      // 떠나는 화면의 저장 값·위치를 적어 둔다 (앞으로 가기로 다시 올 때 쓴다)
      if (from) saveSnap(from);
      if (/\/admin(\/|$)/.test(rel)) { track(); popping = true; clearSavedState(); return; }
      if (rel === "/analysis/agency" && shown.current === "/awards/view") {
        const id = new URLSearchParams(location.search).get("id") ?? "";
        if (id && readAgencyReturn(id)) {
          history.replaceState(history.state, "", `${now}?${agencyBackHref(id).split("?")[1]}`);
          track();
          popping = true;
          return;
        }
      }
      const to = snapUrl(now, location.search);
      track();
      // 상세 화면에서 목록으로 가면 저장 값은 그대로 두고(목록 ↔ 상세 사이엔 지우지 않음) 보던 위치로 스크롤한다
      if (isDetail(shown.current) || isDetail(rel)) {
        popping = true;
        restoreScroll(location.pathname + location.search, readSnap(to)?.y);
        return;
      }
      // 그 밖의 화면: 떠날 때 적어 둔 저장 값을 되살리고(없으면 평소처럼 지움) 보던 위치로 스크롤한다
      popping = true;
      if (!restoreSnapStorage(to)) clearSavedState();
      const y = readSnap(to)?.y;
      if (y !== undefined) scrollBackTo(y);
    };
    // 목록에서 상세 화면 링크를 누를 때 보던 위치를 적어 둔다
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank") return;
      try {
        const to = new URL(a.href, location.href);
        if (to.origin !== location.origin || !isDetail(clean(to.pathname))) return;
        const rec = { at: location.pathname + location.search, y: window.scrollY, to: to.pathname + to.search };
        sessionStorage.setItem(SCROLL_KEY, JSON.stringify(rec));
        // 상세에서 상세로 옮길 때는 처음 들어온 목록 기록을 남긴다
        if (!isDetail(clean(location.pathname))) sessionStorage.setItem(LIST_KEY, JSON.stringify(rec));
      } catch { /* 무시 */ }
    };
    window.addEventListener("popstate", onPop, true);
    document.addEventListener("click", onClick, true);
    return () => { window.clearInterval(timer); window.removeEventListener("popstate", onPop, true); document.removeEventListener("click", onClick, true); };
  }, []);

  return <>{children}</>;
}
