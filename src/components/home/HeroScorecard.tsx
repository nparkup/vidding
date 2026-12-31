import Link from "next/link";
import { loadScorecard, per100 } from "@/lib/scorecardFile";

/**
 * 메인 첫 화면의 예측 성적표 숫자 (사용자 요청 2026-12-30: 성적표 숫자를 첫 화면에).
 * /accuracy 와 같은 public/scorecard.json 을 빌드 때 읽는다. 자료가 없으면 아무것도 싣지 않는다.
 */
export function HeroScorecard() {
  const sc = loadScorecard();
  const all = sc?.kinds.find((k) => k.key === "전체");
  if (!sc || !all) return null;
  const pick = (key: string) => sc.kinds.find((k) => k.key === key);
  const stats = [
    { big: per100(all.amount.in[1], all.amount.n), label: "전체 공고", note: "낙찰금액 3% 안" },
    ...[["공사 적격심사", "공사 적격"], ["용역 적격심사", "용역 적격"]].flatMap(([key, label]) => {
      const k = pick(key);
      return k && k.amount.n >= 30 ? [{ big: per100(k.amount.in[1], k.amount.n), label, note: "낙찰금액 3% 안" }] : [];
    }),
  ];
  return (
    <div className="mx-auto mt-6 max-w-5xl rounded-2xl border border-ink-100 bg-white p-4 text-left shadow-card sm:p-5">
      <div className="grid gap-3 lg:grid-cols-[1.25fr_repeat(3,1fr)] lg:items-stretch">
        <div className="flex flex-col justify-center px-1">
          <p className="text-sm font-bold text-mint-700">입찰점수 적중률</p>
          <p className="mt-1 text-[15px] font-bold leading-snug text-ink">지난 8주 실제 개찰 공고<br className="hidden lg:block" /> {all.n.toLocaleString("ko-KR")}건으로 검증했습니다</p>
          <Link href="/accuracy" className="mt-2 text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">적중률 자세히 보기 →</Link>
        </div>
        <div className={`grid gap-2 sm:gap-3 ${stats.length === 3 ? "grid-cols-3" : "grid-cols-2"} lg:contents`}>
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl bg-mint-50 px-1 py-3 text-center sm:px-4">
              <p className="text-xs font-semibold text-ink-500">{s.label}</p>
              <p className="mt-0.5 whitespace-nowrap"><span className="text-[28px] font-extrabold tabular-nums tracking-tight text-mint-700 sm:text-4xl">{s.big}</span><span className="ml-0.5 text-[10px] font-semibold text-ink-500 sm:text-sm">/100건</span></p>
              <p className="mt-0.5 whitespace-nowrap text-[11px] leading-snug tracking-tight text-ink-500 sm:text-xs sm:tracking-normal">{s.note}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
