"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { SOURCES, SRC_LABEL, srcOf, type Src } from "@/lib/srcAnalysis";
import { SrcAnalysisView, type SaMode } from "./SrcAnalysisView";

/** 입찰 분석 화면의 출처 선택 (나라장터 · 공동주택 · 국방전자조달 · 누리장터). 주소 ?src= 로 고른다 */
export function SourcePicker({ active }: { active: Src }) {
  const path = usePathname();
  return (
    <div className="container-x mt-4">
      <div className="inline-flex max-w-full flex-wrap gap-1 rounded-2xl border border-ink-100 bg-white p-1" role="group" aria-label="자료 출처">
        {SOURCES.map((s) => (
          <Link
            key={s}
            href={s === "g2b" ? path : `${path}?src=${s}`}
            aria-current={s === active ? "page" : undefined}
            className={`rounded-xl px-3 py-1.5 text-sm font-semibold sm:px-4 ${s === active ? "bg-mint-50 text-mint-700 ring-1 ring-mint" : "text-ink-500 hover:text-ink"}`}
          >
            {SRC_LABEL[s]}
          </Link>
        ))}
      </div>
    </div>
  );
}

function Switch({ mode, children }: { mode: SaMode; children: ReactNode }) {
  const src = srcOf(useSearchParams().get("src"));
  return (
    <>
      <SourcePicker active={src} />
      {src === "g2b" ? children : <SrcAnalysisView key={src} src={src} mode={mode} />}
    </>
  );
}

/** 출처 선택 + 나라장터면 기존 화면(children), 다른 출처면 그 출처 자료로 만든 같은 화면 */
export function SourceSwitch({ mode, children }: { mode: SaMode; children: ReactNode }) {
  return (
    <Suspense fallback={<div className="container-x py-10 text-sm text-ink-400">불러오는 중…</div>}>
      <Switch mode={mode}>{children}</Switch>
    </Suspense>
  );
}
