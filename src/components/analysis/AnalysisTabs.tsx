"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ScrollRow } from "@/components/ScrollRow";
import { srcOf } from "@/lib/srcAnalysis";

const TABS = [
  { href: "/awards", key: "awards", label: "최근 낙찰 결과", src: true },
  { href: "/awards/find", key: "find", label: "낙찰 공고 찾기", src: true },
  { href: "/analysis/agency", key: "agency", label: "발주처 분석", src: true },
  { href: "/analysis/industry", key: "industry", label: "업종별 분석", src: true },
  { href: "/analysis/rival", key: "rival", label: "경쟁사 투찰 성향", src: true },
  { href: "/prespecs", key: "prespec", label: "사전규격 미리보기", src: true },
  { href: "/contracts", key: "contract", label: "계약현황", src: true },
];

function Tabs({ active, src }: { active: string; src: string }) {
  return (
    <ScrollRow as="nav" className="container-x mt-6 flex gap-1" aria-label="입찰 분석">
      {TABS.map((t) => (
        <Link key={t.key} href={t.src && src !== "g2b" ? `${t.href}?src=${src}` : t.href} aria-current={t.key === active ? "page" : undefined} className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold ${t.key === active ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
          {t.label}
        </Link>
      ))}
    </ScrollRow>
  );
}

function WithSrc({ active }: { active: string }) {
  return <Tabs active={active} src={srcOf(useSearchParams().get("src"))} />;
}

/** 입찰 분석 메뉴의 하위 탭. 고른 자료 출처(?src=)는 다른 탭으로 옮겨도 유지한다 (사전규격은 나라장터에만 자료가 있어 다른 출처는 안내만 보인다) */
export function AnalysisTabs({ active }: { active: string }) {
  return (
    <Suspense fallback={<Tabs active={active} src="g2b" />}>
      <WithSrc active={active} />
    </Suspense>
  );
}
