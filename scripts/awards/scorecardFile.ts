/**
 * 예측 성적표 자료를 R2(stats/scorecard.json.gz, scripts/awards/collect.ts scorecardStep)에서 받아 둔다.
 * - 전체 자료 → data/scorecard.json (빌드 때만 읽는다, 공개 폴더 아님): /accuracy·메인·주간 보고서
 * - 줄인 자료 → public/scorecard.json: 공고 상세 '이 예측의 지난 적중률' 한 줄이 브라우저에서 읽는 값만
 *   (기간, 구분별 낙찰금액 3% 안 건수). 계산 기준·세부 숫자는 공개 파일에 싣지 않는다 (사용자 2026-12-30)
 * 사용: npx tsx scripts/awards/scorecardFile.ts data/scorecard.json public/scorecard.json
 */
import { mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { gunzipSync } from "zlib";
import { r2Get } from "./r2";
import type { Scorecard } from "../../src/lib/scorecard";

async function main() {
  const out = process.argv[2] || "data/scorecard.json";
  const pub = process.argv[3] || "public/scorecard.json";
  const gz = await r2Get("stats/scorecard.json.gz");
  if (!gz) { console.log("예측 성적표 자료 없음: 적중률 화면은 준비 중 안내로 나갑니다"); return; }
  const sc = JSON.parse(gunzipSync(gz).toString("utf8")) as Scorecard;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(sc));
  const lite = {
    v: sc.v, window: sc.window,
    kinds: sc.kinds.map((k) => ({ key: k.key, amount: { n: k.amount.n, in: [0, k.amount.in[1], 0] } })),
  };
  writeFileSync(pub, JSON.stringify(lite));
  console.log(`예측 성적표: ${sc.window.from}~${sc.window.to}, 공고 ${sc.kinds.find((k) => k.key === "전체")?.n ?? 0}건`);
}

main().catch((e) => { console.error(`::warning::예측 성적표 받기 실패: ${(e as Error).message}`); });
