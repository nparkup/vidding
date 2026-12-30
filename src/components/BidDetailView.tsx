"use client";

import Link from "next/link";
import { BackToList } from "./BackToList";
import { AgencyLogo } from "./AgencyLogo";
import { type ReactNode, useEffect, useState } from "react";
import { CloseDdayBadge } from "@/components/Badges";
import { DocList } from "@/components/DocList";
import { bidPriceGuide, documentChecklist, keyPoints } from "@/lib/analysis";
import { loadBidExtra } from "@/lib/attachments";
import { BidSummary, kstIso } from "@/components/BidSummary";
import { LicenseLaws } from "@/components/LicenseLaws";
import type { BidQual } from "@/lib/eligibility";
import { dateTime, won, wonFull, wonMasked } from "@/lib/format";
import { useAccount } from "@/lib/account";
import type { Bid, BidAttachment } from "@/lib/types";
type DocGroup = ReturnType<typeof documentChecklist>[number];
import type { FavInput as FavItem } from "@/lib/mybox";
import { methodProfile } from "@/lib/bidMethod";
import { BidChangeBanner, BidCriteriaCard } from "@/components/BidNoticeExtras";
import type { NoticeCriteria } from "@/lib/noticeCriteria";
import { BidPriceAnalysis } from "@/components/BidPriceAnalysis";
import { loadAwardAnalysis } from "@/components/premium/AwardAnalysis";
import type { AwardAnalysis } from "@/lib/awards/analysis";
import { usesAssess } from "@/lib/awards/assess";
import { agencyId, isVagueAgency } from "@/lib/awards/agency";
import { FavoriteButton, ShareButton } from "@/components/FavShare";
import { favOfBid } from "@/lib/favorites";
import { bidHref } from "@/lib/links";
import { DetailCtaButtons } from "@/components/PlanCtaButton";

/** 마감·취소되어 공고 목록에 없어 나라장터에서 바로 받아 온 공고 (중계 서버 ?bidinfo=) */
export interface EndedBid {
  files: BidAttachment[];
  qual?: BidQual;
  /** 가장 최근 차수가 취소공고 */
  cancelled: boolean;
}

/**
 * 다른 출처(국방전자조달 등) 공고를 나라장터 공고 상세와 같은 화면으로 보여 줄 때의 설정.
 * 주면 나라장터 첨부·낙찰 분석을 받지 않고, 발주처·업종별 분석·즐겨찾기 버튼을 숨긴다.
 */
export interface DetailSource {
  listHref: string;
  listLabel: string;
  /** 원문 사이트 이름·주소 (예: 국방전자조달) */
  originLabel: string;
  originHref: string;
  /** 입찰점수 예측 주소 (null 이면 버튼 없음) */
  predictHref: string | null;
  /** 이 공고를 예측할 수 없는 까닭. 주면 예측 버튼 자리에 흐린 버튼을 두고 까닭을 풍선 도움말로 보인다 (나라장터 마감 공고와 같은 모양) */
  predictOff?: string;
  shareHref: string;
  /** 공고 상세에서 읽은 참가자격·평가 기준 값 */
  qual?: BidQual;
  /** 칩에 붙일 출처 이름 */
  chip?: string;
  /** 제출 서류 아래에 붙일 출처 전용 참고 카드 (지난 개찰 결과·최근 계약 등). 나라장터와 같은 순서를 지키려고 맨 끝에 둔다 */
  extra?: ReactNode;
  /** 발주처 분석·업종별 분석 버튼 주소 (입찰 분석 출처 선택 화면) */
  agencyHref?: string;
  industryHref?: string;
  /** 참가 업종을 자료에서 못 읽었을 때 같은 자리에 둘 짧은 안내 */
  licenseNote?: string;
  /** 아래는 나라장터 값으로 채울 수 없는 출처(누리장터·공동주택)가 같은 자리를 자기 값으로 채울 때 쓴다. 없으면 나라장터 기본 */
  /** 칩: 업무·업종, 낙찰방법, 공고번호 표기 */
  bizChip?: string;
  methodChip?: string;
  noLabel?: string;
  /** 기관명 줄 (기본: 발주기관 · 수요기관), 원문보기 버튼 옆 두 번째 원문 버튼 */
  agencyLine?: ReactNode;
  origin2?: { label: string; href: string };
  /** 예측 버튼 이름 (기본 입찰점수 예측) */
  predictLabel?: string;
  /** 위쪽 버튼 줄 오른쪽 분석 묶음에 더할 버튼 (예: 지난 1순위 투찰률) */
  actions?: ReactNode;
  /** 즐겨찾기 항목 (없으면 버튼 없음) */
  fav?: FavItem;
  /** 핵심 요약 칸 (BidSummary 대신) */
  summary?: ReactNode;
  /** 핵심 요약 아래 입찰·낙찰 방식 상자 */
  method?: { line: string; who?: string; decide?: string };
  /** 확인할 점 */
  points?: string[];
  /** 평가 기준 자리 (하한율·실적 기준 카드 대신) */
  criteria?: ReactNode;
  /** 일정 */
  timeline?: { label: string; at: string; strong?: boolean; note?: string; dateOnly?: boolean }[];
  /** 투찰 금액 가이드 자리 (가이드 대신) */
  guide?: ReactNode;
  /** 첨부파일 (출처 이름과 함께) */
  files?: { list: BidAttachment[]; label: string };
  /** 제출 서류 */
  docs?: { groups: DocGroup[]; chip: string; note?: string };
}

/** 공고 분석 화면 (서버 배포의 /bids/[id] 와 정적 배포의 /bids/view 공용) */
export function BidDetailView({ bid, ended, src }: { bid: Bid; ended?: EndedBid; src?: DetailSource }) {
  const profile = methodProfile(bid);
  const [files, setFiles] = useState<BidAttachment[]>([]);
  const [qual, setQual] = useState<BidQual>();
  const [notice, setNotice] = useState<NoticeCriteria>();
  // 낙찰 결과 분석 파일 (사정율 표본). undefined = 불러오는 중, null = 없음
  const [award, setAward] = useState<AwardAnalysis | null>();
  // 다수공급자계약은 적격성평가 뒤 가격협상이라 하한율·사정율로 투찰금액을 정하지 않는다
  const priceBid = !src && usesAssess(bid.contractMethod) && profile.open && !/다수공급자/.test(bid.awardRaw ?? "");
  useEffect(() => {
    let alive = true;
    setAward(undefined);
    if (priceBid) loadAwardAnalysis(bid.id).then((a) => { if (alive) setAward(a); }).catch(() => { if (alive) setAward(null); });
    return () => { alive = false; };
  }, [bid.id, priceBid]);
  useEffect(() => {
    let alive = true;
    setFiles([]);
    setQual(undefined);
    setNotice(undefined);
    if (ended) { setFiles(ended.files); setQual(ended.qual); return; }
    if (src) { setQual(src.qual); return; }
    loadBidExtra(bid).then((x) => { if (alive) { setFiles(x.files); setQual(x.qual); setNotice(x.notice); } }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid, ended]);
  const closed = !!ended && (ended.cancelled || new Date(bid.closeAt).getTime() < Date.now());
  const info = qual?.info;
  // 로그인 전에는 투찰 금액을 가리고(첫·끝 자리만). 공고 담당자 이름·연락처는 상세에 싣지 않는다(2026-12-07 사용자 요청)
  const acc = useAccount();
  const loggedIn = acc.status === "in";
  const money = (n: number) => (loggedIn ? wonFull(n) : wonMasked(n));

  // 기초금액이 공개됐으면 투찰 가이드도 그 금액으로 계산한다 (공고 목록 금액은 배정예산·추정가격)
  const guide = bidPriceGuide(info?.base ? { ...bid, baseAmount: info.base } : bid);
  // 협상계약(낙찰하한율 없음)이나 금액을 공개하지 않은 공고는 하한율 기준 가이드를 보여 주지 않는다
  const showGuide = !priceBid && !/협상/.test(bid.contractMethod) && (info?.base ?? bid.baseAmount) > 0 && guide.center > 0;
  const points = src?.points ?? keyPoints(bid);
  const shownFiles = src?.files?.list ?? files;
  const docs = src?.docs?.groups ?? documentChecklist(bid);

  // 일정: 공고 목록의 게시·마감·개찰에 입찰공고정보서비스의 제출 시작·자격 등록·공동수급협정·입찰보증 마감을 더해 시간순으로
  const briefing = bid.briefingAt ?? kstIso(info?.briefingAt);
  const timeline = src?.timeline ?? [
    { label: "공고 게시", at: bid.postedAt },
    ...(briefing ? [{ label: "현장설명", at: briefing, note: info?.briefingPlace }] : []),
    ...(kstIso(info?.bidBegin) ? [{ label: "입찰서 제출 시작", at: kstIso(info?.bidBegin)! }] : []),
    ...(kstIso(info?.registerBy ?? qual?.registerBy) ? [{ label: "참가자격 등록 마감", at: kstIso(info?.registerBy ?? qual?.registerBy)! }] : []),
    ...(kstIso(info?.jointBy) ? [{ label: "공동수급협정 마감", at: kstIso(info?.jointBy)! }] : []),
    ...(kstIso(info?.guaranteeBy) ? [{ label: "입찰보증서 마감", at: kstIso(info?.guaranteeBy)! }] : []),
    { label: "입찰 마감", at: bid.closeAt, strong: true },
    { label: "개찰", at: bid.openAt, note: info?.openPlace && !/나라장터/.test(info.openPlace) ? info.openPlace : undefined },
  ].sort((a, b) => +new Date(a.at) - +new Date(b.at)) as { label: string; at: string; strong?: boolean; note?: string; dateOnly?: boolean }[];

  return (
    <div className="container-x py-6 sm:py-8">
      <BackToList href={src?.listHref ?? "/bids"} label={src?.listLabel ?? "나라장터 입찰 공고 목록으로"} />

      <header className="mt-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <CloseDdayBadge iso={bid.closeAt} />
            {src?.chip && <span className="chip">{src.chip}</span>}
            <span className="chip">{src?.bizChip ?? `${bid.bizType ?? "용역"} · ${bid.category}`}</span>
            {(src?.methodChip ?? bid.methodLabel ?? bid.contractMethod) && <span className="chip">{src?.methodChip ?? bid.methodLabel ?? bid.contractMethod}</span>}
            {!profile.open && <span className="chip border-coral/30 bg-coral-100/60 text-coral">참가 불가</span>}
            <span className="chip">{src?.noLabel ?? `공고번호 ${bid.bidNtceNo}-${bid.bidNtceOrd}`}</span>
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{bid.title}</h1>
          <p className="mt-2 text-ink-500 [overflow-wrap:anywhere]">
            <AgencyLogo name={bid.demandAgency} size={24} maxW={140} className="mr-2 -mt-1" />
            {src?.agencyLine ?? <>{bid.agency}{bid.demandAgency !== bid.agency && ` · 수요기관 ${bid.demandAgency}`}</>}
          </p>
        </div>
        {/* 버튼 줄: 원문보기·즐겨찾기·공유 (왼쪽), 발주처·업종별 분석·입찰점수 예측·준비 도움 (오른쪽 끝) */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <a href={src?.originHref ?? bid.detailUrl} target="_blank" rel="noreferrer" title={`${src?.originLabel ?? "나라장터"} 원문 공고 열기`} className="btn-ghost btn-sm">원문보기</a>
            {src?.origin2 && <a href={src.origin2.href} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">{src.origin2.label}</a>}
            {(!src || src.fav) && <FavoriteButton item={src?.fav ?? favOfBid(bid)} />}
            <ShareButton href={src?.shareHref ?? bidHref(bid.id)} title={bid.title} />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto sm:justify-end">
            {src ? src.agencyHref && <Link href={src.agencyHref} className="btn-ghost btn-sm">발주처 분석</Link> : !isVagueAgency(bid.demandAgency) && <Link href={`/analysis/agency?id=${agencyId(bid.demandAgency)}`} className="btn-ghost btn-sm">발주처 분석</Link>}
            {src ? src.industryHref && <Link href={src.industryHref} className="btn-ghost btn-sm">업종별 분석</Link> : <Link href={`/analysis/industry?cat=${encodeURIComponent(bid.category)}`} className="btn-ghost btn-sm">업종별 분석</Link>}
            {src?.actions}
            {src?.predictOff || closed ? (
              <span className="btn-ghost btn-sm cursor-default text-ink-300" title={src?.predictOff ?? "입찰점수 예측은 마감 전 공고만 할 수 있습니다"}>입찰점수 예측</span>
            ) : src && !src.predictHref ? null : (
              <DetailCtaButtons predictHref={src?.predictHref ?? `/premium?bid=${encodeURIComponent(bid.id)}#predict`} predictLabel={src?.predictLabel} />
            )}
          </div>
        </div>
      </header>

      {closed && (
        <p className="mt-4 rounded-xl bg-coral-100/60 px-4 py-3 text-sm text-ink">
          {ended?.cancelled ? "취소된 공고입니다." : "입찰이 마감된 공고입니다."} 나라장터에서 공고 내용을 바로 불러와 보여 드립니다. 입찰점수 예측은 마감 전 공고만 할 수 있습니다.
        </p>
      )}

      <BidChangeBanner bid={bid} />

      <div className="mt-5 min-w-0 space-y-4">
          {/* 요약 */}
          <section className="card p-5">
            <h2 className="text-lg font-bold">핵심 요약</h2>
            {src?.summary ?? <BidSummary bid={bid} qual={qual} />}
            {/* 입찰·낙찰 방식: 누가 참가하고 낙찰자를 어떻게 정하는지 */}
            <div className={`mt-4 rounded-xl p-4 text-sm ${profile.open ? "bg-paper" : "bg-coral-100/60"}`}>
              <p className="text-xs text-ink-500">{src?.method?.line ?? `계약방법 ${bid.contractType ?? "-"} · 낙찰방법 ${bid.awardRaw ?? bid.contractMethod}`}</p>
              {!profile.open && <p className="mt-1 font-bold text-coral">{profile.closedReason}</p>}
              <p className="mt-1"><span className="text-ink-500">참가 업체 </span>{src?.method?.who ?? profile.who}</p>
              <p className="mt-0.5"><span className="text-ink-500">낙찰자 결정 </span>{src?.method?.decide ?? profile.decide}</p>
            </div>
            {points.length > 0 && (
              <ul className="mt-5 space-y-2">
                {points.map((p) => (
                  <li key={p} className="flex gap-2 text-sm leading-relaxed">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{p}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <LicenseLaws groups={qual?.licenseGroups} />
          {src?.licenseNote && !qual?.licenseGroups?.length && (
            <section className="card p-5">
              <h2 className="text-lg font-bold">참가 업종과 근거 법령</h2>
              <p className="mt-1 text-sm text-ink-500">{src.licenseNote}</p>
            </section>
          )}

          {/* 평가 기준: 네 출처 모두 같은 자리에 카드 하나. 적격심사·제한적최저가는 하한율·실적 기준표, 그 밖은 낙찰방법 안내 */}
          {src?.criteria !== undefined ? src.criteria : bid.contractMethod === "적격심사" || bid.contractMethod === "제한적최저가" ? <BidCriteriaCard bid={bid} qual={qual} notice={notice} /> : (
            <section className="card p-5">
              <h2 className="text-lg font-bold">평가 기준</h2>
              <p className="mt-1 text-sm leading-relaxed text-ink-500">{criteriaNote(bid, src?.originLabel ?? "나라장터")}</p>
            </section>
          )}

          {/* 일정 */}
          <section className="card p-5">
            <h2 className="text-lg font-bold">일정</h2>
            <ol className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              {timeline.map((t) => (
                <li key={t.label} className={`min-w-0 rounded-xl border p-3 ${t.strong ? "border-coral bg-coral-100/50" : "border-ink-100"}`}>
                  <p className={`text-xs font-semibold ${t.strong ? "text-coral" : "text-ink-500"}`}>{t.label}</p>
                  <p className="mt-1 text-sm font-bold">{t.dateOnly ? t.at.slice(0, 10).replace(/-/g, ".") : dateTime(t.at)}</p>
                  {t.note && <p className="mt-0.5 break-words text-xs text-ink-500">{t.note}</p>}
                </li>
              ))}
            </ol>
          </section>

          {shownFiles.length > 0 && (
            <section className="card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">첨부파일</h2>
                <span className="chip">{shownFiles.length}건 · {src?.files?.label ?? "나라장터"}</span>
              </div>
              <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {shownFiles.map((f) => (
                  <li key={f.url} className="min-w-0">
                    <a href={f.url} target="_blank" rel="noreferrer" className="flex items-center justify-between gap-2 rounded-xl bg-paper px-3 py-2.5 text-sm hover:bg-ink-100/60">
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{f.name}</span>
                      <span className="shrink-0 text-xs text-ink-300">{f.kind}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* 제출 서류 */}
          <section className="card p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">제출 서류</h2>
              <span className="chip">{src?.docs?.chip ?? `${bid.contractMethod} 기준`}</span>
            </div>
            <p className="mt-1 mb-3 text-sm text-ink-500">{src?.docs?.note ?? "최종 서류는 반드시 공고문 원문으로 확인하세요."}</p>
            <DocList groups={docs} />
          </section>

          {/* 사정율 분석·투찰금액 (출처별 분석 카드 포함): 제출 서류 아래 (사용자 요청 2026-12-08, 모든 공고 공통). 투찰 가이드: 가격 경쟁 공고는 왼쪽 사정율 분석·투찰금액이 대신한다 */}
          {src?.guide !== undefined ? src.guide : showGuide && <section className="card p-5">
            <h2 className="text-lg font-bold">투찰금액 가이드</h2>
            <p className="mt-1 text-sm text-ink-500">기초금액 × 예정가격 범위(±2%) × 낙찰하한율 {guide.rate.toFixed(3)}%</p>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink p-4 text-white">
              <div className="min-w-0">
                <p className="text-xs text-ink-300">권장 중심 금액</p>
                <p className="mt-1 text-2xl font-extrabold tabular-nums">{money(guide.center)}</p>
                <p className="mt-2 text-xs text-ink-300">예상 범위 {money(guide.low)} ~ {money(guide.high)}</p>
              </div>
              {!loggedIn && <Link href="/pricing" className="btn-gold btn-sm shrink-0">입찰점수 예측 확인하기</Link>}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-ink-300">
              참고용 추정치입니다.<br />실제 예정가격은 복수예비가격 추첨으로 결정됩니다.
            </p>
          </section>}

          {priceBid && <BidPriceAnalysis bid={bid} info={info} analysis={award} />}

          {src?.extra}
      </div>
    </div>
  );
}

/** 하한율·실적 기준표가 없는 공고의 평가 기준 안내 (낙찰방법별) */
function criteriaNote(bid: Bid, origin: string): string {
  const m = bid.contractMethod;
  if (/공개수의/.test(bid.awardRaw ?? "")) return "견적서를 받아 협상으로 계약상대자를 정하는 공고라 평가 배점표가 없습니다. 견적 조건은 원문 공고에서 확인하세요.";
  if (/협상|2단계|규격가격/.test(m)) return `${m} 공고입니다. 기술·제안서 평가 항목과 배점은 공고서·제안요청서에 있습니다. 입찰점수 예측에서 이 공고를 고르면 첨부의 평가표를 판독해 예상 점수를 계산합니다.`;
  if (/최저가|수의/.test(m) || /공개수의/.test(bid.awardRaw ?? "")) return "가격으로 낙찰자를 정하는 공고라 평가 배점표가 없습니다. 참가자격은 공고서 원문에서 확인하세요.";
  return `평가 기준은 ${origin} 공고서 원문에서 확인하세요.`;
}
