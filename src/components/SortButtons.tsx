"use client";

import { ScrollRow } from "@/components/ScrollRow";

/**
 * 정렬 기준 버튼 줄. 선택박스 대신 항목을 모두 펼쳐 나열한다 (사용자 요청 2026-12-08).
 * 목록 화면 정렬은 모두 이 컴포넌트를 쓰고, 맨 앞 항목(최신순)을 기본값으로 둔다.
 * 모바일에서 넘치면 가로로 넘긴다.
 */
export function SortButtons<T extends string>({
  value,
  options,
  onChange,
  className = "",
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 max-w-full items-center gap-2 text-sm ${className}`}>
      <span className="shrink-0 whitespace-nowrap text-ink-500">정렬</span>
      <ScrollRow className="flex min-w-0 gap-1.5" role="group" aria-label="정렬 기준" active={value}>
        {options.map(([v, label]) => (
          <button
            key={v}
            type="button"
            aria-pressed={v === value}
            onClick={() => onChange(v)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] font-semibold transition ${v === value ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300 hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </ScrollRow>
    </div>
  );
}
