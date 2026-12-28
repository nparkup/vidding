import { MYBOX_KEY } from "@/lib/mybox";

/**
 * 뒤로·앞으로 가기로 돌아온 화면을 떠날 때 모습 그대로 보여 주기 위한 기록 (사용자 요청 2026-12-28).
 * 다른 화면으로 옮길 때 떠나는 화면의 저장 값(bidmate.*, 공고 보관함 제외)과 스크롤 위치를
 * 그 화면 주소(경로+?조건)별로 sessionStorage 에 적어 두고, 뒤로 가기로 그 주소에 돌아오면 되살린다.
 * 새로고침·헤더 로고·같은 메뉴 다시 누르기의 초기화는 그대로다 (그때는 되살리지 않는다).
 */
const SNAP_KEY = "bm-back-snap";
const MAX = 40;

/** u: 화면 주소, s: 저장 값, y: 스크롤 위치, t: 적은 때. 주소를 객체 속성 이름으로 쓰지 않도록 배열로 둔다 */
type Snap = { u: string; s: [string, string][]; y: number; t: number };

function readAll(): Snap[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(SNAP_KEY) ?? "null") as unknown;
    return Array.isArray(v) ? (v as Snap[]) : [];
  } catch { return []; }
}

/** 화면 주소 표기: 끝의 / 를 떼고 ?조건 은 그대로 (#은 뺀다) */
export function snapUrl(pathname: string, search: string): string {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return p + search;
}

/** 지금 화면(url)의 저장 값과 스크롤 위치를 적어 둔다 */
export function saveSnap(url: string, y: number = typeof window !== "undefined" ? window.scrollY : 0) {
  try {
    const kept: [string, string][] = [];
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const k = ls.key(i);
      if (k && k.startsWith("bidmate.") && k !== MYBOX_KEY) kept.push([k, ls.getItem(k) ?? ""]);
    }
    const all = readAll().filter((x) => x.u !== url);
    all.push({ u: url, s: kept, y: Math.max(0, Math.round(y)), t: Date.now() });
    sessionStorage.setItem(SNAP_KEY, JSON.stringify(all.slice(-MAX)));
  } catch { /* 적지 못해도 화면 이동은 그대로 */ }
}

/** 적어 둔 기록 (없으면 null) */
export function readSnap(url: string): Snap | null {
  return readAll().find((x) => x.u === url) ?? null;
}

/**
 * 적어 둔 저장 값을 되살린다: 지금 저장 값(bidmate.*, 공고 보관함 제외)을 지우고 기록대로 다시 쓴다.
 * 기록이 없으면 false (호출한 쪽이 평소처럼 지운다)
 */
export function restoreSnapStorage(url: string): boolean {
  const snap = readSnap(url);
  if (!snap) return false;
  try {
    const ls = window.localStorage;
    for (let i = ls.length - 1; i >= 0; i--) {
      const k = ls.key(i);
      if (k && k.startsWith("bidmate.") && k !== MYBOX_KEY) ls.removeItem(k);
    }
    for (const [k, v] of snap.s) if (k.startsWith("bidmate.")) ls.setItem(k, v);
    return true;
  } catch { return false; }
}
