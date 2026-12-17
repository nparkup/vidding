"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { MouseEvent } from "react";
import { LIST_KEY, restoreScroll } from "./PageReset";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
const rel = (p: string) => clean(base && p.startsWith(base) ? p.slice(base.length) || "/" : p);

/**
 * 공고 상세 맨 위 '목록으로' 버튼 (나라장터·공동주택·누리장터·국방전자조달 공통).
 * 목록에서 공고를 눌러 들어왔으면 그 목록의 검색 조건·정렬·펼친 건수·스크롤 위치 그대로 돌아간다.
 * - 바로 그 목록에서 들어온 상세면 브라우저 뒤로 가기와 같게 돌아간다 (PageReset 이 위치를 되살림).
 * - 상세에서 다른 상세로 옮겨 다닌 뒤면 마지막으로 보던 목록 주소로 가서 위치를 되살린다.
 * - 목록을 거치지 않고 들어왔으면(공유 링크 등) 목록 첫 화면으로 간다.
 */
export function BackToList({ href, label }: { href: string; label: string }) {
  const router = useRouter();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    let s: { at: string; y: number; to?: string } | null = null;
    try { s = JSON.parse(sessionStorage.getItem(LIST_KEY) ?? "null"); } catch { /* 무시 */ }
    if (!s?.at) return;
    const at = new URL(s.at, location.href);
    if (rel(at.pathname) !== clean(href)) return;
    e.preventDefault();
    if (s.to && s.to === location.pathname + location.search && window.history.length > 1) {
      window.history.back();
      return;
    }
    const path = rel(at.pathname);
    router.push(`${path}${at.search}`, { scroll: false });
    restoreScroll(at.pathname + at.search);
  };
  return (
    <Link
      href={href}
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white shadow-[0_6px_18px_-8px_rgba(1,32,96,.55)] transition hover:bg-ink-800"
    >
      <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M16 10H4M9 5l-5 5 5 5" />
      </svg>
      {label}
    </Link>
  );
}
