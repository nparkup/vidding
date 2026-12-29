import { buildCalendar } from "@/lib/calendar";
import { getAptBids, getBids, getD2bBids, getNuriBids } from "@/lib/store";

/** 입찰 달력 일정: /calendar-data.json (나라장터·공동주택·누리장터·국방전자조달 마감·개찰·현장설명). 정적 배포에서는 빌드 때 파일로 만들어진다 */
export const dynamic = "force-static";
export const revalidate = 600;

export async function GET() {
  const [nara, apt, nuri, d2b] = await Promise.all([getBids(), getAptBids(), getNuriBids(), getD2bBids()]);
  return Response.json(buildCalendar(nara, apt.items, nuri.items, d2b.items));
}
