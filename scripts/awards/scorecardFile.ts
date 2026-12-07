/**
 * 예측 성적표 자료를 R2(stats/scorecard.json.gz, scripts/awards/collect.ts scorecardStep)에서 받아 정적 파일로 둔다.
 * 화면: /accuracy (src/app/(site)/accuracy). 배포마다 정적 빌드 앞에서 돈다. 받지 못하면 저장소에 있는 파일을 그대로 둔다.
 * 사용: npx tsx scripts/awards/scorecardFile.ts public/scorecard.json
 */
import { writeFileSync } from "fs";
import { gunzipSync } from "zlib";
import { r2Get } from "./r2";
import type { Scorecard } from "../../src/lib/scorecard";

async function main() {
  const out = process.argv[2] || "public/scorecard.json";
  const gz = await r2Get("stats/scorecard.json.gz");
  if (!gz) { console.log("예측 성적표 자료 없음: 저장소 파일을 그대로 씁니다"); return; }
  const sc = JSON.parse(gunzipSync(gz).toString("utf8")) as Scorecard;
  writeFileSync(out, JSON.stringify(sc));
  console.log(`예측 성적표: ${sc.window.from}~${sc.window.to}, 공고 ${sc.kinds.find((k) => k.key === "전체")?.n ?? 0}건`);
}

main().catch((e) => { console.error(`::warning::예측 성적표 받기 실패: ${(e as Error).message}`); });
