import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { PageHero } from "@/components/PageHero";
import { won } from "@/lib/format";
import type { Scorecard } from "@/lib/scorecard";
import { loadScorecard, per100 } from "@/lib/scorecardFile";
import type { SrcScore, SrcScorecard } from "@/lib/srcScorecard";

export const metadata: Metadata = {
  title: "입찰 적중률",
  description: "비드매트릭스 입찰 예측이 실제 개찰 결과와 얼마나 가까웠는지 공개합니다. 지난 8주 개찰 공고 전체를 개찰 전 자료만으로 예측해 맞춰 봤습니다.",
};

/**
 * 입찰 적중률 (2026-12-30 전면 리뉴얼, 사용자 요청: 간단명료하게, '그래서 어쩌라는 거지'가 아니라 어떻게 쓰면 되는지가 보이게).
 * - 결론 한 줄 → 실제 사례 → 예측 값별 활용법(정밀·양호·참고용) → 출처별 → 내 공고 예측 버튼 → 참고용 접기
 * - 계산 방법·판정 기준·세부 구분별 숫자는 싣지 않는다 (사용자: 검증 기준은 경쟁사에 알리는 사업 비밀).
 *   전체 성적표는 data/scorecard.json 에만 두고 빌드 때 읽는다 (lib/scorecardFile.ts)
 * - 등급 이름 정밀·양호·참고용은 사용자가 정한 것. '덜 맞음'은 쓰지 않는다. 참고용은 숨기지 않고 맨 아래에 접는다
 */

/** 빌드가 만든 출처별 성적표 data/src-scorecard.json (scripts/fetch-bids.ts). 없으면 그 구역을 싣지 않는다 */
function loadSrc(): SrcScorecard | undefined {
  const dir = process.env.BIDS_FILE ? dirname(process.env.BIDS_FILE) : join(process.cwd(), "data");
  const f = join(dir, "src-scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as SrcScorecard; } catch { return undefined; }
}

const dot = (d: string) => d.replace(/-/g, ".");
const num = (n: number) => n.toLocaleString("ko-KR");
/** 이만큼 공고가 있어야 숫자를 싣는다 (적으면 흔들려서) */
const MIN_N = 30;

type Grade = "정밀" | "양호" | "참고용";
const gradeOf = (p: number): Grade => (p >= 80 ? "정밀" : p >= 50 ? "양호" : "참고용");
/** 가운데 절반 범위는 절반 안팎이 들어와야 제대로 잡은 것이라, 그 근처면 '양호'(방향 잡기용)로 둔다 */
const rangeGradeOf = (p: number): Grade => (p >= 40 ? "양호" : "참고용");

const GRADE_INFO: Record<Grade, { head: string; lead: string; tone: string; badge: string }> = {
  "정밀": { head: "그대로 믿고 쓰세요", lead: "투찰 금액을 정할 때 출발점으로 쓰기 좋은 값입니다.", tone: "border-mint-100 bg-mint-50", badge: "bg-mint text-white" },
  "양호": { head: "방향을 잡는 데 쓰세요", lead: "얼마나 낮춰 쓸지, 경쟁이 얼마나 치열할지 판단할 때 쓰세요.", tone: "border-ink-100 bg-white", badge: "bg-ink text-white" },
  "참고용": { head: "참고만 하세요", lead: "추첨이나 비공개 자료로 결과가 갈려 누구도 미리 확정할 수 없는 값입니다.", tone: "border-ink-100 bg-paper", badge: "bg-ink-100 text-ink-600" },
};

interface Use { name: string; use: string; grade: Grade; big: number }

/** 예측 화면에 나오는 값마다: 무엇에 쓰면 되는지 + 등급. 숫자는 '참고용 자세히'에서만 보인다 */
function usesOf(sc: Scorecard): Use[] {
  const all = sc.kinds.find((k) => k.key === "전체")!;
  const amt = per100(all.amount.in[1], all.amount.n);
  const table = per100(sc.table.matched, sc.table.compared);
  const pre = per100(sc.pre.in[1], sc.pre.n);
  const rate = per100(all.rate.in[1], all.rate.n);
  const band = all.band && all.band.n >= MIN_N ? per100(all.band.in, all.band.n) : undefined;
  const bidders = per100(all.bidders.in, all.bidders.n);
  const top = all.likely.top && all.likely.top.n >= MIN_N ? all.likely.top : undefined;
  const likely = top ? per100(top.in, top.n) : per100(all.likely.in, all.likely.n);
  const assess = per100(sc.assess.top1, sc.assess.n);
  const list: Use[] = [
    { name: "예상 낙찰금액", use: "투찰 금액을 정하는 출발점", grade: gradeOf(amt), big: amt },
    { name: "낙찰하한율", use: "이보다 낮게 쓰면 떨어지는 선을 미리 확인", grade: gradeOf(table), big: table },
    { name: "예상 예정가격", use: "예정가격이 어디쯤 정해질지 가늠", grade: gradeOf(pre), big: pre },
    { name: "예상 낙찰률", use: "얼마나 낮춰 쓸지 판단", grade: gradeOf(rate), big: rate },
    ...(band !== undefined ? [{ name: "추천 투찰률 범위", use: "적격심사 공고에서 써 낼 비율의 폭을 정할 때", grade: rangeGradeOf(band), big: band }] : []),
    { name: "예상 참가 업체 수", use: "경쟁이 얼마나 치열할지 판단", grade: rangeGradeOf(bidders), big: bidders },
    { name: "참가 예상 기업", use: "어떤 업체와 겨룰지 미리 살펴보기", grade: gradeOf(likely), big: likely },
    { name: "사정율 많이 몰린 구간", use: "과거 예정가격 분포를 보는 자료", grade: "참고용", big: assess },
  ];
  return list;
}

const SRC_NAME: Record<"d2b" | "nuri" | "apt", { name: string; href: string; why: string }> = {
  d2b: { name: "국방전자조달", href: "/premium/d2b", why: "공고에 기초금액이 없는 경우가 많습니다." },
  nuri: { name: "누리장터", href: "/premium/nuri", why: "쌓인 개찰 결과가 아직 적습니다." },
  apt: { name: "공동주택", href: "/premium/apt", why: "단지 수·계약기간이 직전과 달라지면 크게 빗나갑니다." },
};

export default function AccuracyPage() {
  const sc = loadScorecard();
  const src = loadSrc();
  if (!sc) {
    return (
      <>
        <PageHero title="입찰 적중률" lead="입찰 예측이 실제 개찰 결과와 얼마나 가까웠는지 보여 드립니다." />
        <div className="container-x mt-14"><p className="card p-7 text-ink-500">첫 집계를 준비하고 있습니다. 매주 월요일 아침에 지난 8주 결과로 새로 계산합니다.</p></div>
      </>
    );
  }
  const all = sc.kinds.find((k) => k.key === "전체")!;
  const amt = per100(all.amount.in[1], all.amount.n);
  const live = sc.live && sc.live.amount.n >= MIN_N ? sc.live : undefined;
  const liveAmt = live ? per100(live.amount.in3, live.amount.n) : 0;
  // 메인 첫 화면(HeroScorecard)에 이미 공개한 두 구분만 싣는다
  const kindTiles = [["공사 적격심사", "공사 적격심사"], ["용역 적격심사", "용역 적격심사"]].flatMap(([key, label]) => {
    const k = sc.kinds.find((x) => x.key === key);
    return k && k.amount.n >= MIN_N ? [{ label, big: per100(k.amount.in[1], k.amount.n) }] : [];
  });
  const examples = sc.examples.slice(0, 3);
  const uses = usesOf(sc);
  const srcList = src ? (["d2b", "nuri", "apt"] as const).flatMap((k) => {
    const s: SrcScore | undefined = src[k];
    const a = s?.kinds.find((r) => r.key === "전체");
    return a && a.amount.n > 0 ? [{ k, n: a.amount.n, big: per100(a.amount.in[1], a.amount.n) }] : [];
  }) : [];
  const sources = [{ k: "nara" as const, name: "나라장터", href: "/premium", n: all.amount.n, big: amt }, ...srcList.map((s) => ({ ...s, name: SRC_NAME[s.k].name, href: SRC_NAME[s.k].href }))];
  const mainSources = sources.filter((s) => gradeOf(s.big) !== "참고용");
  const refSources = srcList.filter((s) => gradeOf(s.big) === "참고용");
  const refUses = uses.filter((u) => u.grade === "참고용");
  const totalN = all.n + srcList.reduce((t, s) => t + s.n, 0);

  return (
    <>
      <PageHero title="입찰 적중률" lead="비드매트릭스 예측이 실제 개찰 결과와 얼마나 가까웠는지, 좋은 결과만 고르지 않고 그대로 보여 드립니다." />

      <div className="container-x">
        {/* 1. 결론 */}
        <section className="mt-12 sm:mt-16">
          <div className="card overflow-hidden p-0">
            <div className="grid lg:grid-cols-[1.3fr_1fr]">
              <div className="p-6 sm:p-9">
                <p className="text-sm font-semibold text-ink-500">개찰일 {dot(sc.window.from)} ~ {dot(sc.window.to)} · 나라장터 공고 {num(all.n)}건</p>
                <h2 className="mt-3 text-2xl font-extrabold leading-snug tracking-tight sm:text-[34px] sm:leading-tight">
                  예상 낙찰금액이 실제와<br /><span className="text-mint-600">3% 안</span>으로 맞은 공고
                </h2>
                <p className="mt-5 flex items-baseline gap-2">
                  <span className="text-6xl font-extrabold tabular-nums tracking-tight text-mint-600 sm:text-7xl">{amt}</span>
                  <span className="text-lg font-bold text-ink-500">건 / 100건</span>
                </p>
                <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-ink-600">
                  10억 원 공고라면 실제 낙찰금액과 3천만 원 안쪽으로 예측했다는 뜻입니다. 이미 끝난 공고를 개찰 전에 알 수 있었던 자료만으로 예측해 맞춰 봤습니다.
                </p>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                  <Link href="/premium" className="btn-mint">내 공고 예측해 보기</Link>
                  <a href="#how-to-use" className="btn-ghost">예측 값 활용법 보기</a>
                </div>
              </div>
              <div className="grid content-center gap-3 border-t border-ink-100 bg-paper p-6 sm:p-9 lg:border-l lg:border-t-0">
                {live && (
                  <Stat big={liveAmt} title="개찰 전에 저장해 둔 예측">
                    화면에 보였던 예측 그대로, 개찰 뒤 실제 결과와 맞춰 봤습니다. {num(live.amount.n)}건 중
                  </Stat>
                )}
                {kindTiles.map((t) => (
                  <Stat key={t.label} big={t.big} title={`${t.label} 공고`}>예상 낙찰금액 3% 안</Stat>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 2. 실제 사례 */}
        {examples.length > 0 && (
          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">실제로 이만큼 가까웠습니다</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">가장 최근에 개찰된 공고 예입니다. 잘 맞은 공고만 고른 것이 아닙니다.</p>
            <div className="mt-6 grid gap-4 lg:grid-cols-3">
              {examples.map((e) => <ExampleCard key={e.no} e={e} />)}
            </div>
          </section>
        )}

        {/* 3. 활용법 */}
        <section id="how-to-use" className="mt-16 scroll-mt-24 sm:mt-20">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">예측 값은 이렇게 쓰세요</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">입찰 예측 화면에 나오는 값을 실제로 얼마나 맞혔는지에 따라 세 가지로 나눴습니다.</p>
          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            {(["정밀", "양호", "참고용"] as const).map((g) => {
              const items = uses.filter((u) => u.grade === g);
              if (!items.length) return null;
              const info = GRADE_INFO[g];
              return (
                <article key={g} className={`flex min-w-0 flex-col rounded-3xl border p-5 sm:p-6 ${info.tone}`}>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${info.badge}`}>{g}</span>
                    <h3 className="text-lg font-extrabold tracking-tight">{info.head}</h3>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-ink-500">{info.lead}</p>
                  <ul className="mt-4 space-y-2.5">
                    {items.map((u) => (
                      <li key={u.name} className="rounded-2xl bg-white px-4 py-3 ring-1 ring-ink-100">
                        <p className="font-bold">{u.name}</p>
                        <p className="mt-0.5 text-sm text-ink-500">{u.use}</p>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>

        {/* 4. 출처별 */}
        {mainSources.length > 1 && (
          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">조달 사이트별 적중률</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">예상 금액이 실제와 3% 안으로 맞은 공고 수입니다.</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {mainSources.map((s) => (
                <Link key={s.k} href={s.href} className="card group flex min-w-0 items-center justify-between gap-4 p-5 transition hover:border-ink-300 sm:p-6">
                  <div className="min-w-0">
                    <p className="text-lg font-extrabold">{s.name}</p>
                    <p className="mt-0.5 text-sm text-ink-500">{num(s.n)}건 중 · <span className="font-semibold text-ink-700 group-hover:underline">입찰 예측 해 보기</span></p>
                  </div>
                  <p className="shrink-0 whitespace-nowrap"><span className="text-4xl font-extrabold tabular-nums tracking-tight text-mint-600">{s.big}</span><span className="ml-1 text-sm text-ink-400">/ 100건</span></p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* 5. 다음 행동 */}
        <section className="mt-16 sm:mt-20">
          <div className="rounded-[28px] bg-ink px-6 py-10 text-white sm:px-10 sm:py-12">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">내 공고로 바로 확인해 보세요</h2>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-white/75">관심 있는 공고를 고르면 예상 낙찰금액·낙찰하한율·예상 참가 업체 수를 한 화면에서 볼 수 있습니다.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/premium" className="btn bg-gold text-ink hover:bg-gold-600">나라장터 입찰 예측</Link>
              <Link href="/premium/d2b" className="btn border border-white/30 text-white hover:bg-white/10">국방전자조달</Link>
              <Link href="/premium/apt" className="btn border border-white/30 text-white hover:bg-white/10">공동주택</Link>
              <Link href="/premium/nuri" className="btn border border-white/30 text-white hover:bg-white/10">누리장터</Link>
            </div>
          </div>
        </section>

        {/* 6. 참고용 (숨기지 않고 접어 둔다, 사용자 결정 2026-12-30) */}
        {(refUses.length > 0 || refSources.length > 0) && (
          <details className="group mt-10">
            <summary className="card flex cursor-pointer list-none items-center justify-between gap-3 p-5 text-sm font-semibold text-ink-700 sm:p-6 [&::-webkit-details-marker]:hidden">
              <span>참고용 값의 적중률 보기</span>
              <span className="shrink-0 text-ink-400 group-open:rotate-180">▾</span>
            </summary>
            <ul className="card mt-3 divide-y divide-ink-100 text-sm">
              {refUses.map((u) => (
                <RefRow key={u.name} name={u.name} big={u.big} why={u.name === "참가 예상 기업" ? "처음 들어온 업체가 낙찰받는 일이 많고, 참가 업체 명단은 개찰 뒤에야 공개됩니다." : "예정가격은 개찰 때 추첨으로 정해집니다."} />
              ))}
              {refSources.map((s) => (
                <RefRow key={s.k} name={`${SRC_NAME[s.k].name} 예상 금액`} big={s.big} why={SRC_NAME[s.k].why} />
              ))}
            </ul>
          </details>
        )}

        <p className="mt-8 text-xs leading-relaxed text-ink-400">
          지난 8주 동안 결과가 나온 공고 {num(totalN)}건을 매주 월요일 새로 계산합니다({dot(sc.builtAt.slice(0, 10))} 계산). 자료: 조달청 나라장터{srcList.length ? ", " + srcList.map((s) => SRC_NAME[s.k].name).join(", ") : ""} 공개 자료.
          <br />적중률은 지난 결과이며 앞으로의 낙찰을 보장하지 않습니다. 회사 실적·신용등급처럼 직접 넣는 값이 맞는지는 이 적중률로 확인할 수 없습니다.
        </p>
      </div>
    </>
  );
}

function Stat({ big, title, children }: { big: number; title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-4 rounded-2xl bg-white px-4 py-4 ring-1 ring-ink-100">
      <p className="w-[92px] shrink-0 whitespace-nowrap"><span className="text-4xl font-extrabold tabular-nums tracking-tight text-mint-600">{big}</span><span className="ml-0.5 text-xs font-semibold text-ink-400">/100</span></p>
      <div className="min-w-0">
        <p className="font-bold leading-snug">{title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-ink-500">{children}</p>
      </div>
    </div>
  );
}

function ExampleCard({ e }: { e: Scorecard["examples"][number] }) {
  const d = ((e.predAmount - e.amount) / e.amount) * 100;
  const max = Math.max(e.predAmount, e.amount);
  const near = Math.abs(d) <= 3;
  return (
    <article className="card flex min-w-0 flex-col p-5 sm:p-6">
      <p className="text-xs text-ink-400">{dot(e.date)} 개찰 · {e.kind.split(" ")[0]}</p>
      <p className="mt-1 font-bold leading-snug">{e.title}</p>
      <p className="mt-0.5 text-xs text-ink-400">{e.agency}</p>
      {/* 공고명·기관명 줄 수가 달라도 세 카드의 막대·차이 칸 높이가 같도록 아래에 붙인다 (사용자 요청 2026-12-30) */}
      <div className="mt-auto space-y-3 pt-5">
        <AmountBar label="비드매트릭스 예측" v={e.predAmount} max={max} tone="bg-mint" />
        <AmountBar label="실제 낙찰금액" v={e.amount} max={max} tone="bg-ink" />
      </div>
      <p className={`mt-5 rounded-xl px-3 py-2 text-center text-sm font-bold ${near ? "bg-mint-50 text-mint-700" : "bg-paper text-ink-600"}`}>
        차이 {Math.abs(d) < 0.005 ? "0.00" : Math.abs(d).toFixed(2)}% · {won(Math.abs(e.predAmount - e.amount))}
      </p>
    </article>
  );
}

function AmountBar({ label, v, max, tone }: { label: string; v: number; max: number; tone: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="shrink-0 text-ink-500">{label}</span>
        <b className="min-w-0 text-right tabular-nums">{won(v)}</b>
      </div>
      <span className="relative mt-1.5 block h-2.5 overflow-hidden rounded-full bg-ink-50">
        <span className={`absolute inset-y-0 left-0 rounded-full ${tone}`} style={{ width: `${(v / max) * 100}%` }} />
      </span>
    </div>
  );
}

function RefRow({ name, big, why }: { name: string; big: number; why: string }) {
  return (
    <li className="flex items-start justify-between gap-4 px-5 py-4 sm:px-6">
      <div className="min-w-0">
        <p className="font-bold">{name}</p>
        <p className="mt-0.5 leading-relaxed text-ink-500">{why}</p>
      </div>
      <p className="shrink-0 whitespace-nowrap"><b className="text-xl tabular-nums">{big}</b><span className="ml-0.5 text-xs text-ink-400">/100</span></p>
    </li>
  );
}
