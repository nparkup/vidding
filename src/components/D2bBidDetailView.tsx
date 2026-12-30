"use client";

import { useShowMore } from "@/components/ShowMore";
import type { ReactNode } from "react";
import { BidDetailView } from "@/components/BidDetailView";
import { D2B_HALF_LIFE, d2bNear, d2bQual, d2bToBid } from "@/lib/d2bPredict";
import { D2B_HOME, d2bAgencyKey, d2bPredId, type D2bBid, type D2bBidsFile, type D2bContract, type D2bResult } from "@/lib/d2b";
import { d2bBidHref } from "@/lib/links";
import { won } from "@/lib/format";
import { SrcPriceAnalysis, type RateSample } from "@/components/SrcPriceAnalysis";
import { favOfD2b } from "@/lib/favorites";
import { shortId } from "@/lib/srcAnalysis";
import { classify } from "@/lib/classify";

import type { BizType } from "@/lib/types";

interface Cell { k: string; v: ReactNode; sub?: string; wide?: boolean }

const amountCell = (k: string, n: number, sub?: string): Cell => ({ k, v: <span className="tabular-nums">{won(n)}</span>, sub, wide: n >= 100_000_000 });
const ymd = (iso: string) => iso.slice(0, 10).replace(/-/g, ".");
const pct = (n: number) => `${n.toFixed(3).replace(/\.?0+$/, "")}%`;


export function D2bBidDetailView({ bid: b, data }: { bid: D2bBid; data: D2bBidsFile }) {
  const key = d2bAgencyKey(b.agency);
  const past = data.results.filter((r) => d2bAgencyKey(r.agency) === key && r.no !== b.no).sort((x, y) => y.openedAt.localeCompare(x.openedAt));
  // 투찰금액 기준값: 같은 기관 지난 개찰을 무겁게 본다 (사용자 지적 2026-12-08, SFC0006-2). 가까운 개찰 거리에 같은 기관 가산이 들어 있고,
  // 가까운 개찰이 없을 때만 같은 기관·같은 구분 → 같은 기관 전체 → 국방전자조달 같은 구분 → 국방전자조달 전체 순으로 5건 이상인 첫 묶음
  const rated = data.results.filter((r) => r.no !== b.no && r.ranks[0]?.rate && r.ranks[0].rate > 50 && r.ranks[0].rate < 120);
  const mine = rated.filter((r) => d2bAgencyKey(r.agency) === key);
  // 같은 구분 지난 개찰 가운데 공고명·금액·기관이 가까운 20건을 먼저 보고, 최근 개찰일수록 무겁게 본다(90일마다 절반). lib/textSim.ts nearestOpenings
  // 2026-12-09 되짚어 보기(최근 60일 개찰 762건): 1순위 낙찰율 오차 가운데값 1.52 → 0.26%p, 0.5%p 안 36 → 63%, 10~90% 범위 적중 63 → 71%
  const sameKind = rated.filter((r) => r.kind === b.kind);
  const near = d2bNear(data.results, b);
  const tiers = [
    { rows: near, label: `공고명·금액·기관이 가까운 국방전자조달 ${b.kind} 지난 개찰`, chip: `가까운 개찰 ${b.kind}`, min: 2 },
    { rows: mine.filter((r) => r.kind === b.kind), label: `같은 기관(${b.agency}) ${b.kind}`, chip: `${b.agency} ${b.kind}` },
    { rows: mine, label: `같은 기관(${b.agency})`, chip: b.agency },
    { rows: sameKind, label: `국방전자조달 같은 구분(${b.kind})`, chip: `국방전자조달 ${b.kind}` },
    { rows: rated, label: "국방전자조달 전체 평균", chip: "국방전자조달 전체" },
  ];
  // 5건 이상인 묶음이 없으면 자료가 있는 가장 가까운 묶음을 그대로 쓴다 (사용자 요청: 자료가 적어도 투찰금액은 제시)
  const tier = tiers.find((t) => t.rows.length >= ("min" in t && t.min ? t.min : 5)) ?? tiers.find((t) => t.rows.length > 0);
  const pool = tier?.rows ?? [];
  const samples: RateSample[] = pool.slice().sort((x, y) => y.openedAt.localeCompare(x.openedAt)).map((r) => [r.openedAt.slice(0, 10), r.ranks[0].rate!] as RateSample);
  const deals = data.contracts.filter((c) => d2bAgencyKey(c.agency) === key).sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""));
  const amount = b.base ?? b.budget;

  const cells: (Cell | undefined | false | "" | 0)[] = [
    b.base ? amountCell("기초예비가격", b.base, "예정가격 작성의 기준") : b.budget ? amountCell("예산금액", b.budget) : { k: "금액", v: "공개 안 함", sub: "원문 공고 확인" },
    b.base && b.budget && b.budget !== b.base && amountCell("예산금액", b.budget),
    b.estPrice && amountCell("추정가격", b.estPrice),
    b.lowerLimit && { k: "낙찰하한율", v: <span className="tabular-nums">{pct(b.lowerLimit)}</span> },
    b.assess && { k: "사정률 범위", v: <span className="tabular-nums">{b.assess[0]}% ~ +{b.assess[1]}%</span>, sub: "예비가격 범위" },
    b.licenses && b.licenses.length > 0 && { k: "면허 제한", v: b.licenses.join(", "), wide: true },
    b.regions && b.regions.length > 0 && { k: "참가 지역", v: b.regions.join(", "), wide: true },
    { k: "구분", v: b.kind, sub: b.side === "시설" ? "시설 경쟁입찰" : b.kind === "공개수의" ? "공개수의 협상" : "국내 경쟁입찰" },
    b.category && b.category !== b.kind && { k: "업종 분류", v: b.category },
    b.contract && { k: "계약방법", v: b.contract },
    b.award && { k: "낙찰자 결정", v: b.award },
    b.bidForm && { k: "입찰형태", v: b.bidForm },
    b.exec && { k: "집행유형", v: b.exec },
    b.demandYear && { k: "요구년도", v: b.demandYear },
    b.dcsNo && { k: "판단번호", v: b.dcsNo },
    b.workNo && { k: "공사번호", v: b.workNo },
  ];
  const shown = cells.filter((c): c is Cell => !!c);

  const points = [
    b.state && /정정/.test(b.state) && "정정공고입니다. 바뀐 일정·자격·규격을 원문 공고에서 다시 확인하세요.",
    b.state && /연기/.test(b.state) && "연기공고입니다. 바뀐 마감·개찰 일시를 확인하세요.",
    b.state && /긴급/.test(b.state) && "긴급공고입니다. 공고 기간이 짧으니 서류를 서둘러 준비하세요.",
    b.regCloseAt && "국방전자조달은 입찰서 제출 전에 입찰참가등록을 따로 마감합니다. 등록 마감을 놓치면 투찰할 수 없습니다.",
    b.kind === "공개수의" && "공개수의협상은 견적서를 내고 협상으로 계약상대자를 정합니다. 협상 일정과 견적 조건을 원문에서 확인하세요.",
    "국방전자조달 입찰은 국방전자조달 업체 등록과 공동인증서가 필요합니다. 나라장터 등록과 별개입니다.",
    `국방전자조달 원문은 국방전자조달에서 공고번호 ${b.no}${b.dcsNo ? ` 또는 판단번호 ${b.dcsNo}` : ""}로 찾을 수 있습니다.`,
  ].filter((x): x is string => !!x);

  const bid = d2bToBid(b);
  const bizType: BizType = b.kind === "시설공사" ? "공사" : b.kind === "물품" ? "물품" : "용역";
  const assess = !!(b.base && b.lowerLimit);
  const open = b.kind !== "공개수의" && new Date(b.closeAt).getTime() > Date.now();

  // 나라장터 공고 상세와 같은 화면(BidDetailView)에, 국방전자조달에만 있는 값·지난 개찰·계약을 붙인다 (사용자 요청 2026-12-08)
  const extra = (
    <>
      {b.items && b.items.length > 0 && (
        <section className="card p-5">
          <h2 className="text-lg font-bold">품목</h2>
          <ul className="mt-4 divide-y divide-ink-100/70 text-sm">
            {b.items.map((i, n) => (
              <li key={`${i.name}-${n}`} className="flex items-baseline justify-between gap-3 py-2.5">
                <span className="min-w-0 [overflow-wrap:anywhere]">{i.name}</span>
                {i.qty && <span className="shrink-0 tabular-nums text-ink-500">{i.qty}{i.unit ? ` ${i.unit}` : ""}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-300">국방전자조달 품목명세서의 앞부분입니다. 전체 규격은 원문에서 확인하세요.</p>
        </section>
      )}

      <PastResults rows={past} agency={b.agency} from={data.from} />
      <PastContracts rows={deals} agency={b.agency} from={data.from} />
    </>
  );

  return (
    <BidDetailView
      bid={bid}
      src={{
        listHref: "/d2b-bids",
        listLabel: "국방전자조달 입찰 공고 목록으로",
        originLabel: "국방전자조달",
        originHref: D2B_HOME,
        predictHref: open ? `/premium/d2b?bid=${encodeURIComponent(d2bPredId(b))}#predict` : null,
        // 예측 버튼 자리는 네 출처 같게: 예측하지 않는 공고는 흐린 버튼과 까닭
        predictOff: b.kind === "공개수의" ? "공개수의협상은 견적과 협상으로 정해 평가점수가 없어 입찰점수 예측을 하지 않습니다" : !open ? "입찰점수 예측은 마감 전 공고만 할 수 있습니다" : undefined,
        shareHref: d2bBidHref(d2bPredId(b)),
        qual: d2bQual(b),
        chip: "국방전자조달",
        fav: favOfD2b(b),
        agencyHref: `/analysis/agency?src=d2b&id=${encodeURIComponent(shortId(b.agency))}`,
        industryHref: `/analysis/industry?src=d2b&cat=${encodeURIComponent(classify(b.title, "", bizType))}`,
        licenseNote: "국방전자조달 공고 자료에 면허 제한이 적혀 있지 않습니다. 참가자격은 국방전자조달 원문 공고에서 확인하세요.",
        summary: (
            <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 [&>*]:min-w-0">
              {shown.map((c) => (
                <div key={c.k} className={`min-w-0 rounded-xl bg-paper p-3${c.wide ? " col-span-2" : ""}`}>
                  <dt className="text-xs text-ink-500">{c.k}</dt>
                  <dd className="mt-1 break-words font-bold">{c.v}</dd>
                  {c.sub && <dd className="mt-0.5 text-xs text-ink-500">{c.sub}</dd>}
                </div>
              ))}
            </dl>
        ),
        // 공개수의협상은 계산용 낙찰방법이 최저가라 나라장터 기본 문장이 맞지 않아 따로 적는다
        method: b.kind === "공개수의" ? { line: "계약방법 공개수의 · 낙찰방법 공개수의협상", who: "견적 제출 자격(원문 공고)을 갖춘 업체", decide: "견적서를 낸 업체 가운데 협상으로 계약상대자를 정합니다" } : undefined,
        points,
        guide: (
          <SrcPriceAnalysis
            seed={b.id}
            title={assess ? "사정율 · 낙찰율 분석 · 투찰금액" : "낙찰율 분석 · 투찰금액"}
            chip={tier ? `${tier.chip} ${samples.length}건` : undefined}
            intro={<>낙찰율은 지난 개찰 1순위 투찰금액의 비율입니다.<br />{tier?.label ?? "같은 기관"} 공고의 지난 개찰 1순위 낙찰율이 어디에 많이 모였는지 보고{assess ? ", 이 공고의 예비가격 범위·낙찰하한율로 투찰금액을 계산합니다." : ", 그 값으로 투찰금액을 계산합니다."}</>}
            explain={{ title: "낙찰율·사정율이란?", items: [
              "낙찰율 = 1순위 투찰금액 ÷ 예정가격(국방전자조달 개찰 결과에 공개된 값).",
              "사정율 = 예정가격 ÷ 기초예비가격. 국방전자조달도 기초예비가격의 공고 범위 안에서 복수예비가격을 추첨해 예정가격을 정하므로 개찰 전까지 알 수 없습니다.",
              "국방전자조달 개찰 결과에는 지난 공고의 기초예비가격이 없어 과거 사정율 분포는 보여 드리지 않습니다. 사정율은 예비가격 범위 가운데(100%)에서 시작합니다.",
              "투찰금액 하한선 = 예정가격 × 낙찰하한율. 하한율에 못 미치면 탈락합니다.",
              "낙찰율 표본은 같은 구분의 지난 개찰 가운데 공고명·금액·발주기관이 가까운 20건이고, 최근 개찰일수록 무겁게 봅니다(90일 지날 때마다 절반).",
            ] }}
            metric="1순위 낙찰율"
            samples={samples}
            halfLifeDays={D2B_HALF_LIFE}
            empty={!tier && !assess ? "국방전자조달에 1순위 낙찰율이 공개된 지난 개찰 결과가 없어 낙찰율 분석과 투찰금액 계산을 하지 않습니다." : !assess && !(amount && amount > 0) ? "공고 금액이 공개되지 않아 투찰금액을 계산하지 않습니다. 원문 공고의 기초예비가격을 확인하세요." : undefined}
            calc={assess
              ? { baseLabel: "기초예비가격", base: b.base!, resultLabel: "투찰금액", lower: b.lowerLimit, assessRange: b.assess }
              : { baseLabel: `${b.base ? "기초예비가격" : "예산금액"} (공고 금액)`, base: amount ?? 0, resultLabel: "투찰금액" }}
            notes={[
              `${data.from ? `${ymd(data.from)}부터 쌓은` : "최근"} 국방전자조달 개찰 결과로 계산한 참고값입니다.`,
              b.kind === "공개수의" ? "공개수의협상은 견적과 협상으로 계약상대자를 정하므로 금액은 참고로만 보세요." : "최종 금액은 국방전자조달 원문 공고의 기초예비가격·하한율을 확인하세요.",
            ]}
          />
        ),
        extra,
      }}
    />
  );
}

function PastResults({ rows, agency, from }: { rows: D2bResult[]; agency: string; from?: string }) {
  const more = useShowMore(rows);
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">같은 기관 지난 개찰 결과</h2>
        <span className="chip">국방전자조달 입찰결과</span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 rounded-xl bg-paper p-3 text-sm text-ink-500">{from ? `${ymd(from)}부터` : "최근"} {agency}의 국방전자조달 개찰 결과가 없습니다.</p>
      ) : (
        <>
        <ul className="mt-4 space-y-3">
          {more.visible.map((r) => (
            <li key={r.id} className="min-w-0 rounded-xl bg-paper p-3 text-sm sm:p-4">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
                <span>{ymd(r.openedAt)} 개찰</span>
                {r.result && <span className={`chip ${/유찰/.test(r.result) ? "border-coral/30 bg-coral-100/60 text-coral" : ""}`}>{r.result}</span>}
                {r.bidders ? <span>{r.bidders}개사 참가</span> : null}
              </div>
              <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{r.title}</p>
              {r.ranks.length > 0 && (
                <ol className="mt-2 space-y-1">
                  {r.ranks.slice(0, 3).map((x, i) => (
                    <li key={`${x.rank}-${i}`} className="grid min-w-0 grid-cols-[2.5rem_1fr_auto] gap-2">
                      <span className="text-ink-500">{x.rank ? `${x.rank}위` : "-"}</span>
                      <span className="min-w-0 truncate">{x.name}</span>
                      <span className="text-right tabular-nums">{x.amount ? won(x.amount) : "-"}{x.rate ? <span className="ml-1 text-xs text-ink-500">({pct(x.rate)})</span> : null}</span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
        {more.button}
        </>
      )}
    </section>
  );
}

function PastContracts({ rows, agency, from }: { rows: D2bContract[]; agency: string; from?: string }) {
  if (!rows.length) return null;
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">같은 기관 최근 계약</h2>
        <span className="chip">국방전자조달 계약정보</span>
      </div>
      <ul className="mt-4 divide-y divide-ink-100/70 text-sm">
        {rows.slice(0, 8).map((c) => (
          <li key={c.no} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[1fr_auto] sm:gap-4">
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{c.name}</p>
              <p className="mt-0.5 text-xs text-ink-500 [overflow-wrap:anywhere]">{[c.date && ymd(c.date), c.method, c.corp].filter(Boolean).join(" · ")}</p>
            </div>
            <p className="font-bold tabular-nums sm:text-right">{c.amount ? won(c.amount) : "-"}{c.rate ? <span className="ml-1 text-xs font-normal text-ink-500">({pct(c.rate)})</span> : null}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-300">{agency}가 국방전자조달로 맺은 계약입니다{from ? ` (${ymd(from)}부터)` : ""}.</p>
    </section>
  );
}
