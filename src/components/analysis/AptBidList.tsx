/**
 * 공동주택 낙찰 한 건의 응찰 업체별 응찰금액 (K-apt 공개 화면 '입찰 결과 상세'에서 모은 것).
 * 응찰금액 낮은 순으로 놓고 낙찰 업체를 강조한다. 최고가 낙찰(광고·재활용 등)은 높은 금액부터.
 * 쓰는 곳: 입찰 분석 낙찰 상세(SrcAwardViews), 최근 낙찰 결과(RecentAwardsExplorer), 공동주택 입찰 예측(AptAwardViews).
 */
import type { AptBidLine } from "@/lib/apt";
import { won } from "@/lib/format";

const diffText = (amt: number, ref: number) => {
  const d = ((amt - ref) / ref) * 100;
  return Math.abs(d) < 0.05 ? "낙찰금액과 같음" : `낙찰금액보다 ${d > 0 ? "+" : ""}${d.toFixed(1)}%`;
};

export function sortAptBids(bids: AptBidLine[], method?: string): AptBidLine[] {
  // 최고가 낙찰: 방법 이름에 '최고'가 있거나, 낙찰 금액이 다른 응찰금액보다 모두 높을 때
  const w = bids.find((b) => b[3] === 1 && !b[4] && b[1] > 0)?.[1];
  const others = bids.filter((b) => b[1] > 0 && b[3] !== 1).map((b) => b[1]);
  const high = /최고/.test(method ?? "") || (!!w && others.length > 0 && others.every((a) => a < w));
  return [...bids].sort((a, b) => {
    if (!a[1] !== !b[1]) return a[1] ? -1 : 1;
    return high ? b[1] - a[1] : a[1] - b[1];
  });
}

export function AptBidList({ bids, method, size = "md" }: { bids: AptBidLine[]; method?: string; size?: "sm" | "md" }) {
  const list = sortAptBids(bids, method);
  const win = list.find((b) => b[3] === 1 && !b[4] && b[1] > 0)?.[1];
  const scored = list.some((b) => b[2] > 0);
  const sm = size === "sm";
  return (
    <ol className={`divide-y divide-ink-100 ${sm ? "text-xs" : "text-sm"}`}>
      {list.map((b, i) => {
        const [name, amt, score, isWin, bad] = b;
        return (
          <li key={`${name}-${i}`} className={`flex min-w-0 flex-wrap items-baseline gap-x-3 ${sm ? "py-1" : "py-2"}`}>
            <span className={`shrink-0 tabular-nums ${sm ? "w-5" : "w-6"} ${isWin ? "font-semibold text-mint-700" : "text-ink-400"}`}>{i + 1}</span>
            <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${isWin ? "font-semibold" : ""}`}>
              {name}
              {isWin ? <span className="ml-1.5 whitespace-nowrap rounded bg-mint-100 px-1.5 py-0.5 text-[11px] font-semibold text-mint-700">낙찰</span> : null}
              {bad ? <span className="ml-1.5 whitespace-nowrap rounded bg-coral-100/60 px-1.5 py-0.5 text-[11px] text-coral">낙찰무효</span> : null}
            </span>
            <span className={`text-right sm:ml-auto sm:w-auto ${sm ? "w-full pl-7" : "w-full pl-9"} sm:pl-0`}>
              {amt > 0
                ? <b className={`tabular-nums ${isWin ? "text-mint-700" : "text-ink"}`}>{won(amt)}</b>
                : <span className="text-ink-400">응찰금액 가려짐</span>}
              {amt > 0 && win && !isWin ? <span className="ml-1.5 whitespace-nowrap text-[11px] text-ink-400">{diffText(amt, win)}</span> : null}
              {scored && score > 0 ? <span className="ml-1.5 whitespace-nowrap text-[11px] text-ink-500">평가 {score.toLocaleString(undefined, { maximumFractionDigits: 3 })}점</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 표 아래 한 줄 출처 안내 */
export const APT_BID_NOTE = "응찰금액은 공동주택관리정보시스템(K-apt) 입찰 결과 공개 화면에 올라온 값입니다. 화면에서 가려진 금액은 비워 두었습니다.";
