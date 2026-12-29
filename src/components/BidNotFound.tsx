import Link from "next/link";

/**
 * 공고 상세에서 공고를 찾지 못했을 때 화면 (나라장터·공동주택·누리장터·국방전자조달·정정·취소 공통).
 * 목록 버튼과 원문 사이트 버튼을 같은 자리·같은 모양으로 둔다.
 */
export function BidNotFound({ title = "공고를 찾을 수 없습니다.", text, listHref, listLabel, origin }: {
  title?: string;
  text: string;
  listHref: string;
  listLabel: string;
  /** 원문 사이트에서 공고 보기 (없으면 버튼 없음) */
  origin?: { href: string; label: string };
}) {
  return (
    <div className="container-x py-20 text-center">
      <p className="text-3xl font-extrabold tracking-tight">{title}</p>
      <p className="mt-3 text-ink-500">{text}</p>
      <div className="mt-8 flex flex-wrap justify-center gap-2">
        <Link href={listHref} className="btn-primary">{listLabel}</Link>
        {origin && <a href={origin.href} target="_blank" rel="noreferrer" className="btn-ghost">{origin.label}</a>}
      </div>
    </div>
  );
}
