/** 입찰 점수 예측 소단계 번호 (3-1 등): 단계 카드 제목 앞에 붙인다 */
export function StepNo({ n }: { n: number | string }) {
  return <span className={`grid h-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-white tabular-nums ${typeof n === "string" ? "px-2" : "w-7"}`}>{n}</span>;
}

/** 소단계 제목: 번호가 있으면 번호 + 제목, 없으면 제목만 */
export function StepTitle({ n, children, className = "text-lg font-bold" }: { n?: number | string; children: React.ReactNode; className?: string }) {
  return <h3 className={`flex items-center gap-3 ${className}`}>{n !== undefined && <StepNo n={n} />}{children}</h3>;
}

/** 단계 머리말 오른쪽 초기화 버튼 (공고 상세 투찰 계산기와 같은 모양, 밝은 카드용) */
export function ResetButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="shrink-0 rounded-lg border border-ink-100 px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-100/60 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent">
      초기화
    </button>
  );
}
