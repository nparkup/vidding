// 임시 확인용 (PR 전에 지움): 국방 수집 전체 한 번
import { fetchD2bBids } from "../../src/lib/nara/d2b";
async function main() {
  const t = Date.now();
  const r = await fetchD2bBids(new Set());
  console.log(r.log);
  console.log("초", Math.round((Date.now() - t) / 1000));
  const full = r.all.results.filter((x) => x.planned);
  console.log("예정가격 있는 결과", full.length, "기초 있는", r.all.results.filter((x) => x.base).length, "둘 다", r.all.results.filter((x) => x.base && x.planned).length);
  for (const x of r.all.results.filter((x) => x.base && x.planned).slice(0, 8)) console.log(x.id, x.result, x.base, x.planned, ((x.planned! / x.base!) * 100).toFixed(3), "순위", x.ranks.length, "참가", x.bidders);
  console.log("파일 결과 순위 최대", Math.max(...r.file.results.map((x) => x.ranks.length)), "전체 순위 최대", Math.max(...r.all.results.map((x) => x.ranks.length)));
  console.log("assess 기관", Object.keys(r.file.assess ?? {}).length, JSON.stringify(r.file.assessAll));
}
main().catch((e) => { console.error(e); process.exit(1); });
