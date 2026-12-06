/**
 * 맞춤 공고 메일 설정 값 (마이페이지 '맞춤 공고 메일', 중계 서버 ?account=me 저장, 메일 스크립트가 읽는다).
 * 중계 서버도 가져오므로 가벼운 상수·정리 함수만 둔다.
 */
import type { Region, ServiceCategory } from "./types";
import { CATEGORIES, REGIONS } from "./types";

export interface MailPrefs {
  keywords: string[];
  industries: ServiceCategory[];
  /** 비어 있으면 전국 */
  regions: Region[];
}

const CAT_SET = new Set<string>(CATEGORIES);
const REGION_SET = new Set<string>(REGIONS);

/** 저장 전 정리: 아는 업종만, 중복 없이 */
export function cleanIndustries(v: unknown): ServiceCategory[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x ?? "").trim()).filter((x) => CAT_SET.has(x)))] as ServiceCategory[];
}

/** 저장 전 정리: 아는 시·도만 (비어 있으면 전국) */
export function cleanRegions(v: unknown): Region[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x ?? "").trim()).filter((x) => REGION_SET.has(x)))] as Region[];
}
