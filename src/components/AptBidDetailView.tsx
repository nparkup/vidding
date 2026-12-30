"use client";

import type { ReactNode } from "react";
import { BidDetailView } from "@/components/BidDetailView";
import { aptToBid } from "@/lib/aptBid";
import { aptDetailUrl, aptFileUrl, type AptBid, type AptRefBase, aptPeriodRange } from "@/lib/apt";
import { aptBidHref } from "@/lib/links";
import { favOfApt } from "@/lib/favorites";
import { aptPeriods, contractMonths, forecastAptPrice, type AptPriceModel } from "@/lib/aptPrice";
import { dateTime, won, wonFull } from "@/lib/format";
import { SrcPriceAnalysis } from "@/components/SrcPriceAnalysis";
import { AptNoticeText } from "@/components/AptNoticeText";
import { aptClosedLabel } from "@/lib/openBid";

/** 직전 계약과 비교해 예측하는 분야 (AptBidsExplorer·AptPricePredictor 와 같은 기준) */
const COMPARABLE = new Set<string>(["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"]);

interface Cell {
  k: string;
  v: ReactNode;
  sub?: string;
  wide?: boolean;
}

/** 금액은 원 단위 전체로 쓰고, 1억 원 이상이면 한 줄에 들어가게 두 칸을 쓴다 (나라장터 핵심 요약과 같은 모양) */
function amountCell(k: string, n: number, sub?: string): Cell {
  return { k, v: <span className="tabular-nums">{won(n)}</span>, sub, wide: n >= 100_000_000 };
}

/** 입찰방법 → 참가할 수 있는 업체 */
function whoCanBid(kind?: string): string {
  if (kind === "제한경쟁") return "공고서의 참가자격(면허·실적·지역 등)을 갖춘 업체";
  if (kind === "지명경쟁") return "관리주체가 지명한 업체만 참가할 수 있습니다";
  if (kind === "일반경쟁") return "공고서의 기본 자격을 갖춘 업체 누구나";
  return "공고서의 참가자격 확인";
}

/** 낙찰방법 → 낙찰자를 정하는 방식 (주택관리업자 및 사업자 선정지침 기준) */
function howDecided(award?: string): string {
  if (!award) return "공고서의 낙찰 방법 확인";
  if (award.startsWith("적격심사")) {
    const tail = award.includes("최고") ? " 점수가 같으면 높은 금액" : award.includes("최저") ? " 점수가 같으면 낮은 금액" : "";
    return `적격심사 평가표(관리실적·기술능력·재무상태·입찰가격 등) 점수가 가장 높은 업체.${tail ? `${tail}을 써낸 업체` : ""}`;
  }
  if (award === "최고낙찰") return "가장 높은 금액을 써낸 업체 (수입이 생기는 계약)";
  if (award === "최저낙찰") return "자격을 갖춘 업체 가운데 가장 낮은 금액을 써낸 업체";
  return "가장 낮은(수입 계약은 높은) 금액을 써낸 업체";
}

/** 구비서류 원문을 항목으로 나눈다 ("1. 사업자등록증 2. 법인등기부등본" / 쉼표 / 줄바꿈) */
function docItems(docs?: string): string[] {
  if (!docs) return [];
  const parts = docs
    .split(/\s*(?:\n|,|·|;|(?:^|\s)(?:\d{1,2}|[가-하])[.)]\s+|(?:^|\s)[①-⑳]\s*)\s*/)
    .map((x) => x.replace(/^[-*]\s*/, "").trim())
    .filter((x) => x.length > 1);
  return [...new Set(parts)].slice(0, 30);
}

const ymd = (d: string) => d.replace(/-/g, ".");

/** 아파트(K-apt) 공고 상세: 나라장터 공고 분석 화면(BidDetailView)과 같은 배치. K-apt 자료에 있는 항목만 보여 준다 */
export function AptBidDetailView({ bid: b, pricing }: { bid: AptBid; pricing?: AptPriceModel }) {
  const comparable = COMPARABLE.has(b.category);
  const forecast = pricing && b.prior && comparable ? forecastAptPrice(pricing, b.category, b.award, b.prior, 1, b.closeAt) : undefined;
  // 입찰금액 계산의 변화율 기준: 같은 업종·낙찰방법 → 같은 업종 → 전체 분야 평균 (자료가 없어도 평균으로 제시, 사용자 요청 2026-12-08)
  const rateFc = forecast ?? (pricing ? forecastAptPrice(pricing, b.category, b.award, { amount: b.prior?.amount ?? 1 }) : undefined);
  // 직전 계약기간: 공지 기간 → 공고명 → 직전 입찰에서 이번 입찰까지 간격(12·24·36개월에 딱 맞을 때)
  const priorMonths = b.prior ? aptPeriods(b.prior, b).prior : undefined;
  const priorLabel = b.prior?.via === "수의계약" ? "직전 수의계약" : "직전 낙찰";
  // 계약기간 변경 팝업의 범위: 공고 내용의 계약기간 → 업종 보통 범위 + 같은 단지 지난 계약기간
  const periodRange = aptPeriodRange(b, contractMonths);

  const cells: (Cell | undefined | false | "")[] = [
    b.prior ? amountCell(`${priorLabel} 금액`, b.prior.amount, `같은 단지 ${b.category}${priorMonths ? ` · ${priorMonths}개월 계약` : ""}`) : b.ref ? amountCell("기준 금액 (비슷한 단지)", b.ref.amount, `같은 단지 직전 계약 없음 · ${b.ref.basis} ${b.ref.n}곳`) : comparable && { k: "직전 계약금액", v: "자료 없음", sub: "최근 3개 연도 같은 단지·업종" },
    { k: "업종", v: b.category, sub: b.classLabel },
    { k: "지역", v: b.region || "-" },
    b.kind && { k: "입찰방법", v: b.kind },
    b.award && { k: "낙찰방법", v: b.award },
    (b.way || b.system) && { k: "입찰방식", v: b.way ?? "-", sub: b.system ? `${b.system} 입찰` : undefined },
    { k: "공고 상태", v: b.state, sub: b.urgent ? "긴급 공고" : undefined },
    b.guarantee && { k: "입찰보증금", v: "제출", sub: "입찰가격의 5% 이상" },
    b.prior?.start && b.prior.end && { k: "직전 계약기간", v: `${ymd(b.prior.start)} ~ ${ymd(b.prior.end)}`, wide: true },
    b.payTerms && { k: "지급조건", v: b.payTerms, wide: b.payTerms.length > 14 },
  ];
  const shown = cells.filter((c): c is Cell => !!c);

  // 확인할 점: 자료에서 바로 나오는 것만
  const points = [
    b.state === "재공고" && "재공고입니다. 앞선 공고가 유찰됐거나 취소됐을 수 있으니 바뀐 조건을 공고서에서 확인하세요.",
    b.state === "수정공고" && "수정공고입니다. 바뀐 일정·자격·서류를 공고서에서 다시 확인하세요.",
    b.urgent && "긴급 공고라 공고 기간이 짧습니다. 서류를 미리 준비하세요.",
    b.briefingAt && `현장설명이 ${dateTime(b.briefingAt)}${b.briefingPlace ? ` ${b.briefingPlace}` : ""}에서 열립니다. 참석이 입찰 조건인지 공고서에서 확인하세요.`,
    b.way === "직접입찰" && "직접입찰입니다. 정해진 장소·시간에 입찰서와 서류를 직접 제출합니다.",
    b.docsBy && b.docsBy !== b.closeAt && `서류 마감(${dateTime(b.docsBy)})이 입찰 마감과 다릅니다.`,
    b.guarantee && "입찰보증금(입찰가격의 5% 이상) 납부 또는 보증보험증권 제출이 필요합니다.",
    b.prior && `같은 단지의 ${priorLabel}은 ${wonFull(b.prior.amount)}${b.prior.closedAt ? `(${ymd(b.prior.closedAt)})` : ""}입니다.`,
  ].filter((x): x is string => !!x);

  const timeline = [
    { label: "공고 게시", at: `${b.postedAt}T00:00:00+09:00`, dateOnly: true },
    ...(b.briefingAt ? [{ label: "현장설명", at: b.briefingAt, note: b.briefingPlace }] : []),
    ...(b.docsBy && b.docsBy !== b.closeAt ? [{ label: "서류 마감", at: b.docsBy }] : []),
    { label: "입찰 마감", at: b.closeAt, strong: true },
  ].sort((x, y) => +new Date(x.at) - +new Date(y.at)) as { label: string; at: string; strong?: boolean; note?: string; dateOnly?: boolean }[];

  const docs = docItems(b.docs);
  const groups = [
    ...(docs.length ? [{ group: "공고서 구비서류", items: docs.map((name) => ({ name, required: true })) }] : []),
    {
      group: "제출 전 확인",
      items: [
        { name: "공고서·첨부 원문의 참가자격 확인", required: true },
        ...(b.briefingAt ? [{ name: "현장설명 참석", note: b.briefingPlace, required: false }] : []),
        ...(b.guarantee ? [{ name: "입찰보증금 또는 보증보험증권", note: "입찰가격의 5% 이상", required: true }] : []),
        { name: b.way === "직접입찰" ? "입찰서 직접 제출 장소·시간 확인" : `${b.system ?? "전자입찰"} 시스템 회원가입·인증서 준비`, required: true },
      ],
    },
  ];

  const predictHref = `/premium/apt?bid=${encodeURIComponent(b.no)}#predict`;

  // 나라장터 공고 상세와 같은 화면(BidDetailView)에, 공동주택(K-apt) 값으로 같은 자리를 채운다 (사용자 요청 2026-12-08).
  // K-apt 자료에 없는 값(평가 배점표·투찰 기준 금액·면허)은 같은 자리에 안내로 둔다
  return (
    <BidDetailView
      bid={aptToBid(b)}
      src={{
        listHref: "/apt-bids",
        listLabel: "공동주택 입찰 공고 목록으로",
        originLabel: "K-apt",
        originHref: aptDetailUrl(b.no),
        origin2: b.link ? { label: `${b.system ?? "입찰 시스템"} 원문보기`, href: b.link } : undefined,
        predictHref,
        // 예측 버튼 자리는 네 출처 같게: 예측할 수 없는 공고(지명경쟁·금액을 예측하지 않는 업종)는 흐린 버튼과 까닭
        predictOff: aptClosedLabel(b) ? `${aptClosedLabel(b)} 공고는 입찰점수 예측을 할 수 없습니다` : !comparable ? `${b.category} 공고는 단지마다 과업이 달라 금액을 예측하지 않습니다` : undefined,
        shareHref: aptBidHref(b.no),
        fav: favOfApt(b),
        chip: "공동주택",
        bizChip: b.category,
        methodChip: b.award,
        noLabel: `입찰번호 ${b.no}`,
        agencyLine: <>{b.apt}{b.region ? ` · ${b.region}` : ""}</>,
        agencyHref: `/analysis/agency?src=apt&id=${encodeURIComponent(b.aptCode)}`,
        industryHref: `/analysis/industry?src=apt&cat=${encodeURIComponent(b.category)}`,
        licenseNote: "K-apt 공고 자료에는 면허·업종 제한 항목이 없습니다. 참가자격(면허·실적·지역)은 공고서 원문에서 확인하세요.",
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
        method: { line: `입찰분류 ${b.classLabel || b.category} · 낙찰방법 ${b.award ?? "-"}`, who: whoCanBid(b.kind), decide: howDecided(b.award) },
        points,
        criteria: (
          <>
            {/* 평가 기준: 나라장터 상세의 평가 기준 자리. K-apt 공고 자료에는 배점표가 없어 낙찰방법으로 안내한다 */}
            <section className="card p-5">
              <h2 className="text-lg font-bold">평가 기준</h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-500">
                {b.award?.startsWith("적격심사")
                  ? "적격심사 공고입니다. K-apt 공고 자료에는 평가 배점표가 없어, 공고서에 붙은 적격심사 평가표(관리실적·기술능력·재무상태·입찰가격 등)를 원문에서 확인하세요."
                  : b.award
                    ? `${b.award} 공고라 평가 배점표 없이 입찰금액으로 낙찰자를 정합니다. 참가자격은 공고서 원문에서 확인하세요.`
                    : "K-apt 공고 자료에는 평가 배점표가 없습니다. 낙찰 방법과 평가 기준은 공고서 원문에서 확인하세요."}
              </p>
            </section>
          </>
        ),
        timeline,
        guide: (
          <SrcPriceAnalysis
            seed={b.no}
            title="낙찰금액 변화율 분석 · 투찰금액"
            chip={rateFc ? `${rateFc.basis} 낙찰 ${rateFc.stat.n.toLocaleString()}건` : undefined}
            intro={<>변화율은 다음 낙찰금액 ÷ 같은 단지 직전 계약금액입니다.<br />{rateFc ? `${rateFc.basis === "전체 분야" ? "공동주택 전체 분야 평균" : rateFc.basis}` : "같은 업종·낙찰방법"} 낙찰에서 직전 계약 뒤 낙찰금액이 얼마나 달라졌는지 보고, 그 값으로 투찰금액을 계산합니다.</>}
            explain={{ title: "변화율이란?", items: [
              "변화율 = 이번 낙찰금액 ÷ 같은 단지·같은 업종의 직전 계약(낙찰 또는 수의계약)금액.",
              "K-apt 입찰결과에는 예정가격·기초금액이 없어 나라장터처럼 사정율·투찰률을 계산할 수 없습니다. 그래서 직전 계약 대비 변화율로 봅니다.",
              "같은 업종·낙찰방법 자료가 모자라면 같은 업종, 그것도 모자라면 공동주택 전체 분야 평균을 씁니다.",
              "계약기간·범위가 직전과 비슷한 짝(0.75 ~ 1.33배)만 모았습니다. 계약기간이 달라지면 입찰점수 예측 화면에서 바꿔 계산하세요.",
            ] }}
            metric="변화율"
            samples={[]}
            quant={rateFc ? { low: rateFc.stat.low * 100, mid: rateFc.stat.median * 100, high: rateFc.stat.high * 100, n: rateFc.stat.n, lowLabel: "하위 10%", highLabel: "상위 10%" } : undefined}
            extraStat={rateFc?.check && rateFc.check.n > 0 ? { k: "예상 금액 10% 안", v: `${(rateFc.check.within10 * 100).toFixed(0)}%`, sub: `올해 낙찰 ${rateFc.check.n.toLocaleString()}건으로 확인` } : undefined}
            empty={rateFc ? undefined : "공동주택 낙찰 변화율 자료를 불러오지 못해 투찰금액을 계산하지 않습니다."}
            calc={{
              baseLabel: b.prior || !b.ref ? "직전 계약금액 (같은 단지)" : "기준 금액 (비슷한 단지 최근 낙찰)",
              base: b.prior?.amount ?? b.ref?.amount ?? 0,
              resultLabel: "예상 낙찰금액",
              period: {
                priorMonths,
                priorLabel: b.prior || !b.ref ? "직전 계약" : "기준 금액",
                nowRange: [periodRange.min, periodRange.max],
                // 기준 금액(직전 계약)의 기간을 모를 때는 업종의 보통 범위 안에서만 넣게 한다
                priorRange: [Math.min(periodRange.min, 6), Math.max(periodRange.max, 36)],
                nowMonths: periodRange.now,
                basis: periodRange.basis,
              },
            }}
            notes={[
              b.prior
                ? "K-apt 낙찰 결과로 계산한 참고값입니다."
                : b.ref
                  ? `같은 단지 직전 계약 자료가 없어 ${refText(b.ref)}을 기준 금액으로 넣었습니다. 직전 계약금액을 알면 위 칸을 고쳐 계산하세요.`
                  : "같은 단지 직전 계약 자료가 없습니다. 직전 계약금액을 알면 위 칸에 넣어 계산하세요.",
              ...(comparable ? [] : ["공사·물품·기타 용역은 단지마다 과업이 달라 변화율 차이가 큽니다. 참고로만 보세요."]),
              "계약기간·과업 범위가 직전과 다르면 금액도 그만큼 달라지므로 공고서 원문으로 확인하세요.",
            ]}
            footer={!b.prior && b.ref ? <RefBaseList r={b.ref} /> : undefined}
          />
        ),
        // 출처 전용 카드는 나라장터와 같은 순서를 지키려고 맨 끝 (공고 내용 → 같은 단지 직전 계약)
        extra: <>
          {b.content && (
            <section className="card p-5">
              <h2 className="text-lg font-bold">공고 내용</h2>
              <AptNoticeText text={b.content} className="mt-4" />
            </section>
          )}
          {b.prior ? (
          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">같은 단지 {priorLabel}</h2>
              <span className="chip">{b.prior.via === "수의계약" ? "수의계약 공지" : "입찰결과 공지"}</span>
            </div>
            <dl className="mt-4 divide-y divide-ink-100/70 text-sm">
              <Fact k={b.prior.via === "수의계약" ? "계약명" : "공고명"} v={b.prior.title} />
              <Fact k={b.prior.via === "수의계약" ? "계약금액" : "낙찰금액"} v={wonFull(b.prior.amount)} />
              <Fact k="계약업체" v={b.prior.company} />
              <Fact k="계약기간" v={b.prior.start && b.prior.end ? `${ymd(b.prior.start)} ~ ${ymd(b.prior.end)}${priorMonths ? ` (${priorMonths}개월)` : ""}` : undefined} />
              <Fact k={b.prior.via === "수의계약" ? "계약일" : "입찰 마감"} v={b.prior.closedAt ? ymd(b.prior.closedAt) : undefined} />
            </dl>
            <p className="mt-3 text-xs leading-relaxed text-ink-300">같은 단지·같은 업종의 최근 3개 연도 낙찰·수의계약 중 가장 최근 건입니다.</p>
          </section>
          ) : null}
        </>,
        files: { list: (b.files ?? []).map((f, i, all) => ({ name: b.fileNames?.[i] || `공고 첨부${all.length > 1 ? ` ${i + 1}` : ""}`, url: aptFileUrl(f), kind: "공고서" as const })), label: "K-apt" },
        docs: { groups, chip: docs.length ? "공고 구비서류 기준" : "기본 확인 항목" },
      }}
    />
  );
}

/** 기준 금액을 어떻게 정했는지 한 문장 */
function refText(r: AptRefBase): string {
  const period = r.from && r.to ? `${r.from.replace("-", ".")}~${r.to.replace("-", ".")} ` : "";
  return r.how === "세대당"
    ? `${r.basis} ${r.n}곳의 ${period}최근 낙찰 세대당 금액 가운데 값(${wonFull(r.perHousehold ?? 0)}) × 이 단지 ${r.households?.toLocaleString("ko-KR")}세대`
    : `${r.basis} ${r.n}곳의 ${period}최근 낙찰금액 가운데 값`;
}

/** 기준 금액에 쓴 비슷한 단지 (최근순 최대 5곳) */
function RefBaseList({ r }: { r: AptRefBase }) {
  if (!r.examples?.length) return null;
  return (
    <div className="mt-4 rounded-xl border border-ink-100">
      <p className="border-b border-ink-100 px-3 py-2 text-sm font-semibold">기준 금액에 쓴 단지 <span className="font-normal text-ink-400">{r.basis} · {r.n}곳 중 최근 {r.examples.length}곳</span></p>
      <ul className="divide-y divide-ink-100 text-sm">
        {r.examples.map((e, i) => (
          <li key={i} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{e.apt || "단지명 없음"}<span className="ml-2 text-xs text-ink-400">{e.households ? `${e.households.toLocaleString("ko-KR")}세대 · ` : ""}{ymd(e.date)}</span></span>
            <span className="shrink-0 font-semibold tabular-nums">{wonFull(e.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Fact({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return (
    <div className="grid min-w-0 grid-cols-[5.5rem_1fr] gap-2 py-2">
      <dt className="text-ink-500">{k}</dt>
      <dd className="min-w-0 font-medium [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}
