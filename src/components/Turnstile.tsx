"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile 로봇 확인 위젯. 사이트 키(NEXT_PUBLIC_TURNSTILE_SITE_KEY, 저장소 변수 TURNSTILE_SITE_KEY)가 없으면 아무것도 그리지 않는다.
 * 폼 안에 두면 위젯이 숨은 입력 cf-turnstile-response 를 만든다. 보낼 때 FormData 에서 그 값을 turnstile 로 실어 보낸다.
 * 토큰은 한 번만 쓸 수 있어, 실패한 뒤 다시 보내려면 resetKey 를 바꿔 새 토큰을 받는다.
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
export const turnstileToken = (f: FormData) => String(f.get("cf-turnstile-response") ?? "");
/** 위젯을 켰는데 아직 확인이 끝나지 않아 토큰이 없으면 보낼 때 안내할 문구 (없으면 빈 문자열) */
export const turnstilePending = (f: FormData) =>
  TURNSTILE_SITE_KEY && !turnstileToken(f) ? "자동 입력 방지 확인이 아직 끝나지 않았습니다. 확인란에 체크 표시가 뜬 뒤 다시 눌러 주세요." : "";

type TS = { render(el: HTMLElement, o: Record<string, unknown>): string; reset(id?: string): void; remove(id: string): void };
declare global { interface Window { turnstile?: TS } }

let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { loading = null; reject(new Error("turnstile")); };
    document.head.appendChild(s);
  });
  return loading;
}

export function Turnstile({ resetKey = 0 }: { resetKey?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  // 위젯이 확인을 마치지 못한 경우 (도메인 미등록·네트워크·브라우저 차단 등) 이유를 보여 준다
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let gone = false;
    loadScript().then(() => {
      if (gone || !box.current || !window.turnstile || id.current) return;
      id.current = window.turnstile.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY, language: "ko", theme: "light", "response-field-name": "cf-turnstile-response",
        callback: () => setErr(""),
        "expired-callback": () => setErr("확인 시간이 지났습니다. 확인란을 다시 눌러 주세요."),
        "error-callback": (code?: string) => { setErr(`자동 입력 방지 확인란을 불러오지 못했습니다${code ? ` (오류 ${code})` : ""}. 새로고침한 뒤 다시 시도해 주세요.`); return true; },
      });
    }).catch(() => setErr("자동 입력 방지 확인란을 불러오지 못했습니다. 광고 차단 프로그램을 끄거나 새로고침한 뒤 다시 시도해 주세요."));
    return () => {
      gone = true;
      if (id.current && window.turnstile) { try { window.turnstile.remove(id.current); } catch { /* 무시 */ } }
      id.current = null;
    };
  }, []);

  useEffect(() => {
    if (resetKey && id.current && window.turnstile) { try { window.turnstile.reset(id.current); setErr(""); } catch { /* 무시 */ } }
  }, [resetKey]);

  if (!TURNSTILE_SITE_KEY) return null;
  return (
    <div>
      <div ref={box} className="min-h-[65px]" />
      {err && <p className="mt-1 text-xs text-coral">{err}</p>}
    </div>
  );
}
