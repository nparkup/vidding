"use client";

import { useState } from "react";
import { PROVIDER_NAME, startSocial, useSocialProviders, type Provider } from "@/lib/social";

/** 제공자 공식 로고 (각 회사 로그인 버튼 안내에 따른 표시) */
export function ProviderMark({ p, className = "h-[18px] w-[18px]" }: { p: Provider; className?: string }) {
  if (p === "naver") return <svg viewBox="0 0 20 20" className={className} aria-hidden="true"><path fill="currentColor" d="M13.56 10.7 6.17 0H0v20h6.44V9.3L13.83 20H20V0h-6.44z" /></svg>;
  if (p === "kakao") return <svg viewBox="0 0 24 24" className={className} aria-hidden="true"><path fill="currentColor" d="M12 3C6.48 3 2 6.48 2 10.8c0 2.78 1.86 5.22 4.66 6.6l-.95 3.48c-.08.3.26.54.52.37l4.15-2.75c.53.06 1.07.1 1.62.1 5.52 0 10-3.48 10-7.8S17.52 3 12 3z" /></svg>;
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** 제공자별 원형 버튼 색 (네이버 초록, 카카오 노랑, 구글 흰 바탕) */
export const PROVIDER_BTN: Record<Provider, string> = {
  naver: "bg-[#03C75A] text-white",
  kakao: "bg-[#FEE500] text-[#3C1E1E]",
  google: "border border-ink-200 bg-white",
};

/**
 * 로그인·회원가입 화면의 간편 로그인. 제목 한 줄 아래 원형 로고 버튼과 이름을 가로로 놓는다.
 * 처음 오는 계정이면 로그인 화면에서 짧은 가입 정보를 받는다. 키가 들어 있는 제공자가 없으면 아무것도 그리지 않는다.
 */
export function SocialButtons({ title = "다른 계정으로 로그인", next = "", onError }: { title?: string; next?: string; onError?: (m: string) => void }) {
  const list = useSocialProviders();
  const [busy, setBusy] = useState<Provider | null>(null);
  if (!list?.length) return null;
  async function go(p: Provider) {
    setBusy(p);
    try { await startSocial(p, "login", next, title.includes("가입")); } catch (e) { onError?.((e as Error).message); setBusy(null); }
  }
  return (
    <div className="text-center">
      <p className="text-sm font-medium text-ink-600">{title}</p>
      <ul className="mt-3 flex justify-center gap-7 sm:gap-9">
        {list.map((p) => (
          <li key={p}>
            <button type="button" onClick={() => go(p)} disabled={!!busy} aria-label={`${PROVIDER_NAME[p]}로 ${title.includes("가입") ? "가입" : "로그인"}`}
              className="group flex flex-col items-center gap-2 text-sm text-ink-700 disabled:opacity-60">
              <span className={`flex h-14 w-14 items-center justify-center rounded-full shadow-sm transition group-hover:brightness-95 group-focus-visible:ring-2 group-focus-visible:ring-mint-500 group-focus-visible:ring-offset-2 ${PROVIDER_BTN[p]}`}>
                <ProviderMark p={p} className={p === "naver" ? "h-5 w-5" : "h-7 w-7"} />
              </span>
              {busy === p ? "이동 중…" : PROVIDER_NAME[p]}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 간편 로그인 버튼과 아래 폼 사이 줄 */
export function OrLine({ text = "또는 이메일로" }: { text?: string }) {
  return (
    <div className="flex items-center gap-3 text-xs text-ink-400">
      <span className="h-px flex-1 bg-ink-100" />{text}<span className="h-px flex-1 bg-ink-100" />
    </div>
  );
}
