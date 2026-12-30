"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { TermsBody, termsDate } from "./TermsBody";
import { PrivacyBody, privacyDate } from "./PrivacyBody";

/**
 * 이용약관·환불·취소 정책·개인정보처리방침·데이터 이용 정책 링크를 누르면 화면을 떠나지 않고 사이트 안 창으로 연다 (사용자 요청 2026-12-30).
 * 링크는 그대로 <Link href="/terms"> 처럼 두면 된다: 창 단위로 클릭을 먼저 받아 가로챈다. 각 주소(/terms 등)는 직접 열면 그대로 페이지로 열린다.
 * 새 탭(Ctrl·Cmd·Shift·가운데 클릭), data-no-modal 링크, 이미 그 문서 페이지에 있을 때는 가로채지 않는다.
 */
const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

type DocKey = "/terms" | "/refund" | "/privacy" | "/data-policy";
const DOCS: Record<DocKey, { title: string; lead: () => string; body: () => ReactNode }> = {
  "/terms": { title: "이용약관", lead: () => `시행일 ${termsDate()}`, body: () => <TermsBody /> },
  "/refund": { title: "환불·취소 정책", lead: () => `이용약관 제8조·제9조 · 시행일 ${termsDate()}`, body: () => <TermsBody only={[8, 9]} /> },
  "/privacy": { title: "개인정보처리방침", lead: () => `시행일 ${privacyDate()}`, body: () => <PrivacyBody /> },
  "/data-policy": { title: "데이터 이용 정책", lead: () => `이용약관 제11조·제14조 · 시행일 ${termsDate()}`, body: () => <TermsBody only={[11, 14]} /> },
};

const strip = (p: string) => {
  let x = base && p.startsWith(base) ? p.slice(base.length) || "/" : p;
  if (x.length > 1 && x.endsWith("/")) x = x.slice(0, -1);
  return x;
};

export function LegalModal() {
  const pathname = usePathname();
  const [doc, setDoc] = useState<{ key: DocKey; hash: string } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setDoc(null), []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.hasAttribute("data-no-modal") || a.hasAttribute("download")) return;
      let url: URL;
      try { url = new URL(a.href, window.location.href); } catch { return; }
      if (url.origin !== window.location.origin) return;
      const key = strip(url.pathname) as DocKey;
      if (!(key in DOCS)) return;
      if (strip(window.location.pathname) === key) return; // 이미 그 문서 페이지: 보통 링크처럼
      e.preventDefault();
      e.stopPropagation();
      setDoc({ key, hash: url.hash.slice(1) });
    };
    window.addEventListener("click", onClick, true);
    return () => window.removeEventListener("click", onClick, true);
  }, []);

  // 다른 화면으로 이동하면 닫는다
  useEffect(() => { setDoc(null); }, [pathname]);

  useEffect(() => {
    if (!doc) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const el = panel.current;
    if (el) {
      const target = doc.hash ? el.querySelector<HTMLElement>(`[id="${CSS.escape(doc.hash)}"]`) : null;
      if (target) el.scrollTop = target.offsetTop - 8; else el.scrollTop = 0;
      el.focus();
    }
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [doc, close]);

  if (!doc) return null;
  const d = DOCS[doc.key];
  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink-950/60 p-0 sm:items-center sm:p-6" onClick={close} role="presentation">
      <div role="dialog" aria-modal="true" aria-label={d.title} className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[85vh] sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-4 sm:px-7">
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">{d.title}</h2>
            <p className="mt-0.5 text-xs text-ink-400">{d.lead()}</p>
          </div>
          <button type="button" onClick={close} className="shrink-0 rounded-lg border border-ink-100 px-3 py-1.5 text-sm font-semibold text-ink-600 hover:bg-paper">닫기</button>
        </div>
        <div ref={panel} tabIndex={-1} className="relative overflow-y-auto px-5 pb-6 outline-none sm:px-7">
          {d.body()}
        </div>
      </div>
    </div>
  );
}
