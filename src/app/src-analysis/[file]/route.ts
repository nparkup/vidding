import { getSrcAnalysis } from "@/lib/store";
import { APT_REGIONS } from "@/lib/apt";
import { SA_PARTS, splitRows } from "@/lib/srcAnalysis";

/**
 * 입찰 분석 출처 선택 자료: /src-analysis/d2b.json · nuri.json (낙찰·개찰 줄 전체와 최근 계약; 국방전자조달은 최근 1년만, 그 전은 d2b-p{n}.json),
 * /src-analysis/apt.json (공동주택 요약) · apt-r{n}.json (공동주택 지역별 낙찰 줄). 빌드가 만든 data/src-analysis.json 을 나눈다.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  return ["d2b", ...Array.from({ length: SA_PARTS }, (_, i) => `d2b-p${i}`), "nuri", "apt", ...[...APT_REGIONS, "기타"].map((_, i) => `apt-r${i}`)].map((id) => ({ file: `${id}.json` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = (await params).file.replace(/\.json$/, "");
  const d = await getSrcAnalysis();
  const d2b = id.startsWith("d2b") && d?.d2b ? splitRows(d.d2b.rows, d.d2b.to) : undefined;
  if (id === "d2b") return Response.json(d?.d2b && d2b ? { ...d.d2b, rows: d2b.head, parts: SA_PARTS } : null);
  const dp = id.match(/^d2b-p(\d+)$/);
  if (dp) return Response.json(d2b?.parts[Number(dp[1])] ?? []);
  if (id === "nuri") return Response.json(d?.nuri ?? null);
  if (id === "apt") return Response.json(d?.apt?.summary ?? null);
  const m = id.match(/^apt-r(\d+)$/);
  return Response.json(m ? d?.apt?.regions[Number(m[1])] ?? [] : null);
}
