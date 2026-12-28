"use client";

/**
 * 간편 로그인·간편 가입 (네이버·카카오·구글, 중계 서버 worker/corp-lookup/oauth.ts).
 * 버튼은 중계 서버에 키가 들어 있는 제공자만 보인다(?account=oauth-providers). 키가 없으면 버튼이 나오지 않는다.
 */
import { useEffect, useState } from "react";
import { ACCOUNT_API, accountCall } from "./account";

export type Provider = "naver" | "kakao" | "google";
export const PROVIDER_NAME: Record<Provider, string> = { naver: "네이버", kakao: "카카오", google: "구글" };
const ORDER: Provider[] = ["naver", "kakao", "google"];

let cache: Promise<Provider[]> | null = null;
function loadProviders(): Promise<Provider[]> {
  if (!ACCOUNT_API) return Promise.resolve([]);
  cache ??= fetch(`${ACCOUNT_API}?account=oauth-providers`)
    .then((r) => r.json() as Promise<{ providers?: string[] }>)
    .then((j) => ORDER.filter((p) => j.providers?.includes(p)))
    .catch(() => { cache = null; return []; });
  return cache;
}

/** 쓸 수 있는 간편 로그인 (불러오는 중엔 null) */
export function useSocialProviders(): Provider[] | null {
  const [list, setList] = useState<Provider[] | null>(null);
  useEffect(() => { let on = true; loadProviders().then((x) => { if (on) setList(x); }); return () => { on = false; }; }, []);
  return list;
}

/** 사이트 주소 (돌아올 곳). 중계 서버가 허용한 사이트인지 다시 확인한다 */
const siteBase = () => `${window.location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}`;

/** 제공자 로그인 화면으로 이동. link = 로그인한 회원 계정에 연결 (마이페이지) */
export async function startSocial(p: Provider, mode: "login" | "link", next = "", consent = false, password = ""): Promise<void> {
  // consent: 가입 화면에서 누른 경우. 이미 동의한 계정도 제공자 정보 제공 동의 화면을 다시 보여 준다
  const r = await accountCall<{ url: string }>("oauth-start", { p, mode, back: siteBase(), next, ...(consent ? { consent: true } : {}), ...(password ? { password } : {}) });
  window.location.href = r.url;
}
