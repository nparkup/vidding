// 국방전자조달 캐시 두 벌 합치기: node scripts/d2b-cache-merge.mjs <받을 폴더> <더할 폴더>
// Pages 빌드(d2b-)와 순위 채우기(d2bfill-)가 따로 캐시를 저장하므로, 복원 뒤 순위(ranks.json)는 합집합으로,
// 달별 목록(m/)은 없는 파일만 가져온다. 순위·지난 달 목록은 바뀌지 않는 자료라 합쳐도 안전하다.
import { existsSync, mkdirSync, readFileSync, readdirSync, copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [to, from] = process.argv.slice(2);
if (!to || !from || !existsSync(from)) { console.log("합칠 캐시 없음"); process.exit(0); }
const read = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return {}; } };
mkdirSync(join(to, "m"), { recursive: true });
const a = read(join(to, "ranks.json")), b = read(join(from, "ranks.json"));
const before = Object.keys(a).length;
// 참가업체 전원·예정가격까지 받은 새 형식(v 2)이 예전 상위 5위 기록보다 앞선다
for (const [k, v] of Object.entries(b)) if (!a[k] || ((v?.v ?? 1) > (a[k]?.v ?? 1))) a[k] = v;
writeFileSync(join(to, "ranks.json"), JSON.stringify(a));
let copied = 0;
if (existsSync(join(from, "m"))) for (const f of readdirSync(join(from, "m"))) if (!existsSync(join(to, "m", f))) { copyFileSync(join(from, "m", f), join(to, "m", f)); copied++; }
console.log(`국방전자조달 캐시 합침: 순위 ${before} → ${Object.keys(a).length}, 달별 목록 ${copied}개 추가`);
