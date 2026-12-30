"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
// 중계 서버 요청에 로그인 정보를 붙인다 (모듈을 읽는 순간 설치되어 화면들의 첫 요청보다 먼저 적용된다)
import "@/lib/relayAuth";
import { CONTACT_EMAIL } from "@/lib/privacy";

/** 통과 확인을 이 탭에서 10분 동안 다시 묻지 않는다 */
const OK_KEY = "bm-ipok";
const OK_MS = 10 * 60_000;

/**
 * 접속 차단 IP (관리자 화면 > 접속 차단, worker/corp-lookup/ipblock.ts). 사이트를 처음 열 때 중계 서버에 ?ipcheck=1 을 묻고,
 * 차단된 곳이면 화면 전체를 안내로 덮는다. 서버 요청(로그인·조회·예측)은 중계 서버가 따로 거절한다. 관리자 화면은 막지 않는다.
 */
export function IpGate() {
  const path = usePathname();
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const api = process.env.NEXT_PUBLIC_CORP_API;
    if (!api || path?.startsWith("/admin")) return;
    try { if (Date.now() - Number(sessionStorage.getItem(OK_KEY) || 0) < OK_MS) return; } catch { /* 무시 */ }
    // 자동 조종 브라우저(셀레니움·플레이라이트 등)는 이 값이 켜져 있다. 사람이 쓰는 브라우저에서는 꺼져 있다 (worker botguard.ts)
    const auto = navigator.webdriver === true;
    let gone = false;
    fetch(`${api}?ipcheck=${auto ? "auto" : "1"}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { blocked?: boolean; code?: string };
        if (gone) return;
        if (j.blocked || j.code === "ip-blocked") setBlocked(true);
        else if (r.ok) { try { sessionStorage.setItem(OK_KEY, String(Date.now())); } catch { /* 무시 */ } }
      })
      .catch(() => undefined);
    return () => { gone = true; };
  }, [path]);
  if (!blocked || path?.startsWith("/admin")) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-labelledby="ipgate-title" className="fixed inset-0 z-[1000] flex items-center justify-center bg-paper p-6">
      <div className="card max-w-md p-6 text-center">
        <p id="ipgate-title" className="text-xl font-extrabold">접속이 제한되었습니다</p>
        <p className="mt-2 text-sm text-ink-500">지금 접속하신 곳(IP)에서는 비드매트릭스를 이용할 수 없습니다. 잘못 제한되었다면 {CONTACT_EMAIL} 로 알려 주세요.</p>
      </div>
    </div>
  );
}
