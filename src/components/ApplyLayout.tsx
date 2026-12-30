import { Check } from "lucide-react";
import { TrialN } from "@/components/Cfg";

/** 무료 체험에서 쓸 수 있는 분석 (요금제와 같은 기능, 관리자 설정 건수까지, 기본 5건) */
const BENEFITS = [
  { t: "입찰점수 예측", d: "공고의 평가 기준에 귀사 기업정보를 넣어 항목별 예상 점수와 통과 여부를 계산합니다." },
  { t: "배점표 판독", d: "첨부된 공고서·규격서를 모두 읽어 평가항목과 배점, 통과 점수를 찾아 정리합니다." },
  { t: "낙찰 결과 분석", d: "이 공고의 직전 낙찰 기업과 금액, 과거 낙찰률, 예상 최저 경쟁 투찰률, 참가 예상 기업을 보여 드립니다." },
  { t: "공동주택 입찰공고 예측", d: "같은 단지·같은 업종 직전 계약으로 아파트 관리 입찰의 예상 낙찰금액과 구간을 계산합니다." },
];

/** 체험에서 분석하는 데이터 (카드 아래 칸을 채우는 요약) */
const SOURCES: [string, string][] = [
  ["나라장터", "조달청 입찰공고·첨부 공고서"],
  ["공동주택", "K-apt 아파트 관리 입찰공고"],
  ["누리장터", "민간 기업·조합·법인 입찰공고"],
  ["국방전자조달", "방위사업청·각 군 입찰공고"],
];

export function ApplyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="container-x grid gap-10 py-10 sm:py-14 lg:grid-cols-[1fr_1.15fr] lg:gap-12">
      <div className="min-w-0">
        <div className="relative flex h-full flex-col overflow-hidden rounded-[28px] bg-ink-900 p-7 text-white sm:p-9">
          <div className="bg-grid mask-fade pointer-events-none absolute inset-0" />
          <div className="pointer-events-none absolute -left-20 bottom-0 h-72 w-72 rounded-full bg-mint/25 blur-[100px]" />
          <div className="relative flex flex-1 flex-col">
            <p className="text-sm font-semibold text-gold">무료 체험</p>
            <h1 className="mt-3 text-3xl font-extrabold leading-[1.2] tracking-[-0.04em] sm:text-4xl">가입하고<br />입찰공고 <TrialN />건을<br />무료로 분석해 보세요.</h1>
            <p className="mt-4 leading-relaxed text-ink-300">요금제와 같은 분석을 공고 <TrialN />건까지 그대로 써 보실 수 있습니다.<br />나라장터·공동주택·누리장터·국방전자조달 입찰공고를 합쳐 <TrialN />건이며, 이미 분석한 공고는 다시 열어도 차감되지 않습니다.</p>
            <ul className="mt-6 flex flex-1 flex-col gap-3 ">
              {BENEFITS.map((b) => (
                <li key={b.t} className="glass flex gap-3 rounded-2xl p-4 lg:flex-1 lg:items-center">
                  <span className="mt-0.5 grid h-6 w-6 shrink-0 lg:mt-0 place-items-center rounded-full bg-mint text-white"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
                  <span className="min-w-0 text-sm">
                    <b className="block text-white">{b.t}</b>
                    <span className="mt-0.5 block leading-relaxed text-ink-300">{b.d}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10">
              {SOURCES.map(([k, v]) => (
                <div key={k} className="min-w-0 bg-ink-900 px-3 py-4 sm:px-4">
                  <p className="text-sm font-bold text-gold">{k}</p>
                  <p className="mt-1 text-xs leading-relaxed text-ink-300">{v}</p>
                </div>
              ))}
            </div>
            <a href="#signup" className="btn-gold mt-6 w-full lg:hidden">회원가입하고 시작하기</a>
          </div>
        </div>
      </div>

      <div id="signup" className="min-w-0 scroll-mt-20">{children}</div>
    </div>
  );
}
