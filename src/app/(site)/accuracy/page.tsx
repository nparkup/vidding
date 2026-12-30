import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { existsSync, readFileSync } from "fs";
import { dirname, join } from "path";
import { PageHero } from "@/components/PageHero";
import { won } from "@/lib/format";
import type { KindRow } from "@/lib/scorecard";
import { loadScorecard, per100 } from "@/lib/scorecardFile";
/** 참가 예상 기업 적중을 따로 세는 '참가 업체가 적은 공고' 기준 (scripts/awards/scorecard.ts FEW_BIDDERS 와 같게) */
const FEW_BIDDERS = 30;
import type { SrcKindRow, SrcScore, SrcScorecard } from "@/lib/srcScorecard";

export const metadata: Metadata = {
  title: "입찰 적중률",
  description: "입찰점수 예측과 예상 낙찰금액이 실제 개찰 결과와 맞은 비율. 지난 8주 나라장터 낙찰 공고 전체를 개찰 2주 전 자료만으로 다시 예측해 얼마나 맞았는지 공개합니다.",
};

/** 배포 때 R2에서 받은 public/scorecard.json. 없으면 준비 중 안내 */
const load = loadScorecard;

/** 빌드가 만든 출처별 성적표 data/src-scorecard.json (scripts/fetch-bids.ts, src/lib/srcScorecard.ts). 없으면 그 구역을 싣지 않는다 */
function loadSrc(): SrcScorecard | undefined {
  const dir = process.env.BIDS_FILE ? dirname(process.env.BIDS_FILE) : join(process.cwd(), "data");
  const f = join(dir, "src-scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as SrcScorecard; } catch { return undefined; }
}

const dot = (d: string) => d.replace(/-/g, ".");
const num = (n: number) => n.toLocaleString("ko-KR");
/** 구분별 줄은 공고가 이만큼 있어야 싣는다 (적으면 숫자가 흔들려서) */
const MIN_ROW = 30;
/** 화면용 짧은 이름 */
const label = (k: string) => k.replace("협상에 의한 계약", "협상");

/**
 * 등급 (사용자 요청 2026-12-30: '덜 맞음' 대신 성격을 알리는 이름). 숫자는 그대로 보여 주고,
 * 50건 미만은 '참고용'으로 두되 카드에 왜 미리 맞히기 어려운지 한 줄을 붙인다.
 */
type Grade = "정밀" | "양호" | "참고용" | "범위 정확";
const gradeOf = (p: number): Grade => (p >= 80 ? "정밀" : p >= 50 ? "양호" : "참고용");
const GRADE_STYLE: Record<Grade, string> = {
  "정밀": "bg-mint-50 text-mint-700 ring-mint-100",
  "양호": "bg-ink-50 text-ink-700 ring-ink-100",
  "참고용": "bg-ink-50 text-ink-500 ring-ink-100",
  "범위 정확": "bg-mint-50 text-mint-700 ring-mint-100",
};
/** '가운데 절반' 범위는 원래 100건 중 50건이 들어와야 맞다. 40~60건이면 범위를 정확히 잡은 것 */
const rangeGrade = (p: number): Grade => (p >= 40 && p <= 60 ? "범위 정확" : p > 60 ? "정밀" : "참고용");

export default function AccuracyPage() {
  const sc = load();
  const src = loadSrc();
  if (!sc) {
    return (
      <>
        <PageHero title="입찰 적중률" lead="입찰점수 예측과 예상 낙찰금액이 실제 개찰 결과와 얼마나 맞았는지 공개합니다." />
        <div className="container-x mt-14"><p className="card p-7 text-ink-500">첫 집계를 준비하고 있습니다. 매주 월요일 아침에 지난 8주 결과로 새로 계산합니다.</p></div>
      </>
    );
  }
  const all = sc.kinds.find((k) => k.key === "전체")!;
  const kinds = sc.kinds.filter((k) => k.key !== "전체" && k.n >= MIN_ROW);
  const rowsOf = (pick: (k: KindRow) => { x: number; n: number } | undefined) =>
    kinds.map((k) => ({ k, v: pick(k) })).filter((r): r is { k: KindRow; v: { x: number; n: number } } => !!r.v && r.v.n >= MIN_ROW)
      .map(({ k, v }) => ({ label: label(k.key), x: v.x, n: v.n }));

  const amt3 = per100(all.amount.in[1], all.amount.n);
  const rate1 = per100(all.rate.in[1], all.rate.n);
  const table = per100(sc.table.matched, sc.table.compared);
  const pps = sc.table.byKind.find((b) => b.kind === "조달청");
  const pre1 = per100(sc.pre.in[1], sc.pre.n);
  const bandN = all.band?.n ?? 0, bandIn = all.band?.in ?? 0;
  const bid = per100(all.bidders.in, all.bidders.n);
  const likely = per100(all.likely.in, all.likely.n);
  const few = all.likely.few && all.likely.few.n >= MIN_ROW ? all.likely.few : undefined;
  const top = all.likely.top && all.likely.top.n >= MIN_ROW ? all.likely.top : undefined;
  const topRows = kinds.filter((k) => k.likely.top && k.likely.top.n >= MIN_ROW).map((k) => ({ label: label(k.key), x: k.likely.top!.in, n: k.likely.top!.n }));
  const fewRows = kinds.filter((k) => k.likely.few && k.likely.few.n >= MIN_ROW).map((k) => ({ label: label(k.key), x: k.likely.few!.in, n: k.likely.few!.n }));
  const top1 = per100(sc.assess.top1, sc.assess.n);
  const rnd = sc.assess.n ? (sc.assess.base / sc.assess.n) * 100 : 0;
  const best = [...rowsOf((k) => ({ x: k.amount.in[1], n: k.amount.n }))].sort((a, b) => b.x / b.n - a.x / a.n);

  // '참고용'(50건 미만) 항목은 맨 아래에 접어 둔다 (사용자 요청 2026-12-30). 숫자는 그대로 공개한다
  const refCount = [gradeOf(amt3), gradeOf(rate1), gradeOf(table), gradeOf(pre1), ...(bandN > 0 ? [rangeGrade(per100(bandIn, bandN))] : []), rangeGrade(bid), gradeOf((top ? per100(top.in, top.n) : few ? per100(few.in, few.n) : likely)), "참고용" as Grade].filter((g) => g === "참고용").length;
  const itemsFor = (pass: Pass) => (
    <>
            <Item pass={pass}
              q="예상 낙찰금액은 얼마나 맞나요?" big={amt3} basis="실제 금액과 3% 안"
              note={<>기초금액이 공개된 {num(all.amount.n)}건 기준. 실제와 차이는 보통 <b>{all.amount.med.toFixed(2)}%</b>입니다. 예상 낙찰금액은 기초금액 × 예상 예정가격 비율 × 예상 낙찰률로 냅니다.</>}
              rows={rowsOf((k) => ({ x: k.amount.in[1], n: k.amount.n }))}
            />
            <Item pass={pass}
              q="낙찰률은 얼마나 맞나요?" big={rate1} basis="실제 낙찰률과 1%p 안"
              note={<>실제와 차이는 보통 <b>{all.rate.med.toFixed(2)}%p</b>입니다. 적격심사는 낙찰이 하한율 근처에 몰려 잘 맞습니다. 최저가·규격가격동시·협상 공고는 하한율 없이 가격으로 겨뤄 낙찰률이 넓게 흩어지므로, 1%p 안 비율은 참고로 보세요.</>}
              rows={rowsOf((k) => ({ x: k.rate.in[1], n: k.rate.n }))}
            />
            <Item pass={pass}
              q="입찰점수 평가 기준표는 맞나요?" big={table} basis="기준표로 계산한 하한율 = 공고 하한율"
              note={<>업체별 실제 평가점수는 공개되지 않아 점수끼리는 비교할 수 없습니다. 그래서 점수 계산의 바탕인 기준표의 낙찰하한율이 공고와 같은지 봅니다. 공고에 하한율이 적혀 있으면 예측은 늘 공고 값을 씁니다. 행정안전부·기관 자체 기준은 배점 구조가 기관마다 달라 예측 화면에 '추정'으로 표시합니다. 실제 낙찰자의 투찰률이 기준표로 계산한 통과 가능 구간 안에 있었던 공고는 100건 중 {per100(sc.table.inside, sc.table.winners)}건입니다.</>}
              rows={sc.table.byKind.filter((b) => b.compared >= MIN_ROW).map((b) => ({ label: `${b.kind} 기준`, x: b.matched, n: b.compared }))}
            />
            <Item pass={pass}
              q="예정가격은 얼마나 맞나요?" big={pre1} basis="기초금액 대비 비율이 1%p 안"
              note={<>예정가격은 복수예비가격 15개 중 4개를 추첨해 정해지므로 미리 정확히 알 수 없습니다. 그래도 실제와 차이는 보통 <b>{sc.pre.med.toFixed(2)}%p</b>이고, 0.5%p 안은 100건 중 {per100(sc.pre.in[0], sc.pre.n)}건입니다.</>}
            />
            {bandN > 0 && (
              <Item pass={pass}
                q="투찰률 '가운데 절반' 범위는 정확한가요?" big={per100(bandIn, bandN)} basis="적격심사, 가운데 절반 범위 안에 실제 낙찰률" fixed={rangeGrade(per100(bandIn, bandN))}
                note={<>적격심사 공고는 낙찰하한율에 과거 낙찰자가 더 써 낸 폭을 더해, 과거 낙찰의 <b>가운데 절반</b>이 들어간 범위를 보여 드립니다. 가운데 절반이므로 범위를 정확히 잡았다면 100건 중 50건 안팎이 들어와야 합니다. 실제 {per100(bandIn, bandN)}건이 들어와 범위가 실제 낙찰 분포와 맞습니다.</>}
                rows={rowsOf((k) => (k.band ? { x: k.band.in, n: k.band.n } : undefined))}
              />
            )}
            <Item pass={pass}
              q="참가 업체 수 범위는 정확한가요?" big={bid} basis="과거 참가 수의 가운데 절반 범위 안" fixed={rangeGrade(bid)}
              note={<>예상 참가 수 범위(적게~많게)는 과거 같은 사업·비슷한 공고 참가 수의 가운데 절반입니다. 범위를 정확히 잡았다면 100건 중 50건 안팎이 들어와야 하고, 실제 {bid}건이 들어왔습니다. 가운데 값과 실제 차이는 보통 {Math.round(all.bidders.med)}%입니다.</>}
              rows={rowsOf((k) => ({ x: k.bidders.in, n: k.bidders.n }))}
            />
            <Item pass={pass}
              q={top ? "참가 예상 기업은 실제로 참가했나요?" : "낙찰 업체를 미리 꼽았나요?"}
              big={top ? per100(top.in, top.n) : few ? per100(few.in, few.n) : likely}
              basis={top ? "실제 개찰 1~5위 업체가 참가 예상 기업에 한 곳 이상" : few ? `참가 ${FEW_BIDDERS}곳 이하 공고, 참가 예상 기업 안에 실제 낙찰 업체` : "참가 예상 기업 안에 실제 낙찰 업체"}
              note={<>참가 예상 기업(최대 8곳)은 과거 같은 사업·비슷한 공고의 낙찰·상위 업체와 등록 업종으로 꼽습니다.{top && <> 개찰 1~5위 자료가 있는 공고 {num(top.n)}건 기준입니다.</>} 그중 낙찰 업체까지 맞힌 공고는 {few ? <>참가 {FEW_BIDDERS}곳 이하 공고에서 100건 중 {per100(few.in, few.n)}건, </> : null}전체로는 100건 중 {likely}건입니다. 처음 들어온 업체가 낙찰받는 일이 많고, 수백 곳이 들어오는 적격심사 공사는 예정가격 추첨으로 낙찰자가 갈려 낙찰 업체 자체는 미리 꼽기 어렵습니다.</>}
              rows={top ? topRows : few ? fewRows : rowsOf((k) => ({ x: k.likely.in, n: k.likely.n }))}
            />
            <Item pass={pass}
              q="사정율 '낙찰이 많이 몰린 구간'은 맞나요?" big={top1} basis="1순위 구간 안에 실제 사정율"
              note={<>같은 폭 구간을 아무 데나 하나 골랐을 때는 100건 중 약 {Math.round(rnd)}건입니다. 3개 구간까지 보면 {per100(sc.assess.top3, sc.assess.n)}건입니다. 사정율은 추첨으로 정해지므로 맞히는 값보다는 과거 분포를 보는 참고 자료로 쓰세요.</>}
              fixed="참고용"
            />
    </>
  );

  return (
    <>
      <PageHero
        title="입찰 적중률"
        lead="입찰 예측이 실제 개찰 결과와 얼마나 맞았는지, 좋은 결과만 고르지 않고 그대로 공개합니다."
      >
        <div className="mt-7 flex flex-wrap gap-2 text-sm">
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 font-semibold">개찰일 {dot(sc.window.from)} ~ {dot(sc.window.to)}</span>
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 font-semibold">나라장터 공고 {num(all.n)}건</span>
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 text-ink-500">매주 월요일 새로 계산</span>
        </div>
      </PageHero>

      <div className="container-x">
        {/* 쉬운 결론 */}
        <section className="mt-12 sm:mt-16">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">한눈에 보는 결과</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">이미 개찰이 끝난 공고를, 개찰 2주 전에 알 수 있었던 자료만으로 다시 예측해 실제 결과와 맞춰 봤습니다.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <Headline big={amt3} grade={gradeOf(amt3)} title="예상 낙찰금액">
              100건 중 <b>{amt3}건</b>이 실제 낙찰금액과 <b>3% 안</b>으로 맞았습니다.{best[0] && <> {best[0].label} 공고는 {per100(best[0].x, best[0].n)}건까지 맞습니다.</>}
            </Headline>
            <Headline big={table} grade={gradeOf(table)} title="입찰점수 평가 기준표">
              적격심사 공고 100건 중 <b>{table}건</b>은 평가 기준표의 낙찰하한율이 공고와 정확히 같았습니다.{pps && <> 조달청 기준 공고는 {per100(pps.matched, pps.compared)}건입니다.</>}
            </Headline>
            <Headline big={pre1} grade={gradeOf(pre1)} title="예상 예정가격">
              100건 중 <b>{pre1}건</b>은 예상 예정가격이 실제와 <b>기초금액의 1%p 안</b>이었습니다. 실제와 차이는 보통 {sc.pre.med.toFixed(2)}%p입니다.
            </Headline>
            <Headline big={rate1} grade={gradeOf(rate1)} title="낙찰률">
              100건 중 <b>{rate1}건</b>은 예상 낙찰률이 실제와 <b>1%p 안</b>이었습니다. 실제와 차이는 보통 {all.rate.med.toFixed(2)}%p입니다.
            </Headline>
          </div>
          <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs text-ink-500">
            <li className="flex items-center gap-1.5"><GradeBadge grade="정밀" /> 100건 중 80건 이상</li>
            <li className="flex items-center gap-1.5"><GradeBadge grade="양호" /> 50~79건</li>
            <li className="flex items-center gap-1.5"><GradeBadge grade="참고용" /> 50건 미만, 추첨·자료 부족 등으로 미리 맞히기 어려운 값</li>
            <li className="flex items-center gap-1.5"><GradeBadge grade="범위 정확" /> 가운데 절반 범위에 40~60건</li>
          </ul>
        </section>

        {/* 항목별 */}
        <section className="mt-16 sm:mt-20">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">항목별 자세히</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-500">막대는 100건 중 맞은 건수입니다. 공고가 {MIN_ROW}건보다 적은 구분은 따로 싣지 않았습니다.</p>
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            {itemsFor("main")}
          </div>
          {refCount > 0 && (
            <details className="group mt-6">
              <summary className="card flex cursor-pointer list-none items-center justify-between gap-3 p-5 text-sm font-semibold text-ink-700 sm:p-6 [&::-webkit-details-marker]:hidden">
                <span>참고용 항목 보기 <span className="font-normal text-ink-400">({refCount}개, 추첨·비공개 자료 등으로 미리 맞히기 어려운 값)</span></span>
                <span className="shrink-0 text-ink-400 group-open:rotate-180">▾</span>
              </summary>
              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {itemsFor("ref")}
              </div>
            </details>
          )}
        </section>

        {/* 국방전자조달·누리장터·공동주택 */}
        {src && (src.d2b || src.nuri || src.apt) && <SrcSection sc={src} />}

        {/* 개찰 전에 남긴 예측 */}
        {sc.live && sc.live.amount.n >= MIN_ROW && (
          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">개찰 전에 남긴 예측과 실제 결과</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">예측 화면에 보였던 값을 개찰 전에 그대로 기록해 두고, 개찰 뒤 실제 결과와 맞춰 본 것입니다. 지난 공고를 다시 계산한 값이 아니라서 화면에서 보신 예측의 적중률 그대로입니다.</p>
            <ul className="card mt-6 space-y-3 p-5 sm:p-6">
              <Bar label="예상 낙찰금액 ±3% 안" x={sc.live.amount.in3} n={sc.live.amount.n} />
              {sc.live.likely.n >= MIN_ROW && <Bar label="참가 예상 기업에 실제 낙찰업체 포함" x={sc.live.likely.in} n={sc.live.likely.n} />}
            </ul>
          </section>
        )}

        {/* 주별 */}
        {sc.weeks.length > 0 && (
          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">주별 예상 낙찰금액 적중</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">그 주에 개찰된 공고 중 실제 낙찰금액과 3% 안으로 맞은 비율입니다.</p>
            <ul className="card mt-6 space-y-3 p-5 sm:p-6">
              {sc.weeks.map((w) => <Bar key={w.from} label={`${dot(w.from.slice(5))} 주`} x={w.in3} n={w.n} />)}
            </ul>
          </section>
        )}

        {/* 예 */}
        {sc.examples.length > 0 && (
          <section className="mt-16 sm:mt-20">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">공고별 비교 예</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-500">금액을 비교한 공고를 최근 순으로 줄 세워 일정 간격으로 {sc.examples.length}건 뽑았습니다. 잘 맞은 공고만 고른 것이 아닙니다.</p>
            <div className="mt-6 grid gap-3 md:grid-cols-2">
              {sc.examples.map((e) => {
                const d = ((e.predAmount - e.amount) / e.amount) * 100;
                const ok = Math.abs(d) <= 3;
                return (
                  <article key={e.no} className="card min-w-0 p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs text-ink-400">{dot(e.date)} 개찰 · {label(e.kind)}</p>
                        <p className="mt-1 font-bold leading-snug">{e.title}</p>
                        <p className="mt-0.5 text-xs text-ink-400">{e.agency}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${ok ? GRADE_STYLE["정밀"] : GRADE_STYLE["참고용"]}`}>{d > 0 ? "+" : ""}{d.toFixed(2)}%</span>
                    </div>
                    <dl className="mt-4 space-y-2 border-t border-ink-100 pt-3 text-sm">
                      <Pair t="예상 낙찰금액" v={<b>{won(e.predAmount)}</b>} />
                      <Pair t="실제 낙찰금액" v={<b>{won(e.amount)}</b>} />
                      <Pair t="낙찰률 예상 / 실제" v={`${e.predRate.toFixed(2)}% / ${e.rate.toFixed(2)}%`} />
                      <Pair t="참가 업체 예상 / 실제" v={`${e.predBidders ? `${e.predBidders[0]}~${e.predBidders[2]}곳` : "-"} / ${num(e.bidders)}곳`} />
                    </dl>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* 용어 */}
        <section className="mt-16 sm:mt-20">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">용어 풀이</h2>
          <dl className="card mt-6 divide-y divide-ink-100 text-sm">
            {[
              ["기초금액", "발주기관이 공고에 미리 알려 주는 기준 금액입니다."],
              ["예정가격", "기초금액 주변의 복수예비가격 15개 중 4개를 추첨해 평균한 금액입니다. 개찰 때 정해집니다."],
              ["낙찰률", "낙찰금액 ÷ 예정가격입니다."],
              ["낙찰하한율", "적격심사에서 이 비율보다 낮게 쓰면 낙찰받을 수 없는 선입니다. 공고에 적혀 있습니다."],
              ["사정율", "예정가격 ÷ 기초금액입니다. 추첨으로 정해져 공고마다 다릅니다."],
              ["평가 기준표", "적격심사·협상 공고에서 항목별 배점과 가격 점수 계산식을 정한 표입니다. 입찰점수 예측은 이 표로 점수를 계산합니다."],
              ["적격심사 · 협상 · 최저가", "낙찰자를 정하는 방식입니다. 적격심사는 점수 통과자 중 낮은 금액, 협상은 기술·가격 점수 합계, 최저가는 가장 낮은 금액으로 정합니다."],
              ["%p (퍼센트포인트)", "비율끼리의 차이입니다. 예상 87.5%, 실제 88.0%면 차이는 0.5%p입니다."],
            ].map(([t, d]) => (
              <div key={t} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[180px_1fr] sm:gap-4 sm:px-6">
                <dt className="font-bold">{t}</dt>
                <dd className="leading-relaxed text-ink-500">{d}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* 방법 */}
        <section className="mt-16 sm:mt-20">
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">이렇게 계산했습니다</h2>
          <ol className="card mt-6 space-y-3 p-5 text-sm leading-relaxed text-ink-500 sm:p-7">
            <li><b className="text-ink">1. 대상</b> 개찰일 {dot(sc.window.from)}~{dot(sc.window.to)}에 낙찰된 나라장터 용역·공사·물품 공고 전체입니다. 1곳 수의계약과 낙찰률이 공개되지 않은 공고만 뺐습니다.</li>
            <li><b className="text-ink">2. 예측</b> 사이트의 입찰점수 예측·공고 상세와 같은 계산을 쓰되, 개찰 {sc.cutoffDays}일 전까지 쌓인 낙찰 자료만 썼습니다. 실제 결과가 예측에 섞이지 않게 했습니다.</li>
            <li><b className="text-ink">3. 비교</b> 공고에 미리 나오는 값(기초금액·하한율·참가 지역·업종 제한)만 쓰고, 예정가격·낙찰자·참가 수는 예측이 끝난 뒤 맞춰 봤습니다.</li>
            <li><b className="text-ink">4. 다른 출처</b> 국방전자조달·누리장터·공동주택은 아래 출처별 적중률에 따로 실었습니다. 그 주 월요일보다 {src?.cutoffDays ?? 14}일 앞선 자료만 써서 같은 방식으로 맞춰 봤습니다. 회사 실적·신용등급처럼 이용자가 넣는 값이 맞는지는 이 적중률로 확인할 수 없습니다.</li>
          </ol>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/premium" className="btn-mint">나라장터 입찰 예측 해 보기</Link>
            <Link href="/awards" className="btn-ghost">최근 낙찰 결과 보기</Link>
          </div>
          <p className="mt-6 text-xs text-ink-400">{dot(sc.builtAt.slice(0, 10))} 계산</p>
        </section>
      </div>
    </>
  );
}

function GradeBadge({ grade }: { grade: Grade }) {
  const cls = GRADE_STYLE[grade];
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${cls}`}>{grade}</span>;
}

function Headline({ big, grade, title, children }: { big: number; grade: Grade; title: string; children: ReactNode }) {
  return (
    <div className="card flex min-w-0 gap-4 p-5 sm:p-6">
      <div className="w-[72px] shrink-0 sm:w-[88px]">
        <p className="text-4xl font-extrabold tabular-nums tracking-tight text-mint-600 sm:text-5xl">{big}</p>
        <p className="mt-1 whitespace-nowrap text-xs text-ink-400">건 / 100건</p>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-bold">{title}</p>
          <GradeBadge grade={grade} />
        </div>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-500">{children}</p>
      </div>
    </div>
  );
}

type Pass = "main" | "ref";
function Item({ q, big, basis, note, rows, fixed, pass }: { q: string; big: number; basis: string; note: ReactNode; rows?: { label: string; x: number; n: number }[]; fixed?: Grade; pass: Pass }) {
  const grade = fixed ?? gradeOf(big);
  if ((grade === "참고용") !== (pass === "ref")) return null;
  return (
    <article className="card flex min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-lg font-bold leading-snug">{q}</h3>
        <GradeBadge grade={grade} />
      </div>
      <p className="mt-3"><span className="text-4xl font-extrabold tabular-nums tracking-tight text-mint-600">{big}</span><span className="ml-1 text-sm text-ink-400">건 / 100건</span></p>
      <p className="text-sm font-semibold text-ink-700">{basis}</p>
      <p className="mt-3 text-sm leading-relaxed text-ink-500">{note}</p>
      {rows && rows.length > 0 && (
        <ul className="mt-5 space-y-3 border-t border-ink-100 pt-4">
          {rows.map((r) => <Bar key={r.label} label={r.label} x={r.x} n={r.n} />)}
        </ul>
      )}
    </article>
  );
}

function Pair({ t, v }: { t: string; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-ink-500">{t}</dt>
      <dd className="min-w-0 text-right tabular-nums">{v}</dd>
    </div>
  );
}

function Bar({ label, x, n }: { label: string; x: number; n: number }) {
  const p = per100(x, n);
  return (
    <li className="text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-ink-700">{label}</span>
        <span className="shrink-0 whitespace-nowrap tabular-nums"><b>{p}건</b> <span className="text-xs text-ink-400">/ 100 · {num(n)}건 중</span></span>
      </div>
      <span className="relative mt-1.5 block h-2 overflow-hidden rounded-full bg-ink-50">
        <span className={`absolute inset-y-0 left-0 rounded-full ${p >= 80 ? "bg-mint" : p >= 50 ? "bg-mint-400" : "bg-ink-300"}`} style={{ width: `${p}%` }} />
      </span>
    </li>
  );
}

const SRC_INFO: Record<"d2b" | "nuri" | "apt", { name: string; what: string; how: string; weak: string; href: string }> = {
  d2b: {
    name: "국방전자조달", what: "개찰",
    how: "1순위 투찰률을 공고명·금액·기관이 가까운 지난 개찰 20건(최근일수록 무겁게)의 가운데 값으로 예측하고, 예상 1순위 금액은 그 투찰률로 냅니다.",
    weak: "공고에 기초금액·예정가격이 없는 경우가 많아 나라장터처럼 사정율과 낙찰하한율로 나눠 계산하지 못합니다.",
    href: "/premium/d2b",
  },
  nuri: {
    name: "누리장터", what: "개찰",
    how: "1순위 투찰률을 같은 업무·낙찰방법 지난 개찰의 가운데 값으로 예측합니다. 투찰률은 1순위 금액 ÷ 공고 기준금액(없으면 배정예산)입니다.",
    weak: "개찰 결과가 쌓인 기간이 짧고, 같은 기관·같은 사업을 잇는 기준이 아직 없어 공고별 차이를 덜 반영합니다.",
    href: "/premium/nuri",
  },
  apt: {
    name: "공동주택", what: "낙찰",
    how: "같은 단지·같은 분야의 직전 계약금액에 계약기간 차이와 분야별 기준 비율을 곱해 예상 낙찰금액을 냅니다. 직전 금액을 그대로 쓴 경우와 함께 비교합니다.",
    weak: "떨어진 업체의 입찰금액이 공개되지 않아 투찰률·경쟁 업체 금액은 맞춰 볼 수 없습니다. 같은 단지 직전 계약이 없는 공고는 비슷한 단지 금액으로 예측하는데, 이 경우는 아직 적중률에 넣지 않았습니다. 일의 범위(단지 수·계약기간)가 직전과 달라진 공고에서 크게 빗나갑니다.",
    href: "/premium/apt",
  },
};

function SrcSection({ sc }: { sc: SrcScorecard }) {
  const list = (["d2b", "nuri", "apt"] as const).map((k) => [k, sc[k]] as const).filter((x): x is readonly ["d2b" | "nuri" | "apt", SrcScore] => !!x[1]?.kinds.find((r) => r.key === "전체")?.amount.n);
  if (!list.length) return null;
  const amt3Of = (s: SrcScore) => { const a = s.kinds.find((r) => r.key === "전체")!; return per100(a.amount.in[1], a.amount.n); };
  const main = list.filter(([, s]) => gradeOf(amt3Of(s)) !== "참고용");
  const ref = list.filter(([, s]) => gradeOf(amt3Of(s)) === "참고용");
  return (
    <section className="mt-16 sm:mt-20">
      <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">출처별 적중률</h2>
      <p className="mt-2 text-sm leading-relaxed text-ink-500">
        국방전자조달·누리장터·공동주택도 {dot(sc.window.from)}~{dot(sc.window.to)}에 결과가 나온 공고 전체를, 그 주 월요일보다 {sc.cutoffDays}일 앞선 자료만으로 다시 예측해 맞춰 봤습니다. 출처마다 공개되는 값이 달라 비교하는 항목이 다릅니다.
      </p>
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        {main.map(([k, s]) => <SrcCard key={k} k={k} s={s} />)}
      </div>
      {ref.length > 0 && (
        <details className="group mt-6">
          <summary className="card flex cursor-pointer list-none items-center justify-between gap-3 p-5 text-sm font-semibold text-ink-700 sm:p-6 [&::-webkit-details-marker]:hidden">
            <span>참고용 출처 보기 <span className="font-normal text-ink-400">({ref.map(([k]) => SRC_INFO[k].name).join("·")}, 결과 자료가 적거나 공개 값이 부족한 출처)</span></span>
            <span className="shrink-0 text-ink-400 group-open:rotate-180">▾</span>
          </summary>
          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {ref.map(([k, s]) => <SrcCard key={k} k={k} s={s} />)}
          </div>
        </details>
      )}
    </section>
  );
}

function SrcCard({ k, s }: { k: "d2b" | "nuri" | "apt"; s: SrcScore }) {
  const info = SRC_INFO[k];
  const all = s.kinds.find((r) => r.key === "전체")!;
  const amt3 = per100(all.amount.in[1], all.amount.n);
  const kinds = s.kinds.filter((r: SrcKindRow) => r.key !== "전체" && r.amount.n >= MIN_ROW);
  const what = k === "apt" ? "낙찰금액" : "1순위 금액";
  return (
    <article className="card flex min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 text-lg font-bold leading-snug">{info.name}</h3>
        <GradeBadge grade={gradeOf(amt3)} />
      </div>
      <p className="mt-1 text-xs text-ink-400">{info.what} {num(all.n)}건 중 예측을 낸 {num(all.pred)}건{all.pred < all.n && (k === "apt" ? " (나머지는 같은 단지 직전 계약이 없음)" : " (나머지는 비슷한 지난 개찰이 모자람)")}</p>
      <p className="mt-3"><span className="text-4xl font-extrabold tabular-nums tracking-tight text-mint-600">{amt3}</span><span className="ml-1 text-sm text-ink-400">건 / 100건</span></p>
      <p className="text-sm font-semibold text-ink-700">예상 {what}이 실제와 3% 안</p>
      <p className="mt-3 text-sm leading-relaxed text-ink-500">실제와 차이는 보통 <b>{all.amount.med.toFixed(2)}%</b>입니다. {info.how}</p>
      <ul className="mt-5 space-y-3 border-t border-ink-100 pt-4">
        <Bar label={`예상 ${what} 10% 안`} x={all.amount.in[3]} n={all.amount.n} />
        {all.naive && all.naive.n > 0 && <Bar label="비교: 직전 금액 그대로 3% 안" x={all.naive.in3} n={all.naive.n} />}
        {all.naive && all.naive.n > 0 && <Bar label="비교: 직전 금액 그대로 10% 안" x={all.naive.in10} n={all.naive.n} />}
        {all.same && all.same.n >= MIN_ROW && <Bar label="일의 범위가 직전과 비슷했던 공고만 3% 안" x={all.same.in3} n={all.same.n} />}
        {all.rate && all.rate.n > 0 && <Bar label="1순위 투찰률 1%p 안" x={all.rate.in[1]} n={all.rate.n} />}
        {all.band && all.band.n > 0 && <Bar label={k === "apt" ? "예상 구간 안에 실제 낙찰금액" : "예상 범위(가운데 절반) 안에 실제 투찰률"} x={all.band.in} n={all.band.n} />}
        {all.bidders && all.bidders.n > 0 && <Bar label="참가 업체 수 30% 안" x={all.bidders.in} n={all.bidders.n} />}
        {all.likely && all.likely.n > 0 && <Bar label="1순위 업체가 참가 예상 기업 안에" x={all.likely.in} n={all.likely.n} />}
      </ul>
      {kinds.length > 0 && (
        <>
          <p className="mt-5 border-t border-ink-100 pt-4 text-xs font-semibold text-ink-500">구분별 예상 {what} 3% 안</p>
          <ul className="mt-3 space-y-3">
            {kinds.map((r) => <Bar key={r.key} label={label(r.key)} x={r.amount.in[1]} n={r.amount.n} />)}
          </ul>
        </>
      )}
      <p className="mt-5 text-xs leading-relaxed text-ink-400">{info.weak}</p>
      <Link href={info.href} className="mt-4 text-sm font-semibold text-mint-700 hover:underline">{info.name} 입찰 예측 해 보기</Link>
    </article>
  );
}
