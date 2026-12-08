import type { Metadata } from "next";
import Link from "next/link";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { DeskArt } from "@/components/art/Desk";
import { PageHero } from "@/components/PageHero";
import { WeeklyReportView } from "@/components/WeeklyReportView";
import { SEED_CLIENTS } from "@/lib/mock/seed";
import { NO_SAMPLE, maskSchool } from "@/lib/sampleMask";
import type { Scorecard } from "@/lib/scorecard";
import { getAptBids, getAwardAnalyses, getBids, getD2bBids, getNoticeChanges, getNuriBids } from "@/lib/store";
import { buildWeeklyExtras } from "@/lib/weeklyReport";

export const metadata: Metadata = { title: "주간 분석보고서 샘플" };
export const revalidate = 600;

/** 배포 때 받은 예측 성적표 (public/scorecard.json). 없으면 성적표 섹션을 뺀다 */
function loadScorecard(): Scorecard | undefined {
  const f = join(process.cwd(), "public", "scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as Scorecard; } catch { return undefined; }
}

export default async function SampleReport() {
  // 예시 화면 규칙: "AI·인공지능"이 들어간 공고명은 빼고, 학교 이름은 가린다
  const bids = (await getBids())
    .filter((b) => !NO_SAMPLE.test(b.title))
    .map((b) => ({ ...b, title: maskSchool(b.title), demandAgency: maskSchool(b.demandAgency), agency: maskSchool(b.agency) }));
  // 가상의 IT·소프트웨어 고객사 (메인 예시와 같은 업종별 예시 고객사 중 하나)
  const client = SEED_CLIENTS[1];
  const now = new Date();
  const extras = buildWeeklyExtras({
    client,
    bids,
    now,
    analyses: await getAwardAnalyses(),
    apt: (await getAptBids()).items,
    nuri: (await getNuriBids()).items.filter((b) => !NO_SAMPLE.test(b.title)),
    d2b: (await getD2bBids()).items.filter((b) => !NO_SAMPLE.test(b.title)),
    changes: (await getNoticeChanges()).filter((c) => !NO_SAMPLE.test(c.title)),
    scorecard: loadScorecard(),
  });
  return (
    <>
      <PageHero
        title={<>주 1회<br />주요 공고 분석보고서</>}
        lead="매주 월요일 아침, 나라장터·공동주택·누리장터·국방전자조달 공고와 나라장터 낙찰 10년치로 이번 주 집중할 공고를 한 장에 정리합니다. 아래 샘플은 가상의 고객사 조건을 이번 주 실제 공고에 적용해 자동으로 작성한 것입니다."
        art={<DeskArt className="w-full" />}
      />
      <div className="container-x py-12 sm:py-16">
        <WeeklyReportView client={client} bids={bids} weekLabel="이번 주" now={now} extras={extras} />
        <div className="mt-8 text-center">
          <Link href="/apply" className="btn-mint">우리 회사 보고서 받아보기</Link>
        </div>
      </div>
    </>
  );
}
