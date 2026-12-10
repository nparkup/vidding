/**
 * 맞춤 공고 메일 미리보기: 발송 메일의 남색 요약 카드(lib/mailSample, mailHtml summaryOnly)를 그대로 보여 준다.
 * 받은편지함 틀·스크롤 창 없이 카드만 (사용자 요청 2026-12-10). 메일 HTML 은 인라인 스타일 표라 사이트 스타일과 섞이지 않는다.
 */
export function MailFrame({ html }: { html: string }) {
  return <div className="overflow-hidden rounded-[20px] shadow-lift" dangerouslySetInnerHTML={{ __html: html }} />;
}
