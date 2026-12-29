import { dateTime } from "@/lib/format";

/**
 * 화면 머리의 갱신 시각 알약 (공고 찾기 메뉴 공통).
 * 네 출처 공고 목록은 제목 오른쪽, 정정·취소·발주계획·입찰 달력은 머리말(PageHero) 설명 아래에 둔다.
 */
export function SyncPill({ ok, label, at, className = "" }: { ok: boolean; label?: string; at?: string; className?: string }) {
  return (
    <p className={`inline-flex items-center gap-2 self-start rounded-full border border-ink-100 bg-white px-3 py-1.5 text-xs text-ink-500 ${className}`}>
      <span className={`h-2 w-2 rounded-full ${ok ? "bg-mint" : "bg-amber"}`} />
      {label ? `${label} · ` : ""}갱신 {at ? dateTime(at) : "-"}
    </p>
  );
}
