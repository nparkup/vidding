"use client";

import { useEffect, useMemo, useState } from "react";

/**
 * 무료 체험: 유료 분석(입찰점수 예측 나라장터·아파트, 배점표 판독, 낙찰 결과로 본 예측)을 입찰공고 5건(관리자 설정 trialLimit)까지 무료로 쓴다.
 * - 로그인이 아직 없어서 브라우저(localStorage)에 분석한 공고를 적어 둔다. 이미 분석한 공고는 다시 열어도 차감하지 않는다.
 * - 나라장터 예측에서 사업자번호를 조회하면 중계 서버(?trial=)에도 그 사업자번호로 쓴 공고를 남겨,
 *   다른 브라우저에서 같은 사업자번호로 체험 건수를 넘게 쓰지 못하게 한다.
 * - 키는 bidmate. 접두어가 아니어서 새로고침 초기화(resetOnReload)에 지워지지 않는다.
 * - 로그인한 회원은 이 파일 대신 중계 서버가 센다 (src/lib/usage.ts useUsage). 결제 중인 회원은 무료 체험 대신 이용권 한 달 건수로 센다.
 */
import { TRIAL_LIMIT } from "./trialLimit";
import { CONFIG_EVENT, getSiteConfig } from "./siteConfig";
export { TRIAL_LIMIT };
import type { UsageKind } from "./usagePeriod";
/** 지금 무료 체험 건수 (관리자 화면 페이지 설정, 받기 전에는 기본값). 입찰 분석은 따로 센다 */
const limit = (kind: UsageKind = "predict") => (kind === "analysis" ? getSiteConfig().trialAnalysis : getSiteConfig().trialLimit);
export const TRIAL_KEY = "bm-trial.v1";
/** 로그인하지 않은 브라우저의 입찰 분석(기관·공고·낙찰 업체 조회) 무료 체험 기록 */
const TRIAL_KEY_ANALYSIS = "bm-trial-a.v1";
const storeKey = (kind: UsageKind) => (kind === "analysis" ? TRIAL_KEY_ANALYSIS : TRIAL_KEY);
const EVENT = "bm-trial";

export interface TrialEntry {
  /** "nara:공고ID", "apt:입찰번호" 또는 "nuri:공고번호-차수" */
  k: string;
  /** 처음 분석한 시각 (ms) */
  t: number;
  /** 화면에 보여 줄 공고명 */
  title?: string;
}

export type TrialState =
  | { status: "ok"; used: TrialEntry[]; left: number; fresh: boolean }
  | { status: "locked"; used: TrialEntry[] };

export function readTrial(kind: UsageKind = "predict"): TrialEntry[] {
  try {
    const j = JSON.parse(localStorage.getItem(storeKey(kind)) ?? "null") as { v: 1; bids: TrialEntry[] } | null;
    return Array.isArray(j?.bids) ? j.bids.filter((b) => typeof b?.k === "string" && typeof b?.t === "number") : [];
  } catch {
    return [];
  }
}

function writeTrial(bids: TrialEntry[], kind: UsageKind = "predict") {
  try {
    localStorage.setItem(storeKey(kind), JSON.stringify({ v: 1, bids }));
    window.dispatchEvent(new Event(EVENT));
  } catch { /* 저장하지 못해도 화면은 그대로 */ }
}

/** 먼저 분석한 순서로 체험 건수까지가 체험으로 쓸 수 있는 공고 */
export function allowedTrial(list: TrialEntry[], kind: UsageKind = "predict"): TrialEntry[] {
  return [...list].sort((a, b) => a.t - b.t).slice(0, limit(kind));
}

/** 관리자가 이용 정지한 사업자번호로 확인되면 이 브라우저의 체험을 막는다 */
const BLOCK_KEY = "bm-trial.blocked";
const blocked = () => { try { return localStorage.getItem(BLOCK_KEY) === "1"; } catch { return false; } };

export function judgeTrial(list: TrialEntry[], key: string, kind: UsageKind = "predict"): TrialState & { add?: boolean } {
  const allowed = allowedTrial(list, kind);
  const max = limit(kind);
  if (blocked() && !allowed.some((e) => e.k === key)) return { status: "locked", used: allowed };
  if (allowed.some((e) => e.k === key)) return { status: "ok", used: allowed, left: max - allowed.length, fresh: false };
  if (!list.some((e) => e.k === key) && allowed.length < max) {
    return { status: "ok", used: allowed, left: max - allowed.length - 1, fresh: true, add: true };
  }
  return { status: "locked", used: allowed };
}

/** 서버가 알려 준 사용 목록을 브라우저 목록에 합친다 (같은 공고는 먼저 쓴 시각으로) */
export function mergeTrial(server: TrialEntry[]) {
  const map = new Map(readTrial().map((e) => [e.k, e]));
  for (const s of server) {
    const cur = map.get(s.k);
    if (!cur || s.t < cur.t) map.set(s.k, { ...s, title: cur?.title ?? s.title });
  }
  writeTrial([...map.values()]);
}

/**
 * 공고 하나를 체험으로 열 수 있는지. key가 없으면(공고를 고르기 전) null.
 * 새 공고를 열면 그 자리에서 1건을 차감한다.
 */
export function useTrial(key: string | null, title?: string, kind: UsageKind = "predict"): TrialState | null {
  const [ver, setVer] = useState(0);
  useEffect(() => {
    const on = () => setVer((v) => v + 1);
    window.addEventListener(EVENT, on);
    window.addEventListener(CONFIG_EVENT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVENT, on); window.removeEventListener(CONFIG_EVENT, on); window.removeEventListener("storage", on); };
  }, []);
  // 공고 목록은 브라우저에서 받은 뒤에야 key가 생기므로 여기서 localStorage를 읽어도 서버 렌더와 어긋나지 않는다
  const judged = useMemo(() => (key && typeof window !== "undefined" ? judgeTrial(readTrial(kind), key, kind) : null), [key, ver, kind]);
  useEffect(() => {
    if (!key || !judged?.add) return;
    writeTrial([...readTrial(kind), { k: key, t: Date.now(), title }], kind);
  }, [key, judged, title, kind]);
  if (!judged) return null;
  return judged.status === "ok" ? { status: "ok", used: judged.used, left: judged.left, fresh: judged.fresh } : { status: "locked", used: judged.used };
}

/**
 * 사업자번호 기준 사용 건수를 중계 서버에 맞춘다. 서버가 없거나 실패하면 브라우저 기준만 쓴다.
 * 보내는 값은 사업자번호와 공고 키(공고번호)뿐이다.
 */
export async function syncTrialServer(api: string, bizno: string, key: string): Promise<void> {
  if (!api || !/^\d{10}$/.test(bizno)) return;
  const mine = allowedTrial(readTrial()).map((e) => e.k);
  const keys = [...new Set([...mine, key])];
  try {
    const r = await fetch(`${api}?${new URLSearchParams({ trial: bizno, bids: keys.join(",") })}`);
    if (!r.ok) return;
    const j = (await r.json()) as { used?: { k: string; t: number }[]; suspended?: boolean };
    if (j.suspended) { try { localStorage.setItem(BLOCK_KEY, "1"); } catch { /* 무시 */ } }
    if (Array.isArray(j.used)) mergeTrial(j.used.filter((e) => typeof e?.k === "string" && typeof e?.t === "number"));
  } catch { /* 서버 확인이 안 되면 브라우저 기준으로 둔다 */ }
}
