"use client";

import { useEffect, useRef, useState } from "react";
import { leaveGuard } from "@/lib/predLeave";
import { PRED_KEEP_MONTHS } from "@/lib/predSave";

const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

/**
 * 입찰점수 예측 결과가 있는 화면에서 다른 화면 링크를 누르면 "예측 결과를 저장합니다" 창을 띄운다.
 * 확인을 누르면 저장을 마친 뒤 누른 링크로 이동한다 (src/lib/predLeave.ts).
 * 같은 화면 안 바로가기(#…)와 새 탭 열기는 그대로 둔다.
 */
export function PredLeaveGuard() {
  const [ask, setAsk] = useState<{ a: HTMLAnchorElement; href: string } | null>(null);
  const [state, setState] = useState<"ask" | "saving" | "failed">("ask");
  const pass = useRef(false);
  const ok = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (pass.current || !leaveGuard()) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      let to: URL;
      try { to = new URL(a.href, location.href); } catch { return; }
      if (to.origin !== location.origin) return;
      // 같은 화면 안 바로가기(#sheet 등)는 이동이 아니다
      if (clean(to.pathname) === clean(location.pathname) && to.search === location.search && to.hash) return;
      e.preventDefault();
      e.stopPropagation();
      setState("ask");
      setAsk({ a, href: to.href });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  useEffect(() => { if (ask) ok.current?.focus(); }, [ask]);

  if (!ask) return null;

  const go = () => {
    const { a, href } = ask;
    setAsk(null);
    pass.current = true;
    // 링크를 다시 눌러 원래 동작(화면 이동·로고 초기화 등)을 그대로 따른다. 링크가 화면에서 사라졌으면 주소로 이동
    if (a.isConnected) a.click();
    else window.location.assign(href);
    setTimeout(() => { pass.current = false; }, 0);
  };
  const save = async () => {
    const g = leaveGuard();
    setState("saving");
    const done = g ? await g.flush() : true;
    if (done) go();
    else setState("failed");
  };

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-ink-900/40 px-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="leave-q" aria-describedby="leave-d" className="card w-full max-w-md p-6 shadow-lift">
        <p id="leave-q" className="text-lg font-bold leading-snug">{state === "failed" ? "예측 결과를 저장하지 못했습니다" : "예측 결과를 저장합니다"}</p>
        {state === "failed" ? (
          <p id="leave-d" className="mt-2 text-sm leading-relaxed text-ink-500">서버에 연결하지 못했습니다. 다시 시도하거나, 저장하지 않고 이동할 수 있습니다. 저장하지 않으면 이번 예측 결과는 다시 볼 수 없습니다.</p>
        ) : (
          <p id="leave-d" className="mt-2 text-sm leading-relaxed text-ink-500">다른 화면으로 이동하기 전에 지금 보고 있는 예측 결과를 저장합니다. 같은 공고를 다시 열면 저장한 결과를 그대로 볼 수 있으며, 공고 마감일로부터 {PRED_KEEP_MONTHS}개월 동안 보관합니다.</p>
        )}
        <div className="mt-5 grid grid-cols-2 gap-2">
          {state === "failed" ? (
            <>
              <button type="button" onClick={go} className="btn-ghost">저장하지 않고 이동</button>
              <button ref={ok} type="button" onClick={save} className="btn-mint">다시 시도</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setAsk(null)} disabled={state === "saving"} className="btn-ghost">취소</button>
              <button ref={ok} type="button" onClick={save} disabled={state === "saving"} className="btn-mint">{state === "saving" ? "저장 중" : "확인"}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
