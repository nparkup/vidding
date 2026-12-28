"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useAccount } from "@/lib/account";
import { addFavorite, inMyBox, MYBOX_EVENT, removeFromMyBox, type FavInput } from "@/lib/mybox";
import { bidHref } from "@/lib/links";


/* 공고 즐겨찾기·공유하기 버튼. 공고 카드(icon)와 상세(full) 두 모양. 즐겨찾기는 로그인 회원 계정에 저장되고, 마감 후 3개월이 지나면 지워진다 (src/lib/mybox.ts) */

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

function StarIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" className="shrink-0">
      <path d="M10 2.6l2.25 4.66 5.1.7-3.72 3.56.92 5.07L10 14.2l-4.55 2.4.92-5.08L2.65 7.96l5.1-.7L10 2.6z" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" className="shrink-0">
      <path d="M10 12.5V3m0 0L6.5 6.5M10 3l3.5 3.5M4.5 10v5.5a1.5 1.5 0 001.5 1.5h8a1.5 1.5 0 001.5-1.5V10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const iconCls = "inline-flex h-8 w-8 items-center justify-center rounded-full border bg-white transition";

/** 즐겨찾기 담기/빼기. 로그인하지 않았으면 로그인 화면으로 보내고, 로그인 뒤 이 화면으로 돌아온다 */
export function FavoriteButton({ item, variant = "full" }: { item: FavInput; variant?: "icon" | "full" }) {
  const acc = useAccount();
  const router = useRouter();
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(inMyBox(item.no));
    sync();
    window.addEventListener(MYBOX_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(MYBOX_EVENT, sync); window.removeEventListener("storage", sync); };
  }, [item.no]);
  const active = on && acc.status === "in";
  const label = active ? "즐겨찾기 해제" : "즐겨찾기";
  function click(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (acc.status !== "in") {
      const here = `${window.location.pathname.slice(BASE.length) || "/"}${window.location.search}`;
      router.push(`/login?next=${encodeURIComponent(here)}`);
      return;
    }
    if (on) removeFromMyBox(item.no);
    else addFavorite(item);
  }
  if (variant === "icon") {
    return (
      <button type="button" aria-pressed={active} aria-label={label} title={acc.status === "in" ? label : "로그인하고 즐겨찾기"} onClick={click}
        className={`${iconCls} ${active ? "border-mint bg-mint-50 text-mint-700" : "border-ink-100 text-ink-400 hover:border-mint hover:text-mint-700"}`}>
        <StarIcon on={active} />
      </button>
    );
  }
  return (
    <button type="button" aria-pressed={active} onClick={click} title={acc.status === "in" ? undefined : "로그인하고 즐겨찾기"}
      className={`btn-ghost btn-sm gap-1.5 ${active ? "border-mint bg-mint-50 text-mint-700" : ""}`}>
      <StarIcon on={active} />
      {active ? "즐겨찾기됨" : "즐겨찾기"}
    </button>
  );
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 아래 방법 */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

/* 카카오톡 공유: 카카오 JavaScript 키(GitHub 변수 KAKAO_JS_KEY → NEXT_PUBLIC_KAKAO_JS_KEY)가 있으면 카카오 SDK 공유 창(컴퓨터는 카카오 로그인 창)을 연다.
   키가 없거나 SDK를 못 불러오면 링크를 복사하고 붙여넣도록 안내한다. 공유 링크의 도메인은 카카오 개발자 앱 [플랫폼 > Web]에 등록돼 있어야 한다 */
const KAKAO_KEY = process.env.NEXT_PUBLIC_KAKAO_JS_KEY || "";
const KAKAO_SDK = "https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js";
/** 위 파일의 지문 (SRI). 배포처가 해킹돼 파일이 바뀌면 브라우저가 실행하지 않는다. SDK 판을 올리면 같이 바꾼다 */
const KAKAO_SRI = "sha384-DKYJZ8NLiK8MN4/C5P2dtSmLQ4KwPaoqAfyA/DfmEc1VDxu4yyC7wy6K1Hs90nka";
type KakaoSdk = { init: (k: string) => void; isInitialized: () => boolean; Share: { sendDefault: (o: unknown) => void } };
let kakaoLoading: Promise<KakaoSdk | null> | null = null;
function loadKakao(): Promise<KakaoSdk | null> {
  if (!KAKAO_KEY || typeof window === "undefined") return Promise.resolve(null);
  if (kakaoLoading) return kakaoLoading;
  kakaoLoading = new Promise((resolve) => {
    const ready = () => {
      const K = (window as unknown as { Kakao?: KakaoSdk }).Kakao;
      if (!K) return resolve(null);
      try { if (!K.isInitialized()) K.init(KAKAO_KEY); resolve(K); } catch { resolve(null); }
    };
    if ((window as unknown as { Kakao?: KakaoSdk }).Kakao) return ready();
    const el = document.createElement("script");
    el.src = KAKAO_SDK;
    el.async = true;
    el.crossOrigin = "anonymous";
    el.integrity = KAKAO_SRI;
    el.onload = ready;
    el.onerror = () => { kakaoLoading = null; resolve(null); };
    document.head.appendChild(el);
  });
  return kakaoLoading;
}
let kakaoSdk: KakaoSdk | null = null;

const SNS: { key: "kakao" | "facebook" | "x" | "url"; label: string; bg: string; icon: React.ReactNode }[] = [
  { key: "url", label: "URL 복사", bg: "#ececec", icon: <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#8b8f96" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true"><path d="M16.5 7.5 8.6 15.4a1.9 1.9 0 0 0 2.7 2.7l8.1-8.1a3.6 3.6 0 0 0-5.1-5.1l-8.2 8.2a5.3 5.3 0 0 0 7.5 7.5l6.4-6.4" /></svg> },
  { key: "kakao", label: "카카오톡", bg: "#fee500", icon: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="#191919" d="M12 4.5C7.3 4.5 3.5 7.4 3.5 11c0 2.3 1.6 4.4 4 5.5l-.9 3.3c-.1.3.3.6.6.4l3.9-2.6c.3 0 .6.1.9.1 4.7 0 8.5-2.9 8.5-6.6S16.7 4.5 12 4.5z" /></svg> },
  { key: "facebook", label: "페이스북", bg: "#1877f2", icon: <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="#fff" d="M13.4 21v-7.6H16l.4-3h-3V8.5c0-.9.3-1.5 1.5-1.5h1.6V4.3c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.4-3.9 4v2.2H7.7v3h2.6V21z" /></svg> },
  { key: "x", label: "X", bg: "#000", icon: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#fff" d="M17.2 4h2.8l-6.1 7 7.2 9h-5.6l-4.4-5.7L6 20H3.2l6.5-7.5L2.8 4h5.7l4 5.2zm-1 14.4h1.5L7.9 5.5H6.2z" /></svg> },
];

function sendKakao(K: KakaoSdk, url: string, title: string): boolean {
  try {
    K.Share.sendDefault({
      objectType: "text",
      text: title.slice(0, 190),
      link: { webUrl: url, mobileWebUrl: url },
      buttonTitle: "공고 보기",
    });
    return true;
  } catch { return false; }
}

/** 컴퓨터에서 여는 공유하기 창: URL 복사·카카오톡·페이스북·X 한 줄. 카카오톡은 카카오 SDK 공유 창(키 없으면 링크 복사 안내) */
function ShareModal({ url, title, onClose, onDone }: { url: string; title: string; onClose: () => void; onDone: (m: string) => void }) {
  // 카카오 SDK는 창이 열릴 때 미리 불러 둔다(클릭 뒤 기다리면 브라우저가 로그인 창을 막음)
  useEffect(() => { loadKakao().then((K) => { kakaoSdk = K; }); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);
  async function pick(k: (typeof SNS)[number]["key"]) {
    const pop = (u: string) => window.open(u, "_blank", "noopener");
    if (k === "facebook") pop(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`);
    else if (k === "x") pop(`https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`);
    else if (k === "kakao" && kakaoSdk && sendKakao(kakaoSdk, url, title)) { /* 카카오 공유 창 */ }
    else {
      const ok = await copyText(url);
      onDone(!ok ? "복사하지 못했습니다" : k === "kakao" ? "링크 복사됨 · 카카오톡에 붙여넣어 주세요" : "링크 복사됨");
    }
    onClose();
  }
  return createPortal(
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/45 p-4" onClick={(e) => { e.preventDefault(); e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="share-title" className="w-full max-w-[384px] rounded-2xl bg-white px-4 pb-[26px] pt-[22px] text-left shadow-2xl">
        <div className="flex items-center justify-between pb-[22px]">
          <b id="share-title" className="text-[17px] font-bold text-[#111]">공유하기</b>
          <button type="button" aria-label="닫기" onClick={onClose} className="grid h-7 w-7 place-items-center">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#222" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19" /></svg>
          </button>
        </div>
        <div className="grid grid-cols-4">
          {SNS.map((s) => (
            <button key={s.key} type="button" onClick={() => pick(s.key)} className="group flex min-w-0 flex-col items-center gap-[9px] whitespace-nowrap text-sm font-medium text-[#222]">
              <span className="grid h-[50px] w-[50px] place-items-center rounded-full transition group-hover:scale-105" style={{ background: s.bg }}>{s.icon}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 공고 상세 링크 공유: 휴대폰은 기기 공유 창(Web Share), 컴퓨터는 공유하기 창(URL 복사·카카오톡·페이스북·X) */
export function ShareButton({ href, title, variant = "full" }: { href: string; title: string; variant?: "icon" | "full" }) {
  const [msg, setMsg] = useState("");
  const [open, setOpen] = useState("");
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(""), 2000); return () => clearTimeout(t); }, [msg]);
  async function click(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const url = `${window.location.origin}${BASE}${href}`;
    const touch = window.matchMedia?.("(pointer: coarse)").matches;
    if (touch && typeof navigator.share === "function") {
      try { await navigator.share({ title, text: title, url }); return; }
      catch (err) { if ((err as Error)?.name === "AbortError") return; }
    }
    setOpen(url);
  }
  const close = () => setOpen("");
  const modal = open ? <ShareModal url={open} title={title} onClose={close} onDone={setMsg} /> : null;
  if (variant === "icon") {
    return (
      <span className="relative inline-flex">
        <button type="button" aria-label="공유하기" title="공유하기" onClick={click}
          className={`${iconCls} border-ink-100 text-ink-400 hover:border-mint hover:text-mint-700`}>
          <ShareIcon />
        </button>
        {msg && <span role="status" className="pointer-events-none absolute right-0 top-full z-10 mt-1 whitespace-nowrap rounded-lg bg-ink px-2 py-1 text-xs font-semibold text-white">{msg}</span>}
        {modal}
      </span>
    );
  }
  return (
    <>
      <button type="button" onClick={click} className="btn-ghost btn-sm gap-1.5">
        <ShareIcon />
        <span role="status">{msg || "공유하기"}</span>
      </button>
      {modal}
    </>
  );
}

/** 공고 카드 안(링크 안)에 두는 즐겨찾기·공유 아이콘 묶음. 누를 때 카드 링크로 넘어가지 않게 막는다 */
export function CardActions({ item }: { item: FavInput }) {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-1.5" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      <FavoriteButton item={item} variant="icon" />
      <ShareButton href={item.href ?? bidHref(item.id)} title={item.title} variant="icon" />
    </span>
  );
}
