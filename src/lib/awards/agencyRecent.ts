/**
 * 발주처 분석 '낙찰 목록'(최근 3년, 조회 기간으로 거름)과 낙찰 상세 화면용 자료: 수요기관 한 곳의 최근 RECENT_AWARD_YEARS년 낙찰을 /agency-recent/{agencyId}.json 으로 낸다.
 * 배포 때 정적 빌드 뒤 scripts/awards/agencyCuts.ts 가 R2 수요기관 색인(idx/agency)에서 만든다 (bids.json 밖이라 빌드 메모리와 무관).
 * 기간은 낙찰일(최종낙찰일, 없으면 개찰일) 기준. 이 파일은 Node 전용 모듈을 쓰지 않는다.
 */
import type { AgencyRow } from "./analysis";

/** 최근 기간(년) */
export const RECENT_AWARD_YEARS = 3;
/** 한 기관에 담는 최대 건수 (최근 것부터) */
export const RECENT_AWARD_MAX = 3000;

export interface AgencyRecentFile {
  v: 1;
  /** 기간 시작일 (YYYY-MM-DD, 이날 포함) */
  from: string;
  /** 1년 안 전체 건수 (rows가 RECENT_AWARD_MAX로 잘렸으면 더 크다) */
  n: number;
  /** 낙찰일 최근 순. 칸은 AGENCY_COLS와 같다 (업종 cat 포함) */
  rows: AgencyRow[];
}

export const recentAwardFrom = (today: string) => `${Number(today.slice(0, 4)) - RECENT_AWARD_YEARS}${today.slice(4)}`;

/** 같은 공고번호(재입찰 등)는 최근 것만 */
export function agencyRecent(rows: AgencyRow[], today: string): AgencyRecentFile {
  const from = recentAwardFrom(today);
  const seen = new Set<string>();
  const xs = [...rows].filter((r) => r[2] >= from).sort((a, b) => b[2].localeCompare(a[2])).filter((r) => (seen.has(r[0]) ? false : (seen.add(r[0]), true)));
  // 용량을 줄이려고 목록·상세에 안 쓰는 칸(개찰 1~5위, 업종, 추첨, 비고, 평가점수)은 비운다. 상세는 중계 서버가 개찰 결과를 다시 부른다
  const slim = xs.slice(0, RECENT_AWARD_MAX).map((r) => { const c = r.slice(0, 18) as unknown as AgencyRow; c[14] = []; return c; });
  return { v: 1, from, n: xs.length, rows: slim };
}
