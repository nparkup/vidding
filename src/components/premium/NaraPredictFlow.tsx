"use client";

/**
 * 나라장터 입찰 예측 3단계 흐름 (사용자 요청 2026-11-26)
 *  1. 입찰 기업 조회: 회원가입 때 등록한 기업명·사업자등록번호로 조회한다. 로그인 전·미등록이면 등록을 안내하고, 조회가 끝나야 2단계가 열린다.
 *  2. 입찰 공고 선택: 공고 찾기 '나라장터 입찰 공고'의 공고 조회 화면(BidsExplorer)을 그대로 쓰되,
 *     1단계 기업이 참가할 수 없는 공고는 뺀다 (lib/listEligibility). 공고를 누르면 확인 창을 띄우고 '확인'이면 3단계로 간다.
 *  3. 입찰 점수 예측: 기존 계산(ScorePredictor)을 그대로 쓴다. 이용 건수는 3단계에 들어갈 때 센다.
 */
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { BidsExplorer, type BidPicker } from "@/components/BidsExplorer";
import { CloseDay } from "@/components/CloseDay";
import { CloseDdayBadge } from "@/components/Badges";
import { useAccount, useAccountRefresh } from "@/lib/account";
import { validBizno, type CorpLookup } from "@/lib/corpLookup";
import { applyCorpEdit, editedKeys, validIndustries } from "@/lib/corpEdit";
import { isStale, loadSavedCorp, mergeWithSaved, saveCorp, savedDate, withCompanyName } from "@/lib/bizCorp";
import { corpBlocker, makeListJudge, type ListVerdict } from "@/lib/listEligibility";
import { won } from "@/lib/format";
import type { Bid } from "@/lib/types";
import { useBids } from "@/lib/useBids";
import { findBidById } from "@/lib/findBid";
import { loadPrediction } from "@/lib/predSave";
import { LoadingBar } from "./LoadingBar";
import { PredictChargeLine } from "./TrialGate";
import { applyBizProfile, CompanyBasics, CORP_LOOKUP_ON, CorpPanel, fetchCorp, ScorePredictor, useCompanyStore, type PredictFlow } from "./ScorePredictor";

const fmtBizno = (no: string) => no.replace(/^(\d{3})(\d{2})(\d{5})$/, "$1-$2-$3");

type Lookup = { status: "idle" } | { status: "loading"; no: string } | { status: "done"; corp: CorpLookup; savedAt?: string } | { status: "error"; no: string; msg: string };

/**
 * 출처별 설정 (모두 선택, 기본값은 나라장터 동작). 국방전자조달(/premium/d2b) 등 다른 출처가 같은 3단계 흐름을 쓴다.
 */
export interface PredictFlowSource {
  /** 이용 건수·저장 결과 키 접두어 (nara:·nuri:·apt:·d2b:) */
  key?: "nara" | "nuri" | "apt" | "d2b";
  /** 공고 목록 (Bid 로 바꾼 것). 주지 않으면 나라장터 공고 */
  bids?: Bid[] | null;
  /** 출처 이름 (안내 문구) */
  label?: string;
  /** 나라장터 조달업체 등록을 요구하는지 (기본 true) */
  requireNara?: boolean;
  /** 기업 차단 사유 덮어쓰기 */
  blocker?: (corp: CorpLookup) => string | null;
  /** 2단계 목록 판정 덮어쓰기 */
  judge?: (corp: CorpLookup) => (b: Bid) => ListVerdict;
  /** 2단계 공고 목록 덮어쓰기 (기본 BidsExplorer 고르기 모드) */
  explorer?: (picker: BidPicker) => ReactNode;
  /** 3단계 덮어쓰기 (기본 ScorePredictor) */
  renderStep3?: (flow: PredictFlow) => ReactNode;
  /** 로그인 뒤 돌아올 주소 (기본 /premium) */
  loginNext?: string;
  /** ?bid= 로 들어왔는데 목록에 없고 저장 결과도 없을 때 보낼 주소 (기본 나라장터 공고 상세) */
  goneHref?: (id: string) => string;
  /** 1단계 '입찰 기업 정보' 입력 칸을 숨긴다 (기업 점수 값을 안 쓰는 예측) */
  hideBasics?: boolean;
  /** 2단계 안내 문구 덮어쓰기 */
  pickNote?: ReactNode;
  /** 3단계 제목·안내 덮어쓰기 (예: 공동주택은 입찰가격 예측) */
  step3?: { title: string; note: (corpName: string) => ReactNode; idle: string };
  /** 고른 공고 한 줄 요약 덮어쓰기 (2단계 카드·확인 창) */
  pickedLine?: (b: Bid) => string;
}

/** 주소의 ?bid= 값을 바꾼다 (null 이면 지움). 화면 기록은 늘리지 않는다 */
function setBidInUrl(bidId: string | null) {
  const q = new URLSearchParams(window.location.search);
  if ((q.get("bid") ?? null) === bidId) return;
  if (bidId) q.set("bid", bidId);
  else { q.delete("bid"); q.delete("from"); }
  const qs = q.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
}

export function NaraPredictFlow({ src = {} }: { src?: PredictFlowSource } = {}) {
  const acc = useAccount();
  useAccountRefresh();
  const sp = useSearchParams();
  const K = src.key ?? "nara";
  const own = useBids(src.bids === undefined);
  const bids = src.bids === undefined ? own.bids : src.bids;
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const [bidId, setBidId] = useState<string | null>(null);
  const [asking, setAsking] = useState<Bid | null>(null);
  /** 3단계 계산기의 '입찰 기업 정보' 입력 칸을 1단계 카드 안에 그릴 자리 */
  const [inputsSlot, setInputsSlot] = useState<HTMLDivElement | null>(null);
  const [pickSlot, setPickSlot] = useState<HTMLDivElement | null>(null);
  // 3단계 계산이 2단계(평가 기준·참가자격) 확인을 마칠 때까지 3단계 카드를 숨긴다 (위에서 아래로 단계별로 보여 주기, 2026-12-19)
  const [hold, setHold] = useState(false);
  /** 점수 계산에 쓰는 업체 값: 공고를 고르기 전 1단계에서 입력하고, 공고를 바꿔도 남는다 */
  const store = useCompanyStore();
  const top = useRef<HTMLDivElement>(null);
  const bizApplied = useRef("");

  const memberNo = acc.status === "in" && validBizno(acc.bizno) ? acc.bizno : null;
  const memberCompany = acc.status === "in" ? acc.member?.company || acc.company : "";

  /**
   * 회원 자기 회사는 사업자정보설정에 저장한 조회 결과를 불러 쓴다 (사용자 요청 2026-12-08).
   * 저장한 결과가 없거나 오래됐으면(30일) 새로 조회해 사업자정보설정에도 저장한다.
   */
  async function run(no: string) {
    setLookup({ status: "loading", no });
    setBidId(null);
    try {
      const mine = no === memberNo;
      const saved = mine ? await loadSavedCorp(no) : null;
      let c: CorpLookup;
      let savedAt: string | undefined;
      if (saved && !isStale(saved)) { c = withCompanyName(saved, memberCompany); savedAt = saved.savedAt; }
      else {
        c = await fetchCorp(no);
        if (mine) c = withCompanyName(mergeWithSaved(c, saved), memberCompany);
        if (mine) savedAt = (await saveCorp(c))?.savedAt;
      }
      if (!c.corpName && !c.nts?.registered) setLookup({ status: "error", no, msg: "조회된 기업 정보가 없습니다. 회원 정보에 등록한 사업자등록번호가 맞는지 확인해 주세요." });
      else {
        store.fill(c);
        bizApplied.current = "";
        setLookup({ status: "done", corp: c, savedAt });
      }
    } catch (e) {
      setLookup({ status: "error", no, msg: (e as Error).message || "조회에 실패했습니다. 잠시 후 다시 시도해 주세요." });
    }
  }

  // 로그인한 회원의 등록 사업자번호로 한 번 자동 조회한다
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!memberNo || !CORP_LOOKUP_ON || started.current === memberNo) return;
    started.current = memberNo;
    run(memberNo);
  }, [memberNo]);

  // 마이페이지 사업자정보설정에 저장한 값이 있으면 자동 값 위에 덮어 쓴다 (회원 자기 회사일 때만, 회원 정보가 늦게 와도)
  const savedBiz = acc.status === "in" ? acc.member?.biz : undefined;
  // 사업자 정보 직접 수정 값(기업명·소재지·참여 분야·등록 업종 등)은 조회 결과보다 우선한다 (사용자 요청 2026-12-08)
  const rawCorp = lookup.status === "done" ? lookup.corp : null;
  const corpEdit = rawCorp && rawCorp.bizno === memberNo ? savedBiz?.corpEdit : undefined;
  const editKey = corpEdit ? JSON.stringify(corpEdit) : "";
  // 회원 정보를 다시 받아도 내용이 같으면 같은 객체를 써서 3단계 계산이 다시 시작되지 않게 한다
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const corp = useMemo(() => (rawCorp ? applyCorpEdit(rawCorp, corpEdit) : null), [rawCorp, editKey]);
  useEffect(() => {
    if (!savedBiz || !corp || corp.bizno !== memberNo) return;
    const k = `${corp.bizno}:${savedBiz.savedAt ?? ""}`;
    if (bizApplied.current === k) return;
    bizApplied.current = k;
    // 고친 기업 정보(개업일·종업원 수·재무 등)로 자동 값을 다시 채운 뒤 저장한 입력 값을 덮어 쓴다
    if (corpEdit) store.fill(corp);
    applyBizProfile(store, savedBiz);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corp, savedBiz, memberNo]);
  const judgeOpts = { requireNara: src.requireNara };
  const blocker = corp ? (src.blocker ? src.blocker(corp) : corpBlocker(corp, judgeOpts)) : null;
  const corpOk = !!corp && !blocker;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const judge = useMemo(() => (corp ? (src.judge ? src.judge(corp) : makeListJudge(corp, new Date(), judgeOpts)) : null), [corp]);
  const step: 1 | 2 | 3 = !corpOk ? 1 : !bidId ? 2 : 3;
  // 저장한 예측 결과로 연 공고 (마감되어 목록에 없을 수 있다)
  const [savedBid, setSavedBid] = useState<Bid | null>(null);
  const picked = bidId ? bids?.find((b) => b.id === bidId) ?? (savedBid?.id === bidId ? savedBid : undefined) : undefined;

  // 공고 상세의 '이 공고 점수 예측하기'로 들어오면, 기업 조회가 끝난 뒤 그 공고로 확인 창을 띄운다
  const urlBid = sp.get("bid");
  const fromHistory = sp.get("from") === "history";
  const [urlNote, setUrlNote] = useState("");
  const urlDone = useRef(false);
  // 마감·취소되어 지금 공고 목록에 없는 공고(이용내역에서 예전에 분석한 공고 등)는 공고 상세로 보낸다.
  // 공고 상세가 나라장터에서 그 공고를 바로 받아 보여 준다
  const router = useRouter();
  // 단, 저장한 예측 결과가 있으면(마감일 기준 3개월 보관) 그 결과를 연다
  const gone = !!urlBid && !!bids && !findBidById(bids, urlBid);
  const [goneSaved, setGoneSaved] = useState<"checking" | "yes" | "no">("checking");
  useEffect(() => {
    if (!gone || !urlBid) return;
    let alive = true;
    loadPrediction<{ bid?: Bid }>(`${K}:${urlBid}`).then((sv) => {
      if (!alive) return;
      if (sv?.common?.bid) { setSavedBid(sv.common.bid); setGoneSaved("yes"); }
      else { setGoneSaved("no"); router.replace(src.goneHref ? src.goneHref(urlBid) : `/bids/view?id=${encodeURIComponent(urlBid)}`); }
    });
    return () => { alive = false; };
  }, [gone, urlBid, router]);
  useEffect(() => {
    if (!urlBid || urlDone.current || !corpOk || !judge || !bids) return;
    if (gone && goneSaved !== "yes") return;
    urlDone.current = true;
    // 정정공고로 차수가 바뀌었으면 같은 공고번호의 최근 차수로 연다
    const b = findBidById(bids, urlBid) ?? (savedBid?.id === urlBid ? savedBid : undefined);
    if (!b) return;
    // 이미 예측한 공고(저장한 예측 결과가 있거나, 마이페이지 이용내역에서 열었거나, 이번 이용 기간에 쓴 공고)는
    // 확인 창 없이 바로 결과를 연다 (다시 세지 않는다)
    const usedNow = acc.status === "in" && !!acc.usage?.used.some((e) => e.k === `${K}:${b.id}` || e.k === `${K}:${urlBid}`);
    if (fromHistory || usedNow) { setBidId(b.id); return; }
    loadPrediction(`${K}:${b.id}`).then((sv) => {
      if (sv) { setBidId(b.id); return; }
      const v = judge(b);
      if (v.verdict === "불가") setUrlNote(`공고 상세에서 고른 '${b.title}'은 조회한 기업이 참가할 수 없어 고를 수 없습니다: ${v.reasons.join(" · ")}`);
      else setAsking(b);
    });
  }, [urlBid, corpOk, judge, bids, gone, goneSaved, savedBid, fromHistory, acc]);

  // 공고를 고르거나 다시 고를 때는 2단계 '입찰 공고 선택' 머리로 맞춘다 (1단계로 올라가지 않게, 사용자 요청 2026-12-10)
  const toTop = () => setTimeout(() => (document.getElementById("flow-step2") ?? top.current)?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  const confirmPick = () => {
    if (!asking) return;
    setBidId(asking.id);
    setAsking(null);
    toTop();
  };
  const repick = () => { setBidId(null); setBidInUrl(null); toTop(); };

  // 고른 공고를 주소(?bid=)에 적어 둔다: 다른 화면에 갔다가 뒤로 가기로 돌아오면 같은 공고 결과를 다시 연다 (사용자 요청 2026-12-28).
  // 이미 예측한 공고는 위 주소 처리에서 확인 창 없이 바로 열린다 (다시 세지 않음)
  useEffect(() => {
    if (!bidId) return;
    urlDone.current = true;
    setBidInUrl(bidId);
  }, [bidId]);

  return (
    <div ref={top} className="predict-flow scroll-mt-24 space-y-6">
      {/* 1. 입찰 기업 조회 */}
      <section className="flow-step card min-w-0 p-6" aria-labelledby="flow-corp">
        <StepTitle id="flow-corp" n={1} title="입찰 기업 조회" />
        {!CORP_LOOKUP_ON ? (
          <p className="mt-3 text-sm text-ink-500">이 미리보기에서는 기업 조회 서버에 연결할 수 없습니다.</p>
        ) : acc.status === "loading" ? (
          <p className="mt-3 text-sm text-ink-300">회원 정보를 확인하는 중…</p>
        ) : !memberNo ? (
          <div className="mt-3">
            <p className="text-sm leading-relaxed text-ink-700">
              입찰 기업은 회원가입 때 등록한 기업명과 사업자등록번호로 조회합니다.<br />
              {acc.status === "in"
                ? "회원 정보에 사업자등록번호가 없습니다. 마이페이지 회원정보에서 기업명과 사업자등록번호를 등록해 주세요."
                : "로그인하면 등록한 기업으로 바로 조회됩니다."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {acc.status === "in" ? (
                <Link href="/account" className="btn-mint">마이페이지에서 기업 등록</Link>
              ) : (
                <Link href={`/login?next=${src.loginNext ?? "/premium"}`} className="btn bg-ink-500 text-white hover:bg-ink-700">로그인</Link>
              )}
            </div>
            <p className="mt-3 text-xs text-ink-500">입찰 기업 조회가 끝나야 다음 단계인 입찰 공고 선택으로 넘어갑니다.</p>
          </div>
        ) : (
          <div className="mt-3">
            {memberNo && (
              <p className="text-sm text-ink-500">회원가입 등록 기업 <b className="text-ink">{memberCompany || "기업명 미등록"}</b> · 사업자등록번호 {fmtBizno(memberNo)}</p>
            )}
            {lookup.status === "loading" && <LoadingBar label="국세청·나라장터·금융위원회 기업 정보를 조회하는 중" />}
            {lookup.status === "error" && (
              <div className="mt-3 rounded-2xl border border-coral/40 bg-coral-100/50 p-4 text-sm">
                <p className="font-semibold text-coral">입찰 기업을 조회하지 못했습니다</p>
                <p className="mt-1 text-ink-700">{lookup.msg}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className="btn-ghost btn-sm" onClick={() => run(lookup.no)}>다시 조회</button>
                  <Link href="/account" className="btn-ghost btn-sm">마이페이지 확인</Link>
                </div>
              </div>
            )}
            {corp && <CorpCard corp={corp} blocker={blocker} edited={editedKeys(corpEdit)} />}
            {corp && (
              <p className="mt-3 text-xs leading-relaxed text-ink-500">
                마이페이지 사업자정보설정에 저장된 기업 정보입니다{lookup.status === "done" && lookup.savedAt ? ` (${savedDate({ ...corp, savedAt: lookup.savedAt })} 조회)` : ""}.{" "}
                <Link href="/account/business" className="font-semibold text-ink underline underline-offset-4">사업자정보설정</Link>에서 직접 수정하거나 다시 조회할 수 있습니다.
              </p>
            )}
            {corp && (
              // 1단계 안 영역은 영역별로 접기·펼치기, 처음엔 접어 둔다 (사용자 요청 2026-12-20, 네 출처 공통)
              <Fold title="조회한 기업 정보" hint="사업자 상태·조달업체 등록·기업 기본정보·재무 요약·부정당제재·공공구매 확인서">
                <CorpPanel corp={corp} edited={editedKeys(corpEdit)} />
              </Fold>
            )}
            {corpOk && !src.hideBasics && (
              <Fold title="입찰 기업 정보" hint={step === 3 ? "업력·종업원 수·실적·신용평가등급 등 점수 계산에 쓰는 값과 이 공고에 필요한 항목" : "업력·종업원 수·실적·신용평가등급 등 점수 계산에 쓰는 값"}>
                {step === 3 ? <div ref={setInputsSlot} /> : corp && !src.hideBasics && (
                  // 공고를 고르기 전: 어느 공고에나 쓰는 값만 먼저 받는다. 공고를 고르면 그 공고 평가 기준에 필요한 항목이 더해진다
                  <div className="mt-4 grid gap-x-3 gap-y-4 sm:grid-cols-3">
                    {savedBiz && memberNo === corp.bizno && <p className="text-xs text-mint-700 sm:col-span-3">마이페이지 사업자정보설정에 저장한 값을 불러왔습니다. <Link href="/account/business" className="font-semibold underline">사업자정보설정</Link>에서 바꿀 수 있습니다.</p>}
                    <CompanyBasics store={store} corp={corp} perfAuto credit smallFirm />
                    <p className="text-xs leading-relaxed text-ink-500 sm:col-span-3">입찰 공고를 고르면 그 공고의 평가 기준에 따라 필요한 항목(재무비율·기술등급·특허·신뢰도 가감점 등)이 더해지고, 위에 넣은 값은 그대로 이어서 씁니다.</p>
                  </div>
                )}
              </Fold>
            )}
            {(lookup.status === "error" || blocker) && <p className="mt-3 text-xs text-ink-500">입찰 기업 조회가 끝나야 다음 단계인 입찰 공고 선택으로 넘어갑니다.</p>}
          </div>
        )}
      </section>

      {/* 2. 입찰 공고 선택 */}
      {step === 1 ? (
        <section className="flow-step card border-dashed p-6 text-ink-300" aria-label="입찰 공고 선택">
          <StepTitle n={2} title="입찰 공고 선택" muted />
          <p className="mt-2 text-sm">1단계 입찰 기업 조회가 끝나면 조회한 기업이 참가할 수 있는 공고만 골라 보여 줍니다.</p>
        </section>
      ) : step === 2 && judge ? (
        <section id="flow-step2" className="min-w-0 scroll-mt-24" aria-labelledby="flow-bid">
          <div className="flow-step card p-6">
            <StepTitle id="flow-bid" n={2} title="입찰 공고 선택" />
            <p className="mt-2 text-sm text-ink-500">
              {src.pickNote ?? <>{corp?.corpName ?? "조회한 기업"}이 참가할 수 있는 마감 전 공고만 보여 줍니다. 계약방식, 나라장터 등록 업종과 공고의 투찰가능업종, 본사 소재지와 참가가능지역을 대조했습니다.<br />
              공고를 누르면 그 공고로 입찰 점수를 예측합니다. 공고서 본문 요건은 3단계에서 첨부 자료로 다시 확인합니다.</>}
            </p>
            {urlNote && <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-ink">{urlNote}</p>}
          </div>
          {src.explorer ? src.explorer({ judge, onPick: setAsking }) : <BidsExplorer picker={{ judge, onPick: setAsking }} bids={src.bids} />}
        </section>
      ) : (
        // 3단계에서도 2단계는 고른 공고와 함께 남겨 둔다. 다른 공고 선택을 누르면 공고 목록이 다시 열린다
        <section id="flow-step2" className="flow-step card min-w-0 scroll-mt-24 p-6" aria-labelledby="flow-bid">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StepTitle id="flow-bid" n={2} title="입찰 공고 선택" />
            <button type="button" onClick={repick} className="btn-ghost btn-sm">다른 공고 선택</button>
          </div>
          {picked ? (
            <div className="mt-4 rounded-2xl border border-mint/40 bg-mint-50/60 p-4">
              <p className="text-xs font-semibold text-mint-700">선택한 입찰 공고</p>
              <p className="mt-1 font-bold leading-snug [overflow-wrap:anywhere]"><CloseDdayBadge iso={picked.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={picked.closeAt} />{picked.title}</p>
              <p className="mt-1 text-sm text-ink-500">{src.pickedLine ? src.pickedLine(picked) : `${picked.demandAgency || picked.agency} · ${picked.bizType ?? "용역"} · ${picked.methodLabel ?? picked.contractMethod} · 공고번호 ${picked.bidNtceNo} · ${picked.baseAmount ? `기초금액 ${won(picked.baseAmount)}` : "금액 미공개"}`}</p>
            </div>
          ) : <p className="mt-3 text-sm text-ink-300">고른 공고를 불러오는 중…</p>}
          {/* 3단계가 그리는 평가 기준과 평가표·참가자격·저장·첨부 안내 자리 */}
          <div ref={setPickSlot} className="min-w-0" />
        </section>
      )}

      {/* 3. 입찰 점수 예측 */}
      {step === 3 && corp && bidId && hold && (
        <section className="flow-step card border-dashed p-6 text-ink-300" aria-label="입찰 점수 예측">
          <StepTitle n={3} title={src.step3?.title ?? "입찰 점수 예측"} muted />
          <p className="mt-2 text-sm">2단계 평가 기준과 참가자격 확인이 끝나면 이어서 보여 줍니다.</p>
        </section>
      )}
      {step === 3 && corp && bidId ? (
        // 한눈에 보기부터 낙찰 결과 분석까지 3단계 카드 안에 둔다 (사용자 요청 2026-12-08)
        // 숨겨 둔 동안에도 계산은 돌린다 (2단계 카드 안 평가 기준·참가자격도 이 계산이 그린다)
        <section className="flow-step card min-w-0 p-6" aria-labelledby="flow-score" hidden={hold}>
          <StepTitle id="flow-score" n={3} title={src.step3?.title ?? "입찰 점수 예측"} />
          <p className="mt-2 text-sm text-ink-500">{src.step3 ? src.step3.note(corp.corpName ?? "조회한 기업") : <>선택한 공고의 평가 기준과 {corp.corpName ?? "조회한 기업"}의 정보(1단계에서 입력한 점수 계산 값 포함)로 낙찰 결과 분석, 참가 예상 기업, 예상 투찰금액, 예상 평가점수를 계산했습니다.</>}</p>
          <div className="mt-5 min-w-0">
            {src.renderStep3 ? src.renderStep3({ corp, bidId, onRepick: repick, inputsSlot, pickSlot, store }) : <ScorePredictor source={K === "nuri" || K === "d2b" ? K : "nara"} flow={{ corp, bidId, onRepick: repick, inputsSlot, pickSlot, store, onHold: setHold }} />}
          </div>
        </section>
      ) : (
        <section className="flow-step card border-dashed p-6 text-ink-300" aria-label="입찰 점수 예측">
          <StepTitle n={3} title={src.step3?.title ?? "입찰 점수 예측"} muted />
          <p className="mt-2 text-sm">{src.step3?.idle ?? "공고를 고르면 평가 기준과 참가자격, 낙찰 결과 분석, 참가 예상 기업, 예상 투찰금액 분석, 예상 평가점수를 보여 줍니다."}</p>
        </section>
      )}

      {asking && <ConfirmPick bid={asking} k={K} line={src.pickedLine} onCancel={() => setAsking(null)} onOk={confirmPick} />}
    </div>
  );
}

function StepTitle({ id, n, title, muted }: { id?: string; n: number; title: string; muted?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-xs font-bold tabular-nums ${muted ? "bg-white text-ink-300 ring-1 ring-inset ring-ink-100" : "bg-mint text-white"}`}>{n}</span>
      <h2 id={id} className={`text-lg font-bold ${muted ? "text-ink-400" : ""}`}>{title}</h2>
    </div>
  );
}

/** 사업자정보설정에서 고객이 고친 칸 표시 */
const Edited = ({ on }: { on?: boolean }) => (on ? <span className="ml-1 rounded bg-ink-100 px-1 py-px align-[1px] text-[10px] font-semibold text-ink-500">수정됨</span> : null);

/**
 * 1단계 '입찰 기업 조회' 안 영역 접기·펼치기. 처음엔 접혀 있다 (사용자 요청 2026-12-20).
 * 접혀도 내용은 그려 둔다(hidden): 3단계 입력 칸이 이 안으로 포털로 그려지고, 입력 값도 유지된다.
 */
function Fold({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-5 border-t border-ink-100 pt-5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start justify-between gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-mint">
        <span className="min-w-0">
          <span className="block font-bold">{title}</span>
          {!open && hint && <span className="mt-0.5 block text-xs leading-relaxed text-ink-500">{hint}</span>}
        </span>
        <span className="shrink-0 rounded-full border border-ink-100 bg-white px-3 py-1 text-xs font-semibold text-ink-500 hover:text-ink">{open ? "접기" : "펼치기"}</span>
      </button>
      <div hidden={!open}>{children}</div>
    </div>
  );
}

export function CorpCard({ corp, blocker, edited }: { corp: CorpLookup; blocker: string | null; edited?: Set<string> }) {
  const n = corp.nara;
  const inds = validIndustries(corp);
  const e = edited ?? new Set<string>();
  const head = [
    <>사업자등록번호 {fmtBizno(corp.bizno)}</>,
    corp.ceoName ? <>대표 {corp.ceoName}<Edited on={e.has("ceoName")} /></> : null,
    corp.nts?.state ? <>{corp.nts.state}<Edited on={e.has("state")} /></> : null,
  ].filter(Boolean);
  return (
    <div className={`mt-3 rounded-2xl border p-4 ${blocker ? "border-coral/40 bg-coral-100/40" : "border-mint/40 bg-mint-50/60"}`}>
      <p className={`text-xs font-semibold ${blocker ? "text-coral" : "text-mint-700"}`}>{blocker ? "조회 완료 · 입찰 참가 불가" : "조회 완료"}{e.size > 0 && <span className="font-normal text-ink-500"> · 직접 수정한 값 반영</span>}</p>
      <p className="mt-1 text-lg font-bold leading-snug">{corp.corpName ?? "상호 정보 없음"}<Edited on={e.has("corpName")} /></p>
      <p className="mt-0.5 text-sm text-ink-500">{head.map((h, i) => <span key={i}>{i > 0 && " · "}{h}</span>)}</p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <div className="min-w-0"><dt className="text-xs text-ink-500">본사 소재지<Edited on={e.has("region")} /></dt><dd className="[overflow-wrap:anywhere]">{n?.region || "조회 안 됨"}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-ink-500">나라장터 참여 분야<Edited on={e.has("divisions")} /></dt><dd>{n?.bizDivisions.length ? n.bizDivisions.join(", ") : n ? "정보 없음" : "등록 안 됨"}</dd></div>
        <div className="min-w-0"><dt className="text-xs text-ink-500">나라장터 등록 업종<Edited on={e.has("industries")} /></dt><dd className="[overflow-wrap:anywhere]">{inds.length ? `${inds.slice(0, 3).map((i) => i.name || i.code).join(", ")}${inds.length > 3 ? ` 외 ${inds.length - 3}개` : ""}` : corp.errors.naraIndustry ? "조회하지 못함" : "없음"}</dd></div>
      </dl>
      {blocker && <p className="mt-3 text-sm font-semibold text-coral">{blocker}</p>}
      {!blocker && corp.errors.nara && <p className="mt-3 text-xs text-ink-500">나라장터 조달업체 정보를 조회하지 못해 업종·지역은 공고를 고른 뒤 다시 확인합니다.</p>}
    </div>
  );
}

function ConfirmPick({ bid, k, line, onCancel, onOk }: { bid: Bid; k: string; line?: (b: Bid) => string; onCancel: () => void; onOk: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  // 바깥 영역 클릭·Esc 로는 닫히지 않음: 확인·취소로만 닫는다 (사용자 요청)
  useEffect(() => { ok.current?.focus(); }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink-900/40 px-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="pick-q" className="card w-full max-w-md p-6 shadow-lift">
        <p id="pick-q" className="text-lg font-bold leading-snug">해당 입찰 공고로 입찰 점수를 예측 하시겠습니까?</p>
        <div className="mt-4 rounded-2xl bg-paper p-4">
          <p className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]"><CloseDdayBadge iso={bid.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={bid.closeAt} />{bid.title}</p>
          <p className="mt-1 text-xs text-ink-500">{line ? line(bid) : `${bid.demandAgency || bid.agency} · ${bid.methodLabel ?? bid.contractMethod} · ${bid.baseAmount ? won(bid.baseAmount) : "금액 미공개"}`}</p>
        </div>
        <PredictChargeLine k={`${k}:${bid.id}`} className="mt-3" />
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} className="btn-ghost">취소</button>
          <button ref={ok} type="button" onClick={onOk} className="btn-mint">확인</button>
        </div>
      </div>
    </div>
  );
}
