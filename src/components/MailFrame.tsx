/** 맞춤 공고 메일 미리보기: 발송 메일과 같은 HTML(lib/mailSample)을 iframe 으로 보여 준다 (메일 스타일이 사이트 스타일과 섞이지 않게) */
export function MailFrame({ html, height = 640, title = "맞춤 공고 메일 미리보기" }: { html: string; height?: number; title?: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-ink-100 bg-paper shadow-lift">
      <div className="flex items-center justify-between gap-2 border-b border-ink-100 bg-white px-4 py-2.5 text-xs text-ink-400">
        <span className="truncate">받은편지함 · 영업일 아침</span>
        <span className="shrink-0 rounded-full bg-mint-50 px-2 py-0.5 font-bold text-mint-600">새 메일</span>
      </div>
      <iframe title={title} srcDoc={html} className="block w-full bg-paper" style={{ height }} loading="lazy" />
    </div>
  );
}
