/**
 * 국방전자조달 최근 5년 개찰 결과의 공고별 참가업체 순위를 .cache/d2b/ranks.json 에 나눠 채운다.
 * Pages 빌드는 한 번에 1,000건만 묻기 때문에, 처음 5년치(약 4만 건)는 이 스크립트(d2b-fill.yml)가 채운다.
 * 사용: npx tsx --conditions=react-server scripts/d2b-fill.ts [건수=12000] [초=2400]
 */
import { d2bResults } from "../src/lib/nara/d2b";
import { waitForDataGoKr } from "../src/lib/net/retry";

(async () => {
  const budget = Number(process.argv[2] ?? 12000);
  const seconds = Number(process.argv[3] ?? 2400);
  // 공공데이터포털 연결이 끊긴 때면 조금 기다리고, 그래도 안 되면 이번 실행은 건너뛴다 (채우기라 다음 실행이 이어 받는다)
  if (!(await waitForDataGoKr(5 * 60_000))) { console.log("국방전자조달 순위 채우기: 공공데이터포털 연결이 안 되어 이번 실행은 건너뜀"); return; }
  const t = Date.now();
  const r = await d2bResults(budget, seconds);
  const ranked = r.results.filter((x) => x.ranks.length).length;
  const years = new Map<string, number>();
  for (const x of r.results) years.set(x.openedAt.slice(0, 4), (years.get(x.openedAt.slice(0, 4)) ?? 0) + 1);
  console.log(`국방전자조달 순위 채우기: 개찰 결과 ${r.results.length.toLocaleString()}건 (연도별 ${[...years].sort().map(([y, n]) => `${y} ${n.toLocaleString()}`).join(", ")}), 순위 붙은 ${ranked.toLocaleString()}건, 이번에 받은 ${r.rankDone.toLocaleString()}건·실패 ${r.rankFail}건, 남은 ${r.left.toLocaleString()}건, 호출 ${r.calls.toLocaleString()}회, ${Math.round((Date.now() - t) / 1000)}초`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `개찰 결과 ${r.results.length}건, 순위 ${ranked}건, 이번 ${r.rankDone}건, 남은 ${r.left}건\n`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
