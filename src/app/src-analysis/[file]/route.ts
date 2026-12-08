import { getSrcAnalysis } from "@/lib/store";
import { APT_REGIONS } from "@/lib/apt";

/**
 * 입찰 분석 출처 선택 자료: /src-analysis/d2b.json · nuri.json (낙찰·개찰 줄 전체와 최근 계약),
 * /src-analysis/apt.json (공동주택 요약) · apt-r{n}.json (공동주택 지역별 낙찰 줄). 빌드가 만든 data/src-analysis.json 을 나눈다.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  return ["d2b", "nuri", "apt", ...[...APT_REGIONS, "기타"].map((_, i) => `apt-r${i}`)].map((id) => ({ file: `${id}.json` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const id = (await params).file.replace(/\.json$/, "");
  const d = await getSrcAnalysis();
  if (id === "d2b") return Response.json(d?.d2b ?? null);
  if (id === "nuri") return Response.json(d?.nuri ?? null);
  if (id === "apt") return Response.json(d?.apt?.summary ?? null);
  const m = id.match(/^apt-r(\d+)$/);
  return Response.json(m ? d?.apt?.regions[Number(m[1])] ?? [] : null);
}
