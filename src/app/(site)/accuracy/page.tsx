import type { Metadata } from "next";
import Link from "next/link";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { PageHero } from "@/components/PageHero";
import { won } from "@/lib/format";
import type { ReactNode } from "react";
import { pct, type Scorecard } from "@/lib/scorecard";

export const metadata: Metadata = {
  title: "예측 성적표",
  description: "입찰점수 예측과 예상 낙찰금액을 실제 개찰 결과와 비교한 성적표. 지난 8주 나라장터 낙찰 공고 전체를 개찰 2주 전 자료만으로 다시 예측해 오차와 적중률을 공개합니다.",
};

/** 배포 때 R2에서 받은 public/scorecard.json (scripts/awards/scorecardFile.ts). 없으면 준비 중 안내 */
function load(): Scorecard | undefined {
  const f = join(process.cwd(), "public", "scorecard.json");
  if (!existsSync(f)) return undefined;
  try { return JSON.parse(readFileSync(f, "utf8")) as Scorecard; } catch { return undefined; }
}

const dot = (d: string) => d.replace(/-/g, ".");
const num = (n: number) => n.toLocaleString("ko-KR");
/** 표에 넣을 만큼 공고가 있는 줄 */
const MIN_ROW = 30;

export default function AccuracyPage() {
  const sc = load();
  if (!sc) {
    return (
      <>
        <PageHero title="예측 성적표" lead="입찰점수 예측과 예상 낙찰금액을 실제 개찰 결과와 비교한 결과를 공개합니다." />
        <div className="container-x mt-14"><p className="card p-7 text-ink-500">첫 집계를 준비하고 있습니다. 매주 월요일 아침에 지난 8주 결과로 새로 계산합니다.</p></div>
      </>
    );
  }
  const all = sc.kinds.find((k) => k.key === "전체")!;
  const kinds = sc.kinds.filter((k) => k.key !== "전체" && k.n >= MIN_ROW);
  const small = sc.kinds.filter((k) => k.key !== "전체" && k.n < MIN_ROW);
  const rows = [all, ...kinds];
  const maxWeek = Math.max(1, ...sc.weeks.map((w) => w.n));

  return (
    <>
      <PageHero
        title="예측 성적표"
        lead={<>지난 8주 동안 개찰된 나라장터 공고를 <b className="text-ink">개찰 2주 전까지의 자료만으로</b> 다시 예측하고, 실제 개찰 결과와 비교했습니다. 잘 맞은 공고만 고르지 않고 기간 안 공고 전체를 셉니다.</>}
      >
        <div className="mt-7 flex flex-wrap gap-2 text-sm">
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 font-semibold">개찰일 {dot(sc.window.from)} ~ {dot(sc.window.to)}</span>
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 font-semibold">비교한 공고 {num(all.n)}건</span>
          <span className="rounded-full border border-ink-100 bg-white px-4 py-2 text-ink-500">매주 월요일 새로 계산 · {dot(sc.builtAt.slice(0, 10))} 계산</span>
        </div>
      </PageHero>

      <div className="container-x">
        {/* 한눈에 보기 */}
        <section className="mt-12 grid grid-cols-2 gap-3 sm:mt-16 lg:grid-cols-4">
          <Tile label="예상 낙찰금액 오차" value={`${all.amount.med.toFixed(2)}%`} sub={`가운데 값 · 금액을 비교한 ${num(all.amount.n)}건`} />
          <Tile label="낙찰금액 ±3% 안" value={pct(all.amount.in[1], all.amount.n)} sub={`${num(all.amount.in[1])}건 / ${num(all.amount.n)}건`} />
          <Tile label="낙찰률 1%p 안" value={pct(all.rate.in[1], all.rate.n)} sub={`오차 가운데 값 ${all.rate.med.toFixed(2)}%p · ${num(all.rate.n)}건`} />
          <Tile label="평가 기준표 하한율 일치" value={pct(sc.table.matched, sc.table.compared)} sub={`적격심사 ${num(sc.table.compared)}건`} />
        </section>

        <Section n="01" title="예상 낙찰금액" desc="예상 낙찰금액 = 기초금액 × 예상 예정가격 비율 × 예상 낙찰률. 실제 낙찰금액과 차이를 실제 금액에 대한 비율로 셉니다. 기초금액이 공개되지 않은 공고는 금액 비교에서 빠집니다.">
          <Table head={["구분", "공고", "금액 비교", "오차 가운데 값", "±1% 안", "±3% 안", "±5% 안"]}>
            {rows.map((k) => (
              <tr key={k.key} className={k.key === "전체" ? "bg-paper font-bold" : ""}>
                <Td left>{k.key}</Td><Td>{num(k.n)}</Td><Td>{num(k.amount.n)}</Td><Td>{k.amount.med.toFixed(2)}%</Td>
                <Td>{pct(k.amount.in[0], k.amount.n)}</Td><Td>{pct(k.amount.in[1], k.amount.n)}</Td><Td>{pct(k.amount.in[2], k.amount.n)}</Td>
              </tr>
            ))}
          </Table>
          {small.length > 0 && <p className="mt-3 text-xs text-ink-400">공고가 {MIN_ROW}건보다 적은 구분({small.map((k) => `${k.key} ${k.n}건`).join(", ")})은 따로 싣지 않고 전체에만 넣었습니다.</p>}
          {sc.weeks.length > 0 && (
            <div className="card mt-6 p-5 sm:p-6">
              <p className="font-bold">주별 ±3% 안 비율</p>
              <p className="mt-1 text-xs text-ink-400">막대 길이는 ±3% 안 비율, 옆 숫자는 금액을 비교한 공고 수입니다.</p>
              <ul className="mt-4 space-y-2">
                {sc.weeks.map((w) => (
                  <li key={w.from} className="grid grid-cols-[84px_1fr_auto] items-center gap-3 text-sm">
                    <span className="tabular-nums text-ink-500">{dot(w.from.slice(5))} 주</span>
                    <span className="relative h-5 overflow-hidden rounded-md bg-ink-50">
                      <span className="absolute inset-y-0 left-0 rounded-md bg-mint" style={{ width: `${w.n ? (w.in3 / w.n) * 100 : 0}%`, opacity: 0.35 + 0.65 * (w.n / maxWeek) }} />
                    </span>
                    <span className="w-28 text-right tabular-nums"><b>{pct(w.in3, w.n)}</b> <span className="text-xs text-ink-400">{num(w.n)}건</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>

        <Section n="02" title="낙찰률과 추천 투찰률" desc="낙찰률은 낙찰금액 ÷ 예정가격입니다. 적격심사 공고는 낙찰하한율에 과거 낙찰자가 더 써 낸 폭을 더해 추천 투찰률 범위(낮게~높게)를 냅니다. 그 범위 안에 실제 낙찰률이 들었는지 셉니다.">
          <Table head={["구분", "낙찰률 비교", "오차 가운데 값", "0.5%p 안", "1%p 안", "추천 범위 안 (적격)"]}>
            {rows.map((k) => (
              <tr key={k.key} className={k.key === "전체" ? "bg-paper font-bold" : ""}>
                <Td left>{k.key}</Td><Td>{num(k.rate.n)}</Td><Td>{k.rate.med.toFixed(2)}%p</Td>
                <Td>{pct(k.rate.in[0], k.rate.n)}</Td><Td>{pct(k.rate.in[1], k.rate.n)}</Td>
                <Td>{k.band ? `${pct(k.band.in, k.band.n)} (${num(k.band.n)}건)` : "-"}</Td>
              </tr>
            ))}
          </Table>
        </Section>

        <Section n="03" title="입찰점수 예측의 평가 기준표" desc="업체별 실제 평가점수는 공개되지 않아 점수끼리 직접 비교할 수 없습니다. 대신 점수 계산의 바탕인 평가 기준표가 맞는지 두 가지로 확인합니다.">
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card p-5 sm:p-6">
              <p className="font-bold">기준표로 계산한 낙찰하한율 = 공고 낙찰하한율</p>
              <p className="mt-1 text-sm text-ink-500">하한율은 배점·가격 산식·통과 점수로 정해집니다. 같으면 공고에 맞는 기준표를 골랐다는 뜻입니다.</p>
              <p className="mt-4 text-3xl font-extrabold tabular-nums text-mint-600">{pct(sc.table.matched, sc.table.compared)}</p>
              <p className="text-sm text-ink-400">{num(sc.table.matched)}건 / {num(sc.table.compared)}건</p>
              <ul className="mt-4 divide-y divide-ink-100 border-t border-ink-100 text-sm">
                {sc.table.byKind.map((b) => (
                  <li key={b.kind} className="flex items-center justify-between gap-3 py-2">
                    <span>{b.kind} 기준</span>
                    <span className="tabular-nums"><b>{pct(b.matched, b.compared)}</b> <span className="text-xs text-ink-400">{num(b.matched)} / {num(b.compared)}건</span></span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-ink-400">조달청 기준은 공개 고시로 계산합니다. 행정안전부·기관 자체 기준은 기관마다 세부 값이 달라 공고 하한율로 산식을 맞춰 씁니다(예측 화면에 '추정'으로 표시).</p>
            </div>
            <div className="card p-5 sm:p-6">
              <p className="font-bold">실제 낙찰자 투찰률이 통과 가능 구간 안</p>
              <p className="mt-1 text-sm text-ink-500">가격 외 점수를 만점으로 두고 기준표로 계산한, 통과 점수를 넘길 수 있는 투찰률 구간입니다. 낙찰자는 이 구간 안에 있어야 합니다.</p>
              <p className="mt-4 text-3xl font-extrabold tabular-nums text-mint-600">{pct(sc.table.inside, sc.table.winners)}</p>
              <p className="text-sm text-ink-400">{num(sc.table.inside)}건 / {num(sc.table.winners)}건</p>
              <p className="mt-4 text-xs text-ink-400">구간이 넓어 거의 모든 낙찰자가 들어갑니다. 이 숫자는 가격 산식이 틀리지 않았는지 확인하는 용도이고, 낙찰을 맞힌다는 뜻은 아닙니다.</p>
            </div>
          </div>
        </Section>

        <Section n="04" title="경쟁 예측" desc="예상 참가업체 수 범위(적게~많게) 안에 실제 참가 수가 들었는지, 참가 예상 기업 목록에 실제 낙찰업체가 있었는지 셉니다.">
          <Table head={["구분", "참가 수 비교", "범위 안", "가운데 값 오차", "예상 기업 목록 있음", "낙찰업체 포함"]}>
            {rows.map((k) => (
              <tr key={k.key} className={k.key === "전체" ? "bg-paper font-bold" : ""}>
                <Td left>{k.key}</Td><Td>{num(k.bidders.n)}</Td><Td>{pct(k.bidders.in, k.bidders.n)}</Td><Td>{k.bidders.med.toFixed(0)}%</Td>
                <Td>{num(k.likely.n)}</Td><Td>{pct(k.likely.in, k.likely.n)}</Td>
              </tr>
            ))}
          </Table>
        </Section>

        <Section n="05" title="예정가격과 사정율" desc="예정가격은 복수예비가격 15개 중 4개를 추첨해 정해지므로 미리 정확히 맞힐 수 없습니다. 예측이 이 우연을 얼마나 넘어서는지 그대로 보여 드립니다.">
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="card p-5 sm:p-6">
              <p className="font-bold">예상 예정가격 (기초금액 대비 %)</p>
              <p className="mt-4 text-3xl font-extrabold tabular-nums text-mint-600">{sc.pre.med.toFixed(2)}%p</p>
              <p className="text-sm text-ink-400">오차 가운데 값 · {num(sc.pre.n)}건</p>
              <p className="mt-3 text-sm">0.5%p 안 <b>{pct(sc.pre.in[0], sc.pre.n)}</b> · 1%p 안 <b>{pct(sc.pre.in[1], sc.pre.n)}</b></p>
            </div>
            <div className="card p-5 sm:p-6">
              <p className="font-bold">사정율 '낙찰이 많이 몰린 구간' 적중</p>
              <p className="mt-4 text-3xl font-extrabold tabular-nums text-mint-600">{pct(sc.assess.top1, sc.assess.n)}</p>
              <p className="text-sm text-ink-400">1순위 구간 · {num(sc.assess.n)}건</p>
              <p className="mt-3 text-sm">3개 구간 중 하나 <b>{pct(sc.assess.top3, sc.assess.n)}</b> · 같은 폭 구간을 아무 데나 1개 골랐을 때 <b>{pct(sc.assess.base, sc.assess.n)}</b></p>
              <p className="mt-3 text-xs text-ink-400">1순위 구간 적중이 아무 구간을 고른 것과 큰 차이가 없다면, 사정율 구간은 '맞히는 값'이 아니라 과거 분포를 보는 참고 자료로 쓰셔야 합니다.</p>
            </div>
          </div>
        </Section>

        {sc.examples.length > 0 && (
          <Section n="06" title="공고별 비교 예" desc={`금액을 비교한 공고를 최근 순으로 줄 세워 일정 간격으로 ${sc.examples.length}건 뽑았습니다. 잘 맞은 공고만 고른 것이 아닙니다.`}>
            <Table head={["개찰일", "공고명", "구분", "예상 낙찰금액", "실제 낙찰금액", "차이", "예상 / 실제 낙찰률", "참가 예상 / 실제"]}>
              {sc.examples.map((e) => {
                const d = ((e.predAmount - e.amount) / e.amount) * 100;
                return (
                  <tr key={e.no}>
                    <Td left nowrap>{dot(e.date.slice(5))}</Td>
                    <Td left><span className="line-clamp-2 min-w-[220px] font-semibold">{e.title}</span><span className="block text-xs text-ink-400">{e.agency}</span></Td>
                    <Td nowrap>{e.kind}</Td>
                    <Td nowrap>{won(e.predAmount)}</Td>
                    <Td nowrap>{won(e.amount)}</Td>
                    <Td nowrap><b className={Math.abs(d) <= 3 ? "text-mint-600" : "text-coral"}>{d > 0 ? "+" : ""}{d.toFixed(2)}%</b></Td>
                    <Td nowrap>{e.predRate.toFixed(3)}% / {e.rate.toFixed(3)}%</Td>
                    <Td nowrap>{e.predBidders ? `${e.predBidders[0]}~${e.predBidders[2]}곳` : "-"} / {num(e.bidders)}곳</Td>
                  </tr>
                );
              })}
            </Table>
          </Section>
        )}

        <Section n="07" title="계산 방법과 한계" desc="">
          <ul className="card space-y-3 p-5 text-sm leading-relaxed text-ink-600 sm:p-7">
            <li>대상: 개찰일 {dot(sc.window.from)}~{dot(sc.window.to)}에 최종 낙찰된 나라장터 용역·공사·물품 공고 전체. 1곳 수의계약, 낙찰률이 공개되지 않았거나 비정상인 공고, 계약방법을 알 수 없는 공고만 뺐습니다.</li>
            <li>예측: 사이트의 입찰점수 예측·공고 상세와 같은 계산으로, 개찰일 {sc.cutoffDays}일 전까지 저장된 낙찰 자료만 씁니다. 비슷한 공고 통계도 기간 시작 {sc.cutoffDays}일 전까지의 낙찰로 따로 만들어 실제 결과가 섞이지 않게 했습니다.</li>
            <li>공고 하한율·기초금액·추정가격·참가 지역·업종 제한처럼 공고에 미리 나오는 값은 그대로 씁니다. 예정가격·낙찰자·참가 수는 쓰지 않습니다.</li>
            <li>입찰점수: 업체별 평가점수는 공개되지 않아 기준표 일치와 통과 구간만 확인합니다. 우리 회사 실적·신용등급 같은 업체 입력값이 맞는지는 이 성적표로 확인할 수 없습니다.</li>
            <li>공동주택(K-apt)·누리장터 공고는 아직 이 성적표에 없습니다.</li>
          </ul>
          <p className="mt-6 text-sm text-ink-500">예측 화면: <Link href="/premium" className="font-semibold text-mint-600">나라장터 입찰 예측</Link> · <Link href="/awards" className="font-semibold text-mint-600">최근 낙찰 결과</Link></p>
        </Section>
      </div>
    </>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card min-w-0 p-4 sm:p-5">
      <p className="text-sm text-ink-500">{label}</p>
      <p className="mt-2 text-2xl font-extrabold tabular-nums tracking-tight text-mint-600 sm:text-3xl">{value}</p>
      <p className="mt-1 text-xs text-ink-400">{sub}</p>
    </div>
  );
}

function Section({ n, title, desc, children }: { n: string; title: string; desc: string; children: ReactNode }) {
  return (
    <section className="mt-16 sm:mt-20">
      <p className="text-sm font-bold tabular-nums text-mint-600">{n}</p>
      <h2 className="mt-1 text-2xl font-extrabold tracking-tight">{title}</h2>
      {desc && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-500">{desc}</p>}
      <div className="mt-6">{children}</div>
    </section>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="card overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead><tr className="border-b border-ink-100 text-xs text-ink-400">{head.map((h, i) => <th key={h} className={`whitespace-nowrap px-4 py-3 font-semibold ${i === 0 || (i === 1 && head[1] === "공고명") ? "text-left" : "text-right"}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-ink-100">{children}</tbody>
      </table>
    </div>
  );
}

function Td({ children, left, nowrap }: { children: ReactNode; left?: boolean; nowrap?: boolean }) {
  return <td className={`px-4 py-3 tabular-nums ${left ? "text-left" : "text-right"} ${nowrap ? "whitespace-nowrap" : ""}`}>{children}</td>;
}

