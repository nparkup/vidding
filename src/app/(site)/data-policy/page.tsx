import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PageHero } from "@/components/PageHero";
import { OPERATOR } from "@/lib/privacy";

export const metadata: Metadata = { title: "데이터 이용 정책" };

/** 시행일. 내용을 바꾸면 같이 고친다 */
const DATA_POLICY_VERSION = "2026-12-18";

/**
 * 데이터 이용 정책 (2026-12 무단 수집 방어). 사이트 자료를 봇·매크로로 모아 가거나 다시 배포하는 것을 금지한다는 근거 문서.
 * public/robots.txt 와 같은 내용을 사람이 읽을 수 있게 적는다.
 */
function Sec({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-ink-100 py-8 first:border-t-0">
      <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">제{n}조 {title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-ink-700">{children}</div>
    </section>
  );
}

export default function DataPolicyPage() {
  const date = DATA_POLICY_VERSION.replace(/-/g, ". ") + ".";
  return (
    <>
      <PageHero title="데이터 이용 정책" lead={<>비드매트릭스(이하 &lsquo;서비스&rsquo;)가 제공하는 분석 정보를 이용할 때 지켜야 할 사항입니다. 시행일 {date}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <Sec n={1} title="목적">
          <p>서비스가 공공 입찰 자료를 모으고 가공해 만든 분석 정보(공고 분석, 낙찰 분석, 발주기관·업종·업체별 통계, 입찰점수 예측 결과 등)는 서비스가 상당한 비용과 노력을 들여 만든 데이터베이스입니다. 이 정책은 그 데이터베이스를 보호하기 위해 정합니다.</p>
        </Sec>
        <Sec n={2} title="금지하는 행위">
          <ul className="list-disc space-y-2 pl-5">
            <li>로봇, 스크립트, 매크로, 크롤러, 자동화된 브라우저 등 자동화된 수단으로 서비스의 화면이나 자료를 모으는 행위</li>
            <li>서비스가 화면 표시를 위해 내려보내는 자료 파일이나 서버 주소를 화면을 거치지 않고 직접 반복해서 불러오는 행위</li>
            <li>서비스의 분석 정보를 모아 다른 서비스, 데이터베이스, 판매 자료를 만들거나 제3자에게 다시 제공하는 행위</li>
            <li>여러 계정이나 접속 위치를 바꿔 가며 이용 한도나 접근 제한을 피하는 행위, 한 계정을 여러 사람이 나눠 쓰는 행위</li>
            <li>사람이 이용하는 것처럼 꾸며 보안 확인이나 요청 한도를 피하는 행위</li>
          </ul>
          <p>검색 엔진이 공개 화면을 색인하는 것은 robots.txt에 따르는 한 허용합니다.</p>
        </Sec>
        <Sec n={3} title="이용 제한과 법적 조치">
          <p>서비스는 비정상적으로 많은 요청이나 자동화된 이용이 확인되면 사전 안내 없이 해당 접속 위치를 차단하거나 계정 이용을 정지할 수 있습니다.</p>
          <p>이 정책을 어겨 서비스의 데이터를 수집하거나 이용한 경우, 서비스는 「저작권법」의 데이터베이스제작자 보호 규정과 「부정경쟁방지 및 영업비밀보호에 관한 법률」의 데이터 부정사용 금지 규정 등에 따라 민사·형사상 조치를 할 수 있습니다.</p>
        </Sec>
        <Sec n={4} title="문의">
          <p>자료를 대량으로 이용해야 하는 사정이 있으면 먼저 문의해 주세요. {OPERATOR.company ? `운영: ${OPERATOR.company}` : ""}</p>
        </Sec>
      </div>
    </>
  );
}
