import type { ReactNode } from "react";

/** 필터 알약 버튼 (출처·구분·업무 고르기). 입찰 달력·정정·취소 공고 공통 */
export function FilterPill({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-semibold transition ${on ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300 hover:text-ink"}`}
    >
      {children}
    </button>
  );
}
