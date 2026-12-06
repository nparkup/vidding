/**
 * 나라장터 업종코드 → 업종명 표 (src/lib/industryCodes.json) 를 조달청 '업종 및 근거법규서비스'에서 새로 받는다.
 *   npx tsx --conditions=react-server scripts/nara/industry-codes.ts [확인할 코드...]   (DATA_GO_KR_SERVICE_KEY 필요)
 * 정기 배포(fetch-bids.ts)도 같은 표를 새로 써서 화면 빌드에 넣는다. 이 스크립트는 수동 갱신·확인용.
 */
import { codeNames, fetchIndustryLaws, writeIndustryCodes } from "../../src/lib/nara/industryLaw";

(async () => {
  const t = await fetchIndustryLaws();
  console.log(`업종 ${writeIndustryCodes(t)}개를 src/lib/industryCodes.json 에 썼습니다.`);
  const names = codeNames(t);
  for (const c of process.argv.slice(2)) console.log(`${c}: ${names[c] ?? "(없음)"} ${JSON.stringify(t.laws[c] ?? null)}`);
})().catch((e) => { console.error(e); process.exit(1); });
