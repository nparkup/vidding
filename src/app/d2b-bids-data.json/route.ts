import { getD2bBids } from "@/lib/store";

/** 국방전자조달(D2B) 입찰: /d2b-bids-data.json (국방전자조달 공고 화면). 정적 배포에서는 빌드 때 파일로 만들어진다 */
export const dynamic = "force-static";
export const revalidate = 600;

export async function GET() {
  return Response.json(await getD2bBids());
}
