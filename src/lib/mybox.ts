/**
 * 즐겨찾기(내 공고 보관함): 담은 공고를 이 브라우저(localStorage)에 두고, 로그인 회원은 서버(mybox/{회원 ID}.json)에도 둔다 (src/lib/account.ts).
 * 나라장터·공동주택(K-apt)·누리장터 공고를 함께 담는다. 나라장터는 공고번호 그대로, 공동주택은 "apt:번호", 누리장터는 "nuri:번호" 가 no.
 * 마감 후 3개월이 지난 공고는 읽을 때 빠지고, 다음 저장 때 서버에서도 지워진다 (worker 도 같은 규칙).
 * 키 "bidmate.mybox.v1", 값 { v: 1, items: MyBoxItem[] }. 공고는 공고번호(no) 기준으로 하나만 (정정으로 차수가 바뀌어도 같은 공고).
 * 바뀔 때마다 window 이벤트 "bidmate:mybox" 를 낸다 (다른 화면·정정 알림이 다시 읽게).
 */
import type { Bid } from "./types";

export const MYBOX_KEY = "bidmate.mybox.v1";
export const MYBOX_EVENT = "bidmate:mybox";
/** 모든 방문자에게 공고 보관함을 보일지. 로그인한 회원에게는 이 값과 상관없이 보인다 (src/lib/useMyboxOn.ts, 서버에 저장되어 기기 간 이어 쓰기) */
export const MYBOX_ENABLED = false;

export type FavSource = "nara" | "apt" | "nuri" | "d2b";

/** 마감 후 몇 달까지 두는지 */
export const FAV_KEEP_MONTHS = 3;

export interface MyBoxItem {
  /** 출처 (없으면 나라장터) */
  src?: FavSource;
  /** 상세 화면 주소 (없으면 나라장터 bidHref(id)) */
  href?: string;
  /** 공고번호 (bidNtceNo) */
  no: string;
  /** 담을 때의 공고 id (공고번호-차수) */
  id: string;
  title: string;
  agency: string;
  closeAt: string;
  openAt?: string;
  label?: string;
  memo?: string;
  addedAt: string;
}

/** 이 공고가 지워질 때 (마감일 + 3개월, 마감일을 모르면 담은 날 + 3개월). 시각(ms) */
export function favExpiresAt(x: Pick<MyBoxItem, "closeAt" | "addedAt">): number {
  const base = Date.parse(x.closeAt) || Date.parse(x.addedAt);
  if (!base) return Infinity;
  const d = new Date(base);
  d.setUTCMonth(d.getUTCMonth() + FAV_KEEP_MONTHS);
  return d.getTime();
}

export function favExpired(x: Pick<MyBoxItem, "closeAt" | "addedAt">, now = Date.now()) {
  return favExpiresAt(x) < now;
}

export function loadMyBox(): MyBoxItem[] {
  try {
    const j = JSON.parse(localStorage.getItem(MYBOX_KEY) ?? "null") as { v: 1; items: MyBoxItem[] } | null;
    return Array.isArray(j?.items) ? j!.items.filter((x) => !favExpired(x)) : [];
  } catch { return []; }
}

export function saveMyBox(items: MyBoxItem[]) {
  try { localStorage.setItem(MYBOX_KEY, JSON.stringify({ v: 1, items })); } catch { /* 저장 못 해도 화면은 그대로 */ }
  try { window.dispatchEvent(new Event(MYBOX_EVENT)); } catch { /* 서버 렌더링 */ }
}

export function inMyBox(no: string) {
  return loadMyBox().some((x) => x.no === no);
}

export function addToMyBox(bid: Pick<Bid, "id" | "bidNtceNo" | "title" | "demandAgency" | "agency" | "closeAt" | "openAt">) {
  const items = loadMyBox().filter((x) => x.no !== bid.bidNtceNo);
  items.unshift({ no: bid.bidNtceNo, id: bid.id, title: bid.title, agency: bid.demandAgency || bid.agency, closeAt: bid.closeAt, openAt: bid.openAt, addedAt: new Date().toISOString() });
  saveMyBox(items);
}

export type FavInput = Omit<MyBoxItem, "addedAt" | "label" | "memo">;

/** 출처와 상관없이 즐겨찾기에 담는다 (같은 no 는 하나만) */
export function addFavorite(item: FavInput) {
  const items = loadMyBox().filter((x) => x.no !== item.no);
  items.unshift({ ...item, addedAt: new Date().toISOString() });
  saveMyBox(items);
}

export function removeFromMyBox(no: string) {
  saveMyBox(loadMyBox().filter((x) => x.no !== no));
}

export function updateMyBox(no: string, patch: Partial<Pick<MyBoxItem, "label" | "memo">>) {
  saveMyBox(loadMyBox().map((x) => (x.no === no ? { ...x, ...patch } : x)));
}

