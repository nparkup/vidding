"use client";

import { ScrollRow } from "@/components/ScrollRow";

/**
 * 하나만 고르는 버튼 줄 (낙찰·유찰 구분처럼 목록을 거르는 선택). 정렬 버튼(SortButtons)과 같은 모양으로 그린다.
 * 화면마다 선택 버튼 모양이 달라지지 않게, 정렬이 아닌 선택도 이 컴포넌트를 쓴다.
 */
export function ChoiceButtons<T extends string>({
  value,
  options,
  onChange,
  label,
  className = "",
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  /** 화면 낭독용 묶음 이름 (예: 결과 구분) */
  label: string;
  className?: string;
}) {
  return (
    <div className={`flex min-w-0 max-w-full items-center text-sm ${className}`}>
      <ScrollRow className="flex min-w-0 gap-1.5" role="group" aria-label={label} active={value}>
        {options.map(([v, text]) => (
          <button
            key={v}
            type="button"
            aria-pressed={v === value}
            onClick={() => onChange(v)}
            className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] font-semibold transition ${v === value ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300 hover:text-ink"}`}
          >
            {text}
          </button>
        ))}
      </ScrollRow>
    </div>
  );
}
