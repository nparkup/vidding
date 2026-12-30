import type { Metadata } from "next";
import { PageHero } from "@/components/PageHero";
import { NoticeChangesList } from "@/components/NoticeChangesList";
import { SyncPill } from "@/components/SyncPill";
import { getSyncInfo } from "@/lib/store";

export const metadata: Metadata = {
  title: "정정·취소 공고",
  description: "나라장터·공동주택(K-apt)·누리장터·국방전자조달 공고가 정정되거나 취소되면 바로 앞 차수와 비교해 금액·마감·개찰·참가 자격 중 바뀐 항목을 전후 값으로 보여 드립니다.",
};
export const revalidate = 600;

export default function ChangesPage() {
  const sync = getSyncInfo();
  return (
    <>
      <PageHero
        title={<>바뀌거나 취소된 공고를<br className="lg:hidden" /> 전후 값으로 확인하세요.</>}
        lead="공고가 정정되면 바로 앞 차수와 비교해 금액, 입찰 마감, 개찰, 참가 지역, 투찰 가능 업종, 낙찰방법 중 바뀐 항목을 전후 값으로 보여 드립니다. 관심공고와 맞춤공고 메일 고객의 추천 공고가 바뀌면 메일로 바로 알려 드립니다."
      >
        <SyncPill ok={sync.source === "g2b"} at={sync.syncedAt} className="mt-6" />
      </PageHero>
      <div className="container-x py-8">
        <NoticeChangesList />
        <p className="mt-6 text-xs leading-relaxed text-ink-400">
          나라장터·누리장터·국방전자조달 정정·취소 공고는 바로 앞 차수와 비교합니다.<br />
          공동주택 K-apt는 차수가 없어, 이름에 수정·정정·취소 표시를 단 공고를 같은 단지의 앞선 공고와 비교하고, 같은 공고번호의 마감·현장설명·서류 마감·낙찰방법이 바뀐 것도 함께 보여 드립니다. 공고 금액은 K-apt 공고에 없어 비교하지 않습니다.
        </p>
      </div>
    </>
  );
}
