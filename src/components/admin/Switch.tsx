"use client";

/**
 * 켜고 끄는 스위치. 오른쪽으로 밀리고 색이 차면 켜짐, 왼쪽·회색이면 꺼짐.
 * 옆에 '켜짐'/'꺼짐' 글자를 같이 보여 색만으로 판단하지 않게 한다.
 */
export function Switch({ on, onChange, label, busy = false }: { on: boolean; onChange: (v: boolean) => void; label: string; busy?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      aria-busy={busy}
      onClick={() => onChange(!on)}
      className="group inline-flex shrink-0 items-center gap-2 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-mint-500 focus-visible:ring-offset-2 disabled:opacity-60"
    >
      <span className={`w-12 text-right text-sm font-bold ${on ? "text-mint-700" : "text-ink-400"}`}>{busy ? "저장 중" : on ? "켜짐" : "꺼짐"}</span>
      <span className={`relative inline-block h-7 w-12 rounded-full transition-colors ${on ? "bg-mint-600" : "bg-ink-200"}`}>
        <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : "translate-x-0"}`} />
      </span>
    </button>
  );
}
