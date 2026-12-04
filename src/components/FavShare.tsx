"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "@/lib/account";
import { addFavorite, inMyBox, MYBOX_EVENT, removeFromMyBox, type FavInput } from "@/lib/mybox";
import { aptBidHref, bidHref, nuriBidHref } from "@/lib/links";
import type { Bid } from "@/lib/types";
import type { AptBid } from "@/lib/apt";
import type { NuriBid } from "@/lib/nuri";

/* 공고 즐겨찾기·공유하기 버튼. 공고 카드(icon)와 상세(full) 두 모양. 즐겨찾기는 로그인 회원 계정에 저장되고, 마감 후 3개월이 지나면 지워진다 (src/lib/mybox.ts) */

export function favOfBid(b: Pick<Bid, "id" | "bidNtceNo" | "title" | "demandAgency" | "agency" | "closeAt" | "openAt">): FavInput {
  return { src: "nara", no: b.bidNtceNo, id: b.id, href: bidHref(b.id), title: b.title, agency: b.demandAgency || b.agency, closeAt: b.closeAt, openAt: b.openAt };
}

export function favOfApt(b: Pick<AptBid, "no" | "title" | "apt" | "closeAt">): FavInput {
  return { src: "apt", no: `apt:${b.no}`, id: b.no, href: aptBidHref(b.no), title: b.title, agency: b.apt, closeAt: b.closeAt };
}

export function favOfNuri(b: Pick<NuriBid, "no" | "ord" | "title" | "agency" | "closeAt" | "openAt">): FavInput {
  return { src: "nuri", no: `nuri:${b.no}`, id: `${b.no}-${b.ord}`, href: nuriBidHref(b.no), title: b.title, agency: b.agency, closeAt: b.closeAt, openAt: b.openAt };
}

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

/** 공고 상세 링크 공유: 휴대폰은 기기 공유 창(Web Share), 컴퓨터는 링크 복사 */
export function ShareButton({ href, title, variant = "full" }: { href: string; title: string; variant?: "icon" | "full" }) {
  const [msg, setMsg] = useState("");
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
    setMsg((await copyText(url)) ? "링크 복사됨" : "복사하지 못했습니다");
  }
  if (variant === "icon") {
    return (
      <span className="relative inline-flex">
        <button type="button" aria-label="공유하기" title="공유하기" onClick={click}
          className={`${iconCls} border-ink-100 text-ink-400 hover:border-mint hover:text-mint-700`}>
          <ShareIcon />
        </button>
        {msg && <span role="status" className="pointer-events-none absolute right-0 top-full z-10 mt-1 whitespace-nowrap rounded-lg bg-ink px-2 py-1 text-xs font-semibold text-white">{msg}</span>}
      </span>
    );
  }
  return (
    <button type="button" onClick={click} className="btn-ghost btn-sm gap-1.5">
      <ShareIcon />
      <span role="status">{msg || "공유하기"}</span>
    </button>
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
