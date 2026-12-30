import "server-only";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import type { Scorecard } from "./scorecard";

/**
 * 배포 때 R2에서 받은 전체 성적표 data/scorecard.json (scripts/awards/scorecardFile.ts). 없으면 undefined.
 * 세부 구분·계산 기준이 담긴 전체 자료라 공개 폴더(public/)에 두지 않는다 (사용자 2026-12-30: 검증 기준은 사업 비밀).
 * 공개 폴더에는 공고 상세의 '지난 적중률' 한 줄에 필요한 값만 줄인 public/scorecard.json 을 둔다.
 */
export function loadScorecard(): Scorecard | undefined {
  const dir = process.env.BIDS_FILE ? dirname(process.env.BIDS_FILE) : join(process.cwd(), "data");
  const f = join(dir, "scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as Scorecard; } catch { return undefined; }
}

/** 100건 중 몇 건 */
export const per100 = (x: number, n: number) => (n > 0 ? Math.round((x / n) * 100) : 0);
