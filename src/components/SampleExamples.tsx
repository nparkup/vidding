/** 서비스 소개·메인 히어로가 함께 쓰는 화면 예시 카드 (예시 값, 실제 공고 아님) */
import { assessStats, type AssessData, type AssessSample } from "@/lib/awards/assess";

/*
 * 예시 값은 모두 한 이야기로 맞춘다: OO시 상하수도사업본부의 최근 3년 낙찰 48건(사정율 흐름의 점 48개)을
 * 세 업체가 나눠 받았고(18+16+14건, 평균 참가 3곳), 오른쪽 '한눈에 보기'는 이 기관의 하수처리장 공고다.
 * 사정율 분포 막대는 흐름 그래프와 같은 표본으로 세고, 예상 예정가격은 가장 높은 막대 구간의 평균 사정율,
 * 추천 투찰금액은 예정가격 × (하한율 + 0.055%p)로 하한율은 넘고 예상 최저 경쟁 투찰금액보다 낮게,
 * 예상 투찰금액은 예정가격 × 평균 낙찰률로 계산한다. 숫자를 바꿀 땐 아래 상수만 고친다.
 */
export const SAMPLE_ASOF = "2026-12-01";
const SAMPLE_N = 48;
const SAMPLE_BASE = 2_156_000_000;
/** 낙찰하한율(%): 일반용역 적격심사. 모든 예상 투찰금액은 예정가격 × 이 비율 이상이어야 한다 */
const SAMPLE_LOWER = 87.745;
/** 평균 낙찰률(%): 낙찰금액 ÷ 예정가격, 하한율 바로 위 */
const SAMPLE_WIN_RATE = 87.906;
/** 지난해 같은 공고의 기초금액 */
const SAMPLE_PREV_BASE = 2_098_000_000;

/** 고정 난수라 늘 같은 모양. 최근 순, 약 3년(22일 간격) */
function sampleAssess(): AssessData {
  let seed = 1339; // 막대가 100% 바로 오른쪽에서 가장 높은 종 모양이 나오는 값
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  const end = Date.parse(`${SAMPLE_ASOF}T00:00:00Z`);
  const samples: AssessSample[] = [];
  for (let i = 0; i < SAMPLE_N; i++) {
    const t = (rnd() + rnd() + rnd()) / 3;
    samples.push([new Date(end - (i + 1) * 22 * 86400e3).toISOString().slice(0, 10), Math.round((98 + 4 * t) * 1000) / 1000, 0, 0]);
  }
  return { scope: "same", samples };
}
export const SAMPLE_ASSESS = sampleAssess();
export const SAMPLE_STATS = assessStats(SAMPLE_ASSESS, [-2, 2], SAMPLE_ASOF, 1)!;

/** 사정율 분포 막대 10개(0.4%p씩, 98~102%): 흐름 그래프와 같은 표본 */
const SAMPLE_DIST = Array.from({ length: 10 }, (_, i) => SAMPLE_ASSESS.samples.filter((s) => Math.min(9, Math.floor((s[1] - 98) / 0.4)) === i).length);
const TOP_BIN = SAMPLE_DIST.indexOf(Math.max(...SAMPLE_DIST));
/** 예상 사정율: 가장 높은(진한) 막대 구간 표본의 평균 */
const SAMPLE_RATE = (() => {
  const xs = SAMPLE_ASSESS.samples.filter((s) => Math.min(9, Math.floor((s[1] - 98) / 0.4)) === TOP_BIN).map((s) => s[1]);
  return Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000;
})();
const SAMPLE_PRICE = Math.round((SAMPLE_BASE * SAMPLE_RATE) / 100);
const SAMPLE_LOW = Math.ceil((SAMPLE_PRICE * SAMPLE_WIN_RATE) / 100 / 1000) * 1000;

/** 이 공고의 직전 낙찰: 지난해 기초금액 × 흐름 그래프 맨 오른쪽 점(가장 최근 사정율) × 평균 낙찰률 */
const SAMPLE_PRIOR = Math.ceil((((SAMPLE_PREV_BASE * SAMPLE_ASSESS.samples[0][1]) / 100) * SAMPLE_WIN_RATE) / 100 / 1000) * 1000;

/** 추천 투찰률(%): 하한율 바로 위, 평균 낙찰률(예상 최저 경쟁 투찰)보다 낮다 */
const SAMPLE_REC_RATE = Math.round((SAMPLE_LOWER + 0.055) * 1000) / 1000;
const SAMPLE_REC = Math.ceil((SAMPLE_PRICE * SAMPLE_REC_RATE) / 100 / 1000) * 1000;

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

/** dark: 어두운 남색 섹션(메인 비드아틀라스 분석) 안에 놓일 때의 색 */
export function Example({ children, title, bare = false, dark = false }: { children: React.ReactNode; title: string; bare?: boolean; dark?: boolean }) {
  const card = (
    <div className={`h-full min-w-0 rounded-2xl p-4 sm:p-5 ${dark ? "border border-white/10 bg-ink-900 text-white" : "bg-white shadow-card"}`}>
      {dark ? (
        // 메인 어두운 섹션: '화면 예시' 머리말 없이 제목만 크게 노랑으로 (사용자 요청 2026-12-29)
        <p className="text-lg font-extrabold tracking-tight text-gold sm:text-xl">{title}</p>
      ) : (
        <p className="text-xs font-semibold text-ink-400">화면 예시 · {title}</p>
      )}
      <div className="mt-3">{children}</div>
    </div>
  );
  // bare: 바깥 연한 틀 없이 흰 카드만 (메인 히어로 화면처럼 이미 틀 안에 놓일 때)
  return bare ? card : <div className="min-w-0 rounded-[28px] bg-paper p-3 sm:p-5">{card}</div>;
}

/** trend: 넣으면 사정율 분포 오른쪽에 함께 둔다 (메인 히어로) */
export function AtlasExample({ bare = false, trend, dark = false }: { bare?: boolean; trend?: React.ReactNode; dark?: boolean }) {
  const max = SAMPLE_DIST[TOP_BIN];
  const c = (light: string, d: string) => (dark ? d : light);
  const bars = (
    <>
      <div className={`mt-2 flex h-24 items-end gap-1 border-b ${c("border-ink-100", "border-white/15")}`} aria-hidden>
        {SAMPLE_DIST.map((v, i) => (
          <div key={i} className={`flex-1 rounded-t ${i === TOP_BIN ? c("bg-ink", "bg-gold") : c("bg-mint-400/70", "bg-mint-400/80")}`} style={{ height: `${(v / max) * 100}%` }} />
        ))}
      </div>
      <div className={`mt-1 flex justify-between text-[11px] tabular-nums ${c("text-ink-400", "text-ink-300")}`}><span>98%</span><span>100%</span><span>102%</span></div>
    </>
  );
  return (
    <Example title="발주처 분석" bare={bare} dark={dark}>
      <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
        {["나라장터", "공동주택", "누리장터", "국방전자조달"].map((s, i) => (
          <span key={s} className={`rounded-full px-2.5 py-1 ${i === 0 ? c("bg-ink text-white", "bg-gold text-ink") : c("border border-ink-100 text-ink-500", "border border-white/15 text-ink-200")}`}>{s}</span>
        ))}
      </div>
      <p className="mt-4 text-sm font-bold">OO시 상하수도사업본부 · 최근 3년 낙찰 {SAMPLE_STATS.n}건</p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        {[["평균 낙찰률", `${SAMPLE_WIN_RATE.toFixed(3)}%`], ["평균 참가", "3곳"], ["최다 낙찰", `${SAMPLE_TOP[0][1]}건`]].map(([k, v]) => (
          <div key={k} className={`min-w-0 rounded-xl px-1 py-2.5 ${c("bg-ink-50", "bg-white/[0.06]")}`}>
            <p className={`text-[11px] ${c("text-ink-500", "text-ink-300")}`}>{k}</p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      {trend ? (
        <div className="mt-4 grid items-end gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <p className={`text-xs font-semibold ${c("text-ink-500", "text-ink-300")}`}>사정율 분포 (98% ~ 102%)</p>
            {bars}
          </div>
          <div className="min-w-0">{trend}</div>
        </div>
      ) : (
        <>
        <p className={`mt-4 text-xs font-semibold ${c("text-ink-500", "text-ink-300")}`}>사정율 분포 (98% ~ 102%)</p>
        {bars}
        </>
      )}
      <ul className={`mt-4 divide-y border-t text-sm ${c("divide-ink-100 border-ink-100", "divide-white/10 border-white/10")}`}>
        {SAMPLE_TOP.map(([n, cnt, a]) => (
          <li key={n} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className="font-semibold">{n}</span>
            {/* 넓은 화면은 한 줄 '(누적 N건) 총 …원 | 평균 …원', 모바일은 세 줄 (사용자 지정 2026-12-29) */}
            <span className={`flex flex-col tabular-nums sm:flex-row sm:flex-wrap sm:gap-x-1 ${c("text-ink-500", "text-ink-300")}`}>
              <span className="whitespace-nowrap">(누적 {cnt}건)</span>
              <span className="whitespace-nowrap">총 {won(a)}</span>
              <span className="whitespace-nowrap"><span className="hidden sm:inline">| </span>평균 {won(Math.floor(a / cnt))}</span>
            </span>
          </li>
        ))}
      </ul>
    </Example>
  );
}

/** 발주처 분석 예시: 최근 3년 낙찰을 나눠 받은 세 업체 [이름, 건수, 낙찰금액 합계] (합계 건수 = 표본 수, 건당 17~19억 원으로 오른쪽 공고 규모와 비슷) */
const SAMPLE_TOP: [string, number, number][] = [
  ["(주)OO환경", 18, 33_346_920_000],
  ["OO수처리(주)", 16, 28_519_360_000],
  ["(주)OO엔지니어링", 14, 23_700_940_000],
];

/** 한눈에 보기 예시: 참가 예상 기업 세 곳(발주처 분석의 세 업체)과 예상 투찰금액. 첫 곳이 예상 최저 경쟁 투찰금액 */
const SAMPLE_LIKELY: [string, number][] = [
  [SAMPLE_TOP[0][0], SAMPLE_LOW],
  [SAMPLE_TOP[1][0], SAMPLE_LOW + 2_137_000],
  [SAMPLE_TOP[2][0], SAMPLE_LOW + 4_582_000],
];

/** 메인 어두운 섹션 '참가 예상 기업' 강조 색 */
const TONES = {
  gold: { box: "bg-gold text-ink", table: "border-gold/50 bg-gold/10", head: "border-gold/30 bg-gold/15 text-gold", div: "divide-gold/20", amt: "text-gold" },
  blue: { box: "bg-mint text-white", table: "border-mint-400/60 bg-mint/15", head: "border-mint-400/40 bg-mint/25 text-sky-300", div: "divide-mint-400/25", amt: "text-sky-300" },
  sky: { box: "bg-sky text-ink", table: "border-sky/50 bg-sky/10", head: "border-sky/30 bg-sky/20 text-sky-300", div: "divide-sky/20", amt: "text-sky-300" },
  white: { box: "bg-white text-ink", table: "border-white/40 bg-white/[0.08]", head: "border-white/25 bg-white/15 text-white", div: "divide-white/15", amt: "text-white" },
};
const TONE = TONES.blue;

/** navyPrice: 추천 투찰금액 상자도 남색 바탕·노란 금액, likely: 참가 예상 기업 세 곳과 예상 투찰금액 (메인 히어로) */
export function InsightExample({ bare = false, navyPrice = false, likely = false, dark = false }: { bare?: boolean; navyPrice?: boolean; likely?: boolean; dark?: boolean }) {
  const c = (light: string, d: string) => (dark ? d : light);
  // 어두운 섹션에선 남색 상자가 바탕에 묻히므로 반투명 흰 상자 + 노란 숫자로 바꾼다
  const box = c("bg-ink text-white", "border border-white/10 bg-white/[0.06] text-white");
  return (
    <Example title={dark ? "입찰공고 분석" : "한눈에 보기"} bare={bare} dark={dark}>
      <p className="text-sm font-bold leading-snug">OO시 하수처리장 운영관리 용역</p>
      <p className={`mt-0.5 text-xs ${c("text-ink-500", "text-ink-300")}`}>적격심사 · 낙찰하한율 {SAMPLE_LOWER}% · 기초금액 {won(SAMPLE_BASE)}</p>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className={`min-w-0 rounded-xl p-3.5 ${box}`}>
          <p className="text-[11px] text-ink-300">예상 평가점수</p>
          <p className="mt-0.5 text-2xl font-extrabold tabular-nums">95.4<span className="text-sm font-bold text-ink-300"> / 100점</span></p>
          <p className="mt-0.5 text-[11px] text-gold">통과 기준 95점 이상</p>
        </div>
        <div className={`min-w-0 rounded-xl p-3.5 ${navyPrice ? box : "bg-mint-50"}`}>
          <p className={`text-[11px] ${navyPrice ? "text-ink-300" : "text-ink-500"}`}>추천 투찰금액</p>
          <p className={`mt-0.5 font-extrabold tabular-nums ${navyPrice ? "whitespace-nowrap text-2xl text-gold lg:text-[length:clamp(18px,1.6vw,21px)]" : "text-base text-mint-700"}`}>{won(SAMPLE_REC)}</p>
          <p className={`mt-0.5 text-[11px] ${navyPrice ? "text-gold" : "text-ink-500"}`}><span className="whitespace-nowrap">예상 예정가격 {won(SAMPLE_PRICE)}</span> <span className="whitespace-nowrap">× 투찰률 {SAMPLE_REC_RATE.toFixed(3)}%</span></p>
        </div>
      </div>
      <ul className={`mt-3 divide-y border-t text-sm ${c("divide-ink-100 border-ink-100", "divide-white/10 border-white/10")}`}>
        {[
          ["이 공고의 직전 낙찰", won(SAMPLE_PRIOR)],
          ["예상 최저 경쟁 투찰금액", won(SAMPLE_LOW)],
          // likely면 아래 왼쪽 큰 숫자로 따로 보여 준다
          ...(likely ? [] : [["참가 예상 기업", `${SAMPLE_LIKELY.length}곳`]]),
        ].map(([k, v]) => (
          <li key={k} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className={c("text-ink-500", "text-ink-300")}>{k}</span>
            <span className="font-bold tabular-nums">{v}</span>
          </li>
        ))}
      </ul>
      {likely && (
        // 왼쪽: 참가 예상 기업 수를 크게(사용자 요청 2026-12-29), 오른쪽: 세 곳과 예상 투찰금액. 좁은 화면은 위아래로
        <div className={`mt-1 grid gap-3 border-t pt-3 sm:grid-cols-[2fr_3fr] sm:items-stretch ${c("border-ink-100", "border-white/10")}`}>
          <div className={`flex items-center justify-between gap-3 rounded-xl px-4 py-3 sm:flex-col sm:items-center sm:justify-center sm:text-center ${dark ? TONE.box : "bg-gold text-ink"}`}>
            {/* 눈에 띄게 강조 (사용자 요청 2026-12-29) */}
            <p className="text-base font-bold sm:text-lg">참가 예상 기업</p>
            <p className="font-extrabold leading-none"><span className="text-5xl tabular-nums sm:text-6xl">{SAMPLE_LIKELY.length}</span><span className="ml-1 text-2xl">곳</span></p>
          </div>
          <div className={`min-w-0 overflow-hidden rounded-xl border ${c("border-gold-600 bg-gold-50", TONE.table)}`}>
            <p className={`flex justify-between gap-3 border-b px-3 py-2 text-[11px] font-bold ${c("border-gold-600/40 bg-gold-100 text-ink", TONE.head)}`}>
              <span>예상 참가 기업</span>
              <span>예상 투찰금액</span>
            </p>
            <ul className={`divide-y text-sm ${c("divide-gold-600/30", TONE.div)}`}>
              {SAMPLE_LIKELY.map(([n, a]) => (
                <li key={n} className="flex flex-wrap justify-between gap-x-3 px-3 py-2">
                  <span className="font-semibold">{n}</span>
                  <span className={`font-bold tabular-nums ${c("text-ink", TONE.amt)}`}>{won(a)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Example>
  );
}

