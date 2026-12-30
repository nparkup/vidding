import "server-only";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import type { Scorecard } from "./scorecard";

/** 배포 때 R2에서 받은 public/scorecard.json (scripts/awards/scorecardFile.ts). 없으면 undefined */
export function loadScorecard(): Scorecard | undefined {
  const f = join(process.cwd(), "public", "scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as Scorecard; } catch { return undefined; }
}

/** 100건 중 몇 건 */
export const per100 = (x: number, n: number) => (n > 0 ? Math.round((x / n) * 100) : 0);
