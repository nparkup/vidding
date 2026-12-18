import { useShowMore } from "@/components/ShowMore";
import { StepTitle } from "./StepNo";
import { SamePastList } from "./SamePastList";
import type { SamePast } from "@/lib/srcSame";
import { wonFull } from "@/lib/format";
import type { D2bResult } from "@/lib/d2b";
import type { D2bRateStat } from "@/lib/d2bPredict";

const pct = (n: number) => `${n.toFixed(3).replace(/\.?0+$/, "")}%`;
const ymd = (iso: string) => iso.slice(0, 10);

/**
 * 국방전자조달 예측의 '지난 개찰 결과': 같은 기관(또는 같은 구분) 공고의 개찰 1순위 투찰률 분포와 같은 기관의 지난 개찰 1~5위.
 * 투찰률은 방위사업청 입찰결과의 업체별 투찰률(기초예비가격 기준) 그대로다.
 */
export function D2bRateCard({ stat, kind, agency, from, baseAmount, past, same = [], step }: { step?: number | string;
  stat?: D2bRateStat; kind: string; agency: string; from?: string; baseAmount: number; past: D2bResult[];
  /** 같은 사업 지난 개찰 (최근 순, 첫 줄이 직전 개찰) */
  same?: SamePast[];
}) {
  const more = useShowMore(past);
  const amt = (r: number) => (baseAmount > 0 ? Math.floor((baseAmount * r) / 100) : 0);
  return (
    <section className="card min-w-0 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StepTitle n={step}>지난 개찰 결과</StepTitle>
        <span className="chip">방위사업청 입찰결과{from ? ` · ${from}부터` : ""}</span>
      </div>
      <p className="mt-1 text-sm text-ink-500">{stat?.scope === "near" ? `공고명·금액·기관이 가까운 국방전자조달 ${kind} 지난 개찰 ${stat.n}건(최근 개찰일수록 무겁게)` : stat?.scope === "agency" ? `${agency} ${kind} 공고` : `국방전자조달 ${kind} 공고 전체`}의 개찰 1순위</p>
      {stat ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-paper p-4 sm:col-span-2">
            <p className="text-xs text-ink-500">1순위 투찰금액 (가운데 값)</p>
            <p className="mt-1 text-xl font-extrabold tabular-nums [overflow-wrap:anywhere]">{amt(stat.p50) ? wonFull(amt(stat.p50)) : pct(stat.p50)}</p>
            <p className="mt-1 text-xs text-ink-500">{amt(stat.p50) ? `기초금액 기준 · 투찰률 ${pct(stat.p50)} · ` : ""}절반이 {pct(stat.p25)} ~ {pct(stat.p75)} 사이</p>
          </div>
          <div className="rounded-2xl bg-paper p-4">
            <p className="text-xs text-ink-500">평균 참가 업체</p>
            <p className="mt-1 text-xl font-extrabold tabular-nums">{stat.bidders ? `${stat.bidders}곳` : "-"}</p>
            <p className="mt-1 text-xs text-ink-500">개찰 {stat.n.toLocaleString("ko-KR")}건</p>
          </div>
        </div>
      ) : (
        <p className="mt-4 rounded-xl bg-paper p-3 text-sm text-ink-500">같은 구분의 지난 개찰 결과(순위 포함)가 5건이 안 돼 투찰률을 보여 주지 않습니다. 순위 자료는 매일 채워집니다.</p>
      )}
      <SamePastList same={same} />
      {past.length > 0 && (
        <div className="mt-5 border-t border-ink-100 pt-4">
          <p className="text-sm font-bold">같은 기관의 지난 개찰 {past.length}건</p>
          <ul className="mt-3 space-y-3">
            {more.visible.map((r) => (
              <li key={r.id} className="min-w-0 rounded-xl bg-paper p-3 text-sm">
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
                  <span>{ymd(r.openedAt)} 개찰</span>
                  <span className={`chip ${/유찰/.test(r.result ?? "") ? "border-coral/30 bg-coral-100/60 text-coral" : ""}`}>{r.result || "개찰"}</span>
                  {r.bidders ? <span>{r.bidders}개사 참가</span> : null}
                </div>
                <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{r.title}</p>
                {r.ranks.length > 0 && (
                  <ol className="mt-2 space-y-1">
                    {r.ranks.slice(0, 5).map((x, i) => (
                      <li key={`${x.rank}-${i}`} className="grid min-w-0 grid-cols-[2.5rem_1fr_auto] gap-2">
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
          {more.button}
        </div>
      )}
    </section>
  );
}
