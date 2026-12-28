/** 관리자 회원 상세의 한 영역: 제목 줄(오른쪽에 요약·버튼) + 본문. 영역마다 테두리로 나눠 보기 쉽게 한다 */
export function Panel({ title, side, children, className = "" }: { title: React.ReactNode; side?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-ink-100 bg-white ${className}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 bg-ink-50/60 px-4 py-3 sm:px-5">
        <h3 className="text-[15px] font-bold">{title}</h3>
        {side && <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">{side}</div>}
      </header>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}
