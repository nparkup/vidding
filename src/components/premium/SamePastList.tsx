import { wonFull } from "@/lib/format";
import type { SamePast } from "@/lib/srcSame";

const pct = (n: number) => `${n.toFixed(3).replace(/\.?0+$/, "")}%`;

/**
 * 국방전자조달·누리장터 예측 '지난 개찰 결과' 안의 같은 사업 지난 개찰(lib/srcSame.ts). 맨 위가 이 공고의 직전 개찰이다.
 * 같은 기관의 다른 개찰과 섞지 않고 따로 보여 준다.
 */
export function SamePastList({ same, limit = 3 }: { same: SamePast[]; limit?: number }) {
  if (!same.length) return null;
  return (
    <div className="mt-5 border-t border-ink-100 pt-4">
      <p className="text-sm font-bold">이 공고의 같은 사업 지난 개찰 {same.length}건</p>
      <p className="mt-0.5 text-xs text-ink-500">같은 기관 지난 개찰 가운데 공고명이 같은 사업인 것 (장소·부대·공종·업무가 다른 공고는 뺌)</p>
      <ul className="mt-3 space-y-3">
        {same.slice(0, limit).map((r, i) => (
          <li key={`${r.id}-${i}`} className={`min-w-0 rounded-xl p-3 text-sm ${i === 0 ? "bg-mint-50 ring-1 ring-mint/40" : "bg-paper"}`}>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
              {i === 0 && <span className="chip border-mint/40 bg-white font-semibold text-ink">직전 개찰</span>}
              <span>{r.openedAt} 개찰</span>
              {r.bidders ? <span>{r.bidders}개사 참가</span> : null}
            </div>
            <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{r.title}</p>
            {r.ranks.length > 0 && (
              <ol className="mt-2 space-y-1">
                {r.ranks.slice(0, 5).map((x) => (
                  <li key={x.rank} className="grid min-w-0 grid-cols-[2.5rem_1fr_auto] gap-2">
                    <span className="text-ink-500">{x.rank}위</span>
                    <span className="min-w-0 truncate">{x.name}</span>
                    <span className="text-right tabular-nums">{x.amount ? wonFull(x.amount) : "-"}{x.rate ? <span className="ml-1 text-xs text-ink-500">({pct(x.rate)})</span> : null}</span>
                  </li>
                ))}
              </ol>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
