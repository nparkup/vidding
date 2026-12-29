"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CloseDdayBadge } from "@/components/Badges";
import { readDocument, UnsupportedDocError } from "@/lib/docText";
import {
  CREDIT_GRADES, DEFAULT_COMPANY, EMPTY_COMPANY, type CompanyFactKey, PROPOSAL_STEPS, proposalPct, applyScoreOverrides, findCreditGrade, kindOf, levelNeedOf, predict, templateSheet, yearsSince,
  type CompanyInput, type CreditGrade, type EvalItem, type EvalSheet, type ScoreBand, type ItemKind,
} from "@/lib/evalscore";
import { adoptable, bidSheet, coarseSheet, TECH_GRADES } from "@/lib/criteria";
import type { NoticeCriteria } from "@/lib/noticeCriteria";
import type { AiFacts } from "@/lib/nara/aiSheet";
import { applySheetPatches, noteIssues, sheetIssues, type SheetIssue, type SheetPatch } from "@/lib/sheetCheck";
import { won, wonFull } from "@/lib/format";
import { normalizeBizno, validBizno, type CorpLookup } from "@/lib/corpLookup";
import { CorpSearch } from "@/components/CorpSearch";
import { judgeEligibility, type BidQual, type Eligibility, type Verdict } from "@/lib/eligibility";
import { reqKey, reqsToAsk, type ReqCheckResult, type ReqJudgment } from "@/lib/reqCheck";
import type { Bid, BidAttachment } from "@/lib/types";
import { useBids } from "@/lib/useBids";
import { bidNoOf, findBidById, g2bBidUrl } from "@/lib/findBid";
import { closedLabel, methodProfile } from "@/lib/bidMethod";
import { estimateRival, MIN_SAMPLES, type AwardStats, type RivalEstimate } from "@/lib/rivalRate";
import { kstDate, sheetPerfPeriod, yearsBefore } from "@/lib/perfLookup";
import { PERF_DEFAULT_YEARS } from "@/lib/awards/format";
import { naraCandidates, rankCandidates, rivalRate } from "@/lib/rivalPredict";
import { similarTitled } from "@/lib/textSim";
import { RivalPredictCard } from "./RivalPredictCard";
import { PerfLookup, type PerfSummary } from "./PerfLookup";
import { LoadingBar } from "./LoadingBar";
import { ResetButton, StepTitle } from "./StepNo";
import { AwardAnalysisSection, LikelyListSection, likelyBasis, likelyText, loadAwardAnalysis } from "./AwardAnalysis";
import type { LikelyEst } from "@/lib/awards/likelyCheck";
import { forecast, likelyToCheck, winChance, withConfirmed, withKind, withParts, type AwardAnalysis } from "@/lib/awards/analysis";
import { CloseDay } from "../CloseDay";
import { TrustPicker } from "./TrustPicker";
import { applyTrustAuto, trustFromCorp, type TrustAuto } from "@/lib/trustAuto";
import { jointPredict, type JointMember } from "@/lib/joint";
import { JointMembers } from "./JointMembers";
import { PassAmount } from "./PassAmount";
import { assessOf, BidRateGuide, defaultPre, recommendRate, type PreRatio } from "./BidRateGuide";
import { PerfCapCard } from "./PerfCapCard";
import { syncTrialServer, type TrialEntry } from "@/lib/trial";
import { useUsage } from "@/lib/usage";
import { useAccount } from "@/lib/account";
import { applyCorpEdit, withoutSampleValues, type BizProfile } from "@/lib/bizProfile";
import { readMember } from "@/lib/member";
import { TrialIntro, TrialLocked, TrialNote } from "./TrialGate";
import { PredictSummary, StepBar, type SummaryTile, type Tone } from "./PredictSummary";
import { PatentBox } from "./PatentBox";
import { isPatentItem, type PatentLookup } from "@/lib/patents";
import { nuriAmountLabel, nuriPastOf, nuriRateOf, nuriRateTier, useNuriPredict } from "@/lib/nuriPredict";
import { d2bAssessOf, d2bNear, d2bPastOf, d2bRateOf, useD2bPredict } from "@/lib/d2bPredict";
import type { D2bBid } from "@/lib/d2b";
import { D2bRateCard } from "./D2bRateCard";
import { useSameProject } from "@/lib/srcSame";
import { NuriRateCard } from "./NuriRateCard";
import { loadPrediction, predSaveOn, removePrediction, savePrediction, type SavedPrediction } from "@/lib/predSave";
import { usePredSaver } from "@/lib/predLeave";
import { SavedNote } from "./SavedNote";
import type { NuriBid } from "@/lib/nuri";

/** 공고 선택 검색에서 한 번에 보여줄 최대 공고 수 (목록은 스크롤) */
const MAX_MATCHES = 100;
const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
/** 정적 사이트는 Cloudflare 중계 서버(worker/corp-lookup)로, 서버 배포는 자체 API로 조회한다. 정적 사이트에 중계 주소가 없으면 조회를 끈다 */
const CORP_API = STATIC ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "/api/premium/corp";
/** 유사 실적(나라장터 낙찰 이력) 조회: 정적 사이트는 같은 중계 서버, 서버 배포는 자체 API */
const PERF_API = STATIC ? CORP_API : "/api/premium/perf";

interface BidDocs { files: BidAttachment[]; sheet?: EvalSheet; sheetFile?: string; /** AI 판독 입력이 있으면 그 본문 해시 */ ai?: string; /** 빌드가 첨부를 모두 읽었으면 읽은 파일 이름 */ read?: string[]; notice?: NoticeCriteria; quant?: { items: EvalItem[]; total: number; quote: string }; qual?: BidQual }

/** 기업 특허 조회 (worker ?patents=). 실패해도 예외 없이 status error 로 돌려준다 */
export async function fetchPatentLookup(no: string): Promise<PatentLookup> {
  const fail = (reason?: string): PatentLookup => ({ bizno: no, status: STATIC && CORP_API ? "error" : "off", applicants: [], items: [], total: 0, checkedAt: new Date().toISOString(), reason });
  if (!STATIC || !CORP_API) return fail();
  try {
    const r = await fetch(`${CORP_API}?${new URLSearchParams({ patents: no })}`);
    return (await r.json()) as PatentLookup;
  } catch { return fail(); }
}

/** 사업자정보설정에 저장한 특허 목록을 조회 결과 모양으로 (자동 조회가 안 될 때 쓴다) */
export function savedPatentLookup(bizno: string, p: BizProfile | null | undefined): PatentLookup | null {
  if (!p?.patents?.length) return null;
  const at = p.patentCheckedAt ?? p.savedAt ?? "";
  const day = at ? new Date(at).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul" }) : "";
  return { bizno, status: "ok", applicants: [], items: p.patents, total: p.patents.length, checkedAt: at, reason: `${day ? `${day} 조회해 ` : ""}사업자정보설정에 저장한 목록` };
}

/** 사업자등록번호로 국세청·나라장터·금융위원회 기업 정보를 한 번에 조회한다 (입찰점수 예측 1단계와 공용) */
export async function fetchCorp(no: string): Promise<CorpLookup> {
  if (!CORP_API) throw new Error("기업 조회 서버에 연결할 수 없습니다.");
  const r = await fetch(`${CORP_API}?bizno=${no}`);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "조회에 실패했습니다.");
  return j as CorpLookup;
}
export const CORP_LOOKUP_ON = !!CORP_API;

/** 정적 배포는 빌드 때 공고별로 만들어 둔 파일(첨부 목록 + 첨부에서 추출한 평가표)을, 서버 배포는 나라장터 첨부 목록을 바로 조회한다 */
async function loadBidDocs(bid: Bid): Promise<BidDocs> {
  const url = STATIC
    ? `${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/attachments/${encodeURIComponent(bid.id)}.json`
    : `/api/premium/attachments?${new URLSearchParams({ no: bid.bidNtceNo, ord: bid.bidNtceOrd, biz: bid.bizType ?? "용역" })}`;
  const r = await fetch(url);
  if (!r.ok) return { files: [] };
  const j = await r.json();
  return Array.isArray(j) ? { files: j } : j;
}

type AiRead = "idle" | "reading" | "done" | "none" | "fail";

/** 입찰점수 예측 저장 (src/lib/predSave.ts): 공고 공용 결과 */
interface PredCommon { v: 1; bid: Bid; docs: BidDocs; analysis: AwardAnalysis | null; aiRead: AiRead; nuriRaw?: NuriBid; d2bRaw?: D2bBid }
/** 입찰점수 예측 저장: 회원이 넣은 값과 그때 점수 */
interface PredMine {
  v: 1; co: CompanyInput; sheet: EvalSheet | null; perfEok: string; manualPerf: number; patentOff: string[]; patentExtra: number;
  members: JointMember[]; corp?: CorpLookup; total?: number; max?: number; passed?: boolean;
}
type SavedPred = SavedPrediction<PredCommon, PredMine>;
/** 저장할지 판단하는 값: 회원이 넣은 값만 (자동 조회 값이 늦게 와도 다시 저장하지 않는다) */
const predSig = (m: Pick<PredMine, "co" | "sheet" | "perfEok" | "manualPerf" | "patentOff" | "patentExtra" | "members">) =>
  JSON.stringify([m.co, m.sheet, m.perfEok, m.manualPerf, m.patentOff, m.patentExtra, m.members]);

/**
 * 규칙 파서가 배점표를 못 읽은 공고: 중계 서버에 AI 판독을 부탁한다 (서버가 빌드 때 만든 본문으로 Claude를 부르고 결과를 캐시한다).
 * 처음 읽는 공고는 10~30초 걸리고, 같은 공고는 캐시에서 바로 온다.
 */
async function loadAiSheet(bid: Bid): Promise<{ sheet: EvalSheet | null; notice?: NoticeCriteria; quant?: BidDocs["quant"] }> {
  const r = await fetch(`${CORP_API}?${new URLSearchParams({ aisheet: bid.id })}`);
  if (!r.ok) throw new Error(`배점표 판독 ${r.status}`);
  // 빌드가 첨부를 다 읽지 못한 공고는 중계 서버가 공고서 문장 기준(통과점수·하한율 등)과 정량평가 표도 함께 읽어 준다
  const j = (await r.json()) as { status: string; sheet?: EvalSheet; notice?: NoticeCriteria; quant?: BidDocs["quant"]; facts?: AiFacts };
  const extra = { notice: withFacts(j.notice, j.facts), quant: j.quant };
  if (j.status !== "ok" || !j.sheet) return { sheet: null, ...extra };
  // 예전에 저장된 판독 결과의 제목·메모에 남은 'AI 판독' 표기를 지운다
  const clean = (s: string) => s.replace(/\s*\(AI 판독\)/g, "").replace(/^AI 판독:\s*/, "배점표 원문: ");
  return { sheet: { ...j.sheet, title: clean(j.sheet.title), notes: j.sheet.notes.map(clean) }, ...extra };
}

/**
 * 배점표 해석 확인: 화면이 쓰는 원문 평가표를 중계 서버에 보내 공고 본문과 맞춰 보고, 바로잡을 항목을 받는다 (src/lib/nara/sheetVerify.ts).
 * 공고당 한 번 묻고 서버가 결과를 저장한다. 실패하거나 75초 안에 답이 없으면 null (화면은 규칙 점검 메모만 남긴다)
 */
/** 범위 표기: 양 끝이 같으면 한 값만 (0~0% → 0%) */
const pctRange = (low: number, high: number) => (low === high ? `${low}%` : `${low}~${high}%`);

async function verifySheet(bid: Bid, sheet: EvalSheet): Promise<{ patches: SheetPatch[]; unresolved: SheetIssue[] } | null> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 75000);
    const r = await fetch(`${CORP_API}?${new URLSearchParams({ sheetverify: bid.id })}`, {
      method: "POST", headers: { "Content-Type": "text/plain" }, signal: ctl.signal,
      body: JSON.stringify({ bid: { title: bid.title, contractMethod: bid.contractMethod, agency: bid.agency }, sheet: { method: sheet.method, title: sheet.title, items: sheet.items } }),
    });
    clearTimeout(timer);
    if (!r.ok) return null;
    const j = (await r.json()) as { status: string; patches?: SheetPatch[]; unresolved?: SheetIssue[] };
    return j.status === "ok" ? { patches: j.patches ?? [], unresolved: j.unresolved ?? [] } : null;
  } catch {
    return null;
  }
}

/** 공고서 기준 문장: 규칙으로 찾은 값을 먼저 쓰고, 못 찾은 값(기준금액·하한율)만 판독 값으로 채운다. 실적 인정 문장은 합친다 */
function withFacts(notice: NoticeCriteria | undefined, facts: Partial<NoticeCriteria> | undefined): NoticeCriteria | undefined {
  if (!facts) return notice;
  const n: NoticeCriteria = { ...(notice ?? {}) };
  if (!n.refAmount && facts.refAmount) n.refAmount = facts.refAmount;
  if (!n.lowerLimit && facts.lowerLimit) n.lowerLimit = facts.lowerLimit;
  if (!n.pass && facts.pass) n.pass = facts.pass;
  if (facts.recognition?.length) n.recognition = [...new Set([...(n.recognition ?? []), ...facts.recognition])];
  if (!n.reqs && facts.reqs) n.reqs = facts.reqs;
  if (!n.qualify && facts.qualify) n.qualify = facts.qualify;
  if (!n.standard && facts.standard) n.standard = facts.standard;
  if (!n.tier && facts.tier) n.tier = facts.tier;
  if (!n.trustRange && facts.trustRange) n.trustRange = facts.trustRange;
  if (!n.financeBase && facts.financeBase) n.financeBase = facts.financeBase;
  if (!n.smeExempt && facts.smeExempt) n.smeExempt = facts.smeExempt;
  return n;
}

/**
 * 같은 사업인지 애매한 과거 낙찰 후보가 있으면 중계 서버에 확인을 부탁해 같은 사업으로 확인된 것만 이력에 넣는다.
 * 묶음 공고(따로 맡는 업무를 함께 뽑는 공고)면 업무별로 나눈 낙찰도 함께 받는다.
 * 실패하거나 12초 안에 답이 없으면 확실한 이력만 쓴다.
 */
async function confirmRelated(bid: Bid, a: AwardAnalysis | null): Promise<AwardAnalysis | null> {
  if ((!a?.maybe?.length && !a?.related?.rows?.length) || !STATIC || !CORP_API) return a;
  try {
    const ctl = new AbortController();
    // 처음 판정은 10~30초 걸릴 수 있다: 일찍 끊으면 확인 전 목록으로 계산돼 다시 계산할 때마다 결과가 달라진다
    const timer = setTimeout(() => ctl.abort(), 45000);
    const r = await fetch(`${CORP_API}?${new URLSearchParams({ relate: bid.id })}`, { signal: ctl.signal });
    clearTimeout(timer);
    if (!r.ok) return a;
    const j = (await r.json()) as { status: string; same?: string[]; kind?: string[]; parts?: string[]; partOf?: Record<string, number> };
    if (j.status !== "ok") return a;
    let out = withParts(a, j.parts, j.partOf);
    out = j.same?.length ? withConfirmed(out, j.same, a.subject?.postedAt ?? bid.postedAt.slice(0, 10)) : out;
    if (j.kind) out = withKind(out, j.kind);
    return out;
  } catch {
    return a;
  }
}

/**
 * 참가 예상 기업 확인: 중계 서버가 후보 업체마다 등록 업종·낙찰 이력을 붙여 이 공고의 일을 하는 것이 분명한 업체만 알려 준다.
 * 같은 사업 업체와 그 업체들만 목록에 남긴다 (analysis.likelyOk). 서버에 못 닿거나 판정이 실패하면 목록을 그대로 둔다
 */
function confirmLikely(bid: Bid, a: AwardAnalysis | null): Promise<LikelyAnswer | null> | null {
  if (!a || !STATIC || !CORP_API || !(likelyToCheck(a).length || a.history?.length)) return null;
  return askLikely(`${CORP_API}?${new URLSearchParams({ likelycheck: bid.id, method: bid.contractMethod ?? "", ...(bid.lowerLimitRate ? { floor: String(bid.lowerLimitRate) } : {}) })}`);
}

/** 참가 예상 기업 확인 결과: 남길 업체와 업체별 예상 투찰률·제안 수준 판단 */
interface LikelyAnswer { ok: string[]; est?: Record<string, LikelyEst> }

async function askLikely(url: string, body?: string): Promise<LikelyAnswer | null> {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 75000);
    const r = await fetch(url, { signal: ctl.signal, ...(body ? { method: "POST", headers: { "Content-Type": "text/plain" }, body } : {}) });
    clearTimeout(timer);
    if (!r.ok) return null;
    const j = (await r.json()) as { status: string; ok?: string[]; est?: Record<string, LikelyEst> };
    return j.status === "ok" && Array.isArray(j.ok) ? { ok: j.ok, est: j.est } : null;
  } catch {
    return null;
  }
}

/** 전년도 낙찰률 통계: 정적 배포는 빌드 때 만든 파일, 서버 배포는 같은 경로의 라우트 */
async function loadAwardStats(): Promise<AwardStats | null> {
  const r = await fetch(`${STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : ""}/award-stats.json`);
  return r.ok ? r.json() : null;
}

const KIND_LABEL: Record<ItemKind, string> = {
  performance: "실적",
  credit: "신용·경영상태",
  price: "입찰가격",
  years: "업력",
  staff: "기술인력",
  bonus: "신뢰도 가감점(신인도)",
  qualitative: "정성평가",
  other: "기타",
  capability: "사업수행능력",
  plan: "이행계획·확약",
  finance: "재무비율",
  techGrade: "기술등급",
};

/** 사업자번호 조회로 처음 채운 값과 그 출처. 고객이 바꾸면 '수정됨'으로 보여 준다 */
type FactKey = "years" | "employees" | "equityRatio" | "creditGrade";
interface AutoFact { value: number | string; from: string }
type AutoFacts = Partial<Record<FactKey, AutoFact>>;

/** 조회한 기업 정보에서 공공데이터로 얻을 수 있는 점수 계산 값(업력·종업원 수·자기자본비율)과 그 출처 */
function corpFacts(c: CorpLookup): AutoFacts {
  const opened = c.nara?.openedAt ?? c.fsc?.establishedAt ?? c.openedAt;
  const fin = c.finance.find((f) => f.equity !== undefined && f.assets);
  const equityRatio = fin && fin.assets ? Math.round(((fin.equity ?? 0) / fin.assets) * 1000) / 10 : undefined;
  const facts: AutoFacts = {};
  if (opened) facts.years = { value: yearsSince(opened), from: `${c.nara?.openedAt ? "나라장터 개업일" : "금융위원회 설립일"} ${opened.slice(0, 10)}` };
  if (c.employees !== undefined) facts.employees = { value: c.employees, from: c.nara?.employees !== undefined ? "나라장터 조달업체 정보" : "금융위원회 기업기본정보" };
  if (equityRatio !== undefined && fin) facts.equityRatio = { value: equityRatio, from: `금융위원회 ${fin.year} ${fin.basis} 재무제표` };
  return facts;
}

/**
 * 점수 계산에 쓰는 업체 값. 나라장터 3단계 흐름(NaraPredictFlow)은 이 상태를 흐름 쪽에 두어
 * 공고를 고르기 전 1단계에서 입력하고, 공고를 고르거나 바꿔도 값이 그대로 남게 한다 (사용자 요청 2026-11-30).
 */
export interface CompanyStore {
  co: CompanyInput;
  setCo: Dispatch<SetStateAction<CompanyInput>>;
  auto: AutoFacts;
  setAuto: Dispatch<SetStateAction<AutoFacts>>;
  perfEok: string;
  setPerfEok: (v: string) => void;
  manualPerf: number;
  setManualPerf: (v: number) => void;
  creditMsg: string;
  setCreditMsg: (v: string) => void;
  /** 자동 값을 마지막으로 채운 사업자번호 */
  filledFor: string;
  /** 조회한 기업 정보로 업력·종업원 수·자기자본비율을 1차로 채운다 */
  fill: (c: CorpLookup) => AutoFacts;
}

export function useCompanyStore(): CompanyStore {
  const [co, setCo] = useState<CompanyInput>(EMPTY_COMPANY);
  const [auto, setAuto] = useState<AutoFacts>({});
  const [perfEok, setPerfEok] = useState("");
  const [manualPerf, setManualPerf] = useState(0);
  const [creditMsg, setCreditMsg] = useState("");
  const [filledFor, setFilledFor] = useState("");
  const fill = useCallback((c: CorpLookup) => {
    const facts = corpFacts(c);
    setAuto(facts);
    setCo((prev) => ({
      ...prev,
      corpName: c.corpName ?? prev.corpName,
      bizno: c.bizno,
      years: facts.years ? Number(facts.years.value) : prev.years,
      employees: facts.employees ? Number(facts.employees.value) : prev.employees,
      equityRatio: facts.equityRatio ? Number(facts.equityRatio.value) : prev.equityRatio,
      unset: withoutUnset(prev.unset, [facts.years && "years", facts.employees && "employees"]),
    }));
    setFilledFor(c.bizno);
    return facts;
  }, []);
  return { co, setCo, auto, setAuto, perfEok, setPerfEok, manualPerf, setManualPerf, creditMsg, setCreditMsg, filledFor, fill };
}

/** 값이 정해진 칸을 '아직 모름' 목록에서 뺀다 */
function withoutUnset(unset: CompanyFactKey[] | undefined, keys: (CompanyFactKey | false | undefined | null | 0 | "")[]): CompanyFactKey[] | undefined {
  if (!unset?.length) return unset;
  const next = unset.filter((k) => !keys.includes(k));
  return next.length ? next : undefined;
}

/** 마이페이지 사업자정보설정에 저장한 값으로 덮어 쓴다 (기업 조회로 자동 값을 채운 뒤에 부른다) */
export function applyBizProfile(store: CompanyStore, p0: BizProfile | null | undefined) {
  if (!p0) return;
  const p = withoutSampleValues(p0);
  store.setCo((c) => ({
    ...c,
    unset: withoutUnset(c.unset, [p.years !== null && "years", p.employees !== null && "employees", p.techStaff !== null && "techStaff", !!p.creditGrade && "creditGrade"]),
    ...(p.years !== null ? { years: p.years } : {}),
    ...(p.employees !== null ? { employees: p.employees } : {}),
    ...(p.techStaff !== null ? { techStaff: p.techStaff } : {}),
    ...(p.creditGrade ? { creditGrade: p.creditGrade as CreditGrade | "없음" } : {}),
    ...(p.smallFirm !== null ? { smallFirm: p.smallFirm } : {}),
    ...(p.trustItems ? { trustItems: [...p.trustItems] } : {}),
  }));
  store.setPerfEok(p.perfEok);
  store.setManualPerf(Math.round((Number(p.perfEok) || 0) * 1e8));
}

/** 지금 입력 값을 저장할 모양으로. 업력·종업원 수는 자동 값과 같으면 저장하지 않는다 */
export function bizProfileOf(store: CompanyStore): BizProfile {
  const { co, auto } = store;
  // 아직 넣지 않은 칸은 저장하지 않는다 (예시 값이 회사 값처럼 저장되지 않게)
  const no = (k: CompanyFactKey) => !!co.unset?.includes(k);
  return {
    years: no("years") || (auto.years && Number(auto.years.value) === co.years) ? null : co.years,
    employees: no("employees") || (auto.employees && Number(auto.employees.value) === co.employees) ? null : co.employees,
    techStaff: no("techStaff") ? null : co.techStaff,
    perfEok: store.perfEok,
    creditGrade: no("creditGrade") ? null : co.creditGrade,
    smallFirm: co.smallFirm,
    trustItems: [...(co.trustItems ?? [])],
  };
}

/** 저장한 예측 입력값에 사업자정보설정 값을 덮어 쓴 결과 */
type BizUpdate = Pick<PredMine, "co" | "perfEok" | "manualPerf" | "patentOff" | "patentExtra">;

/**
 * 저장한 예측 입력값(m)을 사업자정보설정(p) 값으로 바꾼 결과. 바뀌는 값이 없으면 null.
 * applyBizProfile 과 같은 칸만 바꾼다: 업력·종업원 수(저장 안 했으면 지금 자동 값)·기술인력·신용등급·소기업 여부·신뢰도 가감점·직접 추가 실적·특허
 */
function bizUpdateOf(m: PredMine, p0: BizProfile, auto: AutoFacts): BizUpdate | null {
  const p = withoutSampleValues(p0);
  const autoNum = (f?: AutoFact) => (f && Number.isFinite(Number(f.value)) ? Number(f.value) : null);
  const co: CompanyInput = {
    ...m.co,
    years: p.years ?? autoNum(auto.years) ?? m.co.years,
    employees: p.employees ?? autoNum(auto.employees) ?? m.co.employees,
    unset: withoutUnset(m.co.unset, [
      (p.years ?? autoNum(auto.years)) !== null && "years", (p.employees ?? autoNum(auto.employees)) !== null && "employees",
      p.techStaff !== null && "techStaff", !!p.creditGrade && "creditGrade",
    ]),
    ...(p.techStaff !== null ? { techStaff: p.techStaff } : {}),
    ...(p.creditGrade ? { creditGrade: p.creditGrade as CreditGrade | "없음" } : {}),
    ...(p.smallFirm !== null ? { smallFirm: p.smallFirm } : {}),
    ...(p.trustItems ? { trustItems: [...p.trustItems] } : {}),
  };
  const next: BizUpdate = {
    co,
    perfEok: p.perfEok,
    manualPerf: Math.round((Number(p.perfEok) || 0) * 1e8),
    patentOff: [...(p.patentOff ?? [])].sort(),
    patentExtra: p.patentExtra ?? 0,
  };
  const sortT = (c: CompanyInput) => ({ ...c, trustItems: [...(c.trustItems ?? [])].sort() });
  const sig = (x: BizUpdate) => JSON.stringify([sortT(x.co), x.perfEok, x.manualPerf, [...x.patentOff].sort(), x.patentExtra]);
  const before: BizUpdate = { co: m.co, perfEok: m.perfEok ?? "", manualPerf: m.manualPerf ?? 0, patentOff: m.patentOff ?? [], patentExtra: m.patentExtra ?? 0 };
  return sig(next) === sig(before) ? null : next;
}

function BizUpdateDialog({ onCancel, onOk }: { onCancel: () => void; onOk: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-ink-900/40 px-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="biz-up-q" aria-describedby="biz-up-d" className="card w-full max-w-md p-6 shadow-lift">
        <p id="biz-up-q" className="text-lg font-bold leading-snug">사업자정보가 업데이트되었습니다.<br />업데이트된 내용으로 적용하시겠습니까?</p>
        <p id="biz-up-d" className="mt-2 text-sm leading-relaxed text-ink-500">이 예측을 저장한 뒤 마이페이지 사업자정보설정이 바뀌었습니다. 확인을 누르면 바뀐 입찰 기업 정보로 점수를 다시 계산해 저장하고, 취소를 누르면 저장한 예측 결과를 그대로 보여 드립니다.</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button type="button" onClick={onCancel} className="btn-ghost">취소</button>
          <button ref={ok} type="button" onClick={onOk} className="btn-mint">확인</button>
        </div>
      </div>
    </div>
  );
}

/** 증빙 기준: 이 값을 무엇으로 확인하는지 */
const EVIDENCE: Record<string, string> = {
  years: "사업자등록증 개업일 또는 법인등기부 설립일",
  employees: "4대 보험 가입자 명부 (심사기준일 기준)",
  techStaff: "자격증 사본과 재직증명 (공고 분야 기술인력)",
  creditGrade: "신용평가등급확인서 (입찰공고일 전 평가, 유효기간 안의 등급)",
  pqScore: "사업수행능력 평가 결과 (발주기관 PQ 심사점수)",
  techGrade: "기술등급 확인서 (중소기업기술정보진흥원 등)",
  equityRatio: "최근 결산 재무제표 (자기자본 ÷ 총자산)",
  currentRatio: "최근 결산 재무제표 (유동자산 ÷ 유동부채)",
  smallFirm: "소기업·소상공인 확인서 또는 창업기업 확인서",
  perf: "실적증명서 (발주기관 발급, 공고의 인정 기간·동등이상 기준)",
};

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : 0);

/** 실제 공고·낙찰 결과와 기준표를 대조한 결과 (scripts/score/validate.ts) */
interface Validation {
  builtAt: string;
  period: { notices: [string, string]; awards: [string, string] };
  total: { notices: number; lwltCompared: number; lwltMatched: number; winners: number; winnersInside: number };
  byKind: Record<string, Validation["total"]>;
}
async function loadValidation(): Promise<Validation | null> {
  const r = await fetch(`${STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : ""}/score-validation.json`);
  return r.ok ? r.json() : null;
}

/**
 * source "nuri": 민간 예측(/premium/nuri). 누리장터 민간 공고 중 첨부 배점표를 읽은 공고만 고를 수 있고,
 * 낙찰 저장소·배점표 즉석 판독·기준표 검증은 나라장터 자료라 쓰지 않는다. 낙찰 결과 대신 지난 민간 개찰 1순위 투찰률을 보여 준다.
 */
/**
 * flow: 나라장터 입찰 예측의 3단계 흐름(NaraPredictFlow). 1단계에서 조회한 기업과 2단계에서 고른 공고를 받아
 * 3단계 '입찰 점수 예측'만 그린다. 공고 검색·기업 조회 칸은 숨기고, 다른 공고는 onRepick 으로 2단계로 돌아가 고른다.
 */
export interface PredictFlow {
  corp: CorpLookup;
  bidId: string;
  onRepick: () => void;
  /** 1단계 '입찰 기업 조회' 카드 안의 자리. 있으면 '입찰 기업 정보' 입력 칸을 그 자리에 그린다 (사용자 요청 2026-11-30) */
  inputsSlot?: HTMLElement | null;
  /** 2단계 '입찰 공고 선택' 카드 안의 자리. 있으면 평가 기준과 평가표·참가자격·저장·첨부 안내를 그 자리에 그린다 (사용자 요청 2026-12-08) */
  pickSlot?: HTMLElement | null;
  /** 1단계에서 입력한 업체 값 */
  store?: CompanyStore;
  /** 2단계(평가 기준·참가자격) 확인이 끝나기 전에는 true: 흐름이 3단계 카드를 숨긴다 (위에서 아래로 단계별로 보여 주기) */
  onHold?: (hold: boolean) => void;
}

export function ScorePredictor({ source = "nara", flow }: { source?: "nara" | "nuri" | "d2b"; flow?: PredictFlow } = {}) {
  const NURI = source === "nuri";
  // 국방전자조달(/premium/d2b): 첨부 배점표가 없어 공고 상세의 낙찰하한율·추정가격으로 고른 기준표로 추정한다. 낙찰 저장소 대신 방위사업청 개찰 1순위
  const D2B = source === "d2b";
  /** 나라장터가 아닌 출처: 낙찰 저장소·즉석 판독·기준표 검증을 쓰지 않는다 */
  const PRIV = NURI || D2B;
  const sp = useSearchParams();
  const nara = useBids(!PRIV);
  const nuri = useNuriPredict(NURI);
  const d2b = useD2bPredict(D2B);
  const bids = NURI ? nuri.data?.bids ?? null : D2B ? d2b.data?.bids ?? null : nara.bids;
  const error = NURI ? nuri.error : D2B ? d2b.error : nara.error;
  const [ownBidId, setBidId] = useState<string | null>(flow ? null : sp.get("bid"));
  const bidId = flow ? flow.bidId : ownBidId;
  const [query, setQuery] = useState("");
  /** 고객이 항목을 고치거나 더한 평가표. 없으면 공고 기준으로 만든 평가표를 쓴다 */
  const [sheet, setSheet] = useState<EvalSheet | null>(null);
  const localStore = useCompanyStore();
  const store = flow?.store ?? localStore;
  /** 로그인 회원이 마이페이지 사업자정보설정에 저장한 값 (자기 회사를 조회했을 때만 쓴다) */
  const account = useAccount();
  const savedBiz = account.status === "in" ? { bizno: account.bizno, biz: account.member?.biz } : null;
  const { co, setCo, perfEok, setPerfEok, creditMsg, setCreditMsg, manualPerf, setManualPerf, auto, setAuto } = store;
  // 흐름에서 받은 업체 값은 앞 공고의 투찰률·기준비율·신뢰도 가감점 선택이 남아 있을 수 있어, 공고마다 처음 값으로 되돌린다
  useEffect(() => {
    if (!flow?.store) return;
    setCo((c) => ({ ...c, bidRate: DEFAULT_COMPANY.bidRate, rivalRate: DEFAULT_COMPANY.rivalRate, equityBase: DEFAULT_COMPANY.equityBase, currentBase: DEFAULT_COMPANY.currentBase, trustItems: DEFAULT_COMPANY.trustItems }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [bizno, setBizno] = useState("");
  const [corpMsg, setCorpMsg] = useState("");
  const [corp, setCorp] = useState<CorpLookup | null>(null);
  const [corpLoading, setCorpLoading] = useState(false);
  /** 사업자번호 조회가 끝난 번호: 이때만 낙찰 이력을 조회한다 */
  const [perfBizno, setPerfBizno] = useState("");
  const [autoPerf, setAutoPerf] = useState<PerfSummary>({ amount: 0, count: 0 });
  /** 신뢰도 가감점 항목 중 API로 확인한 것 */
  const [trustAuto, setTrustAuto] = useState<Record<string, TrustAuto>>({});
  /** 기업 특허 (KIPRIS Plus): 공고 배점표에 특허 항목이 있을 때만 조회한다 */
  const [patentRes, setPatentRes] = useState<PatentLookup | null>(null);
  const [patentLoading, setPatentLoading] = useState(false);
  const [patentOff, setPatentOff] = useState<Set<string>>(new Set());
  const [patentExtra, setPatentExtra] = useState(0);
  const onPerf = useCallback((s: PerfSummary) => setAutoPerf((p) => (p.amount === s.amount && p.count === s.count && !p.pending === !s.pending ? p : s)), []);

  // 저장한 예측 결과 (로그인 회원): 공고를 고르면 먼저 확인하고, 있으면 저장 당시 자료·입력값으로 보여 준다.
  // 마감된 공고도 저장 결과가 있으면 마감일 기준 3개월 동안 다시 볼 수 있다
  const SRC = source;
  const predKey = bidId ? `${SRC}:${bidId}` : null;
  const [saved, setSaved] = useState<{ k: string; s: SavedPred | null } | null>(null);
  useEffect(() => {
    if (!predKey) return;
    if (!predSaveOn()) { setSaved({ k: predKey, s: null }); return; }
    let alive = true;
    setSaved(null);
    loadPrediction<PredCommon, PredMine>(predKey).then((s) => { if (alive) setSaved({ k: predKey, s: s?.common?.v === 1 && s.mine?.v === 1 ? s : null }); });
    return () => { alive = false; };
  }, [predKey]);
  const savedReady = !predKey || saved?.k === predKey;
  const savedPred = saved && saved.k === predKey ? saved.s : null;
  const savedCommon = savedPred?.common ?? null;

  const pickedBid: Bid | undefined = useMemo(() => {
    if (!bids) return undefined;
    // 미리 고르지 않는다: 사용자가 검색해서 고른 공고(또는 공고 상세에서 넘어온 공고)만 쓴다
    // 저장한 결과가 있으면 저장 당시 공고 자료로 보여 준다 (마감되어 목록에 없어도)
    if (savedCommon?.bid) return savedCommon.bid;
    return bidId ? findBidById(bids, bidId) : undefined;
  }, [bids, bidId, savedCommon]);
  // 무료 체험: 공개 경쟁 공고를 고르면 1건 차감(이미 분석한 공고는 그대로). 체험 건수를 넘으면 분석을 열지 않는다
  // 저장한 결과를 다시 보는 것은 새로 세지 않는다 (저장 결과를 확인한 뒤에 센다)
  const trialKey = pickedBid && methodProfile(pickedBid).open && savedReady && !savedPred ? `${SRC}:${pickedBid.id}` : null;
  const trial = useUsage(trialKey, pickedBid?.title);
  const trialLocked = !!pickedBid && trial?.status === "locked";
  const bid: Bid | undefined = trialLocked || (trialKey && !trial) || !savedReady ? undefined : pickedBid;
  const pickTrial = (e: TrialEntry) => {
    const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
    if (e.k.startsWith(`${SRC}:`)) setBidId(e.k.slice(SRC.length + 1));
    else if (e.k.startsWith("d2b:")) window.location.href = `${base}/premium/d2b?bid=${encodeURIComponent(e.k.slice(4))}#predict`;
    else if (e.k.startsWith("apt:")) window.location.href = `${base}/premium/apt?bid=${encodeURIComponent(e.k.slice(4))}#predict`;
    else window.location.href = `${base}/premium${e.k.startsWith("nuri:") ? "/nuri" : ""}?bid=${encodeURIComponent(e.k.slice(5))}#predict`;
  };
  // 민간 공고: 원래 공고(배정예산·기준금액 구분)와 같은 업무·낙찰방법의 지난 개찰 1순위 투찰률
  const nuriRaw = NURI && bid ? savedCommon?.nuriRaw ?? nuri.data?.raw[bid.id] : undefined;
  const nuriRate = NURI ? nuriRateOf(nuri.data?.rates ?? [], nuriRaw) : undefined;
  // 3-3 투찰률 분석: 공고 상세 '투찰률 분석 · 투찰금액'과 같은 표본 묶음
  const nuriFirst = useMemo(() => {
    const t = NURI && nuriRaw ? nuriRateTier(nuri.data?.results ?? [], nuriRaw) : undefined;
    return t && nuriRaw ? { label: t.label, seed: nuriRaw.no, samples: t.rows.map((r) => [r.openedAt.slice(0, 10), r.ranks[0].rate!] as [string, number]) } : undefined;
  }, [NURI, nuriRaw, nuri.data]);
  const d2bRaw = D2B && bid ? savedCommon?.d2bRaw ?? d2b.data?.raw[bid.id] : undefined;
  const d2bRate = D2B ? d2bRateOf(d2b.data?.results ?? [], d2bRaw) : undefined;
  // 같은 사업 지난 개찰 (기관 5년 개찰 기록에서 찾음, lib/srcSame.ts). 첫 줄이 이 공고의 직전 개찰
  const samePast = useSameProject(D2B ? "d2b" : NURI ? "nuri" : undefined, bid && (D2B ? d2bRaw : nuriRaw) ? { no: bid.bidNtceNo, title: bid.title, agency: bid.agency, base: bid.baseAmount || undefined } : undefined);
  const amountLabel = NURI ? nuriAmountLabel(nuriRaw) : D2B && d2bRaw && !d2bRaw.base ? (d2bRaw.budget ? "예산금액" : "추정가격") : "기초금액";
  // 사업자번호를 조회했으면 그 번호로 쓴 체험 건수도 중계 서버에서 맞춘다 (다른 브라우저에서 쓴 공고 포함)
  // 가입한 사업자번호가 있으면 조회 전에도 그 번호로 센다. 조회 칸에도 미리 넣어 둔다
  const [memberNo, setMemberNo] = useState<string | undefined>();
  useEffect(() => {
    const m = readMember();
    if (!m || flow) return;
    setMemberNo(m.bizno);
    setBizno((v) => v || `${m.bizno.slice(0, 3)}-${m.bizno.slice(3, 5)}-${m.bizno.slice(5)}`);
    // 새로고침한 뒤에는 회원 정보를 서버에서 받은 다음에 채워진다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.status === "in" ? account.bizno : ""]);
  const corpNo = corp?.bizno ?? memberNo;
  useEffect(() => {
    if (STATIC && CORP_API && corpNo && trialKey && trial?.status === "ok" && !trial.server && !trial.off) syncTrialServer(CORP_API, corpNo, trialKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [corpNo, trialKey]);

  // 수의시담·지명경쟁처럼 정해진 업체만 참가하는 공고는 평가점수를 예측하지 않는다
  const profile = useMemo(() => (bid ? methodProfile(bid) : undefined), [bid]);
  const closedBid = !!profile && !profile.open;

  // 공고를 고르면 첨부 목록과, 첨부에서 미리 추출해 둔 평가표를 불러온다 (없으면 표준 평가표)
  const [docs, setDocs] = useState<BidDocs | null>(null);
  const [aiRead, setAiRead] = useState<AiRead>("idle");
  // 배점표 해석 확인 (원문 평가표를 공고 본문과 맞춰 봄): checking 동안은 결과 저장을 미룬다
  const [sheetCheck, setSheetCheck] = useState<"idle" | "checking" | "done">("idle");
  // 공고의 낙찰방법 세부·낙찰하한율·추정가격으로 그 공고에 맞는 기준표를 고른다
  const basis = docs?.qual?.basis;
  const template = useMemo(() => (bid ? templateSheet(bid, basis) : null), [bid, basis]);
  // 이 공고의 평가표: 공고 원문 배점표 > 공고서에 적힌 기준(통과점수·적용 기준·하한율·기준비율·실적 인정 범위) > 기준표
  const bidCriteria = useMemo(() => (bid && docs ? bidSheet(bid, basis, { extracted: docs.sheet, notice: docs.notice, quant: docs.quant, trusted: NURI }) : null), [bid, docs, basis]);
  // 민간 공고는 기준표가 없어 공고 원문 배점표(규칙 파서 또는 판독)를 읽었을 때만 계산한다
  const active = sheet ?? (NURI ? (docs?.sheet ? bidCriteria : null) : bidCriteria ?? template);
  // 원문 배점표로 계산하는 공고: 해석(등급별 점수·구간·항목 종류)을 공고 본문과 한 번 맞춰 보고, 틀린 항목은 바로잡는다.
  // 기준표에 맞춰 보탠 값까지 포함한 평가표(bidCriteria)를 보내고, 고칠 점은 첨부에서 읽은 평가표(docs.sheet)에 같은 id 로 반영한다
  useEffect(() => {
    const ex = docs?.sheet;
    if (!bid || !ex || ex.checked || !bidCriteria || bidCriteria.source !== "extracted" || savedCommon || aiRead === "reading") return;
    const issues = sheetIssues(bidCriteria);
    if (!STATIC || !CORP_API) { setDocs((d) => (d && d.sheet === ex ? { ...d, sheet: noteIssues(ex, issues) } : d)); return; }
    let alive = true;
    setSheetCheck("checking");
    verifySheet(bid, bidCriteria).then((v) => {
      if (!alive) return;
      setDocs((d) => {
        if (!d || d.sheet !== ex) return d;
        let next = v ? applySheetPatches(ex, v.patches) : noteIssues(ex, issues);
        if (v?.unresolved.length) next = noteIssues(next, v.unresolved);
        return { ...d, sheet: next };
      });
      setSheetCheck("done");
    });
    return () => { alive = false; setSheetCheck("idle"); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid, docs?.sheet, bidCriteria, aiRead]);
  // 공고서에 경영상태 기준비율이 있으면 입력 칸 기본값으로 쓴다
  const finBase = active?.financeBase;
  useEffect(() => {
    if (!finBase) return;
    setCo((c) => ({ ...c, equityBase: finBase.equity ?? c.equityBase, currentBase: finBase.current ?? c.currentBase }));
  }, [finBase]);
  // 투찰률 기본값이 이 공고의 낙찰하한율보다 낮으면 기준표의 기준 투찰률(가격 만점 지점)로 옮긴다
  const floorRate = active?.lowerLimit;
  const baseRate = active?.price?.base;
  useEffect(() => {
    if (floorRate === undefined) return;
    setCo((c) => (c.bidRate < floorRate ? { ...c, bidRate: Math.max(floorRate, baseRate ?? floorRate) } : c));
  }, [floorRate, baseRate]);
  const [validation, setValidation] = useState<Validation | null>(null);
  useEffect(() => {
    if (PRIV) return;
    let alive = true;
    loadValidation().then((v) => alive && setValidation(v)).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!bid) return;
    let alive = true;
    setDocs(null);
    setSheet(null);
    setAiRead("idle");
    if (!methodProfile(bid).open) return;
    // 저장한 예측 결과: 저장 당시 첨부 자료·평가표를 그대로 쓴다
    if (savedCommon) {
      setDocs(savedCommon.docs ?? { files: [] });
      setAiRead(savedCommon.aiRead === "reading" ? "idle" : savedCommon.aiRead ?? "idle");
      return;
    }
    // 국방전자조달: 첨부가 없어 공고 상세 값(하한율·추정가격·면허·지역)만 쓴다. 평가표는 기준표로 추정
    if (D2B) { setDocs(d2b.data?.docs[bid.id] ?? { files: [] }); return; }
    // 민간 공고: 빌드가 읽은 평가표를 그대로 쓴다 (즉석 판독 없음)
    if (NURI) {
      const d: BidDocs = nuri.data?.docs[bid.id] ?? { files: [] };
      setDocs(d);
      // 규칙으로 쓸 수 있는 표가 없던 공고: 중계 서버가 빌드 때 만든 판독 입력으로 배점표를 읽는다
      if (!d.sheet && d.ai && STATIC && CORP_API) {
        setAiRead("reading");
        loadAiSheet(bid)
          .then(({ sheet: s, notice }) => {
            if (!alive) return;
            const nd = notice ? { ...d, notice: withFacts(d.notice, notice) } : d;
            if (s) { setDocs({ ...nd, sheet: s, sheetFile: undefined }); setAiRead("done"); } else { if (notice) setDocs(nd); setAiRead("none"); }
          })
          .catch(() => alive && setAiRead("fail"));
      } else if (!d.sheet) setAiRead("none");
      return () => { alive = false; };
    }
    loadBidDocs(bid)
      .then((d) => {
        if (!alive) return;
        setDocs(d);
        // 원문 배점표를 쓸 수 없으면 그 자리에서 읽는다: 판독 입력이 있으면 그 본문으로, 빌드가 첨부를 다 읽지 못했으면 중계 서버가 첨부를 받아서
        // 큰 묶음만 적힌 요약표(정량·정성·가격)는 상세 배점표를 한 번 더 찾는다. 못 찾으면 요약표를 그대로 쓴다
        if (!STATIC || !CORP_API || (d.sheet && adoptable(d.sheet, d.qual?.basis) && !coarseSheet(d.sheet))) return;
        if (!d.ai && (d.read || !d.files.length)) return;
        setAiRead("reading");
        loadAiSheet(bid)
          .then(({ sheet: s, notice, quant }) => {
            if (!alive) return;
            const more = { notice: d.notice ? withFacts(d.notice, notice) : notice, quant: d.quant ?? quant };
            if (s) { setDocs({ ...d, ...more, sheet: s, sheetFile: undefined }); setAiRead("done"); } else { if (notice || quant) setDocs({ ...d, ...more }); setAiRead(d.sheet ? "done" : "none"); }
          })
          .catch(() => alive && setAiRead("fail"));
      })
      .catch(() => alive && setDocs({ files: [] }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid]);

  // 전년도 낙찰률 통계: 고른 공고와 같은 업무·계약방법·금액대의 평균을 예상 최저 경쟁 투찰률 기본값으로 쓴다
  const [awardStats, setAwardStats] = useState<AwardStats | null>(null);
  useEffect(() => {
    if (PRIV) return;
    let alive = true;
    loadAwardStats().then((s) => alive && setAwardStats(s)).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rivalEst = useMemo(() => (bid ? estimateRival(awardStats, bid) : undefined), [awardStats, bid]);

  // 낙찰 결과 분석 (직전 낙찰, 과거 같은 사업 추이, 비슷한 공고): 가격점수 기본값·경쟁 강도·낙찰 가능성에 반영한다
  const [analysis, setAnalysis] = useState<AwardAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [likelyPending, setLikelyPending] = useState(false);
  /** '다시 계산'을 누른 횟수: 단계별로 열어 둔 영역을 처음부터 다시 연다 */
  const [runNo, setRunNo] = useState(0);
  useEffect(() => {
    if (!bid || PRIV) return;
    // 저장한 예측 결과: 저장 당시 낙찰 결과 분석(같은 사업 확인 포함)을 그대로 쓴다
    let alive = true;
    if (savedCommon) {
      const a = savedCommon.analysis ?? null;
      setAnalysis(a);
      setAnalysisLoading(false);
      setLikelyPending(false);
      // 예전에는 참가 예상 기업 확인이 끝나기 전에 저장된 결과가 있었다 (확인 전 빈 목록 likelyOk: []): 확인 결과를 다시 받아 채운다 (서버에 저장된 같은 판단)
      if (a && a.likelyOk && !a.likelyOk.length) {
        const lp = confirmLikely(bid, a);
        if (lp) {
          setLikelyPending(true);
          lp.then((l) => {
            if (!alive) return;
            setAnalysis((cur) => (cur ? (l ? { ...cur, likelyOk: l.ok, likelyEst: l.est } : { ...cur, likelyOk: undefined }) : cur));
            setLikelyPending(false);
          });
        }
      }
      return () => { alive = false; };
    }
    setAnalysis(null);
    setAnalysisLoading(true);
    setLikelyPending(false);
    // 참가 예상 기업 확인은 업체별 판단까지 하느라 20~40초 걸린다. 분석은 먼저 보이고, 확인이 끝날 때까지
    // 참가 예상 기업은 같은 사업 업체만 두고(likelyOk 빈 목록) '확인 중'으로 둔다. 실패하면 목록을 그대로 둔다
    loadAwardAnalysis(bid.id)
      .then((a) => {
        const lp = confirmLikely(bid, a);
        return confirmRelated(bid, a).then((r) => {
          if (!alive) return;
          const wait = !!lp && !!r;
          setAnalysis(r && wait ? { ...r, likelyOk: [] } : r);
          setAnalysisLoading(false);
          if (!wait) return;
          setLikelyPending(true);
          return lp!.then((l) => {
            if (!alive) return;
            setAnalysis((cur) => (cur ? (l ? { ...cur, likelyOk: l.ok, likelyEst: l.est } : { ...cur, likelyOk: undefined }) : cur));
            setLikelyPending(false);
          });
        });
      })
      .catch(() => undefined)
      .finally(() => alive && setAnalysisLoading(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid]);
  const fc = useMemo(() => (bid ? forecast(analysis, bid, floorRate) : {}), [analysis, bid, floorRate]);
  // 협상: 예상 최저 경쟁 투찰률 = 과거 같은 사업·비슷한 공고의 개찰 1위 투찰률 > 같은 기관 유사 공고·같은 조건 평균 낙찰률 > 기본값
  const rivalDefault = fc.rival?.value ?? rivalEst?.rate ?? (NURI && bid?.contractMethod === "협상에 의한 계약" ? nuriRate?.p50 : undefined) ?? (D2B ? d2bRate?.p50 : undefined);
  useEffect(() => {
    setCo((c) => ({ ...c, rivalRate: rivalDefault ? Math.min(100, Math.max(50, Math.round(rivalDefault * 100) / 100)) : DEFAULT_COMPANY.rivalRate }));
  }, [rivalDefault]);
  // 투찰률 기본값 = 3-3 추천 투찰금액 하나 (적격·최저가: 과거 낙찰자 가운데 값 또는 하한율 + 0.25%p, 협상: 예상 최저 경쟁 투찰률)
  const negoNow = isNegoMethod(active?.method);
  const rivalStart = rivalDefault ? Math.min(100, Math.max(50, Math.round(rivalDefault * 100) / 100)) : DEFAULT_COMPANY.rivalRate;
  // 예상 예정가격의 사정율: 3-3에서 '낙찰이 많이 몰린 구간'을 누르면 바꾼다. 공고가 바뀌면 처음 값으로
  const [preSet, setPreSet] = useState<PreRatio | null>(null);
  useEffect(() => { setPreSet(null); }, [bid?.id]);

  // 실적 = 나라장터에서 찾은 유사 낙찰(추정) + 직접 입력(수의계약·민간·하도급 등)
  // 특허 = 특허청 조회 결과에서 고객이 뺀 것을 제외 + 직접 입력
  const coEff = useMemo<CompanyInput>(() => ({
    ...co,
    pastPerformance: autoPerf.amount + manualPerf,
    perfSource: autoPerf.count ? `나라장터 낙찰 ${autoPerf.count}건 추정${manualPerf ? " + 직접 입력" : ""}` : undefined,
    perfWins: autoPerf.wins,
    perfAsOf: bid?.postedAt?.slice(0, 10),
    patents: patentRes && (patentRes.status === "ok" || patentRes.status === "none") ? patentRes.items.filter((p) => !patentOff.has(p.no)) : undefined,
    patentExtra,
    patentAsOf: bid?.postedAt?.slice(0, 10),
  }), [co, autoPerf, manualPerf, patentRes, patentOff, patentExtra, bid?.postedAt]);
  // 공동수급 구성원 (적격심사·공동도급 허용 공고): 실적 합산, 신용·경영상태 지분율 가중
  const [members, setMembers] = useState<JointMember[]>([]);
  useEffect(() => { setMembers([]); }, [bidId]);
  const jointOk = !!bid?.jointContract && active?.method === "적격심사";
  const baseResult = useMemo(() => (active && bid ? (jointOk && members.length ? jointPredict(active, bid, coEff, members) : predict(active, bid, coEff)) : null), [active, bid, coEff, jointOk, members]);
  // 예상 평가점수 항목별 직접 입력: 공고가 바뀌면 지운다
  const [scoreEdits, setScoreEdits] = useState<Record<string, number>>({});
  // 항목별 만점(배점) 직접 입력: 공고가 바뀌면 지운다
  const [maxEdits, setMaxEdits] = useState<Record<string, number>>({});
  useEffect(() => { setScoreEdits({}); setMaxEdits({}); }, [bidId]);
  const result = useMemo(() => (baseResult && bid ? applyScoreOverrides(baseResult, bid, scoreEdits, maxEdits) : null), [baseResult, bid, scoreEdits, maxEdits]);
  const resetScores = () => { setScoreEdits({}); setMaxEdits({}); };
  const resetItem = (id: string) => {
    setScoreEdits((e) => { const n = { ...e }; delete n[id]; return n; });
    setMaxEdits((e) => { const n = { ...e }; delete n[id]; return n; });
  };
  const chance = useMemo(() => {
    if (!bid || !analysis || !result) return undefined;
    const price = result.items.find((i) => i.kind === "price");
    return winChance({
      method: bid.contractMethod, fc, similar: analysis.similar?.stat, history: analysis.history, bidRate: co.bidRate,
      floor: active?.lowerLimit ?? bid.lowerLimitRate, passed: result.passed, proposal: co.proposal, priceRatio: price ? price.ratio : undefined,
      levelNeed: levelNeedOf(result),
    });
  }, [bid, analysis, result, fc, co.bidRate, co.proposal, active]);
  // 참가자격 판정: 사업자번호를 조회하고 공고 자료가 오면 판정한다. 불가면 예상 점수 대신 사유를 보여 준다
  // 업종코드 없이 글로 적은 허가·지정 요건: 회사 등록 업종과 맞춰 본 판정을 받는다 (받는 동안은 참가자격을 '확인 중'으로 둔다, 최대 40초)
  const reqAsk = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const held = (corp?.nara?.industries ?? []).filter((i) => i.code && (!i.expiresAt || i.expiresAt >= today));
    const reqs = reqsToAsk(docs?.notice?.reqs, new Set(held.map((i) => i.code)));
    if (!reqs.length || !held.length) return null;
    return { key: `${bid?.id}|${corp?.bizno}|${reqs.map(reqKey).join("~")}`, reqs, body: JSON.stringify({ reqs: reqs.map((r) => ({ kind: r.kind, label: r.label, quote: r.quote })), held: held.map((i) => ({ code: i.code, name: i.name })) }) };
  }, [corp, docs, bid]);
  const [reqJudged, setReqJudged] = useState<{ k: string; map: Record<string, ReqJudgment> } | null>(null);
  useEffect(() => {
    if (!reqAsk) return;
    if (!STATIC || !CORP_API) { setReqJudged({ k: reqAsk.key, map: {} }); return; }
    let alive = true;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 40000);
    fetch(`${CORP_API}?reqcheck=1`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: reqAsk.body, signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: ReqCheckResult | null) => {
        const map: Record<string, ReqJudgment> = {};
        if (j?.status === "ok" && j.items) reqAsk.reqs.forEach((r, i) => { if (j.items![i]) map[reqKey(r)] = j.items![i]; });
        if (alive) setReqJudged({ k: reqAsk.key, map });
      })
      .catch(() => alive && setReqJudged({ k: reqAsk.key, map: {} }))
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); ctl.abort(); };
  }, [reqAsk]);
  const reqPending = !!reqAsk && reqJudged?.k !== reqAsk.key;
  const eligibility = useMemo(() => (corp && docs && bid && !reqPending ? judgeEligibility(docs.qual, corp, bid.bizType ?? "용역", new Date(), { itemNo: bid.cls?.no, itemName: bid.cls?.nm, smallBizOnly: bid.smallBizOnly }, docs.notice, reqJudged?.map) : null), [corp, docs, bid, reqPending, reqJudged]);
  /** 예상 점수를 보여 줄 단계: 조회 기능이 없는 미리보기는 직접 입력값으로 바로 계산한다 */
  const scoreStage: "criteria" | "checking" | "blocked" | "score" = !CORP_API
    ? "score"
    : !corp ? "criteria" : !eligibility ? "checking" : eligibility.verdict === "불가" ? "blocked" : "score";
  /** 투찰률별 낙찰 가능성 (추천 투찰금액 최소·중간·최대). 통과 여부는 통과 구간이 있으면 그 구간으로 본다 */
  const chanceAt = useCallback((rate: number) => {
    if (!bid || !analysis || !result || scoreStage !== "score") return undefined;
    const w = result.rateWindow;
    const passed = w ? rate >= w.low - 1e-9 && rate <= w.high + 1e-9 : result.passed;
    const c = winChance({
      method: bid.contractMethod, fc, similar: analysis.similar?.stat, history: analysis.history, bidRate: rate,
      floor: active?.lowerLimit ?? bid.lowerLimitRate, passed, proposal: co.proposal, priceRatio: isNegoMethod(active?.method) ? Math.min(1, co.rivalRate / rate) : undefined,
      levelNeed: w ? undefined : levelNeedOf(result),
    });
    return c && { low: c.low, high: c.high, level: c.level };
  }, [bid, analysis, result, fc, co.proposal, co.rivalRate, active, scoreStage]);

  // 저장한 입력값을 되살린다: 공고 자료가 들어오고 기본값(투찰률·기준비율 등)이 정해진 뒤에 덮어 쓴다.
  // 다른 기업을 조회해 둔 상태(관리자 등)면 입력값은 되살리지 않고, 새로 계산한 결과를 저장한다
  const restored = useRef<string | null>(null);
  const lastSaved = useRef<{ k: string; sig: string; common: boolean } | null>(null);
  const [justSaved, setJustSaved] = useState<{ k: string; at: string } | null>(null);
  /** 사업자정보설정이 바뀌어 저장한 예측에 새 값을 적용할지 묻는 창 (확인하면 새 값으로 다시 계산하고, 아래 저장 효과가 다시 저장한다) */
  const [bizAsk, setBizAsk] = useState<BizUpdate | null>(null);
  const restoreReady = !!savedPred && !!bid && !!docs && !analysisLoading;
  useEffect(() => {
    if (!restoreReady || !savedPred || !predKey || !bid || restored.current === predKey) return;
    restored.current = predKey;
    const m = savedPred.mine;
    const savedNo = m.corp?.bizno ?? m.co.bizno;
    if (corp && savedNo && corp.bizno !== savedNo) return;
    if (!corp && m.corp) {
      setCorp(m.corp);
      const ta = trustFromCorp(m.corp);
      setTrustAuto(ta);
      if (PERF_API && (m.corp.corpName || m.corp.nts?.registered)) setPerfBizno(m.corp.bizno);
      setCorpMsg("저장 당시 조회한 기업 정보입니다. 다른 기업은 다시 조회해 주세요.");
    }
    setCo(m.co);
    setSheet(m.sheet ?? null);
    setPerfEok(m.perfEok ?? "");
    setManualPerf(m.manualPerf ?? 0);
    setPatentOff(new Set(m.patentOff ?? []));
    setPatentExtra(m.patentExtra ?? 0);
    setMembers(m.members ?? []);
    lastSaved.current = { k: `${SRC}:${bid.id}`, sig: predSig(m), common: true };
    // 예측을 저장한 뒤 마이페이지 사업자정보설정을 다시 저장했고 값이 달라졌으면, 새 값으로 바꿀지 묻는다 (사용자 요청 2026-12-09)
    const own = savedBiz && savedBiz.bizno === (corp?.bizno ?? savedNo) ? savedBiz.biz : undefined;
    setBizAsk(own && Date.parse(own.savedAt ?? "") > Date.parse(savedPred.savedAt) ? bizUpdateOf(m, own, store.auto) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreReady, savedPred, predKey]);

  const applyBizAsk = () => {
    if (!bizAsk) return;
    setCo(bizAsk.co);
    setPerfEok(bizAsk.perfEok);
    setManualPerf(bizAsk.manualPerf);
    setPatentOff(new Set(bizAsk.patentOff));
    setPatentExtra(bizAsk.patentExtra);
    setBizAsk(null);
  };

  // 점수를 계산하면 저장한다 (로그인 회원). 값을 고치면 2.5초 뒤 다시 저장하고, 공고 공용 결과는 공고마다 처음 한 번만 보낸다.
  // 다른 화면으로 떠날 때는 저장 안내 창을 띄우고 저장을 마친 뒤 이동한다 (lib/predLeave.ts)
  // 늦게 오는 확인(유사 실적 인정·참가 예상 기업·배점표 해석·특허)이 끝나기 전에는 점수가 바뀔 수 있다:
  // 그동안은 한눈에 보기 점수를 '확인 중'으로 두고 저장도 미룬다 (끝난 값만 저장해야 다시 열거나 다시 계산해도 같은 결과가 나온다)
  const settling = scoreStage === "score" && ((!!perfBizno && !!autoPerf.pending) || likelyPending || sheetCheck === "checking" || aiRead === "reading" || patentLoading);
  const settlingWhat = [
    !!perfBizno && autoPerf.pending ? "유사 실적 인정" : "",
    likelyPending ? "참가 예상 기업" : "",
    sheetCheck === "checking" || aiRead === "reading" ? "배점표 해석" : "",
    patentLoading ? "특허" : "",
  ].filter(Boolean);
  // 적격심사: 과거 낙찰자 가운데 값이 이 회사의 통과 구간 아래면(기술용역 종합평점 95점처럼 가격점수를 더 받아야 하는 공고) 통과 구간 맨 아래로 올린다.
  // 그대로 두면 추천 금액에서 늘 미달이라 낙찰 가능성이 0%로 나왔다 (2026-12-19). 통과 구간은 투찰률과 상관없이 정해져 되돌지 않는다.
  // 저장한 결과를 다시 볼 때와 늦게 오는 확인이 끝나기 전에는 쓰지 않는다 (저장 당시 투찰률이 바뀌지 않게)
  const recWindow = !negoNow && !savedPred && !settling && scoreStage === "score" ? baseResult?.rateWindow : undefined;
  const rec = recommendRate({ nego: negoNow, floor: negoNow ? undefined : floorRate ?? bid?.lowerLimitRate, suggest: negoNow ? undefined : fc.suggestRate?.value, rival: rivalStart, window: recWindow });
  useEffect(() => {
    setCo((c) => ({ ...c, bidRate: rec.rate }));
  }, [rec.rate]);
  const predShown = !!bid && !!active && !!result && !!docs && scoreStage === "score" && !analysisLoading && aiRead !== "reading" && sheetCheck !== "checking" && !settling && savedReady && predSaveOn();
  const saver = usePredSaver(predShown);
  useEffect(() => {
    if (!bid || !active || !result || !docs || scoreStage !== "score" || analysisLoading || aiRead === "reading" || sheetCheck === "checking" || settling || !savedReady || !predSaveOn()) return;
    if (savedPred && restored.current !== predKey) return;
    const k = `${SRC}:${bid.id}`;
    const mine: PredMine = {
      v: 1, co, sheet, perfEok, manualPerf, patentOff: [...patentOff].sort(), patentExtra, members,
      ...(!flow && corp ? { corp } : {}),
    };
    const sig = predSig(mine);
    const last = lastSaved.current;
    if (last?.k === k && last.sig === sig) { saver.cancel(); return; }
    const common: PredCommon | undefined = last?.k === k && last.common
      ? undefined
      : { v: 1, bid, docs, analysis: PRIV ? null : analysis, aiRead, ...(NURI && nuriRaw ? { nuriRaw } : {}), ...(D2B && d2bRaw ? { d2bRaw } : {}) };
    saver.schedule(() => savePrediction(k, bid.closeAt, mine, common).then((at) => {
      if (!at) return false;
      lastSaved.current = { k, sig, common: true };
      setJustSaved({ k, at });
      return true;
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid, active, result, docs, scoreStage, analysisLoading, aiRead, sheetCheck, settling, savedReady, savedPred, predKey, co, sheet, perfEok, manualPerf, patentOff, patentExtra, members, corp]);

  /** 저장한 결과를 버리고 지금 공고 자료로 다시 계산한다 (지금 공고 목록에 있는 공고만) */
  const canRecalc = !!savedPred && !!bids && !!bidId && !!findBidById(bids, bidId);
  const recalc = () => {
    if (!predKey) return;
    // 다시 계산도 처음 열 때처럼 위에서 아래로 단계별로 연다 (사용자 요청 2026-12-20)
    setRunNo((n) => n + 1);
    saver.cancel();
    void removePrediction(predKey);
    restored.current = null;
    lastSaved.current = null;
    setJustSaved(null);
    setSaved({ k: predKey, s: null });
  };
  /** 이 평가표가 쓰는 업체 자료만 입력 칸을 보여 준다 */
  const needs = useMemo(() => {
    const it = active?.items ?? [];
    return {
      smallFirm: it.some((i) => i.smallFirmFull || i.kind === "performance"),
      credit: it.some((i) => i.kind === "credit"),
      capability: it.some((i) => i.kind === "capability"),
      techGrade: it.some((i) => i.kind === "techGrade"),
      finance: it.some((i) => i.kind === "finance"),
      patent: it.filter((i) => isPatentItem(i)),
    };
  }, [active]);
  // 특허 항목이 있는 공고에서 회사를 조회했으면 특허를 한 번 불러온다 (같은 번호는 다시 부르지 않는다)
  const needPatent = needs.patent.length > 0;
  const patentNo = corp?.bizno;
  useEffect(() => {
    if (!needPatent || !patentNo) return;
    if (patentRes?.bizno === patentNo) return;
    let alive = true;
    setPatentLoading(true);
    // 자기 회사면 사업자정보설정에 저장한 특허 선택(뺀 건)을 쓰고, 자동 조회가 안 되면 저장한 목록으로 계산한다
    const mine = savedBiz?.bizno === patentNo ? savedBiz.biz : undefined;
    setPatentOff(new Set(mine?.patentOff ?? []));
    fetchPatentLookup(patentNo)
      .then((j) => {
        if (!alive) return;
        const fallback = j.status === "ok" || j.status === "none" ? null : savedPatentLookup(patentNo, mine);
        setPatentRes(fallback ?? j);
      })
      .finally(() => { if (alive) setPatentLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needPatent, patentNo]);
  // 실적 인정 기준 문장: 평가표 실적 항목(이름·원문·인정 기준·세부 기준), 평가표·공고서의 인정 문장, 참가자격의 실적 줄
  const perfRules = useMemo(() => {
    const perf = (active?.items ?? []).filter((i) => i.kind === "performance");
    const out = [
      ...perf.flatMap((i) => [`${i.label}${i.max ? ` (${i.max}점)` : ""}${i.basis ? `: ${i.basis}` : ""}`, ...(i.recognition ?? []), ...(i.criteria ?? [])]),
      ...(active?.recognition ?? []),
      ...(docs?.notice?.recognition ?? []),
      ...(docs?.notice?.qualify ?? []).filter((q) => /실적/.test(q)),
    ].map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t.length >= 4);
    return [...new Set(out)].slice(0, 12);
  }, [active, docs]);
  const sheetPeriod = useMemo(() => active
    ? sheetPerfPeriod(active.items.filter((i) => i.kind === "performance").flatMap((i) => [i.label, i.basis ?? "", ...(i.bands ?? []).map((b) => b.cond), ...(i.recognition ?? [])]), active.recognition ?? [])
    : undefined, [active]);
  // 참가 예상 기업 (업체별 예상 점수·투찰금액 계산용): 나라장터는 낙찰 결과로 본 예측의 목록, 국방전자조달·누리장터는 같은 기관·비슷한 공고의 지난 개찰 1~5위
  // 국방전자조달은 같은 사업 지난 개찰이 있으면 그것을, 없으면 같은 기관 최근 개찰을 먼저 본다(2026-12-18 되짚어 보기: 실제 1~5위가 후보에 든 비율 5.3 → 9.3%).
  // 누리장터는 같은 사업이 드물어(조합마다 한 번씩 내는 일이 대부분) 같은 사업을 앞에 두고 같은 기관 최근 개찰을 이어 붙인다
  const rivalRaw = useMemo(() => {
    if (!bid) return [];
    if (D2B) {
      if (!d2bRaw) return [];
      const near = d2bNear(d2b.data?.results ?? [], d2bRaw);
      return samePast?.length
        ? rankCandidates(samePast.slice(0, 30), near, { same: "같은 사업 개찰 1~5위", near: "비슷한 공고 개찰 1~5위" })
        : rankCandidates(d2bPastOf(d2b.data?.results ?? [], d2bRaw).slice(0, 30), near, { same: "같은 기관 개찰 1~5위", near: "비슷한 공고 개찰 1~5위" });
    }
    if (NURI) {
      if (!nuriRaw) return [];
      const nos = new Set((samePast ?? []).map((r) => r.no.replace(/-\d+$/, "")));
      const agency = nuriPastOf(nuri.data?.results ?? [], nuriRaw).filter((r) => !nos.has(r.no));
      return rankCandidates([...(samePast ?? []), ...agency].slice(0, 30), similarTitled(bid.title, (nuri.data?.results ?? []).filter((r) => !(r.no === nuriRaw.no && r.ord === nuriRaw.ord)), (r) => r.title, 20), { same: samePast?.length ? "같은 사업·기관 개찰 1~5위" : "같은 기관 개찰 1~5위", near: "비슷한 공고 개찰 1~5위" });
    }
    return naraCandidates(fc, analysis, likelyText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bid, fc, analysis, d2bRaw, nuriRaw, d2b.data, nuri.data, samePast]);
  // 누리장터·국방전자조달: 개찰 기록으로 만든 후보를 중계 서버에 보내 이 공고의 일을 하는 것이 분명한 업체만 남긴다.
  // 확인이 끝날 때까지는 목록을 보이지 않고, 확인을 못 하면(서버에 못 닿음) 후보를 그대로 보인다
  const rivalKey = PRIV && bid && rivalRaw.length ? `${bid.id}|${rivalRaw.map((c) => c.name).join("|")}` : "";
  const [rivalOk, setRivalOk] = useState<{ k: string; ok: LikelyAnswer | null } | null>(null);
  useEffect(() => {
    if (!rivalKey || !bid) return;
    if (!STATIC || !CORP_API) { setRivalOk({ k: rivalKey, ok: null }); return; }
    let alive = true;
    const ref = (D2B ? d2bRate : nuriRate)?.p50;
    const body = JSON.stringify({
      subject: { title: bid.title, agency: bid.agency, baseAmount: bid.baseAmount || undefined, method: bid.contractMethod, floor: bid.lowerLimitRate || undefined, refRate: ref },
      corps: rivalRaw.map((c) => ({ name: c.name, ranked: c.ranked ?? [], rates: (c.pastRates ?? []).slice(0, 5).map((p) => p.rate) })),
    });
    askLikely(`${CORP_API}?likelycheck=list`, body).then((ok) => alive && setRivalOk({ k: rivalKey, ok }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rivalKey]);
  const rivalList = useMemo(() => {
    if (!PRIV) return rivalRaw;
    if (!rivalOk || rivalOk.k !== rivalKey) return [];
    if (!rivalOk.ok) return rivalRaw;
    const ok = new Set(rivalOk.ok.ok);
    const est = rivalOk.ok.est ?? {};
    return rivalRaw.filter((c) => ok.has(c.name)).map((c) => (est[c.name] ? { ...c, judged: est[c.name] } : c));
  }, [PRIV, rivalRaw, rivalOk, rivalKey]);

  // 참가 예상 기업의 예상 점수·투찰금액: 우리 회사 점수를 계산한 뒤(참가 가능)에만, 업체 조회 서버가 있을 때
  // 우리 회사가 참가 불가이거나 아직 조회 전이어도 참가 예상 기업의 예상 점수·투찰금액은 보여 준다 (우리 회사 줄만 점수 단계에서)
  const showRivals = !!CORP_API && rivalList.length > 0 && !likelyPending;
  // 참가 예상 기업 확인을 기다리는 중이면 같은 자리에 '분석 중입니다' 카드를 둔다
  const rivalsWaiting = !!CORP_API && !showRivals && (likelyPending || (PRIV && !!rivalKey && rivalOk?.k !== rivalKey));

  // 위에서 아래로 단계별로 보여 주기 (사용자 요청 2026-12-19, 네 출처 공통):
  // 자료는 모두 함께 받되, 화면은 위 영역의 확인이 끝나야 다음 영역을 연다. 지금 확인 중인 영역에는 로딩바를 두고 그 아래는 숨긴다.
  // 순서: 0 평가 기준과 평가표 → 1 입찰 기업 참가자격 → 2 한눈에 보기 → 3 낙찰 결과 분석 → 4 참가 예상 기업 → 5 이 공고의 예상 투찰금액 분석 → 6 예상 평가점수
  const awardReady = D2B ? !!d2b.data || d2b.error : NURI ? !!nuri.data || nuri.error : !analysisLoading;
  const sheetReady = !!docs && aiRead !== "reading" && sheetCheck !== "checking";
  const corpReady = !corp || (!!eligibility && !(perfBizno && autoPerf.pending));
  const rivalCardKey = showRivals && bid ? `${bid.id}#${runNo}|${rivalList.map((c) => c.name).join("|")}` : "";
  const [rivalBusy, setRivalBusy] = useState<{ k: string; n: number } | null>(null);
  const onRivalBusy = useCallback((n: number) => setRivalBusy((p) => (p && p.k === rivalCardKey && p.n === n ? p : { k: rivalCardKey, n })), [rivalCardKey]);
  const rivalsReady = !rivalsWaiting && (!rivalCardKey || (rivalBusy?.k === rivalCardKey && rivalBusy.n === 0));
  const stageReady = [sheetReady, corpReady, awardReady && !settling, awardReady, rivalsReady, true, true];
  let stageNow = 0;
  while (stageNow < stageReady.length - 1 && stageReady[stageNow]) stageNow++;
  const stageKey = bid ? `${bid.id}#${runNo}` : "";
  // 한 번 연 영역은 같은 공고에서 다시 닫지 않는다 (값을 고쳐 다시 확인하는 동안 화면이 깜빡이지 않게)
  const [stageSeen, setStageSeen] = useState<{ k: string; n: number }>({ k: "", n: 0 });
  const stage = Math.max(stageNow, stageSeen.k === stageKey ? stageSeen.n : 0);
  useEffect(() => {
    if (stageKey && stageNow > (stageSeen.k === stageKey ? stageSeen.n : 0)) setStageSeen({ k: stageKey, n: stageNow });
  }, [stageKey, stageNow, stageSeen]);
  /** i번 영역을 보여 줄지 */
  const shows = (i: number) => stage >= i;
  /** i번 영역이 지금 확인 중인지 (로딩바를 보여 줄 자리) */
  const busyAt = (i: number) => stage === i && !stageReady[i];
  // 3단계 카드는 2단계(평가 기준·참가자격) 확인이 끝난 뒤에 연다. 대상이 아닌 공고·체험 소진 안내는 바로 보여 준다
  const flowHold = !!flow && !error && !(bid && profile && closedBid) && !(trialLocked && pickedBid && trial) && (!bid || !active || !result || stage < 2);
  const onHold = flow?.onHold;
  useLayoutEffect(() => { onHold?.(flowHold); }, [onHold, flowHold]);
  useEffect(() => () => onHold?.(false), [onHold]);

  const { matches, matchTotal } = useMemo(() => {
    if (!bids || !query.trim()) return { matches: [], matchTotal: 0 };
    const q = query.trim().toLowerCase();
    const all = bids.filter((b) => b.title.toLowerCase().includes(q) || b.agency.includes(q) || b.bidNtceNo.toLowerCase().includes(q));
    return { matches: all.slice(0, MAX_MATCHES), matchTotal: all.length };
  }, [bids, query]);

  // 처음 들어오면 바로 해 볼 수 있게: 공개 경쟁·기초금액 있는 공고를 업종이 겹치지 않게 마감 임박순으로 몇 건
  const quick = useMemo(() => {
    if (!bids) return [];
    const soon = Date.now() + 86400000;
    const seen = new Set<string>();
    return bids
      .filter((b) => new Date(b.closeAt).getTime() > soon && b.baseAmount > 0 && methodProfile(b).open)
      .sort((a, b) => a.closeAt.localeCompare(b.closeAt))
      .filter((b) => (seen.has(b.category) ? false : (seen.add(b.category), true)))
      .slice(0, 5);
  }, [bids]);

  const set = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setCo((c) => ({ ...c, [k]: v, unset: withoutUnset(c.unset, [k as CompanyFactKey]) }));


  async function lookup(input = bizno) {
    const no = normalizeBizno(input);
    if (!validBizno(no)) { setCorpMsg("올바른 사업자등록번호가 아닙니다. 숫자를 다시 확인해 주세요."); return; }
    setCorpLoading(true);
    setCorp(null);
    setCorpMsg("국세청·나라장터·금융위원회 정보를 조회하는 중…");
    try {
      applyCorp(await fetchCorp(no));
    } catch (e) {
      setCorpMsg((e as Error).message || "조회에 실패했습니다.");
    } finally {
      setCorpLoading(false);
    }
  }

  // 3단계 흐름: 1단계에서 조회한 기업을 그대로 쓴다
  const flowCorp = flow?.corp;
  useEffect(() => {
    if (flowCorp) applyCorp(flowCorp);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowCorp]);

  /** 조회한 기업 정보로 점수 계산 값(업력·종업원 수·자기자본비율·신뢰도 가감점)을 1차로 채운다 */
  function applyCorp(c0: CorpLookup) {
    // 회원 자기 회사면 사업자정보설정에서 직접 고친 기업 정보(소재지·참여 분야·등록 업종 등)를 조회 값보다 우선한다
    const c = savedBiz?.bizno === c0.bizno ? applyCorpEdit(c0, savedBiz.biz?.corpEdit) : c0;
    setTrustAuto({});
    setPatentRes(null);
    setPatentExtra(0);
    setPerfBizno("");
    setAutoPerf({ amount: 0, count: 0 });
    setCorp(c);
    if (PERF_API && (c.corpName || c.nts?.registered)) setPerfBizno(c.bizno);
    // 공공데이터로 얻을 수 있는 값을 1차로 채운다. 고객이 증빙 기준으로 고치면 '수정됨'으로 표시한다
    // 흐름에서 1단계가 이미 채운 기업이면 고객이 고친 값을 덮어쓰지 않는다
    const refill = !(flow?.store && store.filledFor === c.bizno);
    const facts = refill ? store.fill(c) : corpFacts(c);
    if (refill && savedBiz?.bizno === c.bizno) applyBizProfile(store, savedBiz.biz);
    if (savedBiz?.bizno === c.bizno && savedBiz.biz?.patentExtra) setPatentExtra(savedBiz.biz.patentExtra);
    const ta = trustFromCorp(c);
    setTrustAuto(ta);
    // 회원 자기 회사면 사업자정보설정에 저장한 신뢰도 가감점 항목을 그대로 체크한다 (자동 확인과 다르면 '수정됨'으로 보인다)
    const savedTrust = savedBiz?.bizno === c.bizno ? savedBiz.biz?.trustItems : undefined;
    setCo((prev) => ({ ...prev, trustItems: savedTrust ? [...savedTrust] : applyTrustAuto(prev.trustItems ?? [], ta) }));
    const filled = [facts.years && "업력", facts.employees && "종업원 수", facts.equityRatio && "자기자본비율", Object.keys(ta).length && "신뢰도 가감점 일부 항목"].filter(Boolean);
    setCorpMsg(c.corpName || c.nts?.registered
      ? filled.length ? `${filled.join("·")}를 공공데이터 조회 결과로 1차로 채웠습니다. 증빙 서류와 다르면 고쳐 주세요.` : "조회 결과에 업력·종업원 수가 없어 직접 입력해 주세요."
      : "조회된 기업 정보가 없습니다. 번호를 확인하거나 직접 입력해 주세요.");
  }

  function editItem(id: string, patch: Partial<EvalItem>) {
    if (!active) return;
    setSheet({ ...active, source: active.source, items: active.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
  }
  function removeItem(id: string) {
    if (!active) return;
    setSheet({ ...active, items: active.items.filter((i) => i.id !== id) });
  }

  // 3단계 흐름에서는 검색 칸 없음(다시 고르기는 2단계 카드의 '다른 공고 선택')
  const searchBox = flow ? (
null
  ) : (
          <div className={`relative ${bid ? "mt-3" : "mt-4"}`}>
            <input className="input" placeholder={bid ? "다른 공고 찾기: 공고명·기관명·공고번호" : "공고명·기관명·공고번호로 검색"} value={query} onChange={(e) => setQuery(e.target.value)} />
            {matches.length > 0 && (
              <div className="card absolute inset-x-0 top-full z-20 mt-1 overflow-hidden">
                <p className="border-b border-ink-100 px-4 py-2 text-xs text-ink-500">
                  {matchTotal > matches.length
                    ? `검색 결과 ${matchTotal.toLocaleString("ko-KR")}건 중 ${matches.length}건 표시 · 검색어를 더 입력하면 좁혀집니다`
                    : `검색 결과 ${matchTotal.toLocaleString("ko-KR")}건`}
                </p>
                <ul className="max-h-[min(28rem,60vh)] overflow-y-auto overscroll-contain p-1">
                  {matches.map((m) => (
                    <li key={m.id}>
                      <button type="button" className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-paper" onClick={() => { setBidId(m.id); setQuery(""); }}>
                        <span className="font-semibold"><CloseDdayBadge iso={m.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={m.closeAt} />{m.title}</span>
                        <span className="text-xs text-ink-500">{m.agency} · {NURI ? (m.awardRaw ?? m.contractMethod).replace("에의한낙찰자결정", "") : m.contractMethod} · {m.baseAmount ? won(m.baseAmount) : "금액 미공개"}{closedLabel(m) && <span className="text-coral"> · {closedLabel(m)}</span>}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
  );

  if (error) return <p className="card p-6 text-sm text-coral">공고 목록을 불러오지 못했습니다.<br />잠시 후 다시 시도해 주세요.</p>;
  if (!bids) return flow?.pickSlot ? createPortal(<div className="mt-5 border-t border-ink-100 pt-5"><LoadingBar label="공고 자료를 불러오는 중" /></div>, flow.pickSlot) : <p className="card p-6 text-sm text-ink-300">공고 목록을 불러오는 중…</p>;

  // 정해진 업체만 참가하는 공고: 평가표·점수 대신 까닭과 낙찰 방식을 보여 준다
  if (bid && profile && closedBid) {
    return (
      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <section className="card min-w-0 p-6">
          <Step n={flow ? "3-1" : 1} title={flow ? "선택한 입찰 공고" : "공고 선택"} />
          <div className="mt-4 rounded-2xl bg-paper p-4">
            <p className="text-xs text-ink-500">{bid.bizType ?? "용역"} · {bid.category} · {bid.contractType ?? "계약방법 미상"} · {bid.awardRaw ?? bid.contractMethod} · 공고번호 {bid.bidNtceNo}</p>
            <p className="mt-1 font-bold leading-snug"><CloseDay iso={bid.closeAt} />{bid.title}</p>
            <p className="mt-1 text-sm text-ink-500">{bid.agency} · 기초금액 {won(bid.baseAmount)}</p>
          </div>
          {searchBox}
        </section>
        <aside className="card min-w-0 p-6">
          <p className="font-bold text-coral">입찰점수 예측 대상이 아닌 공고</p>
          <p className="mt-2 text-sm text-ink-700">{profile.closedReason}입니다.<br />나라장터도 이런 공고는 정보공개 차원에서 올리는 것이며 계약대상자가 아닌 업체는 참가할 수 없다고 안내합니다.</p>
          <dl className="mt-4 space-y-2 text-sm">
            <div><dt className="text-xs text-ink-500">참가할 수 있는 업체</dt><dd>{profile.who}</dd></div>
            <div><dt className="text-xs text-ink-500">낙찰자 결정</dt><dd>{profile.decide}</dd></div>
          </dl>
          <p className="mt-4 text-xs text-ink-500">공개 경쟁 공고(일반·제한경쟁, 소액수의견적)를 골라 주세요.</p>
        </aside>
      </div>
    );
  }

  // 무료 체험 건수를 다 쓴 뒤 새 공고를 고른 경우
  if (trialLocked && pickedBid && trial) {
    return (
      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <section className="card min-w-0 p-6">
          <Step n={flow ? "3-1" : 1} title={flow ? "선택한 입찰 공고" : "공고 선택"} />
          <div className="mt-4 rounded-2xl bg-paper p-4">
            <p className="text-xs text-ink-500">{pickedBid.bizType ?? "용역"} · {pickedBid.category} · {pickedBid.contractMethod} · 공고번호 {pickedBid.bidNtceNo}</p>
            <p className="mt-1 font-bold leading-snug"><CloseDdayBadge iso={pickedBid.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={pickedBid.closeAt} />{pickedBid.title}</p>
            <p className="mt-1 text-sm text-ink-500">{pickedBid.agency} · 기초금액 {won(pickedBid.baseAmount)}</p>
          </div>
          {searchBox}
        </section>
        <TrialLocked used={trial.used} onPick={pickTrial} state={trial} />
      </div>
    );
  }

  // 3단계 흐름: 고른 공고 자료가 오기 전
  if (flow && (!bid || !active || !result)) {
    const found = !savedReady || !!findBidById(bids, flow.bidId) || !!savedCommon;
    const msg = !savedReady ? "저장한 예측 결과를 확인하는 중" : found ? "고른 공고의 평가 기준을 불러오는 중" : "고른 공고를 찾지 못했습니다. 다른 입찰 공고를 선택해 주세요.";
    // 3단계 카드는 숨겨 두고, 2단계 카드 안(고른 공고 아래)에서 진행 상황을 보여 준다
    if (flow.pickSlot) return createPortal(<div className="mt-5 border-t border-ink-100 pt-5">{found ? <LoadingBar label={msg} /> : <p className="text-sm text-ink-500">{msg}</p>}</div>, flow.pickSlot);
    return <p className="card p-6 text-sm text-ink-300">{found ? `${msg}…` : msg}</p>;
  }

  // 공고를 고르기 전: 검색과 바로 고를 수 있는 공고 몇 건, 결과 자리에는 무엇이 나오는지만 둔다
  if (!bid || !active || !result) {
    return (
      <div className="space-y-6">
      <StepBar steps={[
        { label: "공고 선택", state: "now" },
        { label: "우리 회사 조회", state: "todo" },
        { label: "결과 확인", state: "todo" },
      ]} />
      <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <section className="card min-w-0 p-6">
          <Step n={1} title="공고 선택" />
          <p className="mt-2 text-sm text-ink-500">분석할 공고를 검색해 고르세요.<br />{NURI ? `첨부에서 평가 배점표를 읽은 누리장터 공고 ${bids.length.toLocaleString("ko-KR")}건 중에서 고를 수 있습니다.` : D2B ? `마감 전 국방전자조달 경쟁입찰 공고 ${bids.length.toLocaleString("ko-KR")}건 중에서 고를 수 있습니다. 평가표는 공고의 낙찰하한율·추정가격에 맞는 기준표로 추정합니다.` : "고른 공고의 첨부파일에서 평가기준을 확인해 평가표를 바로 적용합니다."}</p>
          {pickedBid && !bid && <p className="mt-2 text-sm text-ink-300">고른 공고를 불러오는 중…</p>}
          {!flow && bidId && savedReady && !pickedBid && (
            <div className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-ink">
              <p>공고번호 {bidNoOf(bidId)} 공고는 입찰이 마감되었거나 취소되어 지금 입찰점수를 예측할 수 있는 공고 목록에 없습니다. 입찰점수 예측은 마감 전 공고만 할 수 있습니다.</p>
              {!PRIV && <a href={g2bBidUrl(bidId)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm mt-2">나라장터에서 공고 보기</a>}
            </div>
          )}
          {NURI && bid && (aiRead === "reading" ? (
            <div className="mt-3 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">
              <p className="font-semibold text-ink">{bid.title}</p>
              <p className="mt-1">공고 첨부의 배점표를 읽고 있습니다. 처음 읽는 공고는 10초~1분 걸립니다.</p>
              <LoadingBar label="배점표 판독 중" />
            </div>
          ) : (aiRead === "none" || aiRead === "fail") && !docs?.sheet ? (
            <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-ink">
              <b>{bid.title}</b><br />
              {aiRead === "fail" ? "배점표 판독이 잠시 실패했습니다. 잠시 후 다시 골라 주세요." : "이 공고는 첨부에서 항목 배점 합계가 맞는 배점표를 찾지 못해 예측할 수 없습니다. 공고서 원문을 확인해 주세요."}
            </p>
          ) : null)}
          {searchBox}
          <TrialIntro />
          {quick.length > 0 && (
            <div className="mt-5 border-t border-ink-100 pt-4">
              <p className="text-xs font-semibold text-ink-500">마감이 가까운 공고 (업종별 1건)</p>
              <ul className="mt-2 space-y-1">
                {quick.map((m) => (
                  <li key={m.id}>
                    <button type="button" className="w-full rounded-xl bg-paper px-3 py-2 text-left text-sm hover:bg-ink-100/60" onClick={() => setBidId(m.id)}>
                      <span className="font-semibold"><CloseDdayBadge iso={m.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={m.closeAt} />{m.title}</span>
                      <span className="text-xs text-ink-500">{m.category} · {m.agency} · {NURI ? (m.awardRaw ?? m.contractMethod).replace("에의한낙찰자결정", "") : m.contractMethod} · {won(m.baseAmount)}</span>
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
              ["평가 기준", "공고 첨부에서 읽은 평가항목·배점과 통과 기준"],
              ["참가자격", "사업자번호로 공고의 업종·지역 제한과 대조"],
              ["예상 평가점수", "항목별 점수와 통과 여부, 점수를 올릴 수 있는 곳"],
              ["투찰금액", "통과 가능한 투찰금액과 투찰률, 과거 낙찰자 투찰금액"],
              NURI ? ["낙찰 결과 분석", "같은 업무·낙찰방법 누리장터 공고의 개찰 1순위 투찰률과 참가 업체 수"] : D2B ? ["낙찰 결과 분석", "같은 기관 국방전자조달 공고의 개찰 1순위 투찰률과 1~3위 업체"] : ["낙찰 결과 분석", "이 공고의 직전 낙찰·같은 사업·비슷한 공고의 낙찰 업체와 경쟁 강도"],
              ["참가 예상 기업", "참가 예상 기업별 예상 평가점수와 투찰금액"],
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

  const isNego = active.method === "협상에 의한 계약" || active.method === "종합심사";
  // 3단계 소단계 번호: 낙찰 결과 분석 → 참가 예상 기업의 예상 점수·투찰금액 → 이 공고의 예상 투찰금액 분석 → 예상 평가점수 (없는 구성은 건너뛴다)
  // 경쟁 강도·과거 낙찰금액·예상 최저 경쟁 투찰금액 같은 요약은 낙찰 결과 분석 맨 위에 둔다
  const showForecast = !PRIV && (scoreStage === "criteria" || scoreStage === "score") && !!(fc.competition || fc.winRate);
  let stepK = 0;
  const nextStep = () => (flow ? `3-${++stepK}` : 3 + ++stepK);
  const awardN = nextStep();
  // 업체 조회 서버가 없으면 참가 예상 기업 목록만
  const likelyOnly = !PRIV && !CORP_API && !!(fc.likely?.length || fc.likelyParts || fc.likelyLots?.length);
  const rivalsN = showRivals || rivalsWaiting || likelyOnly ? nextStep() : undefined;
  const rateN = nextStep();
  // 제안서 준비 수준: 1단계 입찰 기업 정보에서 빼서 3단계 안 별도 영역으로 (사용자 요청 2026-12-20)
  const proposalN = nextStep();
  const scoreN = nextStep();
  const proposalItems = result ? result.items.filter((i) => /준비 수준|제안 준비/.test(i.reason ?? "")) : [];
  // 투찰금액 초기화: 공고를 처음 열었을 때 정한 내 투찰률·예상 최저 경쟁 투찰률
  const bidRate0 = rec.rate;
  const rival0 = rivalStart;
  // 예상 예정가격 사정율 (한눈에 보기·낙찰 결과 분석·3-3 공통): 같은 수요기관 몰린 구간 1순위 > 같은 사업·비슷한 공고 > 기초금액 그대로
  // 국방전자조달: 같은 발주기관 지난 경쟁 계약의 예정가격 ÷ 공고 기초예비가격 (공개 파일에 있어도 로그인 회원만 보여 주고 씀)
  const d2bAs = D2B ? d2bAssessOf(d2b.data, d2bRaw) : undefined;
  const member = account.status === "in";
  const assessIn = NURI ? undefined : d2bAs
    ? { data: d2bAs.data, locked: !!d2bAs.data, similar: member ? d2bAs.similar : undefined, agency: bid.agency, biz: d2bRaw?.side === "시설" ? "시설 공사·용역" : "국내 물품·용역", rankless: true, unit: "발주기관 계약",
        note: "같은 발주기관의 최근 4년 국방전자조달 개찰·계약에서 사정율(예정가격 ÷ 기초예비가격)이 어디에 몰렸는지 보고, 예상 예정가격을 정합니다." }
    : { data: analysis?.assess, locked: analysis?.assessLocked, similar: analysis?.assessSimilar, agency: bid.demandAgency, biz: bid.bizType ?? "용역" };
  const preUsed: PreRatio | undefined = NURI ? undefined : preSet ?? (d2bAs
    ? (member ? defaultPre(assessOf(d2bAs.data, docs?.qual?.info?.baseRange, bid.postedAt), undefined, d2bAs.similar, "발주기관 계약") : undefined)
    : defaultPre(assessOf(analysis?.assess, docs?.qual?.info?.baseRange, bid.postedAt), fc.pre, analysis?.assessSimilar));
  const fcView = preUsed === fc.pre ? fc : { ...fc, pre: preUsed };

  // 맨 위 한눈에 보기: 참가자격 → 예상 점수 → 투찰 → 낙찰 가능성
  const tiles: SummaryTile[] = [];
  if (CORP_API) {
    tiles.push(!corp
      ? { label: "참가자격", value: "조회 전", tone: "muted", sub: "2번에서 사업자번호를 조회하면 공고의 업종·지역 제한과 대조합니다." }
      : !eligibility
        ? { label: "참가자격", value: "확인 중", tone: "muted" }
        : { label: "참가자격", value: eligibility.verdict === "가능" ? "참가 가능" : eligibility.verdict === "불가" ? "참가 불가" : "확인 필요", tone: VERDICT_TILE[eligibility.verdict], sub: eligibility.verdict === "확인 필요" ? `${eligibility.checks.filter((c) => c.verdict === "확인 필요").map((c) => c.label).join("·")}을 공고서로 확인하세요.` : VERDICT_TITLE[eligibility.verdict] });
  }
  const scoreTone: Tone = result.passed === undefined ? "ink" : result.passed ? "mint" : "coral";
  tiles.push(scoreStage === "score"
    ? { label: "예상 평가점수", value: <>{result.total}<span className="text-sm font-semibold text-ink-500"> / {result.max}점</span></>, tone: scoreTone,
        sub: [result.passed === undefined ? (result.pending > 0 ? `확인 필요 ${result.pending}점 제외` : "") : result.passed ? "통과 예상" : "미달 예상", result.passLabel ? `기준 ${result.passLabel}` : "", result.gap !== undefined ? (result.gap >= 0 ? `${result.gap}점 여유` : `${Math.abs(result.gap)}점 부족`) : ""].filter(Boolean).join(" · ") }
    : scoreStage === "blocked"
      ? { label: "예상 평가점수", value: "계산하지 않음", tone: "coral", sub: "현재 등록 정보로는 참가할 수 없는 공고입니다." }
      : { label: "예상 평가점수", value: `평가항목 ${active.items.length}개`, tone: "muted", sub: `${result.passLabel ? `통과 기준 ${result.passLabel}. ` : ""}사업자번호를 조회하면 항목별 점수를 계산합니다.` });
  const baseAmt = bid.baseAmount > 0 ? bid.baseAmount : 0;
  // 비율은 금액을 기준으로: 값 = 기초금액 × 비율(원), 비율은 보조값. 기초금액이 없으면 비율만
  const atRateN = (r: number) => (baseAmt ? Math.floor((baseAmt * r) / 100) : 0);
  const amtVal = (r: number) => <span className="text-base sm:text-lg">{wonFull(atRateN(r))}</span>;
  if (isNego) {
    tiles.push(scoreStage === "score"
      ? { label: "기술 점수", value: <>{result.techScore}<span className="text-sm font-semibold text-ink-500"> / {result.techMax}점</span></>, sub: `가격 ${Math.round((result.total - result.techScore) * 10) / 10}점 · 투찰률 ${co.bidRate.toFixed(2)}%`, tone: "ink" }
      : baseAmt
        ? { label: "예상 최저 경쟁 투찰금액", value: amtVal(co.rivalRate), sub: `투찰률 ${co.rivalRate.toFixed(2)}% · ${amountLabel} 기준`, tone: "ink" }
        : { label: "예상 최저 경쟁 투찰률", value: `${co.rivalRate.toFixed(2)}%`, tone: "ink" });
  } else if (scoreStage === "score" && result.rateWindow) {
    tiles.push(baseAmt
      ? { label: "통과 가능한 투찰금액", value: <>{amtVal(result.rateWindow.low)}<span className="text-sm font-semibold text-ink-500"> 부터</span></>, tone: "ink", sub: `투찰률 ${pctRange(result.rateWindow.low, result.rateWindow.high)} · ${amountLabel} 기준` }
      : { label: "통과 가능한 투찰률", value: pctRange(result.rateWindow.low, result.rateWindow.high), tone: "ink" });
  } else if (fc.suggestRate) {
    tiles.push(baseAmt
      ? { label: "과거 낙찰자 투찰금액", value: amtVal(fc.suggestRate.value), tone: "ink", sub: `투찰률 ${fc.suggestRate.value}% · 가운데 절반 ${fc.suggestRate.low}~${fc.suggestRate.high}% · ${amountLabel} 기준` }
      : { label: "과거 낙찰자 투찰률", value: `${fc.suggestRate.value}%`, tone: "ink", sub: `가운데 절반 ${fc.suggestRate.low}~${fc.suggestRate.high}%` });
  } else {
    const lw = active.lowerLimit ?? bid.lowerLimitRate;
    tiles.push(lw && baseAmt
      ? { label: "낙찰하한 금액", value: amtVal(lw), tone: "ink", sub: `낙찰하한율 ${lw}% · ${amountLabel} 기준` }
      : { label: "낙찰하한율", value: lw ? `${lw}%` : "공고에 없음", tone: lw ? "ink" : "muted" });
  }
  // 예상 예정가격: 기초금액 × 과거 예정가격 비율 (낙찰 결과 분석과 같은 값)
  if (preUsed && baseAmt) tiles.push({ label: "예상 예정가격", value: <span className="text-base sm:text-lg">{wonFull(Math.round((baseAmt * preUsed.value) / 100))}</span>, tone: "mint", sub: `기초금액의 ${preUsed.value.toFixed(3)}% · ${preUsed.basis}` });
  tiles.push(chance && scoreStage === "score"
    ? { label: "낙찰 가능성", value: pctRange(chance.low, chance.high), tone: chance.low > 0 ? "ink" : "coral", sub: `${fc.competition ? `경쟁 강도 ${fc.competition.level} · ` : ""}${chance.ifPassed ? (chance.ifPassed.high > 0 ? `통과 기준을 채우면 ${pctRange(chance.ifPassed.low, chance.ifPassed.high)}` : "통과 기준을 채워도 낮음") : "같은 조건 과거 낙찰로 낸 범위"}` }
    : D2B
      ? d2bRate ? { label: "지난 개찰 참가 업체", value: d2bRate.bidders ? `평균 ${d2bRate.bidders}곳` : `${d2bRate.n}건`, tone: "ink", sub: `${d2bRate.scope === "near" ? "가까운" : d2bRate.scope === "agency" ? "같은 기관" : "같은 구분"} 국방전자조달 개찰 ${d2bRate.n}건 · 1순위 투찰률 가운데 ${d2bRate.p50}%` } : { label: "지난 개찰 결과", value: "자료 부족", tone: "muted", sub: "같은 구분의 국방전자조달 개찰 순위 자료가 적습니다." }
    : NURI
      ? nuriRate ? { label: "지난 개찰 참가 업체", value: `평균 ${nuriRate.bidders}곳`, tone: "ink", sub: `같은 업무·낙찰방법 누리장터 공고 ${nuriRate.n}건 · 1순위 투찰률 가운데 ${nuriRate.p50}%` } : { label: "지난 개찰 결과", value: "자료 부족", tone: "muted", sub: "같은 업무·낙찰방법의 민간 개찰 결과가 적습니다." }
    : fc.competition
      ? { label: "경쟁 강도", value: fc.competition.level, tone: "ink", sub: fc.competition.text }
      : analysisLoading
        ? { label: "경쟁 강도", value: "분석 중", tone: "muted" }
        : { label: "경쟁 강도", value: "자료 부족", tone: "muted", sub: "같은 사업·비슷한 공고의 낙찰 자료가 적습니다." });
  if (settling) {
    // 확인이 끝나기 전 숫자는 바뀔 수 있어 보여 주지 않는다
    const SETTLE = new Set(["예상 평가점수", "기술 점수", "낙찰 가능성", "통과 가능한 투찰금액", "통과 가능한 투찰률"]);
    tiles.forEach((t, i) => { if (SETTLE.has(t.label)) tiles[i] = { label: t.label, value: "확인 중", tone: "muted", sub: `${settlingWhat.join("·") || "자료"} 확인이 끝나면 정해집니다.` }; });
  }
  const corpDone = !CORP_API || !!corp;

  const inputsGrid = (
          <div className="mt-4 grid gap-x-3 gap-y-4 sm:grid-cols-3">
            <CompanyBasics store={store} corp={corp} perfAuto={!!perfBizno} credit={needs.credit} smallFirm={needs.smallFirm} />
            {needs.capability && <Num label="사업수행능력 평가점수 (0~100)" value={co.pqScore} onChange={(v) => set("pqScore", Math.min(100, v))} tag={<FactTag />} hint={EVIDENCE.pqScore} />}
            {needs.techGrade && (
              <div>
                <span className="label flex flex-wrap items-center gap-1.5">기술등급 <FactTag /></span>
                <select className="input" value={co.techGrade} onChange={(e) => set("techGrade", e.target.value)}>
                  {TECH_GRADES.map((g) => <option key={g}>{g}</option>)}
                </select>
                <p className="mt-1 text-xs text-ink-500">확인서가 없으면 최저등급(T8). 증빙: {EVIDENCE.techGrade}</p>
              </div>
            )}
            {needs.finance && (<>
              <Num label="자기자본비율 (%)" value={co.equityRatio ?? 0} onChange={(v) => set("equityRatio", v)} tag={<FactTag auto={auto.equityRatio} current={co.equityRatio ?? 0} onReset={(v) => set("equityRatio", Number(v))} />} hint={EVIDENCE.equityRatio} />
              <Num label="유동비율 (%)" value={co.currentRatio ?? 0} onChange={(v) => set("currentRatio", v)} tag={<FactTag />} hint={`공시 요약재무제표에 유동자산·부채가 없어 직접 입력. 증빙: ${EVIDENCE.currentRatio}`} />
              <div className="grid grid-cols-2 gap-3">
                <Num label="기준 자기자본비율" value={co.equityBase} onChange={(v) => set("equityBase", v)} />
                <Num label="기준 유동비율" value={co.currentBase} onChange={(v) => set("currentBase", v)} />
                <p className="col-span-2 -mt-2 text-xs text-ink-500">공고서에 적힌 기준비율(한국은행 기업경영분석)을 넣으세요.<br />기본값은 추정입니다.</p>
              </div>
            </>)}
            {needPatent && (
              <PatentBox
                items={needs.patent}
                res={patentRes?.bizno === patentNo ? patentRes : null}
                loading={patentLoading}
                excluded={patentOff}
                onToggle={(no) => setPatentOff((s0) => { const n = new Set(s0); if (n.has(no)) n.delete(no); else n.add(no); return n; })}
                extra={patentExtra}
                onExtra={setPatentExtra}
                asOf={bid?.postedAt}
              />
            )}
            {jointOk && <div className="min-w-0 sm:col-span-3"><JointMembers members={members} onChange={setMembers} ourPerf={coEff.pastPerformance} showFinance={needs.finance} /></div>}
            {/* 신뢰도 가감점은 접기 없이 항상 펼쳐 보인다 (사용자 요청 2026-12-10, 네 출처 공통). 테두리 프레임도 없음 */}
            <div className="min-w-0 sm:col-span-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                <span className="font-bold">신뢰도 가감점(신인도) <span className="font-normal text-ink-500">현재 {result?.trust ? `${result.trust.total}점` : "0점"}{co.trustItems?.length ? ` · ${co.trustItems.length}개 선택` : ""}</span></span>
              </div>
              <div className="mt-2">
                <TrustPicker rule={result?.trust?.rule ?? active?.trust} selected={co.trustItems ?? []} onChange={(ids) => set("trustItems", ids)} score={result?.trust} auto={trustAuto} checked={!!corp} hideTitle
                  note={corp && savedBiz?.bizno === corp.bizno && savedBiz.biz?.trustItems ? <>마이페이지 <Link href="/account/business" className="font-semibold underline">사업자정보설정</Link>에 저장한 항목을 불러왔습니다. 여기서 고치면 이 공고 예측에만 반영됩니다.</> : undefined} />
              </div>
            </div>
          </div>
  );

  // 3단계 흐름: 평가 기준과 평가표 → 참가자격 → 저장·첨부 안내를 2단계 '입찰 공고 선택' 카드 안에 그린다 (사용자 요청 2026-12-08)
  const flowPick = flow ? (
    <div className="mt-5 space-y-6 border-t border-ink-100 pt-5">
      <div id="sheet" className="min-w-0 scroll-mt-24">
        <h3 className="text-lg font-bold">평가 기준과 평가표</h3>
          {/* 고른 공고의 첨부파일을 자동으로 확인해 평가표를 적용한다 (첨부가 없으면 표시하지 않는다) */}
          {(!docs || docs.sheet || docs.files.length > 0) && (
          <div className="mt-3">
            {!docs ? (
              <LoadingBar label="공고 첨부파일을 확인하는 중" />
            ) : (
              <>
                {aiRead === "reading" ? (
                  <div className="rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">
                    <p>공고 첨부의 배점표를 읽고 있습니다.<br />처음 읽는 공고는 첨부를 모두 받아 읽느라 10초~1분 걸립니다.<br />다 읽으면 평가표와 아래 분석이 차례로 나옵니다.</p>
                    <LoadingBar label="배점표 판독 중" />
                  </div>
                ) : (docs.sheet || docs.files.length > 0) && (
                  <p className={`rounded-xl px-3 py-2 text-sm ${docs.sheet ? "bg-mint-50 text-mint-700" : "bg-paper text-ink-500"}`}>
                    {docs.sheet?.reader?.by === "ai"
                      ? `공고 첨부의 배점표에서 평가항목 ${docs.sheet.items.length}개를 읽었습니다. 원문 문구와 배점 합계 확인을 통과해 원문 배점으로 계산합니다.`
                      : docs.sheet && !docs.sheetFile
                        ? `공고 첨부에서 평가항목 ${docs.sheet.items.length}개를 읽어 원문 배점으로 계산합니다.`
                      : docs.sheet
                        ? `첨부 '${docs.sheetFile}'에서 평가항목 ${docs.sheet.items.length}개를 읽어 원문 배점으로 계산합니다.`
                        : `이 공고의 첨부에서 평가 배점표를 ${aiRead === "fail" ? "읽지 못했습니다(판독 일시 오류)" : "찾지 못했습니다"}. 공고의 낙찰방법·금액에 맞는 기준표(${template?.criteria?.name ?? bid.contractMethod})로 계산합니다.`}
                  </p>
                )}
                {sheetCheck === "checking" && docs.sheet && (
                  <div className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">
                    <p>배점표의 등급별 점수와 구간을 원문 표와 한 번 더 맞춰 보고 있습니다.</p>
                    <LoadingBar label="평가표 확인 중" />
                  </div>
                )}
                {docs.files.length > 0 && (
                  <details className="group mt-3">
                  <summary className="cursor-pointer select-none text-sm font-semibold text-ink-500 hover:text-ink">첨부파일 {docs.files.length}개 <span className="group-open:hidden">펼치기</span><span className="hidden group-open:inline">접기</span></summary>
                  <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                    {docs.files.map((f) => (
                      <li key={f.url} className="min-w-0">
                        <a href={f.url} target="_blank" rel="noreferrer" className={`flex min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm hover:bg-ink-100/60 ${f.name === docs.sheetFile ? "bg-mint-50 font-semibold" : "bg-paper"}`}>
                          <span className="min-w-0 [overflow-wrap:anywhere]">{f.name}</span>
                          <span className="shrink-0 text-xs text-ink-300">{f.name === docs.sheetFile ? "평가표 출처" : f.kind}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                  </details>
                )}
              </>
            )}
          </div>
          )}
        {(stageReady[0] || shows(1)) && (
        <div className="mt-4 rounded-2xl border border-ink-100 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">{active.title}</h3>
          <div className="flex items-center gap-2">
            <span className="chip">{active.source === "extracted" ? `공고 원문 배점 · 신뢰도 ${active.confidence}` : active.noticeFacts?.length ? `기준표 + 공고서 기준 ${active.noticeFacts.length}가지` : "기준표"}</span>
            {sheet && <button type="button" className="text-xs font-semibold text-ink-500 hover:text-ink" onClick={() => setSheet(null)}>공고 기준으로 되돌리기</button>}
          </div>
        </div>
        {active.reader?.by === "ai" && <AiReadNote />}
        <NoticeFacts sheet={active} />
        <CriteriaInfo sheet={active} />
        <SheetTable sheet={active} onEdit={editItem} onRemove={removeItem} onAdd={(label, max, kind) => active && setSheet({ ...active, items: [...active.items, { id: `u${Date.now()}`, label, max, kind: kind ?? kindOf(label), group: "추가 항목" }] })} />
        <SheetDetail sheet={active} />
        <SheetNotes notes={active.notes} />
        </div>
        )}
      </div>
      {/* 유사 실적 조회는 함께 시작하도록 미리 그려 두고, 평가표 확인이 끝나면 보여 준다 */}
      <div id="corp" className="min-w-0 scroll-mt-24" hidden={!shows(1)}>
        <h3 className="text-lg font-bold">입찰 기업 참가자격</h3>
        <p className="mt-1 text-sm text-ink-500">1단계에서 조회한 {corp?.corpName ?? "기업"}으로 이 공고의 참가자격을 확인하고, 업력·종업원 수·유사 실적을 1단계 입찰 기업 정보에 채웠습니다.</p>
        {corp && <EligibilityPanel result={eligibility} />}
        {perfBizno && <PerfLookup api={PERF_API} bid={bid} bizno={perfBizno} since={corp?.nara?.registeredAt} sheetPeriod={sheetPeriod} rules={perfRules} checkApi={STATIC && CORP_API ? CORP_API : undefined} onChange={onPerf} />}
      </div>
      {shows(2) && (
      <div className="min-w-0">
          <TrialNote state={trial} />
          <SavedNote
            restored={savedPred ? { savedAt: savedPred.savedAt, closeAt: savedPred.closeAt } : null}
            savedAt={justSaved?.k === `${SRC}:${bid.id}` ? justSaved.at : null}
            closeAt={bid.closeAt}
            onRecalc={canRecalc ? recalc : undefined}
            refetchNote="나라장터 유사 실적과 특허·신뢰도 가감점 자동 확인 값"
          />
          {searchBox}
      </div>
      )}
    </div>
  ) : null;

  return (
    <div className="space-y-6">
    {bizAsk && <BizUpdateDialog onCancel={() => setBizAsk(null)} onOk={applyBizAsk} />}
    {!flow && <StepBar steps={[
      { label: "공고 선택", state: "done" },
      { label: "우리 회사 조회", state: corpDone ? "done" : "now", href: "#corp" },
      { label: "결과 확인", state: corpDone ? "now" : "todo", href: "#score" },
    ]} />}
    {flowPick && (flow?.pickSlot ? createPortal(flowPick, flow.pickSlot) : <section className="card p-6">{flowPick}</section>)}
    {busyAt(2) ? (
      <section className="card min-w-0 p-6">
        <h3 className="text-lg font-bold">한눈에 보기</h3>
        <LoadingBar label={`${[!awardReady ? (PRIV ? "지난 개찰 결과" : "낙찰 결과") : "", ...settlingWhat].filter(Boolean).join("·") || "분석 자료"}를 확인하는 중입니다. 끝나면 한눈에 보기와 아래 분석이 차례로 나옵니다.`} />
      </section>
    ) : shows(2) && (
    <PredictSummary
      title="한눈에 보기"
      tiles={tiles}
      links={[
        // 화면 순서대로: 2단계 평가표 → 3-1 낙찰 결과 분석 → 3-2 참가 예상 기업 → 3-3 투찰금액 → 예상 평가점수 (네 출처 같은 순서·이름)
        { href: "#sheet", label: "평가표" },
        { href: "#award", label: "낙찰 결과 분석" },
        ...(rivalsN ? [{ href: "#rivals", label: "참가 예상 기업" }] : []),
        { href: "#rate", label: "투찰금액" },
        { href: "#score", label: "예상 평가점수" },
      ]}
    >
      {/* 점수를 올릴 수 있는 곳: 예상 평가점수 타일 바로 아래, 같은 카드 안에서 보여 준다 (사용자 요청) */}
      {result && result.tips.length > 0 && (
        <div className="mt-4 border-t border-ink-100 pt-4">
          <h3 className="text-sm font-bold">점수를 올릴 수 있는 곳</h3>
          <ol className="mt-2 grid gap-y-1.5 text-sm leading-relaxed text-ink-500">
            {result.tips.map((t, n) => (
              <li key={t} className="flex min-w-0 gap-2"><span className="font-bold text-mint-600 tabular-nums">{n + 1}</span><span className="min-w-0 [overflow-wrap:anywhere]">{t}</span></li>
            ))}
          </ol>
        </div>
      )}
    </PredictSummary>
    )}
    {/* 한 영역에 한 구성씩 세로로: 낙찰 결과 분석 → 참가 예상 기업 → 이 공고의 예상 투찰금액 분석 → 예상 평가점수 */}
      {/* 1. 공고: 3단계 흐름에서는 2단계 '입찰 공고 선택' 카드 안(pickSlot)에 그린다 */}
      {!flow && (
      <section className="card p-6">
        <Step n={1} title="공고 선택" />
        <div className="mt-4 rounded-2xl bg-paper p-4">
          <p className="text-xs text-ink-500">{NURI ? "누리장터 공고 · " : D2B ? "국방전자조달 공고 · " : ""}{bid.bizType ?? "용역"} · {bid.category} · {NURI ? (bid.awardRaw ?? bid.contractMethod).replace("에의한낙찰자결정", "") : bid.contractMethod} · 공고번호 {bid.bidNtceNo}</p>
          <p className="mt-1 font-bold leading-snug"><CloseDdayBadge iso={bid.closeAt} className="mr-1.5 align-[1px]" /><CloseDay iso={bid.closeAt} />{bid.title}</p>
          <p className="mt-1 text-sm text-ink-500">{bid.agency} · {bid.baseAmount ? `${amountLabel} ${won(bid.baseAmount)}` : "금액 미공개"}{bid.lowerLimitRate ? ` · 낙찰하한율 ${bid.lowerLimitRate}%` : ""}</p>
          {PRIV && <a href={bid.detailUrl} className="mt-2 inline-block text-xs font-semibold text-mint-700 hover:underline">{D2B ? "국방전자조달" : "누리장터"} 공고 상세 보기</a>}
        </div>
        <TrialNote state={trial} />
        <SavedNote
          restored={savedPred ? { savedAt: savedPred.savedAt, closeAt: savedPred.closeAt } : null}
          savedAt={justSaved?.k === `${SRC}:${bid.id}` ? justSaved.at : null}
          closeAt={bid.closeAt}
          onRecalc={canRecalc ? recalc : undefined}
          refetchNote="나라장터 유사 실적과 특허·신뢰도 가감점 자동 확인 값"
        />
        {searchBox}
        {/* 고른 공고의 첨부파일을 자동으로 확인해 평가표를 적용한다 (첨부가 없으면 표시하지 않는다) */}
        {(!docs || docs.sheet || docs.files.length > 0) && (
        <div className="mt-4 border-t border-ink-100 pt-4">
          {!docs ? (
            <p className="text-sm text-ink-300">첨부파일 확인 중…</p>
          ) : (
            <>
              {aiRead === "reading" ? (
                <div className="rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">
                  <p>공고 첨부의 배점표를 읽고 있습니다.<br />처음 읽는 공고는 첨부를 모두 받아 읽느라 10초~1분 걸립니다.<br />그동안은 기준표로 계산합니다.</p>
                  <LoadingBar label="배점표 판독 중" />
                </div>
              ) : (docs.sheet || docs.files.length > 0) && (
                <p className={`rounded-xl px-3 py-2 text-sm ${docs.sheet ? "bg-mint-50 text-mint-700" : "bg-paper text-ink-500"}`}>
                  {docs.sheet?.reader?.by === "ai"
                    ? `공고 첨부의 배점표에서 평가항목 ${docs.sheet.items.length}개를 읽었습니다. 원문 문구와 배점 합계 확인을 통과해 원문 배점으로 계산합니다.`
                    : docs.sheet && !docs.sheetFile
                      ? `공고 첨부에서 평가항목 ${docs.sheet.items.length}개를 읽어 원문 배점으로 계산합니다.`
                    : docs.sheet
                      ? `첨부 '${docs.sheetFile}'에서 평가항목 ${docs.sheet.items.length}개를 읽어 원문 배점으로 계산합니다.`
                      : `이 공고의 첨부에서 평가 배점표를 ${aiRead === "fail" ? "읽지 못했습니다(판독 일시 오류)" : "찾지 못했습니다"}. 공고의 낙찰방법·금액에 맞는 기준표(${template?.criteria?.name ?? bid.contractMethod})로 계산합니다.`}
                </p>
              )}
              {sheetCheck === "checking" && docs.sheet && <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">배점표의 등급별 점수와 구간을 원문 표와 한 번 더 맞춰 보고 있습니다. 바로잡을 항목이 있으면 점수가 바뀝니다.</p>}
              {docs.files.length > 0 && (
                <details className="group mt-3">
                <summary className="cursor-pointer select-none text-sm font-semibold text-ink-500 hover:text-ink">첨부파일 {docs.files.length}개 <span className="group-open:hidden">펼치기</span><span className="hidden group-open:inline">접기</span></summary>
                <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                  {docs.files.map((f) => (
                    <li key={f.url} className="min-w-0">
                      <a href={f.url} target="_blank" rel="noreferrer" className={`flex min-w-0 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm hover:bg-ink-100/60 ${f.name === docs.sheetFile ? "bg-mint-50 font-semibold" : "bg-paper"}`}>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{f.name}</span>
                        <span className="shrink-0 text-xs text-ink-300">{f.name === docs.sheetFile ? "평가표 출처" : f.kind}</span>
                      </a>
                    </li>
                  ))}
                </ul>
                </details>
              )}
            </>
          )}
        </div>
        )}
      </section>
      )}

      {/* 2. 우리 회사 조회: 참가자격·기업 정보·유사 실적 (3단계 흐름에서는 2단계 카드 안) */}
      {!flow && (
      <section id="corp" className="card scroll-mt-24 p-6">
        <Step n={flow ? "3-2" : 2} title={flow ? "입찰 기업 참가자격" : "우리 회사 조회"} />
        <p className="mt-2 text-sm text-ink-500">{flow
          ? <>1단계에서 조회한 {corp?.corpName ?? "기업"}으로 이 공고의 참가자격을 확인하고, 업력·종업원 수·유사 실적을 1단계 입찰 기업 조회의 입찰 기업 정보에 채웠습니다.</>
          : "사업자번호나 기업명 하나로 참가자격을 확인하고, 업력·종업원 수·유사 실적을 아래 3번에 채웁니다."}</p>
        <div className="mt-4">
          <div className="min-w-0">
            {!flow && <CorpSearch id="corp-no" label="사업자등록번호 또는 기업명" value={bizno} onChange={setBizno} onBizno={(no) => lookup(no)} busy={corpLoading} disabled={!CORP_API} />}
            {corpLoading ? <LoadingBar label="국세청·나라장터·금융위원회 기업 정보를 조회하는 중" /> : <p className="mt-1 text-xs text-ink-500">
              {corpMsg || (CORP_API
                ? "국세청 사업자 상태, 나라장터 조달업체 등록 정보, 금융위원회 기업기본정보·재무정보를 한 번에 조회합니다."
                : "공개 미리보기에서는 직접 입력합니다.")}
            </p>}
            {corp && <EligibilityPanel result={eligibility} />}
            {corp && (
              <CorpPanel corp={corp} />
            )}
            {perfBizno && <PerfLookup api={PERF_API} bid={bid} bizno={perfBizno} since={corp?.nara?.registeredAt} sheetPeriod={sheetPeriod} rules={perfRules} checkApi={STATIC && CORP_API ? CORP_API : undefined} onChange={onPerf} />}
          </div>
        </div>
      </section>
      )}

      {/* 3. 입찰 기업 정보: 3단계 흐름에서는 1단계 입찰 기업 조회 카드 안에 그린다 */}
      {flow?.inputsSlot ? createPortal(inputsGrid, flow.inputsSlot) : (
      <section className="card p-6">
        <Step n={flow ? "3-3" : 3} title="입찰 기업 정보" />
        {inputsGrid}
      </section>
      )}

    {/* 평가표 (전체 폭, 3단계 흐름에서는 2단계 카드 안) */}
    {!flow && (
    <section id="sheet" className="card min-w-0 scroll-mt-24 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-bold">{active.title}</h3>
          <div className="flex items-center gap-2">
            <span className="chip">{active.source === "extracted" ? `공고 원문 배점 · 신뢰도 ${active.confidence}` : active.noticeFacts?.length ? `기준표 + 공고서 기준 ${active.noticeFacts.length}가지` : "기준표"}</span>
            {sheet && <button type="button" className="text-xs font-semibold text-ink-500 hover:text-ink" onClick={() => setSheet(null)}>공고 기준으로 되돌리기</button>}
          </div>
        </div>
        {active.reader?.by === "ai" && <AiReadNote />}
        <NoticeFacts sheet={active} />
        <CriteriaInfo sheet={active} />
        <SheetTable sheet={active} onEdit={editItem} onRemove={removeItem} onAdd={(label, max, kind) => active && setSheet({ ...active, items: [...active.items, { id: `u${Date.now()}`, label, max, kind: kind ?? kindOf(label), group: "추가 항목" }] })} />
        <SheetDetail sheet={active} />
        <SheetNotes notes={active.notes} />
      </section>
    )}

    {/* 평가 기준 아래: 직전 낙찰·과거 같은 사업·비슷한 공고의 낙찰 결과 */}
    {!shows(3) ? null : D2B ? <div id="award" className="scroll-mt-24"><D2bRateCard step={awardN} stat={d2bRate} kind={d2bRaw?.kind ?? ""} agency={bid.agency} from={d2b.data?.from} baseAmount={bid.baseAmount} past={d2bPastOf(d2b.data?.results ?? [], d2bRaw)} same={samePast ?? []} /></div>
    : NURI ? <div id="award" className="scroll-mt-24"><NuriRateCard step={awardN} stat={nuriRate} award={nuriRaw?.award} biz={nuriRaw?.biz} from={nuri.data?.from} baseAmount={bid.baseAmount} amountLabel={amountLabel} past={nuriPastOf(nuri.data?.results ?? [], nuriRaw)} same={samePast ?? []} /></div>
    : <div id="award" className="scroll-mt-24"><AwardAnalysisSection step={awardN} analysis={analysis} loading={analysisLoading} fc={fcView} bidRate={co.bidRate} floor={active.lowerLimit ?? bid.lowerLimitRate} isNego={isNego} baseAmount={bid.baseAmount} showFacts={showForecast} chance={scoreStage === "score" ? chance : undefined} kind={{ bizType: bid.bizType, contractMethod: bid.contractMethod }} /></div>}
    {/* 참가 예상 기업이 입찰한다면: 업체별 예상 평가점수·투찰금액 (우리 회사와 같은 평가표) */}
    {shows(4) && rivalsWaiting && (
      <section id="rivals" className="card min-w-0 scroll-mt-24 p-6">
        <StepTitle n={rivalsN}>참가 예상 기업의 예상 점수·투찰금액</StepTitle>
        <LoadingBar label="분석 중입니다. 참가 예상 기업마다 지난 개찰·낙찰 기록으로 예상 투찰금액과 점수를 계산하고 있습니다(30초 안팎)." />
      </section>
    )}
    {shows(4) && likelyOnly && <LikelyListSection fc={fc} step={rivalsN} />}
    {/* 업체 조회는 미리 시작해 두고, 낙찰 결과 분석이 나온 뒤에 보여 준다 */}
    {showRivals && (
      <div hidden={!shows(4)}>
      <RivalPredictCard
        onBusy={onRivalBusy}
        step={rivalsN}
        api={CORP_API}
        candidates={rivalList}
        sheet={active}
        bid={bid}
        perfFrom={sheetPeriod?.from ?? yearsBefore(kstDate(bid.postedAt), sheetPeriod?.years ?? PERF_DEFAULT_YEARS)}
        floor={active.lowerLimit ?? bid.lowerLimitRate}
        priceBase={bid.baseAmount > 0 ? bid.baseAmount : 0}
        priceLabel={amountLabel}
        fallback={PRIV
          ? (D2B ? d2bRate : nuriRate) ? { value: (D2B ? d2bRate : nuriRate)!.p50, basis: "같은 종류 공고의 개찰 1순위 투찰률 가운데 값으로 대신함" } : undefined
          : isNego
            ? (fc.rival ?? fc.winRate) && { value: (fc.rival ?? fc.winRate)!.value, basis: "같은 사업·비슷한 공고의 개찰 1위 투찰률로 대신함" }
            : (fc.suggestRate ?? fc.winRate) && { value: (fc.suggestRate ?? fc.winRate)!.value, basis: "같은 사업·비슷한 공고 낙찰자의 투찰률로 대신함" }}
        mine={scoreStage === "score" ? { name: corp?.corpName ?? co.corpName ?? "우리 회사", bizno: corp?.bizno ?? co.bizno, total: result.total, max: result.max, passed: result.passed, rate: co.bidRate } : undefined}
        listBasis={PRIV
          ? `${D2B ? "국방전자조달" : "누리장터"} 같은 기관과 공고명이 비슷한 공고의 지난 개찰에서 1~5위에 든 업체입니다. 참가 등록 업체 전체가 아닙니다.`
          : likelyBasis(fc).join(" ") || "같은 사업과 비슷한 공고의 낙찰·개찰 기록으로 고른 업체입니다."}
      />
      </div>
    )}
      {/* 4. 투찰금액: 낙찰 기준 금액을 먼저 보여 주고, 조절바로 내 투찰금액을 고른다 */}
      {shows(5) && (
      <section id="rate" className="card min-w-0 scroll-mt-24 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Step n={rateN} title="이 공고의 예상 투찰금액 분석" />
          <ResetButton onClick={() => { setCo((c) => ({ ...c, bidRate: bidRate0, rivalRate: rival0 })); setPreSet(null); }} disabled={co.bidRate === bidRate0 && co.rivalRate === rival0 && !preSet} />
        </div>
        <BidRateGuide
          kind={isNego ? "nego" : active.method === "적격심사" ? "qual" : "other"}
          method={active.method === "협상에 의한 계약" || active.method === "종합심사" || active.method === "적격심사" ? active.method : bid.contractMethod ?? active.method}
          postedAt={bid.postedAt}
          assess={assessIn}
          priv={NURI ? "누리장터" : undefined}
          firstRates={nuriFirst}
          onPre={setPreSet}
          rec={rec}
          base={bid?.baseAmount ?? 0}
          baseLabel={amountLabel}
          info={docs?.qual?.info}
          pre={preUsed}
          floor={active.lowerLimit ?? bid?.lowerLimitRate}
          window={scoreStage === "score" ? result.rateWindow : undefined}
          suggest={isNego ? undefined : fc.suggestRate}
          bidRate={co.bidRate}
          onBidRate={(v) => set("bidRate", v)}
          rivalRate={co.rivalRate}
          firstMean={!PRIV && analysis?.similar?.stat?.ranks && analysis.similar.stat.ranks.mean[0] > 50 ? { value: analysis.similar.stat.ranks.mean[0], n: analysis.similar.stat.ranks.n } : undefined}
          winRate={fc.winRate}
          chanceAt={chanceAt}
          rivalHint={D2B
            ? d2bRate ? `${d2bRate.scope === "near" ? "공고명·금액·기관이 가까운(최근 가중)" : d2bRate.scope === "agency" ? "같은 기관" : "같은 구분"} 국방전자조달 공고 개찰 1순위 투찰률 가운데 값 (${d2bRate.n}건, ${d2bRate.p25}~${d2bRate.p75}%).` : `같은 구분의 국방전자조달 개찰 순위 자료가 적어 기본값 ${DEFAULT_COMPANY.rivalRate}%를 씁니다.`
            : NURI
            ? nuriRate ? `같은 업무·낙찰방법 누리장터 공고 개찰 1순위 투찰률 가운데 값 (${nuriRate.n}건, ${nuriRate.p25}~${nuriRate.p75}%).` : `같은 업무·낙찰방법의 민간 개찰 결과가 없어 기본값 ${DEFAULT_COMPANY.rivalRate}%를 씁니다.`
            : fc.rival
            ? `${fc.rival.basis} (낙찰 결과 분석).`
            : rivalEst
            ? `${rivalBasis(rivalEst)}${!rivalEst.prior && awardStats && awardStats.coverage.weeks < awardStats.coverage.totalWeeks ? ` (연간 ${awardStats.coverage.totalWeeks}주 중 ${awardStats.coverage.weeks}주 자료)` : ""}.`
            : `같은 수요기관의 과거 유사 공고가 없고 같은 조건 낙찰 표본도 ${MIN_SAMPLES}건 미만이라 기본값 ${DEFAULT_COMPANY.rivalRate}%를 씁니다.`}
        />
      </section>
      )}

    {shows(6) && (
    <section id="proposal" className="card min-w-0 scroll-mt-24 p-4 sm:p-6">
      <Step n={proposalN} title="제안서 준비 수준" />
      <p className="mt-2 text-sm leading-relaxed text-ink-500">
        제안서·발표를 위원이 보고 매기는 정성평가 점수를 이 수준으로 예상합니다. 바꾸면 아래 예상 평가점수와 맨 위 한눈에 보기에 바로 반영됩니다.
      </p>
      <div className="mt-4"><ProposalLevel store={store} hideLabel /></div>
      <p className="mt-3 text-xs leading-relaxed text-ink-500">
        {proposalItems.length
          ? `이 공고에서 반영되는 항목: ${proposalItems.map((i) => `${i.label}(${i.max}점)`).join(", ")}`
          : "이 공고의 평가표에는 제안 수준으로 예상하는 항목이 없어, 지금은 점수가 바뀌지 않습니다."}
      </p>
    </section>
    )}

    {/* 예상 평가점수: 사업자번호 조회 전에는 평가 기준만, 조회 후 참가 가능하면 예상 점수(항목별 직접 입력), 불가면 사유 */}
    {shows(6) && (
    <section id="score" className="card min-w-0 scroll-mt-24 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Step n={scoreN} title="예상 평가점수" />
        {scoreStage === "score" && <ResetButton onClick={resetScores} disabled={!result.edited.size && !result.maxEdited.size} />}
      </div>
      {scoreStage === "score" && <p className="mt-2 text-sm text-ink-500">항목 점수와 만점 칸에 입력하거나 막대를 끌어 고칠 수 있습니다. 합계·통과 여부와 맨 위 한눈에 보기에 바로 반영되고, 초기화를 누르면 처음 계산한 점수와 공고 배점으로 돌아갑니다.</p>}
      <div className="mt-4">
        {scoreStage === "criteria" && <CriteriaPanel sheet={active} passLabel={result.passLabel} />}
        {scoreStage === "checking" && (
          <section className="card p-6">
            <p className="font-bold">참가자격 확인 중</p>
            <p className="mt-2 text-sm text-ink-500">공고의 업종·지역 제한과 조회한 기업 정보를 대조하고 있습니다.<br />끝나면 예상 평가점수가 나옵니다.</p>
          </section>
        )}
        {scoreStage === "blocked" && eligibility && <BlockedPanel result={eligibility} corpName={corp?.corpName} />}
        {scoreStage === "score" && (<>
        {eligibility?.verdict === "확인 필요" && <ReviewNotice result={eligibility} />}
          <div className="overflow-hidden rounded-3xl bg-ink-900 text-white shadow-lift">
            <div className="p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-ink-300">예상 평가점수</p>
                <button type="button" onClick={resetScores} disabled={!result.edited.size && !result.maxEdited.size}
                  className="shrink-0 rounded-lg border border-white/25 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent">
                  초기화
                </button>
              </div>
              <div className="mt-2 flex items-end justify-between gap-3">
                <p className="text-6xl font-extrabold tabular-nums tracking-tight">{result.total}<span className="text-xl text-ink-300">/{result.max}</span></p>
                {result.passed !== undefined ? (
                  <span className={`rounded-lg px-3 py-1.5 text-sm font-bold ${result.passed ? "bg-mint text-white" : "bg-coral text-white"}`}>
                    {result.passed ? "통과 예상" : "미달 예상"}
                  </span>
                ) : result.pending > 0 && result.passLabel && (
                  <span className="rounded-lg bg-amber px-3 py-1.5 text-sm font-bold text-ink">확인 필요</span>
                )}
              </div>
              {result.pending > 0 && (
                <p className="mt-2 text-sm text-amber">확인 필요 항목 {result.pending}점 제외 · 그 항목까지 받으면 최대 {Math.round((result.total + result.pending) * 10) / 10}점</p>
              )}
              {result.passLabel && (
                <p className="mt-2 text-sm text-ink-300">
                  기준 {result.passLabel}{result.gap !== undefined && ` · ${result.gap >= 0 ? `${result.gap}점 여유` : `${Math.abs(result.gap)}점 부족`}`}
                </p>
              )}
              {isNego && <p className="mt-1 text-sm text-ink-300">기술 {result.techScore}/{result.techMax} · 가격 {Math.round((result.total - result.techScore) * 10) / 10}</p>}
              {result.rateWindow && <PassAmount bid={bid} window={result.rateWindow} info={docs?.qual?.info} analysis={analysis} />}
            </div>
            <ul className="space-y-4 border-t border-white/10 p-5 sm:p-6">
              {result.items.map((i) => (
                <li key={i.id}>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                    <span className="min-w-0 font-semibold">{i.label}</span>
                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums text-xs text-ink-300">
                      <label className="inline-flex items-center gap-1">현재
                        <ScoreInput score={i.unknown ? undefined : i.score} max={i.max} label={`${i.label} 점수`} edited={result.edited.has(i.id)}
                          onChange={(v) => setScoreEdits((e) => { const n = { ...e }; if (v === undefined) delete n[i.id]; else n[i.id] = v; return n; })} />점
                      </label>
                      <span className="text-white/30">|</span>
                      {i.max > 0 || result.maxEdited.has(i.id) ? (
                        <label className="inline-flex items-center gap-1">만점
                          <ScoreInput score={i.max} max={0} min={0.1} placeholder="만점" label={`${i.label} 만점`} edited={result.maxEdited.has(i.id)}
                            onChange={(v) => setMaxEdits((e) => { const n = { ...e }; if (v === undefined || v <= 0) delete n[i.id]; else n[i.id] = v; return n; })} />점
                        </label>
                      ) : <span>가·감점 항목</span>}
                    </span>
                  </div>
                  {i.max > 0 && <ScoreSlider score={i.unknown ? undefined : i.score} max={i.max} label={`${i.label} 점수 조절`}
                    onChange={(v) => setScoreEdits((e) => ({ ...e, [i.id]: v }))} />}
                  <p className="mt-1 text-xs text-ink-300">
                    {result.edited.has(i.id) || result.maxEdited.has(i.id) ? <>{[
                      result.edited.has(i.id) ? "직접 입력한 점수" : `산정 점수 ${i.score}점`,
                      result.maxEdited.has(i.id) ? `직접 입력한 만점 (공고 배점 ${baseResult?.items.find((b) => b.id === i.id)?.max ?? ""}점)` : "",
                    ].filter(Boolean).join(" · ")}입니다. <button type="button" className="font-semibold text-mint-300 underline-offset-2 hover:underline" onClick={() => resetItem(i.id)}>{result.maxEdited.has(i.id) ? "공고 기준으로 되돌리기" : "계산값으로 되돌리기"}</button></> : i.unknown ? `확인 필요: ${i.reason}` : <>{i.max > 0 && i.score >= i.max ? "만점 기준" : "산정 기준"}: {i.reason}{i.max > 0 ? ` ${pct(i.score, i.max)}%` : ""}</>}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {active.method === "적격심사" && <PerfCapCard sheet={active} bid={bid} co={jointOk && members.length ? { ...coEff, pastPerformance: coEff.pastPerformance + members.reduce((a, m) => a + m.perf, 0) } : coEff} />}
          <p className="mt-4 text-xs leading-relaxed text-ink-300">
            {active.source === "extracted" && active.items.some((i) => i.bands || i.recognition || i.criteria) || active.scale
              ? "점수 구간·서류 인정 범위·정성 등급은 공고 첨부에서 읽은 기준을 적용했습니다. 정성평가는 위원이 제안서와 발표를 보고 매기므로, 제안 준비 수준으로 고른 등급은 예상치입니다. 실제로 인정되는 서류는 제출 전 공고 원문으로 확인하세요."
              : "예측값은 평가표와 입력한 기업 정보로 계산한 추정치입니다. 공고 첨부에서 세부기준을 읽지 못한 항목은 기준표 규칙으로 계산했고, 정성평가는 위원 판단에 따라 달라집니다."}
            {active.criteria && ` 적용 기준표: ${active.criteria.name} (${active.criteria.status}).`}
            {D2B && " 국방전자조달은 공고 첨부(공고서·평가 기준)를 공공데이터로 주지 않아, 평가표는 공고 상세의 낙찰하한율·추정가격에 맞는 조달청 기준표로 추정했습니다. 방위사업청·각 군의 적격심사 세부기준은 국방전자조달 공고서로 꼭 확인하세요."}
            {NURI && " 누리장터 공고는 가격 평가 산식과 낙찰하한율이 공고마다 다르고 공고 목록에 값이 없어, 공고서에서 읽지 못한 부분은 나라장터 기준 산식으로 추정했습니다. 공고서의 가격 평가 방법을 꼭 확인하세요."}
          </p>
          {validation && <ValidationNote v={validation} />}
        </>)}
      </div>
    </section>
    )}
    </div>
  );
}

/** 재무 금액: 1조 이상은 조 단위로 줄여 표 폭을 지킨다 */
const fmtWon = (n?: number): string => {
  if (n === undefined) return "-";
  if (n < 0) return `-${fmtWon(-n)}`;
  if (n >= 1e12) return `${(n / 1e12).toFixed(1).replace(/\.0$/, "")}조원`;
  return won(n);
};
/** 영문 네트워크 오류는 그대로 보이지 않는다 */
const friendly = (e: string) => (/등록되지 않은 서비스키/.test(e) ? "이 자료의 공공데이터포털 활용신청이 아직 승인되지 않았습니다." : /[가-힣]/.test(e) ? e : "잠시 후 다시 시도해 주세요");

/** 사업자번호 조회 결과: 출처별로 나눠 보여 준다 */
const VERDICT_TONE: Record<Verdict, string> = {
  가능: "bg-mint-50 text-mint-700",
  불가: "bg-coral-100 text-ink",
  "확인 필요": "bg-amber-100 text-ink",
};
const VERDICT_TILE: Record<Verdict, Tone> = { 가능: "mint", 불가: "coral", "확인 필요": "amber" };
const VERDICT_SOLID: Record<Verdict, string> = { 가능: "bg-mint text-white", 불가: "bg-coral text-white", "확인 필요": "bg-amber text-ink" };
const VERDICT_TITLE: Record<Verdict, string> = {
  가능: "업종·지역 기준 참가 가능",
  불가: "현재 등록 정보로는 참가 불가",
  "확인 필요": "참가 가능 여부 확인 필요",
};

/** 사업자번호 조회 결과와 공고의 업종·지역 제한을 대조한 참가자격 1차 판정 */
/** 공고와 관계없이 쓰는 업체 값 (업력·종업원 수·기술인력·실적·신용평가등급·창업기업). 나라장터 흐름은 공고를 고르기 전 1단계에서도 보여 준다 */
export function CompanyBasics({ store, corp, perfAuto, credit, smallFirm, perfLabel }: { store: CompanyStore; corp?: CorpLookup | null; perfAuto: boolean; credit: boolean; smallFirm: boolean; /** 실적 칸 이름 (마이페이지 사업자정보설정은 "실적 (억원)") */ perfLabel?: string }) {
  const { co, setCo, auto, perfEok, setPerfEok, setManualPerf, creditMsg } = store;
  const set = <K extends keyof CompanyInput>(k: K, v: CompanyInput[K]) => setCo((c) => ({ ...c, [k]: v, unset: withoutUnset(c.unset, [k as CompanyFactKey]) }));
  const blank = (k: CompanyFactKey) => !!co.unset?.includes(k);
  const clear = (k: CompanyFactKey) => setCo((c) => ({ ...c, unset: [...new Set([...(c.unset ?? []), k])] }));
  return (
    <>
    <p className="text-xs leading-relaxed text-ink-500 sm:col-span-3">
      값마다 출처를 표시합니다. <b className="text-mint-700">자동</b>은 공공데이터로 1차로 채운 값, <b className="text-ink">수정됨</b>은 고객이 증빙 서류 기준으로 고친 값, <b className="text-ink">직접 입력</b>은 공공데이터에 없어 고객이 넣는 값, <b className="text-ink">입력 필요</b>는 아직 넣지 않아 그 값을 쓰는 평가 항목을 계산하지 않은 칸입니다.<br />심사에서는 증빙 서류 값이 기준입니다.
    </p>
    <Num label="업력 (년)" example="5" value={blank("years") ? null : co.years} onChange={(v) => set("years", v)} onClear={() => clear("years")} tag={<FactTag auto={auto.years} current={co.years} blank={blank("years")} onReset={(v) => set("years", Number(v))} />} hint={EVIDENCE.years} />
    <Num label="종업원 수 (명)" example="12" value={blank("employees") ? null : co.employees} onChange={(v) => set("employees", v)} onClear={() => clear("employees")} tag={<FactTag auto={auto.employees} current={co.employees} blank={blank("employees")} onReset={(v) => set("employees", Number(v))} />} hint={EVIDENCE.employees} />
    <Num label="분야 기술인력 (명)" example="3" value={blank("techStaff") ? null : co.techStaff} onChange={(v) => set("techStaff", v)} onClear={() => clear("techStaff")} tag={<FactTag blank={blank("techStaff")} />} hint={EVIDENCE.techStaff} />
    <div>
      <span className="label flex flex-wrap items-center gap-1.5">{perfLabel ?? (perfAuto ? "직접 추가 실적 (억원)" : "유사 실적 합계 (억원)")} <FactTag /></span>
      <input className="input" inputMode="decimal" placeholder="예: 6.5" value={perfEok} onChange={(e) => { setPerfEok(e.target.value); setManualPerf(Math.round((Number(e.target.value) || 0) * 1e8)); }} />
      <p className="mt-1 text-xs text-ink-500">{perfAuto ? "자동 조회에 없는 실적: 수의계약·민간·하도급, 조회 기간 이전 실적. " : ""}증빙: {EVIDENCE.perf}</p>
    </div>
    {credit && <div className="sm:col-span-2">
      <span className="label flex flex-wrap items-center gap-1.5">신용평가등급 <FactTag auto={auto.creditGrade} current={co.creditGrade} blank={blank("creditGrade")} onReset={(v) => set("creditGrade", v as CreditGrade)} /></span>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input w-auto" value={blank("creditGrade") ? "" : co.creditGrade} onChange={(e) => (e.target.value ? set("creditGrade", e.target.value as CreditGrade | "없음") : clear("creditGrade"))}>
          <option value="">선택하세요</option>
          {CREDIT_GRADES.map((g) => <option key={g}>{g}</option>)}
          <option value="없음">없음 (미제출)</option>
        </select>
        <label className="btn-ghost btn-sm cursor-pointer">
          신용평가등급확인서로 읽기
          <input type="file" accept=".pdf,.hwpx,.docx,.txt" className="sr-only" onChange={(e) => { readCreditFile(store, e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      <p className="mt-1 text-xs text-ink-500">{creditMsg || "신용평가등급은 공공데이터로 제공되지 않아 확인서에서 읽거나 직접 고릅니다."} 증빙: {EVIDENCE.creditGrade}</p>
    </div>}
    {smallFirm && (
      <label className="flex items-start gap-2 text-sm sm:col-span-3">
        <input type="checkbox" className="mt-1" checked={co.smallFirm} onChange={(e) => set("smallFirm", e.target.checked)} />
        <span>
          <span className="flex flex-wrap items-center gap-1.5 font-semibold">창업기업·소기업·소상공인 <FactTag /></span>
          <span className="block text-xs text-ink-500">
            {corp?.fsc?.smallBusiness !== undefined ? `금융위원회 기업기본정보: ${corp.fsc.smallBusiness ? "중소기업" : "중소기업 아님"} (소기업 여부는 확인서로 판단). ` : ""}
            물품 고시금액 미만은 신용평가 만점, 일반용역 실적 인정기간 7년. 증빙: {EVIDENCE.smallFirm}
          </span>
        </span>
      </label>
    )}
    </>
  );
}

/** 제안서 준비 수준: 0~100% 10 단위, 단계마다 간단한 설명 (기본 80%) */
export function ProposalLevel({ store, hideLabel }: { store: CompanyStore; hideLabel?: boolean }) {
  const { co, setCo } = store;
  const cur = proposalPct(co.proposal);
  return (
    <div>
      {!hideLabel && <span className="label">제안서 준비 수준</span>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {PROPOSAL_STEPS.map((s) => (
          <button key={s.pct} type="button" onClick={() => setCo((c) => ({ ...c, proposal: s.pct }))} aria-pressed={cur === s.pct}
            className={`flex min-w-0 items-baseline gap-2 rounded-xl border px-3 py-2 text-left text-sm ${cur === s.pct ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300"}`}>
            <span className="w-10 shrink-0 font-bold tabular-nums">{s.pct}%</span>
            <span className="min-w-0">{s.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** 신용평가등급확인서에서 등급을 읽는다 */
async function readCreditFile(store: CompanyStore, files: FileList | null) {
  const f = files?.[0];
  if (!f) return;
  store.setCreditMsg("읽는 중…");
  try {
    const d = await readDocument(f);
    const g = findCreditGrade(d.text);
    if (g) {
      store.setCo((c) => ({ ...c, creditGrade: g, unset: withoutUnset(c.unset, ["creditGrade"]) }));
      store.setAuto((a) => ({ ...a, creditGrade: { value: g, from: `서류 '${f.name}'` } }));
      store.setCreditMsg(`${f.name}에서 신용평가등급 ${g}를 확인했습니다.`);
    }
    else store.setCreditMsg("문서에서 등급을 찾지 못했습니다. 아래에서 직접 선택해 주세요.");
  } catch (e) {
    store.setCreditMsg(e instanceof UnsupportedDocError ? e.message : "파일을 읽지 못했습니다.");
  }
}

function EligibilityPanel({ result }: { result: Eligibility | null }) {
  if (!result) return <p className="mt-3 text-sm text-ink-300">공고의 참가자격 자료를 확인하는 중…</p>;
  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-ink-100 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3">
        <p className="font-bold">입찰 참가자격</p>
        <span className={`rounded-lg px-2.5 py-1 text-xs font-bold ${VERDICT_SOLID[result.verdict]}`}>{VERDICT_TITLE[result.verdict]}</span>
      </div>
      <ul className="divide-y divide-ink-100 border-t border-ink-100">
        {result.checks.map((c) => (
          <li key={c.label} className="grid gap-1 px-4 py-3 sm:grid-cols-[7.5rem_1fr]">
            <div className="flex items-center justify-between gap-2 sm:block">
              <p className="font-semibold">{c.label}</p>
              <span className={`inline-block rounded-md px-1.5 py-0.5 text-xs font-semibold sm:mt-1 ${VERDICT_TONE[c.verdict]}`}>{c.verdict}</span>
            </div>
            <DetailLines text={c.detail} className="min-w-0 break-keep leading-relaxed text-ink-500" />
          </li>
        ))}
      </ul>
      <p className="border-t border-ink-100 bg-ink-50 px-4 py-2.5 text-xs leading-relaxed text-ink-500">
        나라장터에 입력된 업종·지역 제한과 기업의 나라장터 등록 정보로 판정했습니다.<br />중소기업·직접생산·실적·등급 제한처럼 공고서 본문에만 있는 조건은 포함하지 않으니, 투찰 전 공고서의 참가자격을 함께 확인하세요.
      </p>
    </div>
  );
}

/** 판정 사유를 문장마다 한 줄로 나눠 보여 준다 (필요 업종 / 등록 여부 / 마감 안내처럼) */
function DetailLines({ text, className = "" }: { text: string; className?: string }) {
  const lines = text.split(/(?<=[.])\s+(?=\S)/).filter(Boolean);
  return (
    <span className={`block space-y-0.5 ${className}`}>
      {lines.map((l, n) => <span key={n} className="block">{l}</span>)}
    </span>
  );
}

/** AI가 첨부에서 읽은 배점표일 때 붙이는 안내 */
function AiReadNote() {
  return (
    <p className="mt-2 text-xs leading-relaxed text-ink-500">
      공고 첨부의 배점표를 읽어 정리했습니다.<br />항목 이름이 원문에 있는지, 배점 합계가 100점이고 나라장터에 등록된 기술·가격 배점과 맞는지 확인을 통과한 경우에만 씁니다.<br />제출 전 공고 원문으로 한 번 더 확인하세요.
    </p>
  );
}

/** 사업자번호 조회 전: 공고의 평가항목과 배점, 통과 기준만 보여 준다 */
function CriteriaPanel({ sheet, passLabel }: { sheet: EvalSheet; passLabel?: string }) {
  const max = Math.round(sheet.items.reduce((s, i) => s + Math.max(0, i.max), 0) * 10) / 10;
  return (
    <section className="card overflow-hidden">
      <div className="p-6">
        <p className="text-sm text-ink-500">평가 기준</p>
        <p className="mt-1 text-lg font-bold">{sheet.source === "extracted" ? "공고 첨부의 평가표" : sheet.criteria?.name ?? `${sheet.method} 기준표`} · {max}점 만점</p>
        {sheet.criteria && <p className="mt-1 text-xs text-ink-500">{sheet.criteria.status} · {sheet.criteria.source}</p>}
        {passLabel && <p className="mt-1 text-sm text-ink-500">통과 기준 {passLabel}</p>}
        {sheet.reader?.by === "ai" && <AiReadNote />}
        <NoticeFacts sheet={sheet} />
      </div>
      <ul className="divide-y divide-ink-100 border-t border-ink-100">
        {sheet.items.map((i) => (
          <li key={i.id} className="flex min-w-0 items-baseline justify-between gap-3 px-6 py-3 text-sm">
            <span className="min-w-0">
              <span className="block font-semibold">{i.label}</span>
              {i.group && <span className="block text-xs text-ink-300">{i.group}</span>}
            </span>
            <span className="shrink-0 tabular-nums text-ink-500">{i.max > 0 ? `${i.max}점` : "가·감점"}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-ink-100 bg-ink-50 px-6 py-3 text-sm leading-relaxed text-ink-500">
        사업자번호나 기업명으로 우리 회사를 조회하면 참가자격을 먼저 확인하고, 참가할 수 있는 경우 항목별 예상 평가점수를 계산합니다.
      </p>
    </section>
  );
}

/** 참가 불가: 예상 점수 대신 불가 사유를 보여 준다 */
function BlockedPanel({ result, corpName }: { result: Eligibility; corpName?: string }) {
  const blocked = result.checks.filter((c) => c.verdict === "불가");
  const review = result.checks.filter((c) => c.verdict === "확인 필요");
  return (
    <section className="card overflow-hidden border-coral/40">
      <div className="p-6">
        <span className="inline-block rounded-lg bg-coral px-2.5 py-1 text-xs font-bold text-white">참가 불가</span>
        {corpName && <p className="mt-3 text-sm text-ink-500">{corpName}</p>}
        <p className={`${corpName ? "mt-0.5" : "mt-3"} text-lg font-bold leading-snug`}>현재 등록 정보로는 이 공고에 참가할 수 없습니다</p>
        <p className="mt-1 text-sm text-ink-500">참가할 수 없는 공고라 예상 평가점수는 계산하지 않았습니다.</p>
      </div>
      <ol className="space-y-3 border-t border-ink-100 p-6 text-sm">
        {blocked.map((c, n) => (
          <li key={c.label} className="flex gap-3">
            <span className="font-bold tabular-nums text-coral">{n + 1}</span>
            <span className="min-w-0">
              <span className="block font-semibold">{c.label}</span>
              <DetailLines text={c.detail} className="mt-0.5 break-keep leading-relaxed text-ink-500" />
            </span>
          </li>
        ))}
      </ol>
      {review.length > 0 && (
        <p className="border-t border-ink-100 px-6 py-3 text-xs leading-relaxed text-ink-500">
          함께 확인할 것: {review.map((c) => c.label).join(", ")}. 자세한 내용은 왼쪽 입찰 참가자격 표에 있습니다.
        </p>
      )}
    </section>
  );
}

/** 확인 필요: 점수는 보여 주되 무엇을 확인해야 하는지 위에 적는다 */
/** 참가자격 일부를 확인하지 못했을 때 점수 카드 위 한 줄 (자세한 사유는 왼쪽 2번 참가자격 표) */
function ReviewNotice({ result }: { result: Eligibility }) {
  const review = result.checks.filter((c) => c.verdict === "확인 필요");
  return (
    <p className="mb-4 rounded-2xl bg-amber-100 px-4 py-3 text-sm leading-relaxed text-ink">
      <b>참가자격 확인 필요</b> · {review.map((c) => c.label).join("·")}. 아래 점수는 참가할 수 있다고 보고 계산한 예상치입니다.
    </p>
  );
}

/** 사업자정보설정에서 고친 칸이 들어 있는 줄 (corpEdit 키 → 줄) */
const EDIT_ROWS: Record<string, string[]> = {
  nts: ["state", "taxType"],
  nara: ["openedAt", "employees", "manufacturer", "registeredAt", "divisions", "region", "address", "industries"],
  fsc: ["establishedAt", "crno", "market", "smallBusiness"],
  finance: ["finance"],
  sanction: ["sanctions"],
  cert: ["disabledCert", "womenCert", "directProduction"],
};

export function CorpPanel({ corp, edited }: { corp: CorpLookup; edited?: Set<string> }) {
  const { nts, nara, fsc, finance, errors } = corp;
  const ed = (row: string) => !!edited && EDIT_ROWS[row].some((k) => edited.has(k));
  const ntsTone = !nts ? "" : !nts.registered || nts.state === "폐업자" ? "text-coral" : nts.state === "휴업자" ? "text-amber" : "text-mint-600";
  return (
    <div className="mt-3 overflow-hidden rounded-2xl border border-ink-100 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 bg-ink-50 px-4 py-3">
        <p className="font-bold">{corp.corpName ?? "상호 정보 없음"}</p>
        <p className="text-xs tabular-nums text-ink-500">
          {corp.bizno.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3")}{corp.ceoName ? ` · 대표 ${corp.ceoName}` : ""}
        </p>
      </div>
      <dl className="divide-y divide-ink-100">
        <Row edited={ed("nts")} title="사업자 상태" source="국세청" error={errors.nts}>
          {nts && <><span className={`font-semibold ${ntsTone}`}>{nts.registered ? nts.state || "확인 불가" : "미등록"}</span>{nts.registered && nts.taxType ? ` · ${nts.taxType}` : ""}{nts.closedAt ? ` · 폐업일 ${nts.closedAt}` : ""}{!nts.registered ? ` · ${nts.taxType}` : ""}</>}
        </Row>
        <Row edited={ed("nara")} title="조달업체 등록" source="나라장터" error={errors.nara} empty="나라장터 조달업체로 등록되어 있지 않습니다.">
          {nara && (
            <>
              <p>개업 {nara.openedAt ?? "-"} · 종업원 {nara.employees?.toLocaleString("ko-KR") ?? "-"}명{nara.manufacturer ? ` · ${nara.manufacturer}` : ""}{nara.registeredAt ? ` · 등록 ${nara.registeredAt}` : ""}</p>
              {nara.bizDivisions.length > 0 && <p className="text-ink-500">참여 분야 {nara.bizDivisions.join(", ")}</p>}
              {nara.address && <p className="text-ink-500">{nara.address}</p>}
              {nara.industryError && nara.industries.length === 0 && <p className="text-ink-500">등록 업종은 조회하지 못했습니다. 잠시 후 다시 조회해 주세요.</p>}
              {nara.industries.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {nara.industries.map((i) => (
                    <span key={i.code + i.name} className={`rounded-md px-1.5 py-0.5 text-xs ${i.representative ? "bg-ink text-white" : "bg-ink-50 text-ink-500"}`}>{i.name || `업종코드 ${i.code}`}</span>
                  ))}
                </div>
              )}
            </>
          )}
        </Row>
        <Row edited={ed("fsc")} title="기업 기본정보" source="금융위원회" error={errors.fsc} empty="법인 공시 정보가 없습니다. 개인사업자나 비공시 법인은 조회되지 않습니다.">
          {fsc && (
            <>
              <p>설립 {fsc.establishedAt ?? "-"}{fsc.employees ? ` · 종업원 ${fsc.employees.toLocaleString("ko-KR")}명` : ""}{fsc.smallBusiness !== undefined ? ` · ${fsc.smallBusiness ? "중소기업" : "중소기업 아님"}` : ""}{fsc.market ? ` · ${fsc.market}` : ""}</p>
              <p className="text-ink-500">법인등록번호 {fsc.crno.replace(/(\d{6})(\d{7})/, "$1-$2")}{fsc.auditOpinion ? ` · 감사의견 ${fsc.auditOpinion}` : ""}{fsc.auditor ? ` (${fsc.auditor})` : ""}{fsc.mainBank ? ` · 주거래은행 ${fsc.mainBank}` : ""}</p>
            </>
          )}
        </Row>
        {fsc && (
          <Row edited={ed("finance")} title="재무 요약" source="금융위원회" error={errors.finance} empty="공시된 재무제표가 없습니다. 외부감사 대상이 아니면 재무제표 서류로 확인합니다.">
            {finance.length > 0 && (
              <ul className="space-y-2">
                {finance.map((f) => (
                  <li key={f.year} className="rounded-xl bg-paper px-3 py-2">
                    <p className="text-xs font-semibold">{f.year} <span className="font-normal text-ink-300">{f.basis}</span></p>
                    <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums sm:grid-cols-4">
                      <div className="min-w-0"><dt className="text-ink-300">매출</dt><dd className="font-semibold [overflow-wrap:anywhere]">{fmtWon(f.sales)}</dd></div>
                      <div className="min-w-0"><dt className="text-ink-300">영업이익</dt><dd className={`font-semibold [overflow-wrap:anywhere] ${(f.operatingProfit ?? 0) < 0 ? "text-coral" : ""}`}>{fmtWon(f.operatingProfit)}</dd></div>
                      <div className="min-w-0"><dt className="text-ink-300">순이익</dt><dd className={`font-semibold [overflow-wrap:anywhere] ${(f.netIncome ?? 0) < 0 ? "text-coral" : ""}`}>{fmtWon(f.netIncome)}</dd></div>
                      <div className="min-w-0"><dt className="text-ink-300">부채비율</dt><dd className="font-semibold">{f.debtRatio !== undefined ? `${f.debtRatio}%` : "-"}</dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
          </Row>
        )}
        <Row edited={ed("sanction")} title="부정당제재" source="나라장터" error={errors.sanction} empty="부정당제재 이력이 없습니다.">
          {corp.sanctions && corp.sanctions.length > 0 && (
            <ul className="space-y-1">
              {corp.sanctions.slice(0, 5).map((x, i) => (
                <li key={i}>
                  <span className={`font-semibold ${x.active || x.upcoming ? "text-coral" : "text-ink-500"}`}>{x.active ? "제재 중" : x.upcoming ? "제재 예정" : x.state === "제재" ? "종료" : x.state || "종료"}</span>
                  {` · ${x.agency} · ${x.begin ?? ""}~${x.end ?? ""}`}
                  {x.reason && <span className="block text-xs text-ink-500">{x.reason}</span>}
                </li>
              ))}
            </ul>
          )}
        </Row>
        <Row edited={ed("cert")} title="공공구매 확인서" source="공공구매종합정보망" error={errors.disabledCert ?? errors.womenCert}>
          {(corp.certs?.disabled !== undefined || corp.certs?.women !== undefined) && (
            <>
              {corp.certs?.disabled !== undefined && <p>장애인기업확인서 {certText(corp.certs.disabled)}</p>}
              {corp.certs?.women !== undefined && <p>여성기업확인서 {certText(corp.certs.women)}</p>}
              {corp.directProduction && <p className="text-ink-500">직접생산확인증명 {corp.directProduction.filter((d) => d.valid).length ? `유효 ${corp.directProduction.filter((d) => d.valid).length}개 세부품명` : "없음"}</p>}
            </>
          )}
        </Row>
      </dl>
    </div>
  );
}

function certText(c: { valid: boolean; validTo?: string } | null) {
  if (!c) return "없음";
  return c.valid ? `유효${c.validTo ? ` (~${c.validTo})` : ""}` : `유효기간 지남${c.validTo ? ` (${c.validTo})` : ""}`;
}

function Row({ title, source, error, empty, edited, children }: { title: string; source: string; error?: string; empty?: string; edited?: boolean; children?: React.ReactNode }) {
  const has = !!children && !(Array.isArray(children) && children.every((c) => !c));
  return (
    <div className="grid gap-1 px-4 py-3 sm:grid-cols-[7.5rem_1fr]">
      <dt>
        <p className="font-semibold">{title}{edited && <span className="ml-1 rounded bg-ink-100 px-1 py-px align-[1px] text-[10px] font-semibold text-ink-500">수정됨</span>}</p>
        <p className="text-xs text-ink-300">{edited ? "직접 수정" : source}</p>
      </dt>
      <dd className="min-w-0 leading-relaxed">
        {has ? children : <p className="text-ink-500">{error ? `조회하지 못했습니다. ${friendly(error)}` : empty ?? "정보 없음"}</p>}
      </dd>
    </div>
  );
}

/** 예상 평가점수 항목 막대: 끌거나(터치 포함) 방향키로 0~배점 사이 점수를 고친다. 숫자 칸과 같은 값을 쓴다 */
function ScoreSlider({ score, max, label, onChange }: { score?: number; max: number; label: string; onChange: (v: number) => void }) {
  const v = Math.min(max, Math.max(0, score ?? 0));
  const p = v / max;
  const fill = score === undefined ? "#97A1B7" : p >= 0.7 ? "#2372D9" : p >= 0.4 ? "#F0A63A" : "#EF5A43";
  return (
    <input type="range" min={0} max={max} step={max > 10 ? 0.5 : 0.1} value={v} aria-label={label}
      onChange={(e) => onChange(Math.round(Number(e.target.value) * 10) / 10)}
      className="score-range" style={{ "--p": p, "--fill": fill } as React.CSSProperties} />
  );
}

/** 예상 평가점수 항목 점수 직접 입력: 입력 중에는 글자 그대로 두고, 숫자가 되면 바로 반영한다. 비우면 계산값으로 돌아간다 */
function ScoreInput({ score, max, min, label, placeholder = "확인 필요", edited, onChange }: { score?: number; max: number; min?: number; label: string; placeholder?: string; edited: boolean; onChange: (v: number | undefined) => void }) {
  const [text, setText] = useState(score === undefined ? "" : String(score));
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setText(score === undefined ? "" : String(score)); }, [score, focus]);
  return (
    <input
      type="number" inputMode="decimal" step="0.1" min={min ?? (max > 0 ? 0 : undefined)} max={max > 0 ? max : undefined}
      aria-label={label} placeholder={placeholder} value={text}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.value.trim() === "" ? undefined : Number(e.target.value);
        if (v === undefined) onChange(undefined);
        else if (Number.isFinite(v)) onChange(max > 0 ? Math.min(max, Math.max(0, v)) : v);
      }}
      className={`w-20 rounded-md border px-1.5 py-0.5 text-right text-sm font-bold tabular-nums text-white outline-none placeholder:text-xs placeholder:font-normal placeholder:text-amber focus:border-mint focus:ring-1 focus:ring-mint ${edited ? "border-mint bg-mint/20" : "border-white/25 bg-white/10"}`}
    />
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

/** 숫자 칸. value 가 null 이면 아직 넣지 않은 칸(빈 칸), onClear 가 있으면 칸을 비울 때 그 상태로 돌린다 */
function Num({ label, value, onChange, onClear, hint, tag, example }: { label: string; value: number | null; onChange: (v: number) => void; onClear?: () => void; hint?: string; tag?: React.ReactNode; /** 빈 칸 안내 글자 (예: 5) */ example?: string }) {
  return (
    <div className="min-w-0">
      <span className="label flex flex-wrap items-center gap-1.5">{label}{tag}</span>
      <input className="input" type="number" min={0} placeholder={value === null ? (example ? `예: ${example}` : "값 입력") : undefined} value={value ?? ""} onChange={(e) => (e.target.value === "" && onClear ? onClear() : onChange(Math.max(0, Number(e.target.value) || 0)))} />
      {hint && <p className="mt-1 text-xs text-ink-500">{tag ? "증빙: " : ""}{hint}</p>}
    </div>
  );
}

/** 값의 출처 표시: 공공데이터 자동 / 고객 수정 / 직접 입력 */
function FactTag({ auto, current, blank, onReset }: { auto?: AutoFact; current?: number | string; blank?: boolean; onReset?: (v: number | string) => void }) {
  if (blank && !auto) return <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink">입력 필요</span>;
  if (!auto) return <span className="rounded-md bg-ink-50 px-1.5 py-0.5 text-[11px] font-semibold text-ink-500">직접 입력</span>;
  if (String(auto.value) === String(current)) {
    return <span className="rounded-md bg-mint-50 px-1.5 py-0.5 text-[11px] font-semibold text-mint-700" title={auto.from}>자동 · {auto.from}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink">
      수정됨 · 자동값 {String(auto.value)}
      {onReset && <button type="button" className="font-semibold text-ink-500 underline" onClick={() => onReset(auto.value)}>되돌리기</button>}
    </span>
  );
}

/** 예상 투찰률 근거 문구: 전년도 유사 공고면 그 공고명, 아니면 같은 조건 평균 */
function rivalBasis(e: RivalEstimate) {
  const when = e.label ?? `${e.year}년`;
  if (e.prior?.length) {
    const first = `「${e.prior[0].title}」`;
    return e.prior.length === 1
      ? `같은 수요기관의 과거 유사 공고 ${first} 낙찰률 ${e.rate.toFixed(2)}%`
      : `같은 수요기관의 과거 유사 공고 ${e.prior.length}건(${first} 외) 평균 낙찰률 ${e.rate.toFixed(2)}%`;
  }
  return `${when} ${e.scope} 낙찰 ${e.n.toLocaleString()}건의 평균 낙찰률 ${e.rate.toFixed(2)}%`;
}

/** base: 금액 환산 기준(원). 예정가격은 개찰 때 정해지므로 공고 기초금액으로 계산한다 */
const isNegoMethod = (m?: string) => m === "협상에 의한 계약" || m === "종합심사";

function AddItem({ onAdd, onClose }: { onAdd: (label: string, max: number, kind?: ItemKind) => void; onClose: () => void }) {
  const [label, setLabel] = useState("");
  const [max, setMax] = useState("");
  const [kind, setKind] = useState<ItemKind | "">("");
  return (
    <form
      className="mt-2 flex flex-wrap gap-2 rounded-2xl border border-ink-100 bg-paper p-3 md:flex-nowrap"
      onSubmit={(e) => { e.preventDefault(); if (label.trim() && Number(max) > 0) { onAdd(label.trim(), Number(max), kind || undefined); setLabel(""); setMax(""); setKind(""); onClose(); } }}
    >
      <select aria-label="추가할 항목 구분" className="input w-36 shrink-0 py-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value as ItemKind | "")}>
        <option value="">구분 자동</option>
        {(Object.keys(KIND_LABEL) as ItemKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
      </select>
      <input autoFocus aria-label="추가할 항목 이름" className="input min-w-0 flex-1 basis-full py-2 text-sm md:basis-auto" placeholder="항목 이름 (예: 안전관리 계획)" value={label} onChange={(e) => setLabel(e.target.value)} />
      <input aria-label="추가할 항목 배점" className="input w-24 py-2 text-sm" placeholder="배점" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
      <button className="btn-primary btn-sm shrink-0">추가</button>
      <button type="button" className="btn-ghost btn-sm shrink-0" onClick={onClose}>취소</button>
    </form>
  );
}

const STATUS_TONE: Record<string, string> = { "공식 대조": "bg-mint-50 text-mint-700", "일부 추정": "bg-amber-100 text-ink", 추정: "bg-coral-100 text-ink" };

/** 공고서에서 읽어 기준표보다 우선 적용한 이 공고의 기준 (원문 문장과 함께) */
function NoticeFacts({ sheet }: { sheet: EvalSheet }) {
  const f = sheet.noticeFacts;
  if (!f?.length) return null;
  return (
    <TableBox title="이 공고의 기준" sub="공고서에서 읽어 기준표보다 먼저 적용" cols={["기준", "내용"]} grid="md:grid-cols-[8rem_minmax(0,1fr)]">
      {f.map((x) => (
        <li key={x.label} className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1 px-4 py-2.5 text-xs leading-relaxed md:grid-cols-[8rem_minmax(0,1fr)]">
          <span className="font-semibold text-ink">{x.label}</span>
          <div className="min-w-0 break-keep text-sm text-ink">
            {x.value}
            {x.list && (
              <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-xs text-ink-500">
                {x.list.map((t) => <li key={t}>{t}</li>)}
              </ul>
            )}
          </div>
        </li>
      ))}
    </TableBox>
  );
}

/** 평가표 위아래 보조 표의 공통 틀: 제목 줄, 머리줄(넓은 화면), 줄마다 선 */
function TableBox({ title, sub, badge, cols, grid, children }: { title: string; sub?: string; badge?: React.ReactNode; cols?: string[]; grid?: string; children: React.ReactNode }) {
  return (
    <div className="mt-4 overflow-hidden rounded-2xl border border-ink-100">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-100 px-4 py-2.5">
        <p className="text-sm font-semibold">{title}{sub && <span className="ml-2 text-xs font-normal text-ink-500">{sub}</span>}</p>
        {badge}
      </div>
      {cols && <div className={`hidden gap-x-4 bg-paper px-4 py-2 text-center text-xs font-semibold text-ink-500 md:grid ${grid ?? ""}`}>{cols.map((c) => <span key={c}>{c}</span>)}</div>}
      <ul className="divide-y divide-ink-100">{children}</ul>
    </div>
  );
}

/** 표의 한 줄: 왼쪽 이름, 오른쪽 내용 */
function KvRow({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <li className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-0.5 px-4 py-2.5 text-xs leading-relaxed sm:grid-cols-[8rem_minmax(0,1fr)]">
      <span className="font-semibold text-ink">{k}</span>
      <div className="min-w-0 break-keep text-ink-500">{children}</div>
    </li>
  );
}

/** 적용한 기준표와 근거, 추정한 값 */
function CriteriaInfo({ sheet }: { sheet: EvalSheet }) {
  const c = sheet.criteria;
  if (!c) return null;
  return (
    <TableBox title={`적용 기준표: ${c.name}`} badge={<span className={`rounded-md px-1.5 py-0.5 text-xs font-semibold ${STATUS_TONE[c.status]}`}>{c.status}</span>}>
      <KvRow k="근거">{c.source}</KvRow>
      {c.methodText && <KvRow k="공고 낙찰방법">{c.methodText}</KvRow>}
      {sheet.pass && <KvRow k="통과 기준">{sheet.pass.kind === "total" ? `${sheet.method === "적격심사" ? "종합평점" : "합산점수"} ${sheet.pass.score}점 이상` : `기술점수 배점의 ${Math.round(sheet.pass.ratio * 100)}% 이상`}</KvRow>}
      {sheet.lowerLimit !== undefined && <KvRow k="낙찰하한율">{sheet.lowerLimit}%</KvRow>}
      {sheet.price && <KvRow k="가격 산식">{sheet.price.text}{sheet.price.derived ? " (계수 역산)" : ""}</KvRow>}
      {c.estimates.length > 0 && <KvRow k="추정한 부분"><ul className="space-y-0.5">{c.estimates.map((e) => <li key={e}>{e}</li>)}</ul></KvRow>}
    </TableBox>
  );
}

/** 실제 공고·낙찰 결과와 대조한 검증 요약 */
function ValidationNote({ v }: { v: Validation }) {
  const p = v.byKind["조달청"];
  const t = v.total;
  const d = (x: string) => `${Number(x.slice(4, 6))}.${Number(x.slice(6, 8))}`;
  if (!p) return null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-ink-300">
      검증 ({d(v.period.notices[0])}~{d(v.period.notices[1])} 나라장터 적격심사 공고 {t.notices.toLocaleString()}건): 조달청 기준표 공고 {p.lwltCompared.toLocaleString()}건 중 기준표 낙찰하한율이 공고 값과 일치 {pct(p.lwltMatched, p.lwltCompared)}%, 실제 낙찰자 투찰률이 예측 통과 구간 안 {p.winnersInside.toLocaleString()}/{p.winners.toLocaleString()}건. 행정안전부·기관 자체 기준 공고는 기준표 원문을 대조하지 못해 공고 낙찰하한율로 맞춘 추정입니다 (낙찰자 {(t.winnersInside - p.winnersInside).toLocaleString()}/{(t.winners - p.winners).toLocaleString()}건 구간 안).
    </p>
  );
}

/** 점수 구간 조건에서 모든 구간에 같은 앞부분(예: "최근 2년이내에 … 용역을")을 한 번만 보이게 나눈다 */
function splitBands(bands: ScoreBand[]): { head: string; rows: { cond: string; points: number }[] } {
  const toks = bands.map((b) => b.cond.trim().split(/\s+/));
  let k = 0;
  if (bands.length >= 2) {
    while (toks.every((t) => t.length > k + 1 && t[k] === toks[0][k])) k++;
  }
  if (k < 2) return { head: "", rows: bands.map((b) => ({ cond: b.cond, points: b.points })) };
  return { head: toks[0].slice(0, k).join(" "), rows: bands.map((b, n) => ({ cond: toks[n].slice(k).join(" "), points: b.points })) };
}

/** 긴 평가 요소·인정 범위 글: 기본 두 줄(구간이 있으면 한 줄)만 보이고 펼쳐 본다 */
function ClampText({ lines, short }: { lines: { label?: string; text: string }[]; short: boolean }) {
  const [open, setOpen] = useState(false);
  if (!lines.length) return null;
  const long = lines.reduce((s, l) => s + l.text.length, 0) > (short ? 40 : 90) || lines.length > 1;
  return (
    <div className="text-xs leading-relaxed text-ink-500">
      <div className={open || !long ? "" : short ? "line-clamp-1" : "line-clamp-2"}>
        {lines.map((l) => <p key={(l.label ?? "") + l.text}>{l.label && <><span className="font-semibold text-ink">{l.label}</span> </>}{l.text}</p>)}
      </div>
      {long && <button type="button" className="mt-0.5 text-xs font-semibold text-mint-700 hover:underline" onClick={() => setOpen(!open)}>{open ? "접기" : "자세히"}</button>}
    </div>
  );
}

/** 항목별 기준 칸: 점수 구간(조건 점수)을 한 줄씩, 평가 요소는 접어서 */
function ItemCriteria({ item, basis }: { item: EvalItem; basis?: string }) {
  const bands = item.bands?.length ? splitBands(item.bands) : null;
  const lines = [
    ...(item.recognition ?? []).map((r) => ({ label: "인정 범위", text: r })),
    ...(item.criteria?.length ? [{ label: "평가 요소", text: item.criteria.join(" / ") }] : []),
    ...(basis && !bands && !item.criteria?.length ? [{ label: "근거", text: basis }] : []),
  ];
  if (!bands && !lines.length) return <span className="hidden text-xs text-ink-300 md:inline">-</span>;
  return (
    <div className="min-w-0 space-y-1">
      {bands && (
        <div className="text-xs leading-relaxed">
          {bands.head && <p className="text-ink-500">{bands.head}</p>}
          <ul className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
            {bands.rows.map((r, n) => (
              <li key={n} className="text-ink-500">{r.cond} <b className="text-ink">{r.points}</b></li>
            ))}
          </ul>
        </div>
      )}
      <ClampText lines={lines} short={!!bands} />
    </div>
  );
}

/** 평가 항목 칸 폭: 가장 긴 항목 이름이 한 줄에 들어가게 (글자 폭 어림, 10~30rem) */
function labelWidth(items: EvalItem[]): string {
  const w = Math.max(0, ...items.map((i) => [...i.label].reduce((s, c) => s + (/[\u3131-\uD7A3]/.test(c) ? 0.95 : c === " " ? 0.3 : 0.6), 0)));
  return `${Math.min(30, Math.max(10, Math.ceil(w * 0.875 + 1)))}rem`;
}
const SHEET_COLS = "md:grid-cols-[7rem_var(--sheet-lw)_4.5rem_minmax(0,1fr)_2.5rem]";

/** 평가표를 표 하나로: 항목 · 구분 · 배점 · 평가 기준, 구분·배점은 고치고 항목은 지울 수 있다 (모바일은 항목마다 두세 줄) */
function SheetTable({ sheet, onEdit, onRemove, onAdd }: { sheet: EvalSheet; onEdit: (id: string, patch: Partial<EvalItem>) => void; onRemove: (id: string) => void; onAdd: (label: string, max: number, kind?: ItemKind) => void }) {
  const total = Math.round(sheet.items.reduce((s, i) => s + Math.max(0, i.max), 0) * 10) / 10;
  const [adding, setAdding] = useState(false);
  return (
    <div className="mt-5">
    <div className="flex items-center justify-between gap-2">
      <p className="text-sm font-semibold">항목별 배점</p>
      {!adding && <button type="button" className="btn-ghost btn-sm" onClick={() => setAdding(true)}>빠진 항목 추가</button>}
    </div>
    {adding && <AddItem onAdd={onAdd} onClose={() => setAdding(false)} />}
    <div className="mt-2 overflow-hidden rounded-2xl border border-ink-100" style={{ "--sheet-lw": labelWidth(sheet.items) } as React.CSSProperties}>
      <div className={`hidden gap-3 bg-paper px-4 py-2 text-center text-xs font-semibold text-ink-500 md:grid ${SHEET_COLS}`}>
        <span>구분</span><span>평가 항목</span><span>배점</span><span>평가 기준</span><span />
      </div>
      <ul className="divide-y divide-ink-100 md:border-t md:border-ink-100">
        {sheet.items.map((i) => (
          <li key={i.id} className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-start gap-x-2 gap-y-1.5 px-4 py-3 md:gap-x-3 ${SHEET_COLS}`}>
            <div className="order-1 min-w-0 md:order-2">
              <p className="text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{i.label}</p>
              {i.group && <p className="text-xs text-ink-300">{i.group}</p>}
            </div>
            <input aria-label={`${i.label} 배점`} type="number" step="0.5" min={0} className="order-2 w-16 rounded-lg border border-ink-100 px-2 py-1 text-right text-sm font-bold tabular-nums md:order-3 md:w-full" value={i.max} onChange={(e) => onEdit(i.id, { max: Number(e.target.value) || 0 })} />
            <button type="button" className="order-3 py-1 text-xs text-ink-300 hover:text-coral md:order-5" onClick={() => onRemove(i.id)}>삭제</button>
            <select aria-label={`${i.label} 구분`} className="order-4 col-span-3 justify-self-start rounded-lg border border-ink-100 bg-white px-2 py-1 text-xs md:order-1 md:col-span-1 md:w-full" value={i.kind} onChange={(e) => onEdit(i.id, { kind: e.target.value as ItemKind })}>
              {(Object.keys(KIND_LABEL) as ItemKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <div className="order-5 col-span-3 min-w-0 md:order-4 md:col-span-1">
              <ItemCriteria item={i} basis={sheet.source === "template" ? i.basis : undefined} />
            </div>
          </li>
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-ink-100 bg-paper px-4 py-2 text-sm">
        <span className="font-semibold">합계 {sheet.items.length}개 항목</span>
        <span className="font-bold tabular-nums">{total}점</span>
      </div>
    </div>
    </div>
  );
}

/** 평가표 전체 기준: 정성 등급표, 위원 점수 처리, 서류 인정 기준 */
function SheetDetail({ sheet }: { sheet: EvalSheet }) {
  if (!sheet.scale && !sheet.panelRule && !sheet.recognition) return null;
  return (
    <>
      {(sheet.scale || sheet.panelRule) && (
        <TableBox title="정성평가 방식">
          {sheet.scale && <KvRow k="등급"><span className="tabular-nums">{sheet.scale.map((l) => `${l.label} ${Math.round(l.ratio * 100)}%`).join(" · ")}</span></KvRow>}
          {sheet.panelRule && <KvRow k="위원 점수">{sheet.panelRule}</KvRow>}
          <KvRow k="계산">제안서 준비 수준(%) 이하인 등급 가운데 가장 높은 등급을 적용해 계산합니다. 위원별 실제 판단은 알 수 없어 예상치입니다.</KvRow>
        </TableBox>
      )}
      {sheet.recognition && (
        <TableBox title="서류 인정 기준">
          {sheet.recognition.map((r) => (
            <li key={r} className="px-4 py-2.5 text-xs leading-relaxed text-ink-500 break-keep">{r}</li>
          ))}
        </TableBox>
      )}
    </>
  );
}

/** 평가표 판독·확인 메모: 긴 원문은 두 줄만 */
function SheetNotes({ notes }: { notes: string[] }) {
  if (!notes.length) return null;
  return (
    <div className="mt-4 space-y-1.5 rounded-2xl bg-paper px-4 py-3">
      <p className="text-xs font-semibold text-ink">평가표 메모</p>
      {notes.map((n) => <ClampText key={n} lines={[{ text: n }]} short={false} />)}
    </div>
  );
}
