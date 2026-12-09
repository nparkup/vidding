import { Brand } from "@/components/BrandText";
import type { Metadata } from "next";
import Link from "next/link";
import { Price, TrialN } from "@/components/Cfg";
import { EngineName } from "@/components/EngineName";
import { ENGINES, type EngineId } from "@/lib/engines";
import { getAptBids, getBids, getD2bBids, getNuriBids } from "@/lib/store";

export const metadata: Metadata = { title: "서비스 소개" };
export const revalidate = 600;

type Menu = { t: string; href: string; d: string };

/** 엔진마다 메뉴 (상단 메뉴와 같은 이름·주소·설명) */
const MENUS: Record<EngineId, Menu[]> = {
  finder: [
    { t: "나라장터 입찰 공고", href: "/bids", d: "용역·공사·물품 전 업종, 참가자격 판정" },
    { t: "공동주택 입찰 공고 K-apt", href: "/apt-bids", d: "아파트 청소·경비·위탁관리·보수공사" },
    { t: "누리장터 입찰 공고", href: "/nuri-bids", d: "민간 기업·조합·법인 입찰과 첨부 배점표" },
    { t: "국방전자조달 입찰 공고", href: "/d2b-bids", d: "방위사업청·각 군 물품·용역·시설공사" },
    { t: "정정·취소 공고", href: "/changes", d: "바뀐 항목만 골라 이전 값과 나란히" },
    { t: "발주계획", href: "/plans", d: "기관이 미리 올린 발주 예정 사업" },
    { t: "입찰 달력", href: "/calendar", d: "마감·개찰·현장설명 일정을 날짜별로" },
  ],
  atlas: [
    { t: "최근 낙찰 결과", href: "/awards", d: "최종낙찰과 개찰 순위, 투찰금액" },
    { t: "낙찰 공고 찾기", href: "/awards/find", d: "공고번호·공고명·발주기관으로 지난 낙찰" },
    { t: "발주처 분석", href: "/analysis/agency", d: "기관별 낙찰률·사정율 분포·자주 낙찰받은 업체" },
    { t: "업종별 분석", href: "/analysis/industry", d: "업종별 낙찰률 추이·주요 발주기관·낙찰 업체" },
    { t: "경쟁사 투찰 성향", href: "/analysis/rival", d: "경쟁사 사정율·투찰률·주요 발주처" },
    { t: "사전규격 미리보기", href: "/prespecs", d: "본공고 전에 공개된 규격과 일정" },
    { t: "계약현황", href: "/contracts", d: "다른 기관의 계약 업체·금액·기간" },
  ],
  insight: [
    { t: "나라장터 입찰 예측", href: "/premium", d: "적격심사·협상 예상 평가점수와 투찰금액" },
    { t: "공동주택 입찰 예측", href: "/premium/apt", d: "같은 단지 직전 계약으로 본 예상 낙찰금액" },
    { t: "누리장터 입찰 예측", href: "/premium/nuri", d: "첨부 배점표로 본 예상 평가점수" },
    { t: "국방전자조달 입찰 예측", href: "/premium/d2b", d: "지난 개찰 결과로 본 투찰금액" },
    { t: "예측 성적표", href: "/accuracy", d: "예측과 실제 개찰 결과를 매일 비교" },
  ],
};

const LEAD: Record<EngineId, { h: string; p: string }> = {
  finder: {
    h: "네 곳의 공고를 한 목록에서, 참가 가능 여부까지.",
    p: "공고를 2시간마다 새로 받아 한 목록에 모읍니다. 나라장터 공고는 귀사 면허·지역·금액 조건을 입력하면 공고마다 참가 가능 여부를 판정하고, 참가 가능한 공고만 따로 볼 수 있습니다. 정렬은 최신 공고순·마감 임박순·금액순으로 바꾸고, 관심 공고는 즐겨찾기와 공유로 함께 봅니다.",
  },
  atlas: {
    h: "10년간의 낙찰 기록으로 발주처와 경쟁사를 봅니다.",
    p: "입찰 분석 일곱 화면은 나라장터·공동주택·누리장터·국방전자조달 네 출처 모두 같은 구성입니다. 출처를 바꿔도 같은 자리에서 낙찰률, 자주 낙찰받은 업체, 계약 금액을 비교합니다.",
  },
  insight: {
    h: "공고 첨부를 모두 읽고, 세 단계로 입찰 점수를 예측합니다.",
    p: "사업자정보설정에 저장한 기업 정보로 참가할 수 있는 공고를 고르면, 평가표와 참가자격을 공고 원문 기준으로 정리하고 예상 평가점수와 투찰금액을 계산합니다.",
  },
};

const STEPS = [
  { n: "1", t: "입찰 기업 조회", d: "사업자정보설정에 저장한 업종·실적·재무·신뢰도 가감점 항목을 불러옵니다." },
  { n: "2", t: "입찰 공고 선택", d: "참가할 수 있는 공고를 고르면 첨부 파일을 모두 읽어 평가표와 참가자격을 정리합니다." },
  { n: "3", t: "입찰 점수 예측", d: "낙찰 결과로 본 예측, 투찰금액 정하기, 항목별 예상 평가점수를 한 화면에서 봅니다." },
];

/** 하루 동안 자동으로 도는 일 (한국 시간) */
const DAY = [
  { at: "매일 2시간마다", t: "네 출처 공고 갱신", d: "짝수 시 40분에 새 공고와 정정·취소 공고를 받아 화면에 반영합니다." },
  { at: "매일 2시간마다", t: "낙찰·개찰 결과 추가", d: "짝수 시 10분에 새로 나온 낙찰 결과를 낙찰 기록에 쌓습니다." },
  { at: "매일 00:40", t: "개찰 순위 채우기", d: "공고별 1~5위 업체와 투찰금액을 받아 경쟁사 분석에 씁니다." },
  { at: "영업일 08:10", t: "맞춤 공고 메일", d: "오늘 게시·낙찰 유사·키워드·업종·지역·마감 임박 묶음으로 보내 드립니다." },
];

const DATA = [
  { name: "나라장터", d: "조달청 공고·낙찰·사전규격·계약", since: "낙찰 기록 2016년부터" },
  { name: "K-apt 공동주택", d: "국토교통부 공동주택 입찰공고·입찰결과", since: "낙찰 기록 2013년부터" },
  { name: "누리장터", d: "민간 입찰공고·개찰 결과·업종 근거법규", since: "개찰 결과 누적" },
  { name: "국방전자조달", d: "방위사업청 입찰공고·개찰 결과", since: "개찰 결과 최근 5년" },
];

const PRINCIPLES = [
  { t: "공공데이터 원본 그대로", d: "공공데이터포털로 공개되는 공고·낙찰 데이터를 받아 그대로 씁니다." },
  { t: "공고 표가 기준", d: "공고서와 첨부 평가표를 먼저 따르고, 추정한 값은 추정이라고 표시합니다." },
  { t: "결과로 다시 확인", d: "예측값은 개찰 뒤 실제 결과와 비교해 예측 성적표에 공개합니다." },
  { t: "결정은 귀사가 직접", d: "판단에 필요한 숫자와 근거를 드리고, 참가와 투찰은 귀사가 정합니다." },
];

/** 비드파인더 화면 예시: 네 출처 공고 카드 */
const SAMPLE_BIDS = [
  { src: "나라장터", biz: "공사", title: "2026년 시립도서관 실내건축 개선공사", org: "경기도 OO시", amt: 1_284_560_000, dd: "D-6", ok: "참가 가능" },
  { src: "나라장터", biz: "용역", title: "2026년 학교 통합 시설관리 용역", org: "OO도 교육청", amt: 452_900_000, dd: "D-4", ok: "지역 제한으로 참가 불가" },
  { src: "국방전자조달", biz: "물품", title: "전투복 원단 구매(단가계약)", org: "국군재정관리단", amt: 642_000_000, dd: "D-3", ok: "" },
  { src: "공동주택", biz: "용역", title: "OO마을 3단지 경비용역 사업자 선정", org: "OO마을 3단지 입주자대표회의", amt: 318_400_000, dd: "오늘마감", ok: "" },
  { src: "누리장터", biz: "공사", title: "물류센터 소방설비 개보수 공사", org: "OO협동조합", amt: 97_350_000, dd: "D-9", ok: "" },
];

/** 비드아틀라스 화면 예시: 발주처 사정율 분포 */
const SAMPLE_DIST = [3, 6, 11, 19, 24, 17, 10, 6, 3, 1];

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

function Example({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <div className="min-w-0 rounded-[28px] bg-paper p-3 sm:p-5">
      <div className="min-w-0 rounded-2xl bg-white p-4 shadow-card sm:p-5">
        <p className="text-xs font-semibold text-ink-400">화면 예시 · {title}</p>
        <div className="mt-3">{children}</div>
      </div>
    </div>
  );
}

function FinderExample() {
  return (
    <Example title="조건을 입력한 공고 목록">
      <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
        {["최신 공고순", "마감 임박순", "금액 높은순", "금액 낮은순"].map((s, i) => (
          <span key={s} className={`rounded-full px-2.5 py-1 ${i === 0 ? "bg-ink text-white" : "border border-ink-100 text-ink-500"}`}>{s}</span>
        ))}
      </div>
      <ul className="mt-3 divide-y divide-ink-100 border-t border-ink-100">
        {SAMPLE_BIDS.map((b) => (
          <li key={b.title} className="min-w-0 py-3">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span className="rounded-md bg-ink-50 px-1.5 py-0.5 text-ink-700">{b.src}</span>
              <span className="rounded-md bg-mint-50 px-1.5 py-0.5 text-mint-700">{b.biz}</span>
              <span className={`rounded-md px-1.5 py-0.5 ${b.dd === "오늘마감" ? "bg-coral/10 text-coral" : "bg-ink-50 text-ink-500"}`}>{b.dd}</span>
              {b.ok && <span className={`ml-auto ${b.ok === "참가 가능" ? "text-mint-600" : "text-ink-400"}`}>{b.ok}</span>}
            </div>
            <p className="mt-1.5 text-sm font-bold leading-snug">{b.title}</p>
            <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-ink-500">
              <span>{b.org}</span>
              <span className="tabular-nums font-semibold text-ink">{won(b.amt)}</span>
            </div>
          </li>
        ))}
      </ul>
    </Example>
  );
}

function AtlasExample() {
  const max = Math.max(...SAMPLE_DIST);
  return (
    <Example title="발주처 분석">
      <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
        {["나라장터", "공동주택", "누리장터", "국방전자조달"].map((s, i) => (
          <span key={s} className={`rounded-full px-2.5 py-1 ${i === 0 ? "bg-ink text-white" : "border border-ink-100 text-ink-500"}`}>{s}</span>
        ))}
      </div>
      <p className="mt-4 text-sm font-bold">OO도 교육청 · 최근 3년 낙찰 412건</p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        {[["평균 낙찰률", "87.742%"], ["평균 참가", "38곳"], ["최다 낙찰", "6건"]].map(([k, v]) => (
          <div key={k} className="min-w-0 rounded-xl bg-ink-50 px-1 py-2.5">
            <p className="text-[11px] text-ink-500">{k}</p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs font-semibold text-ink-500">사정율 분포 (98% ~ 102%)</p>
      <div className="mt-2 flex h-24 items-end gap-1 border-b border-ink-100" aria-hidden>
        {SAMPLE_DIST.map((v, i) => (
          <div key={i} className={`flex-1 rounded-t ${v === max ? "bg-ink" : "bg-mint-400/70"}`} style={{ height: `${(v / max) * 100}%` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-400"><span>98%</span><span>100%</span><span>102%</span></div>
      <ul className="mt-4 divide-y divide-ink-100 border-t border-ink-100 text-sm">
        {[["(주)OO전기", "6건", 2_418_300_000], ["OO종합건설(주)", "5건", 3_104_920_000], ["(주)OO조경", "4건", 861_050_000]].map(([n, c, a]) => (
          <li key={n as string} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className="font-semibold">{n}</span>
            <span className="tabular-nums text-ink-500">{c} · {won(a as number)}</span>
          </li>
        ))}
      </ul>
    </Example>
  );
}

function InsightExample() {
  return (
    <Example title="한눈에 보기">
      <p className="text-sm font-bold leading-snug">2026년 하수처리장 운영관리 용역</p>
      <p className="mt-0.5 text-xs text-ink-500">적격심사 · 기초금액 2,156,000,000원</p>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl bg-ink p-3.5 text-white">
          <p className="text-[11px] text-ink-300">예상 평가점수</p>
          <p className="mt-0.5 text-2xl font-extrabold tabular-nums">95.4<span className="text-sm font-bold text-ink-300"> / 100점</span></p>
          <p className="mt-0.5 text-[11px] text-gold">통과 기준 95점 이상</p>
        </div>
        <div className="min-w-0 rounded-xl bg-mint-50 p-3.5">
          <p className="text-[11px] text-ink-500">예상 예정가격</p>
          <p className="mt-0.5 text-base font-extrabold tabular-nums text-mint-700">2,158,371,600원</p>
          <p className="mt-0.5 text-[11px] text-ink-500">사정율 100.110%</p>
        </div>
      </div>
      <ul className="mt-3 divide-y divide-ink-100 border-t border-ink-100 text-sm">
        {[
          ["이 공고의 직전 낙찰", "1,893,402,000원"],
          ["예상 최저 경쟁 투찰금액", "1,889,604,000원"],
          ["참가 예상 기업", "41곳"],
        ].map(([k, v]) => (
          <li key={k} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className="text-ink-500">{k}</span>
            <span className="font-bold tabular-nums">{v}</span>
          </li>
        ))}
      </ul>
    </Example>
  );
}

function EngineBlock({ id, reverse, example, children }: { id: EngineId; reverse?: boolean; example: React.ReactNode; children?: React.ReactNode }) {
  const e = ENGINES[id];
  return (
    <section id={id} className="container-x scroll-mt-24 pt-20 sm:pt-24">
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2 lg:gap-12">
        <div className={`min-w-0 ${reverse ? "lg:order-2" : ""}`}>
          <p className="text-3xl font-extrabold tracking-[-0.03em] sm:text-4xl"><EngineName id={id} /></p>
          <p className="mt-1 text-sm font-bold text-ink-500">{e.area}</p>
          <h2 className="mt-5 text-2xl font-extrabold leading-snug tracking-[-0.03em] sm:text-[30px]">{LEAD[id].h}</h2>
          <p className="mt-3 leading-relaxed text-ink-500">{LEAD[id].p}</p>
          {children}
          <ul className="mt-6 divide-y divide-ink-100 border-y border-ink-100">
            {MENUS[id].map((m) => (
              <li key={m.href}>
                <Link href={m.href} className="group flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <span className="shrink-0 font-bold group-hover:text-mint-600">{m.t}</span>
                  <span className="text-sm text-ink-500 sm:text-right">{m.d}</span>
                </Link>
              </li>
            ))}
          </ul>
          <Link href={e.href} className="btn-mint mt-6">{e.cta}</Link>
        </div>
        <div className={`min-w-0 ${reverse ? "lg:order-1" : ""}`}>{example}</div>
      </div>
    </section>
  );
}

export default async function ServicePage() {
  const builtAt = Date.now();
  const [bids, apt, nuri, d2b] = await Promise.all([getBids(), getAptBids(), getNuriBids(), getD2bBids()]);
  const open = (closeAt: string) => new Date(closeAt).getTime() > builtAt;
  const counts = [
    { name: "나라장터", n: bids.filter((b) => open(b.closeAt)).length, href: "/bids" },
    { name: "공동주택", n: apt.items.filter((b) => open(b.closeAt)).length, href: "/apt-bids" },
    { name: "누리장터", n: nuri.items.filter((b) => open(b.closeAt)).length, href: "/nuri-bids" },
    { name: "국방전자조달", n: d2b.items.filter((b) => open(b.closeAt)).length, href: "/d2b-bids" },
  ];
  const total = counts.reduce((s, c) => s + c.n, 0);

  return (
    <>
      <section className="px-2 sm:px-3">
        <div className="relative overflow-hidden rounded-[28px] bg-ink-950 text-white sm:rounded-[36px]">
          <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-mint/20 blur-3xl" />
          <div className="container-x relative py-14 sm:py-20">
            <h1 className="max-w-4xl text-[min(36px,8vw)] font-extrabold leading-[1.2] tracking-[-0.04em] sm:text-[52px] sm:leading-[1.15]">
              공고 찾기부터 투찰금액까지,<br /><span className="text-gold">네 곳의 입찰을 한 곳에서.</span>
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-300">
              <Brand tail="매트릭스" dark />는 나라장터·공동주택·누리장터·국방전자조달 입찰공고와 낙찰 기록을 분석하는 입찰 분석 정보 서비스입니다. 참가 여부와 투찰금액을 정하는 데 필요한 숫자와 근거를 공고마다 정리해 드립니다.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/apply" className="btn-gold">무료 체험</Link>
              <Link href="/pricing" className="btn-glass">요금제 보기</Link>
            </div>

            <div className="mt-12 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-white/10 lg:grid-cols-4">
              {counts.map((c) => (
                <Link key={c.name} href={c.href} className="min-w-0 bg-ink-950/90 p-4 transition hover:bg-white/5 sm:p-5">
                  <p className="text-sm font-bold text-ink-300">{c.name}</p>
                  <p className="mt-1 text-2xl font-extrabold tabular-nums sm:text-3xl">
                    {c.n > 0 ? c.n.toLocaleString("ko-KR") : "-"}<span className="ml-0.5 text-sm font-bold text-ink-300">건</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-400">마감 전 공고</p>
                </Link>
              ))}
            </div>
            {total > 0 && <p className="mt-3 text-xs text-ink-400">마감 전 공고 합계 {total.toLocaleString("ko-KR")}건 · 화면을 만든 시각 기준</p>}
          </div>
        </div>
      </section>

      <section className="container-x pt-16 sm:pt-20">
        <h2 className="h-section">찾고, 분석하고, 예측합니다.</h2>
        <p className="lead mt-3 max-w-2xl">세 엔진이 공고 한 건을 끝까지 따라갑니다. 참가할 수 있는 공고를 찾고, 같은 발주처와 경쟁사의 낙찰 흐름을 보고, 입찰 점수와 투찰금액을 계산합니다.</p>
        <div className="mt-8 grid grid-cols-1 gap-3 lg:grid-cols-3">
          {(["finder", "atlas", "insight"] as EngineId[]).map((id, i) => (
            <a key={id} href={`#${id}`} className="card group flex min-w-0 flex-col p-6 transition hover:border-ink-300">
              <span className="text-sm font-extrabold tabular-nums text-ink-300">0{i + 1}</span>
              <p className="mt-2 text-[28px] font-extrabold tracking-[-0.03em]"><EngineName id={id} /></p>
              <p className="mt-1 text-sm font-bold text-ink-700">{ENGINES[id].area} · 메뉴 {MENUS[id].length}개</p>
              <p className="mt-3 flex-1 text-sm leading-relaxed text-ink-500">{ENGINES[id].tagline}.</p>
              <span className="mt-5 text-sm font-bold text-mint-600 group-hover:underline group-hover:underline-offset-4">자세히 보기</span>
            </a>
          ))}
        </div>
      </section>

      <EngineBlock id="finder" example={<FinderExample />} />
      <EngineBlock id="atlas" reverse example={<AtlasExample />} />
      <EngineBlock
        id="insight"
        example={<InsightExample />}
      >
        <ol className="mt-6 grid grid-cols-1 gap-2">
          {STEPS.map((s) => (
            <li key={s.n} className="flex min-w-0 gap-3 rounded-2xl bg-paper p-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-ink text-sm font-extrabold text-white">{s.n}</span>
              <div className="min-w-0">
                <p className="font-bold">{s.t}</p>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-500">{s.d}</p>
              </div>
            </li>
          ))}
        </ol>
      </EngineBlock>

      <section className="container-x pt-20 sm:pt-24">
        <div className="rounded-[28px] bg-paper p-6 sm:p-10">
          <h2 className="text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">공고와 낙찰 기록은 자동으로 새로 받습니다.</h2>
          <p className="mt-2 text-ink-500">주말에도 공고와 낙찰 결과를 받고, 맞춤 공고 메일은 영업일 아침에 보내 드립니다. 시각은 한국 시간입니다.</p>
          <ol className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {DAY.map((x) => (
              <li key={x.t} className="min-w-0 rounded-2xl bg-white p-5 shadow-card">
                <p className="text-sm font-extrabold text-mint-600">{x.at}</p>
                <p className="mt-1.5 font-extrabold">{x.t}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{x.d}</p>
              </li>
            ))}
          </ol>
          <h3 className="mt-10 text-lg font-extrabold">데이터 출처</h3>
          <ul className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            {DATA.map((x) => (
              <li key={x.name} className="flex min-w-0 flex-col gap-0.5 border-t border-ink-100 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-bold">{x.name}</span>
                  <span className="text-sm font-semibold text-mint-600">{x.since}</span>
                </div>
                <span className="text-sm text-ink-500">{x.d}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="container-x pt-20 sm:pt-24">
        <h2 className="text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">분석 원칙</h2>
        <div className="mt-6 grid grid-cols-1 gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
          {PRINCIPLES.map(({ t, d }) => (
            <div key={t} className="min-w-0 border-t-2 border-ink py-5">
              <p className="font-bold">{t}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container-x pt-16 sm:pt-20">
        <h2 className="text-2xl font-extrabold tracking-[-0.03em] sm:text-3xl">이용 방법</h2>
        <p className="mt-2 text-ink-500">기능은 모두 같고, 한 달에 쓸 수 있는 입찰점수 예측·입찰 분석 건수만 다릅니다. 금액은 VAT 포함, 약정은 없습니다.</p>
        <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="card min-w-0 p-6">
            <p className="font-extrabold">무료 체험</p>
            <p className="mt-2 text-3xl font-extrabold tabular-nums">0<span className="text-base font-bold">원</span></p>
            <p className="mt-3 text-sm leading-relaxed text-ink-500">입찰공고 <TrialN />건 예측과 입찰 분석 <TrialN analysis />건을 먼저 써 봅니다.</p>
          </div>
          <div className="card min-w-0 p-6">
            <p className="font-extrabold">라이트</p>
            <p className="mt-2 text-3xl font-extrabold tabular-nums"><Price k="lite" /><span className="text-base font-bold">원</span><span className="text-sm font-semibold text-ink-500"> / 월</span></p>
            <p className="mt-3 text-sm leading-relaxed text-ink-500">입찰점수 예측 월 <Price k="liteQuota" />건, 입찰 분석 월 <Price k="liteAnalysis" />건</p>
          </div>
          <div className="card min-w-0 p-6">
            <p className="font-extrabold">스탠다드</p>
            <p className="mt-2 text-3xl font-extrabold tabular-nums"><Price k="standard" /><span className="text-base font-bold">원</span><span className="text-sm font-semibold text-ink-500"> / 월</span></p>
            <p className="mt-3 text-sm leading-relaxed text-ink-500">입찰점수 예측 월 <Price k="standardQuota" />건, 입찰 분석 월 <Price k="standardAnalysis" />건</p>
          </div>
        </div>
      </section>

      <section className="px-2 py-16 sm:px-3 sm:py-20">
        <div className="rounded-[28px] bg-ink-950 text-white sm:rounded-[36px]">
          <div className="container-x flex flex-col justify-between gap-6 py-12 lg:flex-row lg:items-center">
            <h2 className="text-2xl font-extrabold tracking-[-0.03em] sm:text-4xl">입찰공고 <TrialN />건은 무료로 먼저 분석해 보세요.</h2>
            <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
              <Link href="/apply" className="btn-gold">무료 체험</Link>
              <Link href="/pricing" className="btn-glass">요금제 보기</Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
