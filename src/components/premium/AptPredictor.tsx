"use client";

import { AptNoticeText } from "@/components/AptNoticeText";
import { createPortal } from "react-dom";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { aptDetailUrl, aptFileUrl, type AptBid, type AptBidsFile, type AptHistory } from "@/lib/apt";
import { aptPeriods, forecastAptPrice, type MonthsFrom } from "@/lib/aptPrice";
import { shortDate, won, wonFull } from "@/lib/format";
import { loadSiteJson } from "@/lib/useSiteJson";
import { CloseDdayBadge } from "../Badges";
import { CloseDay } from "../CloseDay";
import { AptAwardSection, AptForecastCard, AptRivalCard } from "./AptAwardViews";
import { AptRateGuide } from "./AptRateGuide";
import { ResetButton, StepTitle } from "./StepNo";
import { LoadingBar } from "./LoadingBar";
import { syncTrialServer, type TrialEntry } from "@/lib/trial";
import { useUsage } from "@/lib/usage";
import { useAccount } from "@/lib/account";
import { readMember } from "@/lib/member";
import { TrialIntro, TrialLocked, TrialNote } from "./TrialGate";
import { PredictSummary, StepBar, type SummaryTile } from "./PredictSummary";
import { loadPrediction, predSaveOn, removePrediction, savePrediction, type SavedPrediction } from "@/lib/predSave";
import type { AptPriceModel } from "@/lib/aptPrice";
import { SavedNote } from "./SavedNote";
import { usePredSaver } from "@/lib/predLeave";

/** 입찰점수 예측 저장 (src/lib/predSave.ts): 공고 공용 결과(공고·직전 계약·낙찰 이력 + 예측 비율)와 회원이 넣은 값 */
interface AptCommon { v: 1; bid: AptBid; model: AptPriceModel }
/** months = 이번 계약기간, priorMonths = 직전 계약기간, amount = 내 투찰금액 (scale 은 예전 저장값, 쓰지 않음) */
interface AptMine { v: 1; manualAmount: string; scale: string; months: string; priorMonths?: string; amount?: number }
const aptSig = (m: Omit<AptMine, "v">) => JSON.stringify([m.manualAmount, m.months, m.priorMonths ?? "", m.amount ?? 0]);

const TRIAL_API = process.env.NEXT_PUBLIC_STATIC_SITE === "1" ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "";

/** 직전 계약과 비교해 예측하는 분야 (공사·물품·기타 용역은 단지마다 일이 달라 예측하지 않는다) */
const PRICEABLE = new Set<string>(["청소", "경비", "소독", "승강기유지", "전기안전관리", "정화조·저수조", "주택관리(위탁)"]);
const MAX_MATCHES = 100;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const signed = (r: number) => `${r >= 1 ? "+" : ""}${((r - 1) * 100).toFixed(1)}%`;
const digits = (v: string) => Number(v.replace(/[^\d]/g, "")) || 0;
const round = (x: number) => Math.round(x / 1000) * 1000;
const priorLabel = (b: AptBid) => (b.prior ? `직전 ${b.prior.via === "수의계약" ? "수의계약" : "낙찰"} ${won(b.prior.amount)}` : b.ref ? `기준 금액 ${won(b.ref.amount)} (비슷한 단지)` : "직전 계약 자료 없음");


/**
 * 아파트 예측: 나라장터 예측(ScorePredictor)과 같은 구성으로
 * 1. 공고 선택 → 2. 직전 계약과 이번 계약 규모 → 오른쪽 예상 낙찰금액 → 아래 공고 내용을 보여 준다.
 * 예측은 같은 단지·같은 업종 직전 계약(낙찰·수의계약)과 과거 낙찰 변화율로 낸다 (src/lib/aptPrice.ts).
 */
/**
 * flow: 공동주택 입찰 예측의 3단계 흐름(AptPredictFlow → NaraPredictFlow). 1단계에서 기업을 조회하고 2단계에서 고른 공고를 받아
 * 3단계(입찰가격 예측)만 그린다. 공고 검색 칸 없음(다시 고르기는 2단계 카드), 공고 안내·첨부는 2단계 카드 안(pickSlot), 소단계 3-1.
 */
export function AptPredictor({ flow }: { flow?: { bidNo: string; onRepick: () => void; pickSlot?: HTMLElement | null } } = {}) {
  const sp = useSearchParams();
  const [data, setData] = useState<AptBidsFile | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const acc = useAccount();
  const [picked, setPicked] = useState<string | null>(flow ? flow.bidNo : sp.get("apt"));
  // 직전 계약을 직접 넣는 칸 (자료가 없거나 다른 계약과 비교하고 싶을 때)
  const [manualAmount, setManualAmount] = useState("");
  // 계약기간 (개월): 직전·이번. 빈 값이면 자료 값(공지 기간·공고문·입찰 간격)을 쓴다
  const [priorMonths, setPriorMonths] = useState("");
  const [months, setMonths] = useState("");
  // 내 투찰금액 (null 이면 추천 금액)
  const [amount, setAmount] = useState<number | null>(null);

  useEffect(() => {
    loadSiteJson<AptBidsFile>("apt-bids-data.json").then(setData).catch(() => setError(true));
    // 낙찰 결과로 본 예측은 따로 받는다 (없어도 금액 예측은 된다)
    loadSiteJson<Record<string, AptHistory>>("apt-history-data.json").then(setHistory).catch(() => setHistory({}));
  }, []);
  useEffect(() => {
    if (flow) return;
    const no = sp.get("apt");
    if (no) setPicked(no);
  }, [sp, flow]);
  useEffect(() => { if (flow) setPicked(flow.bidNo); }, [flow?.bidNo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setManualAmount(""); setPriorMonths(""); setMonths(""); setAmount(null); }, [picked]);

  const open = useMemo(() => (data?.items ?? []).filter((b) => PRICEABLE.has(b.category) && new Date(b.closeAt).getTime() > Date.now()), [data]);
  const [history, setHistory] = useState<Record<string, AptHistory> | null>(null);
  // 저장한 예측 결과 (로그인 회원): 있으면 저장 당시 공고 자료와 입력값으로 보여 준다. 마감된 공고도 마감일 기준 3개월 동안
  const predKey = picked ? `apt:${picked}` : null;
  const [saved, setSaved] = useState<{ k: string; s: SavedPrediction<AptCommon, AptMine> | null } | null>(null);
  useEffect(() => {
    if (!predKey) return;
    if (!predSaveOn()) { setSaved({ k: predKey, s: null }); return; }
    let alive = true;
    setSaved(null);
    loadPrediction<AptCommon, AptMine>(predKey).then((s) => { if (alive) setSaved({ k: predKey, s: s?.common?.v === 1 && s.mine?.v === 1 ? s : null }); });
    return () => { alive = false; };
  }, [predKey]);
  const savedReady = !predKey || saved?.k === predKey;
  const savedPred = saved && saved.k === predKey ? saved.s : null;
  const savedCommon = savedPred?.common ?? null;
  const pickedBid = useMemo(() => {
    if (savedCommon?.bid) return savedCommon.bid;
    const b = (data?.items ?? []).find((x) => x.no === picked);
    return b && history?.[b.no] ? { ...b, history: history[b.no] } : b;
  }, [data, picked, history, savedCommon]);
  // 무료 체험: 공고를 고르면 1건 차감 (나라장터 예측과 합쳐 체험 건수, 이미 분석한 공고는 그대로). 저장한 결과를 다시 보는 것은 세지 않는다
  const trialKey = pickedBid && savedReady && !savedPred ? `apt:${pickedBid.no}` : null;
  const trial = useUsage(trialKey, pickedBid ? `${pickedBid.apt} ${pickedBid.title}` : undefined);
  const trialLocked = !!pickedBid && trial?.status === "locked";
  const bid = trialLocked || (trialKey && !trial) || !savedReady ? undefined : pickedBid;
  // 가입한 사업자번호가 있으면 그 번호로 쓴 체험 건수도 중계 서버에서 맞춘다
  useEffect(() => {
    const m = readMember();
    if (TRIAL_API && m && trialKey && trial?.status === "ok" && !trial.server && !trial.off) syncTrialServer(TRIAL_API, m.bizno, trialKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trialKey, acc.status === "in" ? acc.bizno : ""]);
  const pickTrial = (e: TrialEntry) => {
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    const [src, ...rest] = e.k.split(":");
    const id = encodeURIComponent(rest.join(":"));
    if (src === "apt" && !flow) choose(rest.join(":"));
    else window.location.href = `${base}/premium${src === "nara" ? "" : `/${src}`}?bid=${id}&from=history#predict`;
  };

  const { matches, matchTotal } = useMemo(() => {
    const words = query.trim().split(/\s+/).filter(Boolean).map(norm);
    if (!words.length) return { matches: [] as AptBid[], matchTotal: 0 };
    const all = open
      .filter((b) => words.every((w) => norm(`${b.title} ${b.apt} ${b.category} ${b.region} ${b.no}`).includes(w)))
      .sort((a, b) => Number(!!b.prior) - Number(!!a.prior) || a.closeAt.localeCompare(b.closeAt));
    return { matches: all.slice(0, MAX_MATCHES), matchTotal: all.length };
  }, [open, query]);

  // 처음 들어오면 직전 계약이 있는 마감 임박 공고 몇 건을 바로 고를 수 있게 둔다
  const quick = useMemo(() => open.filter((b) => b.prior).sort((a, b) => a.closeAt.localeCompare(b.closeAt)).slice(0, 6), [open]);

  const choose = (no: string) => {
    setPicked(no);
    setQuery("");
    // 좁은 화면은 맨 위 한눈에 보기가 보이게 올린다 (검색 목록이 길어 아래로 내려가 있다)
    if (typeof window !== "undefined" && window.innerWidth < 1024) setTimeout(() => document.getElementById("predict")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const model = savedCommon?.model ?? data?.pricing;

  // 저장한 입력값을 되살리고, 값이 정해지면 저장한다 (공고 공용 결과는 공고마다 처음 한 번만 보낸다)
  const restored = useRef<string | null>(null);
  const lastSaved = useRef<{ k: string; sig: string; common: boolean } | null>(null);
  const [justSaved, setJustSaved] = useState<{ k: string; at: string } | null>(null);
  useEffect(() => {
    if (!savedPred || !predKey || !bid || restored.current === predKey) return;
    restored.current = predKey;
    const m = savedPred.mine;
    setManualAmount(m.manualAmount ?? "");
    setPriorMonths(m.priorMonths ?? "");
    setMonths(m.months ?? "");
    setAmount(m.amount || null);
    lastSaved.current = { k: `apt:${bid.no}`, sig: aptSig(m), common: true };
  }, [savedPred, predKey, bid]);
  // 다른 화면으로 떠날 때는 저장 안내 창을 띄우고 저장을 마친 뒤 이동한다 (lib/predLeave.ts)
  const saver = usePredSaver(!!bid && !!model && history !== null && savedReady && predSaveOn());
  useEffect(() => {
    if (!bid || !model || history === null || !savedReady || !predSaveOn()) return;
    if (savedPred && restored.current !== predKey) return;
    const k = `apt:${bid.no}`;
    const mine: AptMine = { v: 1, manualAmount, scale: "1", months, priorMonths, amount: amount ?? 0 };
    const sig = aptSig(mine);
    const last = lastSaved.current;
    if (last?.k === k && last.sig === sig) { saver.cancel(); return; }
    const common: AptCommon | undefined = last?.k === k && last.common ? undefined : { v: 1, bid, model };
    saver.schedule(() => savePrediction(k, bid.closeAt, mine, common).then((at) => {
      if (!at) return false;
      lastSaved.current = { k, sig, common: true };
      setJustSaved({ k, at });
      return true;
    }));
  }, [bid, model, history, savedReady, savedPred, predKey, manualAmount, priorMonths, months, amount]); // eslint-disable-line react-hooks/exhaustive-deps
  const canRecalc = !!savedPred && !!data?.items.some((x) => x.no === picked);
  const recalc = () => {
    if (!predKey) return;
    saver.cancel();
    void removePrediction(predKey);
    restored.current = null;
    lastSaved.current = null;
    setJustSaved(null);
    setSaved({ k: predKey, s: null });
  };
  const manual = digits(manualAmount) > 0;
  // 같은 단지 직전 계약이 없으면 비슷한 단지 최근 낙찰로 정한 기준 금액을 쓴다 (빌드 때 refBase.ts)
  const ref = !manual && !bid?.prior ? bid?.ref : undefined;
  const prior = manual ? { amount: digits(manualAmount) } : bid?.prior ?? (ref ? { amount: ref.amount } : undefined);
  // 계약기간 보정 (사용자 요청 2026-12-18): 직전은 공지 기간 → 공고명 → 직전 입찰에서 이번 입찰까지 간격,
  // 이번은 공고 내용·공고문 첨부(빌드 때 bid.months) → 모르면 직전과 같다고 본다. 회원이 고친 값이 먼저다
  const auto = (() => {
    if (!bid) return {} as { prior?: number; priorFrom?: MonthsFrom; now?: number; nowFrom?: MonthsFrom };
    const p = aptPeriods(manual ? undefined : bid.prior, bid);
    if (bid.months) { p.now = bid.months; p.nowFrom = bid.monthsFrom; }
    return p;
  })();
  const pm = Math.min(60, digits(priorMonths)) || auto.prior;
  const nm = Math.min(60, digits(months)) || (auto.nowFrom === "직전과 같다고 봄" ? pm : auto.now);
  const k = pm && nm ? nm / pm : 1;
  const f = bid && model && prior && PRICEABLE.has(bid.category) ? forecastAptPrice(model, bid.category, bid.award, prior, k, bid.closeAt) : undefined;
  const rec = f ? round(f.mid) : 0;
  const myAmount = amount ?? rec;


  const searchBox = flow ? (
null
  ) : (
    <div className={`relative ${bid ? "mt-3" : "mt-4"}`}>
      <input className="input" placeholder={bid ? "다른 공고 찾기: 단지명·공고명·업종·지역" : "단지명·공고명·업종·지역으로 검색"} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="공동주택 입찰공고 검색" />
      {query.trim() && (
        <div className="card absolute inset-x-0 top-full z-20 mt-1 overflow-hidden">
          <p className="border-b border-ink-100 px-4 py-2 text-xs text-ink-500">
            {matchTotal > matches.length
              ? `검색 결과 ${matchTotal.toLocaleString("ko-KR")}건 중 ${matches.length}건 표시 · 검색어를 더 입력하면 좁혀집니다`
              : matchTotal ? `검색 결과 ${matchTotal.toLocaleString("ko-KR")}건 · 직전 계약이 있는 공고가 먼저 나옵니다` : "조건에 맞는 공고가 없습니다"}
          </p>
          {matches.length > 0 && (
            <ul className="max-h-[min(28rem,60vh)] overflow-y-auto overscroll-contain p-1">
              {matches.map((m) => (
                <li key={m.no}>
                  <button type="button" className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-paper" onClick={() => choose(m.no)}>
                    <span className="font-semibold"><CloseDdayBadge iso={m.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={m.closeAt} />{m.title}</span>
                    <span className="text-xs text-ink-500">{m.apt} · {m.category}{m.region ? ` · ${m.region}` : ""} · {priorLabel(m)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  if (error) return <p className="card p-6 text-sm text-coral">공동주택 입찰공고 자료를 불러오지 못했습니다.<br />잠시 후 다시 시도해 주세요.</p>;
  if (!data) return <p className="card p-6 text-sm text-ink-300">공고 목록을 불러오는 중…</p>;
  if (!model) return <p className="card p-6 text-sm text-ink-500">공동주택 입찰 예측 자료가 아직 준비되지 않았습니다.<br />다음 갱신 뒤에 다시 확인해 주세요.</p>;

  // 무료 체험 건수를 다 쓴 뒤 새 공고를 고른 경우
  if (trialLocked && pickedBid && trial) {
    return (
      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <section className="card min-w-0 p-6">
          <Step n={flow ? "3-1" : 1} title={flow ? "선택한 입찰 공고" : "공고 선택"} />
          <div className="mt-4 rounded-2xl bg-paper p-4">
            <p className="text-xs text-ink-500">{pickedBid.classLabel || pickedBid.category} · 공고번호 {pickedBid.no}</p>
            <p className="mt-1 font-bold leading-snug [overflow-wrap:anywhere]"><CloseDdayBadge iso={pickedBid.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={pickedBid.closeAt} />{pickedBid.title}</p>
            <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{pickedBid.apt}{pickedBid.region ? ` · ${pickedBid.region}` : ""}</p>
          </div>
          {searchBox}
        </section>
        <TrialLocked used={trial.used} onPick={pickTrial} state={trial} />
      </div>
    );
  }

  // 3단계 흐름: 고른 공고를 불러오는 중이거나 목록에서 빠진 경우
  if (flow && !bid) {
    return <p className="card p-6 text-sm text-ink-300">{!savedReady || (trialKey && !trial) ? "고른 공고를 불러오는 중…" : "고른 공고를 찾지 못했습니다. 마감됐거나 목록에서 빠졌을 수 있습니다. 다른 입찰 공고를 선택해 주세요."}</p>;
  }
  // 위에서 아래로 단계별로 보여 주기 (2026-12-19): 같은 단지 낙찰 기록이 오기 전에는 한눈에 보기·낙찰 결과 분석을 그리지 않는다
  // (기록 없이 먼저 그렸다가 아래 참가 예상 기업·낙찰 결과가 뒤늦게 끼어드는 일이 없게)
  if (flow && bid && history === null && !savedCommon?.bid) {
    return (
      <section className="card min-w-0 p-6">
        <p className="text-lg font-bold">한눈에 보기</p>
        <LoadingBar label="같은 단지·비슷한 단지의 낙찰 기록을 불러오는 중입니다. 끝나면 한눈에 보기와 아래 분석이 차례로 나옵니다." />
      </section>
    );
  }

  // 공고를 고르기 전: 검색만 보이고, 결과 자리에는 안내만 둔다
  if (!bid) {
    return (
      <div className="space-y-6">
      <StepBar steps={[
        { label: "공고 선택", state: "now" },
        { label: "직전 계약·규모 확인", state: "todo" },
        { label: "예상 낙찰금액 확인", state: "todo" },
      ]} />
      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <section className="card min-w-0 p-6">
          <Step n={1} title="공고 선택" />
          <p className="mt-2 text-sm text-ink-500">분석할 공동주택 입찰공고를 검색해 고르세요.<br />청소·경비·소독·승강기유지·전기안전관리·정화조·저수조·위탁관리 진행 중 공고 {open.length.toLocaleString("ko-KR")}건에서 찾습니다.</p>
          {picked && savedReady && <p className="mt-2 text-sm text-coral">고른 공고({picked})는 마감됐거나 목록에서 빠졌습니다.<br />다른 공고를 골라 주세요.</p>}
          {searchBox}
          <TrialIntro />
          {quick.length > 0 && (
            <div className="mt-5 border-t border-ink-100 pt-4">
              <p className="text-xs font-semibold text-ink-500">직전 계약이 있는 마감 임박 공고</p>
              <ul className="mt-2 space-y-1">
                {quick.map((m) => (
                  <li key={m.no}>
                    <button type="button" className="w-full rounded-xl bg-paper px-3 py-2 text-left text-sm hover:bg-ink-100/60" onClick={() => choose(m.no)}>
                      <span className="font-semibold"><CloseDdayBadge iso={m.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={m.closeAt} />{m.title}</span>
                      <span className="text-xs text-ink-500">{m.apt} · {m.category} · {priorLabel(m)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
        <aside className="card min-w-0 p-6">
          <p className="font-bold">공고를 고르면 나오는 것</p>
          <ol className="mt-4 space-y-3 text-sm">
            {[
              ["직전 계약", "같은 단지·같은 업종의 직전 낙찰·수의계약 금액과 업체"],
              ["예상 낙찰금액", "직전 계약과 과거 낙찰 변화율로 낸 가운데값과 구간"],
              ["경쟁 강도", "같은 단지·비슷한 낙찰의 응찰 업체 수와 참가 예상 업체"],
              ["예측 정확도", "같은 계산을 올해 실제 낙찰에 맞춰 본 결과"],
            ].map(([t, d], n) => (
              <li key={t} className="flex gap-3">
                <span className="w-5 shrink-0 font-bold tabular-nums text-mint-600">{n + 1}</span>
                <span className="min-w-0"><span className="block font-semibold">{t}</span><span className="block text-ink-500">{d}</span></span>
              </li>
            ))}
          </ol>
        </aside>
      </div>
      </div>
    );
  }

  // 맨 위 한눈에 보기: 예상 낙찰금액 → 구간 → 직전 계약 → 경쟁 강도
  const comp = bid.history?.competition;
  const tiles: SummaryTile[] = [
    f
      ? { label: "예상 낙찰금액", value: wonFull(round(f.mid)), tone: "mint", sub: `${ref ? "기준 금액" : "직전 계약"}${f.scale !== 1 ? ` (계약기간 ${pm}→${nm}개월 맞춤)` : ""} 대비 ${signed(f.rate)}` }
      : { label: "예상 낙찰금액", value: "예측하지 않음", tone: "muted", sub: PRICEABLE.has(bid.category) ? `직전 계약금액을 ${flow ? "3-1" : "2번"}에 넣으면 계산합니다.` : `${bid.category} 공고는 예측 대상이 아닙니다.` },
    f
      ? { label: "예상 구간 (과거 낙찰 10~90%)", value: <span className="text-base">{wonFull(round(f.low))} ~ {wonFull(round(f.high))}</span>, tone: "ink", sub: `${signed(f.band[0])} ~ ${signed(f.band[1])}` }
      : { label: "예상 구간", value: "-", tone: "muted" },
    prior
      ? { label: manual ? "직접 넣은 직전 계약" : ref ? "기준 금액 (비슷한 단지)" : `직전 ${bid.prior?.via === "수의계약" ? "수의계약" : "낙찰"}`, value: wonFull(prior.amount), tone: "ink", sub: ref ? `${ref.basis} ${ref.n}곳` : manual ? `${flow ? "3-1" : "2번"}에 넣은 금액` : [bid.prior?.closedAt, bid.prior?.company ?? (bid.prior?.via === "낙찰" ? bid.history?.same?.find((d) => d.amount === bid.prior?.amount)?.winner : undefined), pm ? `${pm}개월 계약` : ""].filter(Boolean).join(" · ") || undefined }
      : { label: "직전 계약", value: "자료 없음", tone: "muted", sub: "같은 단지·같은 업종 계약을 찾지 못했습니다." },
    comp
      ? { label: "경쟁 강도", value: comp.level, tone: "ink", sub: `응찰 업체 수 가운데값 ${comp.median}곳 (${comp.n}건 기준)` }
      : { label: "경쟁 강도", value: history ? "자료 부족" : "불러오는 중", tone: "muted" },
  ];

  // 3단계 흐름: 직전 계약 안내·원문·첨부·저장 안내를 2단계 카드 안에 그린다 (사용자 요청 2026-12-08)
  const flowPick = flow ? (
    <div className="mt-5 border-t border-ink-100 pt-1">
            <div className="mt-4">
              {!PRICEABLE.has(bid.category) && <p className="rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">{bid.category} 공고는 단지마다 일의 범위가 달라 금액을 예측하지 않습니다.</p>}
              {PRICEABLE.has(bid.category) && (
                <p className={`rounded-xl px-3 py-2 text-sm ${bid.prior || bid.ref ? "bg-mint-50 text-mint-700" : "bg-paper text-ink-500"}`}>
                  {bid.prior
                    ? `같은 단지의 직전 ${bid.category} ${bid.prior.via === "수의계약" ? "수의계약" : "낙찰"}을 찾았습니다. 그 금액과 과거 낙찰 변화율로 계산합니다.`
                    : bid.ref
                      ? `같은 단지의 직전 ${bid.category} 계약을 찾지 못해 ${bid.ref.basis} ${bid.ref.n}곳의 최근 낙찰로 기준 금액을 정했습니다. 직전 계약금액을 알고 있으면 아래 ${flow ? "3-1" : "2번"}에 입력해 주세요.`
                      : `같은 단지의 직전 ${bid.category} 계약을 찾지 못했습니다. 직전 계약금액을 알고 있으면 아래 ${flow ? "3-1" : "2번"}에 입력해 주세요.`}
                </p>
              )}
              <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                <a href={aptDetailUrl(bid.no)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-sm hover:bg-ink-100/60">
                  <span className="min-w-0 [overflow-wrap:anywhere]">K-apt 공고 원문</span>
                  <span className="shrink-0 text-xs text-ink-300">원문</span>
                </a>
                {(bid.files ?? []).map((seq, n) => (
                  <a key={seq} href={aptFileUrl(seq)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-sm hover:bg-ink-100/60">
                    <span className="min-w-0 [overflow-wrap:anywhere]">첨부파일 {n + 1}</span>
                    <span className="shrink-0 text-xs text-ink-300">첨부</span>
                  </a>
                ))}
              </div>
            </div>
            {/* 공고 입찰 조건: 나라장터 입찰 예측의 '평가 기준과 평가표' 자리 (2단계 카드 안, 네 출처 같은 배치) */}
            <div id="notice" className="scroll-mt-24"><NoticePanel bid={bid} boxed /></div>
            <TrialNote state={trial} />
            <SavedNote
              restored={savedPred ? { savedAt: savedPred.savedAt, closeAt: savedPred.closeAt } : null}
              savedAt={justSaved?.k === `apt:${bid.no}` ? justSaved.at : null}
              closeAt={bid.closeAt}
              onRecalc={canRecalc ? recalc : undefined}
            />
            {searchBox}
    </div>
  ) : null;

  const resetRate = () => { setManualAmount(""); setPriorMonths(""); setMonths(""); setAmount(null); };
  const n = (i: number) => (flow ? `3-${i}` : `${i + 1}`);
  return (
    <div className="space-y-6">
      {!flow && <StepBar steps={[
        { label: "공고 선택", state: "done" },
        { label: "직전 계약·계약기간 확인", state: f ? "done" : "now", href: "#rate" },
        { label: "이 공고의 예상 투찰금액 분석", state: f ? "now" : "todo", href: "#rate" },
      ]} />}
      {flowPick && (flow?.pickSlot ? createPortal(flowPick, flow.pickSlot) : <section className="card p-6">{flowPick}</section>)}
      <PredictSummary
        title="한눈에 보기"
        tiles={tiles}
        links={[
          // 화면 순서대로 (나라장터·누리장터·국방전자조달과 같은 순서·이름): 2단계 입찰 조건 → 3-1 → 3-2 → 3-3
          { href: "#notice", label: "입찰 조건" },
          { href: "#award", label: "낙찰 결과 분석" },
          ...(bid.history?.likely?.length ? [{ href: "#rivals", label: "참가 예상 기업" }] : []),
          { href: "#rate", label: "투찰금액" },
        ]}
      />
          {/* 1. 공고: 3단계 흐름에서는 2단계 '입찰 공고 선택' 카드 안(pickSlot)에 그린다 */}
      {!flow && (
      <section className="card p-6">
        <Step n={1} title="공고 선택" />
        <div className="mt-4 rounded-2xl bg-paper p-4">
          <p className="text-xs text-ink-500">{bid.classLabel || bid.category}{bid.kind ? ` · ${bid.kind}` : ""}{bid.award ? ` · ${bid.award}` : ""} · 공고번호 {bid.no}</p>
          <p className="mt-1 font-bold leading-snug [overflow-wrap:anywhere]"><CloseDdayBadge iso={bid.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={bid.closeAt} />{bid.title}</p>
          <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{bid.apt}{bid.region ? ` · ${bid.region}` : ""} · 마감 {shortDate(bid.closeAt)}</p>
        </div>
        <TrialNote state={trial} />
        <SavedNote
          restored={savedPred ? { savedAt: savedPred.savedAt, closeAt: savedPred.closeAt } : null}
          savedAt={justSaved?.k === `apt:${bid.no}` ? justSaved.at : null}
          closeAt={bid.closeAt}
          onRecalc={canRecalc ? recalc : undefined}
        />
        {searchBox}
        <div className="mt-4 border-t border-ink-100 pt-4">
          {!PRICEABLE.has(bid.category) && <p className="rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">{bid.category} 공고는 단지마다 일의 범위가 달라 금액을 예측하지 않습니다.</p>}
          {PRICEABLE.has(bid.category) && (
            <p className={`rounded-xl px-3 py-2 text-sm ${bid.prior || bid.ref ? "bg-mint-50 text-mint-700" : "bg-paper text-ink-500"}`}>
              {bid.prior
                ? `같은 단지의 직전 ${bid.category} ${bid.prior.via === "수의계약" ? "수의계약" : "낙찰"}을 찾았습니다. 그 금액과 과거 낙찰 변화율로 계산합니다.`
                : bid.ref
                  ? `같은 단지의 직전 ${bid.category} 계약을 찾지 못해 ${bid.ref.basis} ${bid.ref.n}곳의 최근 낙찰로 기준 금액을 정했습니다. 직전 계약금액을 알고 있으면 아래 ${flow ? "3-1" : "2번"}에 입력해 주세요.`
                  : `같은 단지의 직전 ${bid.category} 계약을 찾지 못했습니다. 직전 계약금액을 알고 있으면 아래 ${flow ? "3-1" : "2번"}에 입력해 주세요.`}
            </p>
          )}
          <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
            <a href={aptDetailUrl(bid.no)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-sm hover:bg-ink-100/60">
              <span className="min-w-0 [overflow-wrap:anywhere]">K-apt 공고 원문</span>
              <span className="shrink-0 text-xs text-ink-300">원문</span>
            </a>
            {(bid.files ?? []).map((seq, n) => (
              <a key={seq} href={aptFileUrl(seq)} target="_blank" rel="noreferrer" className="flex min-w-0 items-center justify-between gap-2 rounded-lg bg-paper px-3 py-2 text-sm hover:bg-ink-100/60">
                <span className="min-w-0 [overflow-wrap:anywhere]">첨부파일 {n + 1}</span>
                <span className="shrink-0 text-xs text-ink-300">첨부</span>
              </a>
            ))}
          </div>
        </div>
      </section>
      )}

      {/* 3-1 낙찰 결과 분석: 낙찰 결과로 본 예측(경쟁 강도·직전 계약·구간) → 같은 단지 지난 계약·비슷한 낙찰 */}
      <div id="award" className="scroll-mt-24"><AptAwardSection bid={bid} step={n(1)} top={<AptForecastCard bid={bid} f={f} bare />} /></div>

      {/* 3-2 참가 예상 기업 */}
      <AptRivalCard bid={bid} f={f} step={n(2)} />

      {/* 3-3 이 공고의 예상 투찰금액 분석: 나라장터 입찰 예측과 같은 네 영역 (가격 기준 → 변화율·계약기간 보정 → 낙찰 기준 금액 → 투찰금액) */}
      <section id="rate" className="card min-w-0 scroll-mt-24 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StepTitle n={bid.history?.likely?.length ? n(3) : n(2)}>이 공고의 예상 투찰금액 분석</StepTitle>
          {PRICEABLE.has(bid.category) && <ResetButton onClick={resetRate} disabled={!manualAmount && !priorMonths && !months && amount === null} />}
        </div>
        {PRICEABLE.has(bid.category) ? (
          <AptRateGuide
            bid={bid}
            f={f}
            prior={prior}
            priorLabel={manual ? "직접 넣은 직전 계약금액" : ref ? "기준 금액 (비슷한 단지)" : bid.prior ? `직전 ${bid.prior.via === "수의계약" ? "수의계약" : "낙찰"} 금액` : "직전 계약금액"}
            priorSub={manual ? undefined : ref ? `${ref.basis} ${ref.n}곳 최근 낙찰로 정함` : bid.prior ? [bid.prior.closedAt, bid.prior.company].filter(Boolean).join(" · ") || undefined : undefined}
            period={auto}
            priorMonths={priorMonths}
            setPriorMonths={setPriorMonths}
            nowMonths={months}
            setNowMonths={setMonths}
            manualAmount={manualAmount}
            setManualAmount={(v) => { setManualAmount(v); setAmount(null); }}
            amount={myAmount}
            onAmount={setAmount}
            check={f?.check}
            cutoff={model.check.cutoff}
            checkBasis={f?.checkBasis}
          />
        ) : (
          <p className="mt-3 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">{bid.category} 공고는 단지마다 일의 범위가 달라 금액을 예측하지 않습니다. 청소·경비·소독 같은 반복 용역 공고를 골라 주세요.</p>
        )}
        <p className="mt-3 text-xs leading-relaxed text-ink-300">K-apt 입찰결과에는 예정가격·기초금액이 없어 나라장터처럼 투찰률로 계산하지 않고, 같은 단지·같은 업종 직전 계약(낙찰·수의계약) 대비 다음 낙찰의 변화율로 계산합니다. 예측값은 과거 자료로 낸 추정치입니다.</p>
      </section>

      {/* 공고 입찰 조건: 3단계 흐름에서는 2단계 카드 안에 그린다 */}
      {!flow && <div id="notice" className="scroll-mt-24"><NoticePanel bid={bid} /></div>}
    </div>
  );
}

function Step({ n, title }: { n: number | string; title: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`grid h-7 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-white tabular-nums ${typeof n === "string" ? "px-2" : "w-7"}`}>{n}</span>
      <h2 className="text-lg font-bold">{title}</h2>
    </div>
  );
}

/** 공고 내용: 나라장터 예측의 평가표 자리. K-apt 공고에 적힌 입찰 조건을 그대로 보여 준다 */
function NoticePanel({ bid, boxed }: { bid: AptBid; boxed?: boolean }) {
  const rows: [string, string | undefined][] = [
    ["입찰 분류", bid.classLabel],
    ["입찰 방법", [bid.kind, bid.way].filter(Boolean).join(" · ") || undefined],
    ["낙찰 방법", bid.award],
    ["입찰 시스템", bid.system],
    ["공고일", bid.postedAt],
    ["입찰 마감", shortDate(bid.closeAt)],
    ["공고 상태", [bid.state, bid.urgent ? "긴급" : ""].filter(Boolean).join(" · ") || undefined],
    ["현장설명", [bid.briefingAt && shortDate(bid.briefingAt), bid.briefingPlace].filter(Boolean).join(" · ") || undefined],
    ["구비서류", bid.docs],
    ["서류 마감", bid.docsBy && shortDate(bid.docsBy)],
    ["입찰보증금", bid.guarantee === undefined ? undefined : bid.guarantee ? "있음" : "없음"],
    ["지급 조건", bid.payTerms],
  ];
  const shown = rows.filter((r): r is [string, string] => !!r[1]);
  return (
    <section className={boxed ? "mt-4 min-w-0 rounded-2xl border border-ink-100 p-4 sm:p-5" : "card min-w-0 p-6"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold">공고 입찰 조건</h3>
        <span className="chip">K-apt 공고 기준</span>
      </div>
      <ul className="mt-4 grid grid-cols-1 gap-2 md:grid-cols-2">
        {shown.map(([k, v]) => (
          <li key={k} className="min-w-0 rounded-2xl border border-ink-100 px-4 py-3">
            <p className="text-xs text-ink-300">{k}</p>
            <p className="mt-0.5 whitespace-pre-line text-sm font-semibold [overflow-wrap:anywhere]">{v}</p>
          </li>
        ))}
      </ul>
      {bid.content && (
        <div className="mt-4 rounded-2xl bg-paper p-4">
          <p className="text-sm font-semibold">공고 내용</p>
          <AptNoticeText text={bid.content} className="mt-1 max-h-72 overflow-y-auto pr-1" />
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-ink-500">계약기간·과업 범위·참가자격은 공고 원문과 첨부파일에서 확인하세요.</p>
    </section>
  );
}
