"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile 로봇 확인. 사이트 키(NEXT_PUBLIC_TURNSTILE_SITE_KEY, 저장소 변수·Secrets TURNSTILE_SITE_KEY)가 없으면 확인 없이 지나간다.
 * 폼에 확인란을 늘 띄우지 않고, 로그인·가입 버튼을 누르면 확인 창을 열어 통과하면 바로 이어서 보낸다 (useTurnstileGate).
 * 토큰은 한 번만 쓸 수 있어 창을 열 때마다 새 위젯을 그린다.
 */
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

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

/** 사용자가 확인 창을 닫았을 때 ask() 가 던지는 오류 */
export class TurnstileCancelled extends Error {
  constructor() { super("cancelled"); }
}

/**
 * 버튼을 누를 때 확인란을 띄우는 훅. 확인란은 폼 카드 바로 아래({gate.panel}을 둔 자리)에 나온다.
 * const gate = useTurnstileGate(); ... const token = await gate.ask(); (취소하면 TurnstileCancelled) ... {gate.panel}
 */
export function useTurnstileGate() {
  const [req, setReq] = useState<{ resolve: (t: string) => void; reject: (e: Error) => void } | null>(null);
  // 페이지가 이 스크립트를 미리 받아 두어 확인란이 빨리 뜨게 한다
  useEffect(() => { if (TURNSTILE_SITE_KEY) loadScript().catch(() => undefined); }, []);
  const ask = useCallback((): Promise<string> => {
    if (!TURNSTILE_SITE_KEY) return Promise.resolve("");
    return new Promise<string>((resolve, reject) => setReq((old) => {
      old?.reject(new TurnstileCancelled());
      return { resolve, reject };
    }));
  }, []);
  const panel = req ? (
    <TurnstilePanel
      onToken={(t) => { req.resolve(t); setReq(null); }}
      onCancel={() => { req.reject(new TurnstileCancelled()); setReq(null); }}
    />
  ) : null;
  return { ask, panel, open: req !== null };
}

function TurnstilePanel({ onToken, onCancel }: { onToken: (t: string) => void; onCancel: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useRef<string | null>(null);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState(false);
  const done = useRef(onToken);
  done.current = onToken;

  useEffect(() => {
    // 휴대폰처럼 화면이 작으면 확인란이 화면 밖에 있을 수 있어 보이는 곳까지 내린다
    wrap.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    loadScript().then(() => {
      if (gone || !box.current || !window.turnstile || id.current) return;
      id.current = window.turnstile.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY, language: "ko", theme: "light",
        callback: (token: string) => {
          setErr("");
          setOk(true);
          // '성공' 표시를 잠깐 보여 준 뒤 이어서 로그인·가입을 보낸다
          timer = setTimeout(() => { if (!gone) done.current(token); }, 500);
        },
        "expired-callback": () => { setOk(false); setErr("확인 시간이 지났습니다. 확인란을 다시 눌러 주세요."); },
        "error-callback": (code?: string) => { setOk(false); setErr(`확인을 불러오지 못했습니다${code ? ` (오류 ${code})` : ""}. 다시 시도를 눌러 주세요.`); return true; },
      });
    }).catch(() => setErr("확인을 불러오지 못했습니다. 광고 차단 프로그램을 끄거나 새로고침한 뒤 다시 시도해 주세요."));
    return () => {
      gone = true;
      if (timer) clearTimeout(timer);
      if (id.current && window.turnstile) { try { window.turnstile.remove(id.current); } catch { /* 무시 */ } }
      id.current = null;
    };
  }, []);

  const retry = () => {
    setErr("");
    setOk(false);
    if (id.current && window.turnstile) { try { window.turnstile.reset(id.current); } catch { /* 무시 */ } }
  };

  return (
    <div ref={wrap} className="mt-6 scroll-mb-6 text-center" role="group" aria-labelledby="ts-title">
      <p id="ts-title" className="text-sm font-bold text-ink-700">자동 입력 방지 확인</p>
      <p className="mt-1 text-xs text-ink-500">{ok ? "확인되었습니다. 이어서 진행합니다." : "확인란이 나오면 눌러 주세요."}</p>
      <div ref={box} className="mx-auto mt-3 flex min-h-[65px] max-w-full justify-center overflow-hidden" />
      {err && <p className="mt-2 text-xs text-coral">{err}</p>}
      <div className="mt-3 flex justify-center gap-2">
        {err && <button type="button" onClick={retry} className="btn-ghost btn-sm">다시 시도</button>}
        <button type="button" onClick={onCancel} className="btn-ghost btn-sm">취소</button>
      </div>
    </div>
  );
}
