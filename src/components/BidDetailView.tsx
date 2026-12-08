"use client";

import Link from "next/link";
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
  shareHref: string;
  /** 공고 상세에서 읽은 참가자격·평가 기준 값 */
  qual?: BidQual;
  /** 칩에 붙일 출처 이름 */
  chip?: string;
  /** 일정 아래에 붙일 출처 전용 카드 (지난 개찰 결과 등) */
  extra?: ReactNode;
}

/** 공고 분석 화면 (서버 배포의 /bids/[id] 와 정적 배포의 /bids/view 공용) */
export function BidDetailView({ bid, ended, src }: { bid: Bid; ended?: EndedBid; src?: DetailSource }) {
  const profile = methodProfile(bid);
  const [files, setFiles] = useState<BidAttachment[]>([]);
  const [qual, setQual] = useState<BidQual>();
  const [notice, setNotice] = useState<NoticeCriteria>();
  // 낙찰 결과 분석 파일 (사정율 표본). undefined = 불러오는 중, null = 없음
  const [award, setAward] = useState<AwardAnalysis | null>();
  const priceBid = !src && usesAssess(bid.contractMethod) && profile.open;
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
  const points = keyPoints(bid);
  const docs = documentChecklist(bid);

  // 일정: 공고 목록의 게시·마감·개찰에 입찰공고정보서비스의 제출 시작·자격 등록·공동수급협정·입찰보증 마감을 더해 시간순으로
  const briefing = bid.briefingAt ?? kstIso(info?.briefingAt);
  const timeline = [
    { label: "공고 게시", at: bid.postedAt },
    ...(briefing ? [{ label: "현장설명", at: briefing, note: info?.briefingPlace }] : []),
    ...(kstIso(info?.bidBegin) ? [{ label: "입찰서 제출 시작", at: kstIso(info?.bidBegin)! }] : []),
    ...(kstIso(info?.registerBy ?? qual?.registerBy) ? [{ label: "참가자격 등록 마감", at: kstIso(info?.registerBy ?? qual?.registerBy)! }] : []),
    ...(kstIso(info?.jointBy) ? [{ label: "공동수급협정 마감", at: kstIso(info?.jointBy)! }] : []),
    ...(kstIso(info?.guaranteeBy) ? [{ label: "입찰보증서 마감", at: kstIso(info?.guaranteeBy)! }] : []),
    { label: "입찰 마감", at: bid.closeAt, strong: true },
    { label: "개찰", at: bid.openAt, note: info?.openPlace && !/나라장터/.test(info.openPlace) ? info.openPlace : undefined },
  ].sort((a, b) => +new Date(a.at) - +new Date(b.at)) as { label: string; at: string; strong?: boolean; note?: string }[];

  return (
    <div className="container-x py-6 sm:py-8">
      <Link href={src?.listHref ?? "/bids"} className="text-sm text-ink-500 hover:text-ink">{src?.listLabel ?? "공고 목록으로"}</Link>

      <header className="mt-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <CloseDdayBadge iso={bid.closeAt} />
            {src?.chip && <span className="chip">{src.chip}</span>}
            <span className="chip">{bid.bizType ?? "용역"} · {bid.category}</span>
            <span className="chip">{bid.contractMethod}</span>
            {!profile.open && <span className="chip border-coral/30 bg-coral-100/60 text-coral">참가 불가</span>}
            <span className="chip">공고번호 {bid.bidNtceNo}-{bid.bidNtceOrd}</span>
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">{bid.title}</h1>
          <p className="mt-2 text-ink-500">
            <AgencyLogo name={bid.demandAgency} size={24} maxW={140} className="mr-2 -mt-1" />
            {bid.agency}{bid.demandAgency !== bid.agency && ` · 수요기관 ${bid.demandAgency}`}
            <a href={src?.originHref ?? bid.detailUrl} target="_blank" rel="noreferrer" className="ml-2 text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">{src?.originLabel ?? "나라장터"} 원문</a>
          </p>
        </div>
        {/* 버튼 줄: 발주처·업종별 분석·입찰점수 예측·준비 도움 (왼쪽), 즐겨찾기·공유 (오른쪽 끝) */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {!src && !isVagueAgency(bid.demandAgency) && <Link href={`/analysis/agency?id=${agencyId(bid.demandAgency)}`} className="btn-ghost btn-sm">발주처 분석</Link>}
          {!src && <Link href={`/analysis/industry?cat=${encodeURIComponent(bid.category)}`} className="btn-ghost btn-sm">업종별 분석</Link>}
          {src && !src.predictHref ? null : closed ? (
            <span className="btn-ghost btn-sm cursor-default text-ink-300" title="입찰점수 예측은 마감 전 공고만 할 수 있습니다">입찰점수 예측</span>
          ) : (
            <DetailCtaButtons predictHref={src?.predictHref ?? `/premium?bid=${encodeURIComponent(bid.id)}#predict`} />
          )}
          <div className="ml-auto flex items-center gap-2">
            {!src && <FavoriteButton item={favOfBid(bid)} />}
            <ShareButton href={src?.shareHref ?? bidHref(bid.id)} title={bid.title} />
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
            <BidSummary bid={bid} qual={qual} />
            {/* 입찰·낙찰 방식: 누가 참가하고 낙찰자를 어떻게 정하는지 */}
            <div className={`mt-4 rounded-xl p-4 text-sm ${profile.open ? "bg-paper" : "bg-coral-100/60"}`}>
              <p className="text-xs text-ink-500">계약방법 {bid.contractType ?? "-"} · 낙찰방법 {bid.awardRaw ?? bid.contractMethod}</p>
              {!profile.open && <p className="mt-1 font-bold text-coral">{profile.closedReason}</p>}
              <p className="mt-1"><span className="text-ink-500">참가 업체 </span>{profile.who}</p>
              <p className="mt-0.5"><span className="text-ink-500">낙찰자 결정 </span>{profile.decide}</p>
            </div>
            {points.length > 0 && (
              <ul className="mt-5 space-y-2">
                {points.map((p) => (
                  <li key={p} className="flex gap-2 text-sm leading-relaxed">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
                    {p}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <LicenseLaws groups={qual?.licenseGroups} />

          <BidCriteriaCard bid={bid} qual={qual} notice={notice} />

          {/* 일정 */}
          <section className="card p-5">
            <h2 className="text-lg font-bold">일정</h2>
            <ol className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              {timeline.map((t) => (
                <li key={t.label} className={`rounded-xl border p-3 ${t.strong ? "border-coral bg-coral-100/50" : "border-ink-100"}`}>
                  <p className={`text-xs font-semibold ${t.strong ? "text-coral" : "text-ink-500"}`}>{t.label}</p>
                  <p className="mt-1 text-sm font-bold">{dateTime(t.at)}</p>
                  {t.note && <p className="mt-0.5 break-words text-xs text-ink-500">{t.note}</p>}
                </li>
              ))}
            </ol>
          </section>

          {/* 투찰 가이드: 가격 경쟁 공고는 왼쪽 사정율 분석·투찰금액이 대신한다 */}
          {showGuide && <section className="card p-5">
            <h2 className="text-lg font-bold">투찰 금액 가이드</h2>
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

          {files.length > 0 && (
            <section className="card p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold">첨부파일</h2>
                <span className="chip">{files.length}건 · 나라장터</span>
              </div>
              <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {files.map((f) => (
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
              <span className="chip">{bid.contractMethod} 기준</span>
            </div>
            <p className="mt-1 mb-3 text-sm text-ink-500">최종 서류는 반드시 공고문 원문으로 확인하세요.</p>
            <DocList groups={docs} />
          </section>
      </div>
    </div>
  );
}
