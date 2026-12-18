"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount } from "@/lib/account";

/**
 * 회원 전용 조회 안내 (2026-12 무단 수집 방어). 업체별 낙찰 이력·낙찰 공고 찾기처럼 서버가 로그인 회원에게만 주는 자료를 쓰는 화면에서,
 * 로그인하지 않았으면 위에 한 줄로 알린다. 로그인했으면 아무것도 그리지 않는다.
 */
export function MemberOnlyNotice({ what = "이 조회는", className = "" }: { what?: string; className?: string }) {
  const acc = useAccount();
  const path = usePathname() || "/";
  if (acc.status !== "out") return null;
  const next = typeof window === "undefined" ? path : `${path}${window.location.search}`;
  return (
    <div className={`card flex flex-wrap items-center justify-between gap-3 p-4 ${className}`}>
      <p className="min-w-0 text-sm text-ink-700">{what} 로그인한 회원만 이용할 수 있습니다.</p>
      <Link href={`/login?next=${encodeURIComponent(next)}`} className="btn-mint btn-sm">로그인</Link>
    </div>
  );
}
