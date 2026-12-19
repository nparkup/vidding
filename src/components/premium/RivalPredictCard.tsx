"use client";

import { useEffect, useMemo, useState } from "react";
import { AmountRate } from "@/components/AmountRate";
import type { CorpSearchResult } from "@/lib/awards/corps";
import type { AwardLookup } from "@/lib/awards/read";
import { validBizno, type CorpLookup } from "@/lib/corpLookup";
import type { EvalSheet } from "@/lib/evalscore";
import { normCorpName } from "@/lib/awards/corps";
import { estimateRivalBid, pickCorpHit, type RivalCandidate, type RivalData, type RivalBidEstimate } from "@/lib/rivalPredict";
import type { Bid } from "@/lib/types";
import { LoadingBar } from "./LoadingBar";
import { StepTitle } from "./StepNo";

/** 처음에 계산하는 업체 수 (업체마다 기업 정보·낙찰 이력을 조회한다) */
const FIRST = 5;
const STEP = 5;

/** 업체 조회 결과는 화면을 떠날 때까지 기억한다 (공고를 바꿔도 같은 업체는 다시 조회하지 않는다) */
const memo = new Map<string, Promise<RivalData>>();

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url);
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
}

/** 업체명(또는 사업자번호) → 사업자번호 → 나라장터 낙찰 이력 + 기업 정보 */
function loadRival(api: string, c: RivalCandidate): Promise<RivalData> {
  const key = `${c.bizno ?? ""}|${c.name}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const p = (async (): Promise<RivalData> => {
    let bizno = c.bizno && validBizno(c.bizno) ? c.bizno : undefined;
    if (!bizno) {
      const s = await getJson<CorpSearchResult>(`${api}?${new URLSearchParams({ corps: c.name.slice(0, 40) })}`);
      bizno = s ? pickCorpHit(c.name, s.hits)?.bizno : undefined;
    }
    if (!bizno) return {};
    const [aw, corp] = await Promise.all([
      getJson<AwardLookup>(`${api}?${new URLSearchParams({ awards: bizno })}`),
      getJson<CorpLookup>(`${api}?bizno=${bizno}`),
    ]);
    return { bizno, wins: aw?.ready ? aw.wins : undefined, corp: corp && Array.isArray(corp.finance) ? corp : null };
  })();
  memo.set(key, p);
  // 실패한 조회는 기억하지 않는다
  p.then((d) => { if (!d.bizno) memo.delete(key); }).catch(() => memo.delete(key));
  return p;
}

export interface RivalMine { name: string; /** 우리 회사 사업자번호: 참가 예상 기업 목록에 우리 회사가 있으면 그 줄은 빼고 이 줄 하나만 보인다 */ bizno?: string; total: number; max: number; passed?: boolean; rate: number }

/**
 * 참가 예상 기업별 예상 평가점수·투찰금액.
 * 참가 예상 기업 목록(출처마다 만드는 방법이 다르다)을 받아 업체마다 공개 자료를 조회하고, 우리 회사와 같은 평가표로 계산한다.
 */
export function RivalPredictCard({ api, candidates, sheet, bid, perfFrom, floor, priceBase, priceLabel, fallback, mine, listBasis, step, onBusy }: {
  api: string;
  candidates: RivalCandidate[];
  sheet: EvalSheet;
  bid: Bid;
  /** 유사 실적 인정 기간 시작일 */
  perfFrom: string;
  floor?: number;
  /** 투찰금액 = priceBase × 투찰률 */
  priceBase: number;
  priceLabel: string;
  fallback?: { value: number; basis: string };
  mine?: RivalMine;
  /** 참가 예상 기업을 어떻게 골랐는지 한 줄 */
  listBasis: string;
  step?: number | string;
  /** 아직 조회 중인 업체 수를 알린다 (0이면 다 받음). 예측 화면이 이 영역이 끝난 뒤 다음 영역을 연다 */
  onBusy?: (n: number) => void;
}) {
  const [limit, setLimit] = useState(FIRST);
  const listKey = candidates.map((c) => c.name).join("|");
  useEffect(() => { setLimit(FIRST); }, [bid.id, listKey]);
  // 우리 회사는 맨 위 '우리 회사' 줄(내가 정한 투찰금액 기준) 하나만 보인다
  const mineKey = mine ? normCorpName(mine.name) : "";
  const mineNo = mine?.bizno?.replace(/\D/g, "") ?? "";
  const others = useMemo(() => candidates.filter((c) => !(mineKey && normCorpName(c.name) === mineKey) && !(mineNo && c.bizno?.replace(/\D/g, "") === mineNo)), [candidates, mineKey, mineNo]);
  const shown = useMemo(() => others.slice(0, limit), [others, limit]);
  const [data, setData] = useState<Record<string, RivalData>>({});
  useEffect(() => {
    let alive = true;
    for (const c of shown) loadRival(api, c).then((d) => alive && setData((m) => (m[c.name] === d ? m : { ...m, [c.name]: d }))).catch(() => alive && setData((m) => ({ ...m, [c.name]: {} })));
    return () => { alive = false; };
  }, [api, shown]);
  const loading = shown.filter((c) => !data[c.name]).length;
  useEffect(() => { onBusy?.(loading); }, [onBusy, loading]);

  const rows = useMemo<RivalBidEstimate[]>(() => {
    const ctx = { sheet, bid, perfFrom, floor, priceBase, fallback };
    const first = shown.filter((c) => data[c.name]).map((c) => estimateRivalBid(c, data[c.name], ctx));
    // 협상: 가격점수는 가장 낮은 투찰률이 기준이라, 우리 회사와 예상 업체 모두의 투찰률 가운데 가장 낮은 값으로 다시 계산한다
    const rates = [...first.map((r) => r.rate ?? 0), mine?.rate ?? 0].filter((r) => r > 0);
    const lowest = rates.length ? Math.min(...rates) : undefined;
    // 표기가 달라도 사업자번호가 같으면 같은 업체다: 먼저 나온 줄만 남긴다
    const seen = new Set<string>();
    return shown.filter((c) => data[c.name]).map((c) => estimateRivalBid(c, data[c.name], { ...ctx, lowest })).filter((r) => (r.bizno ? (r.bizno === mineNo || seen.has(r.bizno) ? false : (seen.add(r.bizno), true)) : true));
  }, [shown, data, sheet, bid, perfFrom, floor, priceBase, fallback, mine?.rate, mineNo]);

  if (!candidates.length) return null;
  const isNego = sheet.method === "협상에 의한 계약" || sheet.method === "종합심사";
  const amountOf = (rate: number) => (priceBase > 0 ? Math.floor((priceBase * rate) / 100) : 0);
  const passText = (p?: boolean) => (p === undefined ? "" : p ? "통과 예상" : "미달 예상");

  return (
    <section id="rivals" className="card min-w-0 scroll-mt-24 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StepTitle n={step}>참가 예상 기업의 예상 점수·투찰금액</StepTitle>
        <span className="chip">추정값</span>
      </div>
      <p className="mt-1 text-sm text-ink-500">참가 예상 기업이 이 공고에 입찰한다고 보고, 공개된 기업 정보와 지난 낙찰·개찰 기록을 우리 회사와 같은 평가표에 넣어 계산했습니다.</p>

      <ul className="mt-4 divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-100">
        <li className="hidden grid-cols-[minmax(0,1fr)_9rem_minmax(0,14rem)] gap-x-4 bg-ink-50 px-4 py-2 text-xs font-semibold text-ink-500 sm:grid">
          <span>기업</span><span className="text-right">예상 평가점수</span><span className="text-right">예상 투찰금액</span>
        </li>
        {mine && (
          <li className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 bg-mint-50/60 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,14rem)] sm:items-center">
            <div className="min-w-0">
              <p className="font-bold [overflow-wrap:anywhere]">{mine.name} <span className="ml-1 whitespace-nowrap rounded bg-white px-1.5 py-0.5 text-[11px] font-semibold text-mint-700">우리 회사</span></p>
              <p className="text-xs text-ink-500">예상 평가점수·투찰금액에서 정한 값</p>
            </div>
            <Score label="예상 평가점수" total={mine.total} max={mine.max} note={passText(mine.passed)} />
            <div className="min-w-0 sm:text-right">
              <p className="text-xs text-ink-500 sm:hidden">투찰금액</p>
              <AmountRate amount={amountOf(mine.rate)} rate={mine.rate} label="투찰률" stack />
            </div>
          </li>
        )}
        {rows.map((r) => (
          <li key={r.name} className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_minmax(0,14rem)] sm:items-start">
            <div className="min-w-0">
              <p className="font-bold [overflow-wrap:anywhere]">{r.name}{r.kind && <span className="ml-1.5 whitespace-nowrap rounded bg-ink-50 px-1.5 py-0.5 text-[11px] font-medium text-ink-500">{r.kind}</span>}</p>
              {r.why && <p className="text-xs text-ink-500">{r.why}</p>}
            </div>
            {r.score
              ? <Score label="예상 평가점수" total={r.score.total} max={r.score.max} note={[passText(r.score.passed), isNego && r.score.tech !== undefined ? `기술 ${r.score.tech}점` : "", r.score.pending > 0 ? `확인 필요 ${r.score.pending}점 제외` : ""].filter(Boolean).join(" · ")} />
              : <div className="min-w-0 sm:text-right"><p className="text-xs text-ink-500 sm:hidden">예상 평가점수</p><p className="text-sm font-semibold text-ink-500">계산 불가</p><p className="text-xs text-ink-300">기업 정보를 찾지 못함</p></div>}
            <div className="min-w-0 sm:text-right">
              <p className="text-xs text-ink-500 sm:hidden">예상 투찰금액</p>
              {r.rate ? <AmountRate amount={r.amount} rate={r.rate} label="투찰률" stack /> : <p className="text-sm font-semibold text-ink-500">자료 부족</p>}
            </div>
            <div className="min-w-0 space-y-0.5 text-xs text-ink-500 sm:col-span-3">
              {r.rateBasis && <p>투찰금액 근거: {r.rateBasis}{r.rateFrom === "group" ? " (업체별 값 아님)" : ""}</p>}
              {r.facts.length > 0 && <p>확인한 값: {r.facts.join(" · ")}{r.wins !== undefined ? ` · 나라장터 낙찰 ${r.wins.toLocaleString("ko-KR")}건` : ""}</p>}
              {r.score && r.assumed.length > 0 && <p className="text-ink-300">공개 자료가 없어 표준 값으로 둔 항목: {r.assumed.join(" · ")}</p>}
            </div>
          </li>
        ))}
      </ul>
      {loading > 0 && <LoadingBar label={`참가 예상 기업 ${loading}곳의 기업 정보·낙찰 이력을 조회하는 중`} />}
      {others.length > limit && loading === 0 && (
        <button type="button" onClick={() => setLimit((l) => l + STEP)} className="btn-ghost btn-sm mt-3 w-full">나머지 {others.length - limit}곳 중 {Math.min(STEP, others.length - limit)}곳 더 계산</button>
      )}

      <div className="mt-4 space-y-1 text-xs leading-relaxed text-ink-500">
        <p>참가 예상 기업: {listBasis}</p>
        <p>예상 평가점수: 국세청·나라장터·금융위원회 기업 정보와 나라장터 낙찰 이력으로 확인한 값만 그 업체 값으로 넣고, 제안 수준은 비슷한 공고의 낙찰 기록으로 판단했습니다. 확인할 수 없는 항목은 모든 업체에 같은 표준 값을 넣었습니다. 실제 제안서 평가·제출 서류에 따라 달라집니다.</p>
        <p>예상 투찰금액: {priceLabel}{priceBase > 0 ? "에 그 업체의 지난 개찰 기록으로 판단한 투찰률을 곱한 값입니다. 기록이 없는 업체는 같은 종류 공고의 값으로 대신하고 그렇게 적었습니다." : "이 없어 투찰률만 보여 줍니다."} 실제 참가 여부와 투찰금액은 업체가 정하므로 참고용으로만 보세요.</p>
      </div>
    </section>
  );
}

function Score({ label, total, max, note }: { label: string; total: number; max: number; note?: string }) {
  return (
    <div className="min-w-0 sm:text-right">
      <p className="text-xs text-ink-500 sm:hidden">{label}</p>
      <p className="font-bold tabular-nums">{total}<span className="text-xs font-semibold text-ink-500"> / {max}점</span></p>
      {note && <p className="text-xs text-ink-500">{note}</p>}
    </div>
  );
}
