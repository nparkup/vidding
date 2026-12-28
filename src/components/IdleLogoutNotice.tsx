"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { dismissIdleNotice, IDLE_NOTICE_EVENT, IDLE_NOTICE_KEY } from "@/lib/account";

/** 1시간 동안 사용하지 않아 자동 로그아웃되었을 때 헤더 아래에 한 번 보여 주는 안내 (닫거나 다시 로그인하면 사라진다) */
export function IdleLogoutNotice() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => { try { setOn(sessionStorage.getItem(IDLE_NOTICE_KEY) === "1"); } catch { setOn(false); } };
    read();
    window.addEventListener(IDLE_NOTICE_EVENT, read);
    return () => window.removeEventListener(IDLE_NOTICE_EVENT, read);
  }, []);
  if (!on) return null;
  return (
    <div role="status" className="border-b border-mint-100 bg-mint-50">
      <div className="container-x flex items-center gap-3 py-2.5 text-sm text-ink-700">
        <p className="min-w-0 flex-1">1시간 동안 사용하지 않아 안전을 위해 자동으로 로그아웃되었습니다.</p>
        <Link href="/login" onClick={dismissIdleNotice} className="shrink-0 whitespace-nowrap font-bold text-mint-700 hover:underline">다시 로그인</Link>
        <button type="button" onClick={dismissIdleNotice} aria-label="안내 닫기" className="shrink-0 rounded-full p-1 text-ink-400 hover:bg-white hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
