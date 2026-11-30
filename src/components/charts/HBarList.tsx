import Link from "next/link";
import type { ReactNode } from "react";
import { CHART } from "./useWidth";

export interface HBar {
  label: string;
  value: number;
  /** 오른쪽에 적을 값 (단위 포함) */
  text: string;
  /** 말풍선 (마우스 올리면) */
  title?: string;
  /** 이름을 누르면 갈 화면 */
  href?: string;
  /** 이름을 누르면 바로 아래에 펼칠 내용 (href 대신) */
  onToggle?: () => void;
  open?: boolean;
  detail?: ReactNode;
}

/** 가로 막대 목록: 이름과 값은 글자로, 막대는 크기 비교용. 좁은 화면에서도 한 줄 이름 + 막대 */
export function HBarList({ rows, color = CHART.bar }: { rows: HBar[]; color?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ol className="mt-3 space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="min-w-0 text-sm" title={r.title}>
          <div className="flex min-w-0 items-baseline justify-between gap-2">
            {r.href ? <Link href={r.href} className="min-w-0 font-semibold text-mint-700 underline-offset-2 hover:underline">{r.label}</Link>
              : r.onToggle ? <button type="button" onClick={r.onToggle} aria-expanded={!!r.open} className={`min-w-0 text-left font-semibold underline-offset-2 hover:underline ${r.open ? "text-mint-700" : ""}`}>{r.label}</button>
              : <span className="min-w-0 font-semibold">{r.label}</span>}
            <span className="shrink-0 text-xs tabular-nums text-ink-500">{r.text}</span>
          </div>
          <span className="mt-1 block h-2 rounded-full bg-paper">
            <span className="block h-2 rounded-full" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: color }} />
          </span>
          {r.open && r.detail}
        </li>
      ))}
    </ol>
  );
}
