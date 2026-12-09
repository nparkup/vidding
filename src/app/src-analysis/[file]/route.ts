import { getSrcAnalysis } from "@/lib/store";
import { CATEGORIES } from "@/lib/types";
import { industryId } from "@/lib/awards/industry";
import { SA_SHARDS, type Src } from "@/lib/srcAnalysis";
import { agencyFiles, contractList, corpFiles, findFiles, industryFiles, recentFile, srcRows } from "@/lib/nara/srcNara";

/**
 * 입찰 분석 출처 선택(공동주택·국방전자조달·누리장터) 자료를 나라장터 화면이 읽는 모양으로 낸다 (src/lib/nara/srcNara.ts).
 * /src-analysis/{src}-recent.json 최근 낙찰 결과, -agencies.json·-ag{n}.json 발주처, -ind.json·-ind{업종 id}.json 업종별,
 * -corps.json·-corp{n}.json 경쟁사, -find.json·-find{연도}.json 낙찰 공고 찾기, -contracts.json 계약현황.
 * 빌드가 만든 data/src-analysis.json 을 빌드 워커마다 한 번씩 바꿔 둔다. 화면 쪽 읽기는 src/lib/srcFiles.ts.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

const SRCS: Exclude<Src, "g2b">[] = ["apt", "d2b", "nuri"];

const memo = new Map<string, unknown>();
async function once<T>(key: string, make: () => Promise<T> | T): Promise<T> {
  if (!memo.has(key)) memo.set(key, await make());
  return memo.get(key) as T;
}
const rowsOf = (src: Src) => once(`rows:${src}`, async () => srcRows(await getSrcAnalysis(), src));
const agencies = (src: Src) => once(`ag:${src}`, async () => agencyFiles(src, await rowsOf(src)));
const industries = (src: Src) => once(`ind:${src}`, async () => industryFiles(src, await rowsOf(src)));
const corps = (src: Src) => once(`corp:${src}`, async () => corpFiles(src, await rowsOf(src)));
const finds = (src: Src) => once(`find:${src}`, async () => findFiles(src, await rowsOf(src)));

export async function generateStaticParams() {
  const files: string[] = [];
  for (const src of SRCS) {
    const years = (await finds(src)).years;
    files.push(`${src}-recent`, `${src}-agencies`, `${src}-ind`, `${src}-corps`, `${src}-find`, `${src}-contracts`);
    for (let i = 0; i < SA_SHARDS; i++) files.push(`${src}-ag${i}`, `${src}-corp${i}`);
    for (const c of CATEGORIES) files.push(`${src}-ind${industryId(c)}`);
    for (const y of years) files.push(`${src}-find${y}`);
  }
  return files.map((id) => ({ file: `${id}.json` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = (await params).file.replace(/\.json$/, "");
  const m = id.match(/^(apt|d2b|nuri)-([a-z]+)(\d*)$/);
  if (!m) return Response.json(null);
  const src = m[1] as Src;
  const [, , kind, n] = m;
  if (kind === "recent") return Response.json(recentFile(src, await rowsOf(src)));
  if (kind === "agencies") return Response.json((await agencies(src)).index);
  if (kind === "ag") return Response.json((await agencies(src)).shards[Number(n)] ?? {});
  if (kind === "ind") {
    const f = await industries(src);
    return Response.json(n ? f.byId[n] ?? null : f.index);
  }
  if (kind === "corps") return Response.json((await corps(src)).list);
  if (kind === "corp") return Response.json((await corps(src)).shards[Number(n)] ?? {});
  if (kind === "find") {
    const f = await finds(src);
    return Response.json(n ? f.byYear[n] ?? [] : { years: f.years.map((y) => [y, f.byYear[y].length]) });
  }
  if (kind === "contracts") {
    const d = await getSrcAnalysis();
    return Response.json(contractList(src, src === "d2b" ? d?.d2b : src === "nuri" ? d?.nuri : undefined, src === "apt" ? await rowsOf(src) : []));
  }
  return Response.json(null);
}
