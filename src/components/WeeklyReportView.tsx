import Link from "next/link";
import { Brand } from "@/components/BrandText";
import { EngineName } from "@/components/EngineName";
import type { EngineId } from "@/lib/engines";
import type { Bid, ClientProfile } from "@/lib/types";
import { keyPoints, rank, type MatchResult } from "@/lib/analysis";
import { date, dateTime, dday, rateText, shortDate, won } from "@/lib/format";
import { bidHref } from "@/lib/links";
import { TOP_N, kstDay, type LeadDeep, type WeeklyExtras } from "@/lib/weeklyReport";
import { CloseDdayBadge, GradeBadge, ScoreMeter } from "./Badges";

/** 입찰 가능성 점수 구성 (src/lib/analysis.ts evaluate 와 같은 배점) */
const WEIGHTS: [string, number, string][] = [
  ["면허 요건", 30, "투찰가능업종과 보유 면허 일치 여부 (업종 제한 없는 공고는 22점)"],
  ["참가 지역", 20, "참가가능지역에 소재지 포함 여부"],
  ["사업 규모", 15, "수행 가능 금액 범위 안인지 (넘으면 공동도급 허용 시 8점)"],
  ["경쟁 강도", 15, "비슷한 공고 평균 참가업체 수 (통계가 없는 공고는 25개사 기준)"],
  ["실적·신용", 10, "직전 3년 비슷한 실적의 공고 금액 대비 비율, 신용등급"],
  ["준비 기간", 10, "입찰 마감까지 남은 일수"],
];

const GRADE_RULE = "S 85점 이상 · A 72점 이상 · B 58점 이상 · C 58점 미만";

/** ISO 주차 (보고서 번호용) */
function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { year: t.getUTCFullYear(), week: Math.ceil(((t.getTime() - start.getTime()) / 86400000 + 1) / 7) };
}

/** 한국 날짜 기준 이번 주 월요일~일요일 "2026.12.07(월) ~ 12.13(일)" */
function weekRange(now: Date): string {
  const today = new Date(`${kstDay(now.toISOString())}T00:00:00Z`);
  const dow = today.getUTCDay() || 7;
  const mon = new Date(today.getTime() - (dow - 1) * 86400e3);
  const sun = new Date(mon.getTime() + 6 * 86400e3);
  const f = (d: Date, y: boolean) => `${y ? `${d.getUTCFullYear()}.` : ""}${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")}`;
  return `${f(mon, true)}(월) ~ ${f(sun, false)}(일)`;
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
const pctText = (n: number, d: number) => pct(n, d).toFixed(1);
const num = (n: number) => n.toLocaleString("ko-KR");
const dot = (d: string) => d.replace(/-/g, ".");
/** 금액 옆 보조 비율 */
const Rate = ({ label, value }: { label: string; value: number }) => <span className="ml-1 text-xs font-normal text-ink-400">({label} {rateText(value)})</span>;

/** 1차 선별 단계별 통과 건수 */
function funnel(ranked: MatchResult[]) {
  const pass = (r: MatchResult, label: string) => r.factors.find((f) => f.label === label)?.ok ?? false;
  const open = ranked.filter((r) => r.daysLeft > 0);
  const lic = open.filter((r) => pass(r, "면허 요건"));
  const reg = lic.filter((r) => pass(r, "참가 지역"));
  const amt = reg.filter((r) => pass(r, "사업 규모"));
  return [
    { label: "수집 공고", note: "나라장터 전 업종, 최근 수집분", n: ranked.length },
    { label: "마감 전", note: "입찰 마감이 지나지 않은 공고", n: open.length },
    { label: "면허 충족", note: "투찰가능업종과 보유 면허 일치", n: lic.length },
    { label: "지역 충족", note: "참가가능지역에 소재지 포함", n: reg.length },
    { label: "규모 충족", note: "수행 가능 금액 범위 (공동도급 포함)", n: amt.length },
  ];
}

function Section({ no, title, engine, desc, children }: { no: string; title: string; engine?: EngineId; desc?: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-ink-100 pb-2">
        <span className="text-xs font-bold tabular-nums text-mint-600">{no}</span>
        <h3 className="font-bold">{title}</h3>
        {engine && <span className="ml-auto text-xs font-bold"><EngineName id={engine} /></span>}
      </div>
      {desc && <p className="mt-2 text-xs leading-relaxed text-ink-400">{desc}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

const Bullet = ({ children }: { children: React.ReactNode }) => (
  <li className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" /><span className="min-w-0">{children}</span></li>
);

const MoreLink = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <p className="mt-3 text-right text-sm"><Link href={href} className="font-semibold text-mint-700 hover:underline">{children}</Link></p>
);

/** 주 1회 주요 공고 분석보고서 */
export function WeeklyReportView({ client, bids, weekLabel, note, now = new Date(), extras }: { client: ClientProfile; bids: Bid[]; weekLabel: string; note?: string; now?: Date; extras?: WeeklyExtras }) {
  const ranked = rank(bids, client, now);
  const ok = ranked.filter((r) => r.eligible);
  const top = ok.slice(0, TOP_N);
  const deep = extras?.deep;
  const lead = (deep && top.find((r) => r.bid.id === deep.bidId)) ?? top[0];

  const byCat = new Map<string, number>();
  const byMethod = new Map<string, number>();
  const agencies = new Map<string, { amount: number; n: number }>();
  for (const r of ok) {
    byCat.set(r.bid.category, (byCat.get(r.bid.category) ?? 0) + 1);
    byMethod.set(r.bid.contractMethod, (byMethod.get(r.bid.contractMethod) ?? 0) + 1);
    const a = agencies.get(r.bid.demandAgency) ?? { amount: 0, n: 0 };
    agencies.set(r.bid.demandAgency, { amount: a.amount + r.bid.baseAmount, n: a.n + 1 });
  }
  const cats = [...byCat.entries()].sort((a, b) => b[1] - a[1]);
  const methods = [...byMethod.entries()].sort((a, b) => b[1] - a[1]);
  const topAgencies = [...agencies.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 5);
  const maxCat = Math.max(1, ...byCat.values());
  const totalAmount = ok.reduce((s, r) => s + r.bid.baseAmount, 0);
  const closingSoon = ok.filter((r) => r.daysLeft <= 7);
  const steps = funnel(ranked);
  const changes = extras?.changes;
  const sources = extras?.sources ?? [];
  const sourceOpen = sources.reduce((s, x) => s + x.open, 0);

  const { year, week } = isoWeek(now);
  const reportNo = `WR-${year}-W${String(week).padStart(2, "0")}-${client.id.replace(/\D/g, "").padStart(3, "0")}`;

  // 핵심 요약: 이번 주 자료에서 계산한 문장만 쓴다
  const summary: string[] = [];
  if (sources.length) summary.push(`나라장터·공동주택·누리장터·국방전자조달 네 곳에서 마감 전 공고 ${num(sourceOpen)}건을 확인했고, 지난 7일 새로 올라온 공고는 ${num(sources.reduce((s, x) => s + x.fresh, 0))}건입니다.`);
  summary.push(`나라장터 수집 공고 ${num(ranked.length)}건 중 면허·지역·규모 1차 선별을 통과한 공고는 ${num(ok.length)}건(${pctText(ok.length, ranked.length)}%), 공고 금액 합계 ${won(totalAmount)}입니다.`);
  if (cats[0]) summary.push(`참가 가능 공고는 ${cats[0][0]} ${num(cats[0][1])}건${cats[1] ? `, ${cats[1][0]} ${num(cats[1][1])}건` : ""} 순으로 많고, 금액 기준 최대 발주기관은 ${topAgencies[0][0]}입니다.`);
  if (lead && deep?.pre) summary.push(`「${lead.bid.title}」의 예상 예정가격은 ${won(deep.pre.amount)}(공고 금액의 ${rateText(deep.pre.ratio)})입니다.`);
  if (lead && deep?.prior) summary.push(`이 공고의 직전 낙찰은 ${dot(deep.prior.date)} ${deep.prior.winner || "낙찰업체 미공개"}, ${won(deep.prior.amount)}${deep.prior.rate ? `(낙찰률 ${rateText(deep.prior.rate)})` : ""}입니다.`);
  if (closingSoon.length) summary.push(`7일 안에 마감되는 참가 가능 공고가 ${num(closingSoon.length)}건이므로 서류 준비 순서를 마감일 기준으로 잡아야 합니다.`);
  if (changes?.mine.length) summary.push(`지난 7일 관심 업종 공고에 정정·취소가 ${changes.mine.length}건 있었습니다. 바뀐 금액·마감일을 확인하세요.`);

  let n = 0;
  const no = () => String(++n).padStart(2, "0");

  return (
    <article className="overflow-hidden rounded-3xl border border-ink-100 bg-white shadow-card">
      <header className="bg-ink p-6 text-white sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-300">
          <p className="font-semibold text-gold">비드매트릭스 주간 분석보고서 · {weekLabel} {weekRange(now)}</p>
          <p className="tabular-nums">보고서 번호 {reportNo}</p>
        </div>
        <h2 className="mt-3 text-2xl font-extrabold sm:text-3xl">{client.company}</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm text-ink-300 sm:grid-cols-2">
          <div className="flex gap-2"><dt className="shrink-0 text-ink-400">보유 면허</dt><dd className="text-ink-100">{client.licenses.join(", ")}</dd></div>
          <div className="flex gap-2"><dt className="shrink-0 text-ink-400">영업 지역</dt><dd className="text-ink-100">{client.regions.join(", ")}</dd></div>
          <div className="flex gap-2"><dt className="shrink-0 text-ink-400">수행 규모</dt><dd className="min-w-0 text-ink-100 [overflow-wrap:anywhere]">{won(client.minAmount)} ~ {won(client.maxAmount)}</dd></div>
          <div className="flex gap-2"><dt className="shrink-0 text-ink-400">실적·신용</dt><dd className="min-w-0 text-ink-100 [overflow-wrap:anywhere]">직전 3년 {won(client.pastPerformance)} · 신용 {client.creditGrade}</dd></div>
        </dl>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["참가 가능 공고", `${num(ok.length)}건`],
            ["공고 금액 합계", won(totalAmount)],
            ["7일 안 마감", `${num(closingSoon.length)}건`],
            ["관심 공고 정정·취소", changes ? `${changes.mine.length}건` : "-"],
          ].map(([k, v]) => (
            <div key={k} className={`min-w-0 rounded-xl bg-white/5 p-3${k === "공고 금액 합계" ? " max-sm:col-span-2 max-sm:order-last" : k === "관심 공고 정정·취소" ? " max-sm:col-span-2" : ""}`}>
              <p className="text-xs text-ink-300">{k}</p>
              <p className={`mt-1 font-bold tabular-nums [overflow-wrap:anywhere] ${k === "공고 금액 합계" ? "text-base sm:text-lg" : "text-lg sm:text-xl"}`}>{v}</p>
            </div>
          ))}
        </div>
      </header>

      <div className="space-y-10 p-6 sm:p-8">
        <section className="border-l-4 border-mint bg-mint-50 p-4">
          <p className="text-xs font-bold text-mint-600">핵심 요약</p>
          <ol className="mt-2 space-y-1.5 text-sm leading-relaxed">
            {summary.map((s, i) => (
              <li key={i} className="flex gap-2"><span className="w-4 shrink-0 font-bold tabular-nums text-mint-700">{i + 1}.</span><span className="min-w-0 [overflow-wrap:anywhere]">{s}</span></li>
            ))}
          </ol>
          {note && (
            <div className="mt-3 border-t border-mint-100 pt-3">
              <p className="text-xs font-bold text-mint-600">분석 코멘트</p>
              <p className="mt-1 text-sm leading-relaxed">{note}</p>
            </div>
          )}
        </section>

        {sources.length > 0 && (
          <Section no={no()} title="이번 주 공고 현황" engine="finder" desc="영업일 하루 세 번 네 곳의 공고를 받아 같은 업종 기준으로 정리합니다.">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {sources.map((s) => (
                <Link key={s.key} href={s.href} className="min-w-0 rounded-xl border border-ink-100 p-3 transition hover:border-mint">
                  <p className="text-xs font-semibold text-ink-500">{s.label}</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums">{num(s.open)}<span className="ml-0.5 text-xs font-semibold text-ink-400">건</span></p>
                  <p className="mt-0.5 text-xs tabular-nums text-ink-400">마감 전 · 지난 7일 새 공고 {num(s.fresh)}건</p>
                </Link>
              ))}
            </div>
          </Section>
        )}

        <Section no={no()} title="1차 선별 결과" engine="finder" desc="나라장터 공고를 보유 면허·영업 지역·수행 규모로 차례로 거릅니다. 단계마다 앞 단계를 통과한 공고만 판정합니다.">
          <ul className="space-y-2">
            {[...steps, { label: "참가 가능", note: "모든 조건 충족, 점수 산정 대상", n: ok.length }].map((s, i, all) => (
              <li key={s.label} className="grid grid-cols-[72px_1fr_88px] items-center gap-3 text-sm sm:grid-cols-[96px_1fr_220px_110px]">
                <span className={i === all.length - 1 ? "font-bold text-mint-700" : "font-semibold"}>{s.label}</span>
                <span className="h-3 overflow-hidden bg-ink-50">
                  <span className={`block h-full ${i === all.length - 1 ? "bg-mint" : "bg-ink-200"}`} style={{ width: `${Math.max(0.6, pct(s.n, steps[0].n))}%` }} />
                </span>
                <span className="hidden text-xs text-ink-400 sm:block">{s.note}</span>
                <span className="text-right tabular-nums"><b>{num(s.n)}</b><span className="ml-1 text-xs text-ink-300">{pctText(s.n, steps[0].n)}%</span></span>
              </li>
            ))}
          </ul>
        </Section>

        <Section no={no()} title={`이번 주 꼭 볼 공고 ${top.length}건`} engine="atlas" desc="참가 가능 공고를 입찰 가능성 점수 순으로 골랐습니다. 공고명을 누르면 공고 상세로 갑니다.">
          <ol className="divide-y divide-ink-100 border-y border-ink-100">
            {top.map((r, i) => (
              <li key={r.bid.id} className="grid grid-cols-[20px_1fr] gap-x-3 py-3 sm:grid-cols-[24px_1fr_auto] sm:items-center">
                <span className="font-bold tabular-nums">{i + 1}</span>
                <div className="min-w-0">
                  <Link href={bidHref(r.bid.id)} className="font-semibold leading-snug hover:text-mint-700 hover:underline">{r.bid.title}</Link>
                  <p className="mt-0.5 text-xs text-ink-500">{r.bid.demandAgency} · {r.bid.bizType ?? "용역"} · {r.bid.category} · {r.bid.contractMethod}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm tabular-nums">
                    <b className="[overflow-wrap:anywhere]">{won(r.bid.baseAmount)}</b>
                    <span className="text-xs text-ink-500">마감 {shortDate(r.bid.closeAt)}</span>
                    <CloseDdayBadge iso={r.bid.closeAt} />
                    {r.bid.amend && <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-bold text-[#9A6412]">정정</span>}
                    <span className="sm:hidden"><GradeBadge grade={r.grade} score={r.score} /></span>
                  </p>
                </div>
                <div className="hidden sm:block"><ScoreMeter grade={r.grade} score={r.score} /></div>
              </li>
            ))}
          </ol>
        </Section>

        {(extras?.others.length ?? 0) > 0 && (
          <Section no={no()} title="다른 출처의 같은 업종 공고" engine="finder" desc="누리장터·국방전자조달·공동주택에서 관심 업종이 같은 마감 전 공고입니다. 참가 자격은 공고문에서 확인하세요.">
            <ul className="divide-y divide-ink-100 border-y border-ink-100">
              {extras!.others.map((o) => (
                <li key={o.href} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p><span className="mr-2 rounded-md bg-ink-50 px-1.5 py-0.5 text-xs font-semibold text-ink-500">{o.src}</span><Link href={o.href} className="font-semibold hover:text-mint-700 hover:underline">{o.title}</Link></p>
                    <p className="mt-0.5 text-xs text-ink-500">{o.agency}</p>
                  </div>
                  <p className="flex shrink-0 items-center gap-2 tabular-nums">
                    {o.amount ? <b>{won(o.amount)}</b> : <span className="text-xs text-ink-400">금액 미공개</span>}
                    <span className="text-xs text-ink-500">마감 {shortDate(o.closeAt)}</span>
                    <CloseDdayBadge iso={o.closeAt} />
                  </p>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {lead && <LeadAnalysis no={no()} r={lead} deep={deep && deep.bidId === lead.bid.id ? deep : undefined} />}

        <Section no={no()} title="참가 가능 공고 분포" engine="atlas">
          <div className="grid gap-8 md:grid-cols-3">
            <div>
              <h4 className="text-sm font-semibold text-ink-500">업종별</h4>
              <ul className="mt-3 space-y-2.5">
                {cats.slice(0, 8).map(([c, cnt]) => (
                  <li key={c} className="grid grid-cols-[96px_minmax(0,1fr)_auto] items-center gap-3 text-sm">
                    <span className="min-w-0">{c}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-ink-100"><span className="block h-full rounded-full bg-mint" style={{ width: `${(cnt / maxCat) * 100}%` }} /></span>
                    <span className="text-right font-semibold tabular-nums">{num(cnt)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-sm font-semibold text-ink-500">계약방법별</h4>
              <ul className="mt-3 divide-y divide-ink-100 text-sm">
                {methods.map(([m, cnt]) => (
                  <li key={m} className="flex justify-between py-2"><span>{m}</span><span className="tabular-nums"><b>{num(cnt)}</b><span className="ml-1 text-xs text-ink-300">{pctText(cnt, ok.length)}%</span></span></li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-sm font-semibold text-ink-500">주요 발주기관 (금액순)</h4>
              <ul className="mt-3 divide-y divide-ink-100 text-sm">
                {topAgencies.map(([a, v]) => (
                  <li key={a} className="py-2"><p className="min-w-0">{a}</p><p className="text-right tabular-nums"><b>{won(v.amount)}</b><span className="ml-1 text-xs text-ink-300">{v.n}건</span></p></li>
                ))}
              </ul>
            </div>
          </div>
        </Section>

        {(extras?.calendar.length ?? 0) > 0 && (
          <Section no={no()} title="2주 입찰 달력" engine="finder" desc="점수가 높은 참가 가능 공고 15건과 다른 출처 같은 업종 공고의 오늘부터 14일 안 현장설명·입찰 마감·개찰 일정입니다.">
            <ol className="space-y-4">
              {groupByDay(extras!.calendar).map(([day, rows]) => (
                <li key={day} className="grid gap-2 sm:grid-cols-[120px_1fr]">
                  <p className="text-sm font-bold tabular-nums">{date(`${day}T12:00:00+09:00`)}</p>
                  <ul className="divide-y divide-ink-100 rounded-xl border border-ink-100">
                    {rows.map((c, i) => (
                      <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                        <span className={`w-16 shrink-0 text-xs font-bold ${c.kind === "입찰 마감" ? "text-coral" : c.kind === "개찰" ? "text-mint-700" : "text-ink-500"}`}>{c.kind}</span>
                        <span className="w-12 shrink-0 text-xs tabular-nums text-ink-400">{new Date(c.at).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false })}</span>
                        <Link href={c.href} className="min-w-0 flex-1 hover:text-mint-700 hover:underline">{c.title}</Link>
                        <span className="shrink-0 text-xs text-ink-400">{c.src}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
            <MoreLink href="/calendar">입찰 달력에서 전체 일정 보기</MoreLink>
          </Section>
        )}

        {changes && (
          <Section no={no()} title="정정·취소 공고" engine="finder" desc={`지난 7일 네 곳에서 정정·취소 공고 ${num(changes.total)}건을 찾았습니다${changes.bySource.length ? ` (${changes.bySource.map(([s, c]) => `${s} ${num(c)}건`).join(", ")})` : ""}. 아래는 참가 가능 공고와 관심 업종 공고입니다.`}>
            {changes.mine.length ? (
              <ul className="divide-y divide-ink-100 border-y border-ink-100">
                {changes.mine.map((c, i) => (
                  <li key={i} className="py-3 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${c.label === "취소" ? "bg-coral-100 text-coral" : "bg-amber-100 text-[#9A6412]"}`}>{c.label}</span>
                      {c.href ? <Link href={c.href} className="min-w-0 font-semibold hover:text-mint-700 hover:underline">{c.title}</Link> : <span className="min-w-0 font-semibold">{c.title}</span>}
                    </p>
                    <p className="mt-1 text-xs text-ink-500">{c.source} · {c.agency} · {dateTime(c.at)}</p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-700 [overflow-wrap:anywhere]">{c.summary}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-xl bg-paper px-4 py-3 text-sm text-ink-500">이번 주 참가 가능 공고와 관심 업종 공고에는 정정·취소가 없었습니다.</p>
            )}
            <MoreLink href="/changes">정정·취소 공고 전체 보기</MoreLink>
          </Section>
        )}

        {extras?.score && (
          <Section no={no()} title="지난 8주 예측 성적표" engine="insight" desc={`${dot(extras.score.from)} ~ ${dot(extras.score.to)} 개찰한 나라장터 낙찰 공고 ${num(extras.score.n)}건을 개찰 2주 전 자료만으로 다시 예측해 실제 결과와 비교했습니다. 고르지 않고 기간 안 공고 전체를 셉니다.`}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ["예상 낙찰금액 오차", `${extras.score.med.toFixed(2)}%`, "중앙값"],
                ["낙찰금액 ±3% 안", `${extras.score.in3.toFixed(1)}%`, "공고 비율"],
                ["낙찰률 1%p 안", `${extras.score.rate1.toFixed(1)}%`, "공고 비율"],
                ...(extras.score.assessTop1 !== undefined ? [["사정율 1순위 구간 적중", `${extras.score.assessTop1.toFixed(1)}%`, `아무 구간 하나 ${extras.score.assessBase!.toFixed(1)}%`]] : []),
              ].map(([k, v, s]) => (
                <div key={k} className="min-w-0 rounded-xl bg-paper p-3">
                  <p className="text-xs text-ink-500">{k}</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-ink">{v}</p>
                  <p className="text-xs text-ink-400">{s}</p>
                </div>
              ))}
            </div>
            <MoreLink href="/accuracy">예측 성적표 자세히 보기</MoreLink>
          </Section>
        )}

        <Section no={no()} title="다음 주 준비 사항">
          <ul className="space-y-2 text-sm leading-relaxed">
            {top.filter((r) => r.bid.briefingAt && Date.parse(r.bid.briefingAt) > now.getTime()).map((r) => (
              <Bullet key={r.bid.id}>「{r.bid.title}」 현장설명회 {dateTime(r.bid.briefingAt!)} 참석 여부 결정</Bullet>
            ))}
            {lead && deep?.assess && <Bullet>「{lead.bid.title}」 나라장터 기초금액 공개 후 공개 금액·하한율로 투찰금액 다시 계산</Bullet>}
            {top.some((r) => r.bid.smallBizOnly) && <Bullet>중소기업 확인서 유효기간 점검</Bullet>}
            {top.some((r) => r.bid.contractMethod === "적격심사") && <Bullet>신용평가등급 확인서·{(lead?.bid.bizType ?? "용역") === "공사" ? "시공" : "수행"} 실적증명서 최신본 준비</Bullet>}
            {top.some((r) => r.bid.contractMethod === "협상에 의한 계약") && <Bullet>협상계약 공고 제안서 목차 초안 작성 (최소 5영업일 소요)</Bullet>}
            {(changes?.mine.length ?? 0) > 0 && <Bullet>정정된 공고의 바뀐 금액·마감일을 입찰 일정에 반영</Bullet>}
            <Bullet>나라장터 경쟁입찰참가자격 등록사항(업종·소재지) 변경분 반영 확인</Bullet>
          </ul>
        </Section>

        <section className="border-t border-ink-100 pt-6 text-xs leading-relaxed text-ink-500">
          <h3 className="text-sm font-bold text-ink">분석 기준 및 유의사항</h3>
          <div className="mt-3">
            <table className="w-full text-left">
              <thead className="text-ink-300"><tr><th className="whitespace-nowrap py-1.5 pr-3 font-semibold sm:pr-4">평가 항목</th><th className="whitespace-nowrap py-1.5 pr-3 font-semibold sm:pr-4">배점</th><th className="py-1.5 font-semibold">판정 기준</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {WEIGHTS.map(([k, w, d]) => (
                  <tr key={k}><td className="whitespace-nowrap py-1.5 pr-3 align-top font-semibold text-ink-700 sm:pr-4">{k}</td><td className="whitespace-nowrap py-1.5 pr-3 align-top tabular-nums sm:pr-4">{w}점</td><td className="py-1.5">{d}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="mt-3 space-y-1">
            <li>등급 구간: {GRADE_RULE}. 면허·지역·규모 중 하나라도 맞지 않으면 참가불가로 분류하고 점수를 매기지 않습니다.</li>
            <li>데이터 출처: 조달청 나라장터 입찰공고·낙찰정보, 국토교통부 공동주택(K-apt) 입찰공고, 누리장터 민간 입찰공고, 방위사업청 국방전자조달 공고 (공공데이터포털 Open API). 작성 기준 {dateTime(now.toISOString())}.</li>
            <li>직전 낙찰·사정율·예상 예정가격은 나라장터 낙찰 10년치에서 같은 수요기관의 같은 사업과 비슷한 공고를 찾아 계산한 참고값이며 낙찰을 보장하지 않습니다.</li>
            <li>공고 금액·예정가격·투찰금액은 부가세 포함입니다. 최종 참가 여부와 제출 서류는 공고문 원문을 기준으로 확인하시기 바랍니다.</li>
          </ul>
          <p className="mt-4 flex justify-between border-t border-ink-100 pt-3 text-ink-300"><span><Brand tail="매트릭스" /></span><span className="tabular-nums">{reportNo}</span></p>
        </section>
      </div>
    </article>
  );
}

function groupByDay<T extends { day: string }>(rows: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) (m.get(r.day) ?? m.set(r.day, []).get(r.day)!).push(r);
  return [...m];
}

/** 집중 공고 정밀 분석: 입찰 가능성 항목별 득점 + 낙찰 10년치에서 찾은 직전 낙찰·예상 예정가격·사정율 */
function LeadAnalysis({ no, r, deep }: { no: string; r: MatchResult; deep?: LeadDeep }) {
  const b = r.bid;
  const points = keyPoints(b);
  const timeline: [string, string | undefined][] = [
    ["공고 게시", b.postedAt],
    ["현장설명회", b.briefingAt],
    ["입찰 마감", b.closeAt],
    ["개찰", b.openAt],
  ];
  const rankNo = deep?.rankNo ?? 1;
  return (
    <Section no={no} title="집중 공고 정밀 분석" engine="insight" desc={`꼭 볼 공고 ${rankNo}순위 공고를 항목별 득점, 직전 낙찰, 예상 예정가격, 사정율로 분석했습니다.`}>
      <div className="rounded-2xl border border-ink-100 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-ink-400 tabular-nums">공고번호 {b.bidNtceNo}-{b.bidNtceOrd} · {b.bizType ?? "용역"} · {b.category} · {b.contractMethod}</p>
            <Link href={bidHref(b.id)} className="mt-1 block font-bold leading-snug hover:text-mint-700 hover:underline">{b.title}</Link>
            <p className="mt-1 text-sm text-ink-500">{b.agency}{b.demandAgency !== b.agency ? ` / 수요기관 ${b.demandAgency}` : ""}</p>
          </div>
          <ScoreMeter grade={r.grade} score={r.score} />
        </div>

        {/* 가격 핵심 값 */}
        <dl className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="min-w-0 rounded-xl bg-paper p-3">
            <dt className="text-xs text-ink-500">공고 금액 (기초금액·추정가격)</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums [overflow-wrap:anywhere]">{won(b.baseAmount)}</dd>
            {b.lowerLimitRate ? <dd className="text-xs tabular-nums text-ink-400">낙찰하한율 {rateText(b.lowerLimitRate)}</dd> : null}
          </div>
          <div className="min-w-0 rounded-xl border border-mint/40 bg-mint-50/60 p-3">
            <dt className="text-xs font-semibold text-mint-700">예상 예정가격</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-mint-700 [overflow-wrap:anywhere]">{deep?.pre ? won(deep.pre.amount) : "자료 부족"}</dd>
            {deep?.pre && <dd className="text-xs text-ink-500">공고 금액의 {rateText(deep.pre.ratio)} · {deep.pre.basis}</dd>}
          </div>
          <div className="min-w-0 rounded-xl bg-paper p-3">
            <dt className="text-xs text-ink-500">예상 참가업체</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums">{deep?.bidders ? `${deep.bidders.q[0]} ~ ${deep.bidders.q[2]}곳` : "자료 부족"}</dd>
            {deep?.bidders && <dd className="text-xs text-ink-500">가운데 {deep.bidders.q[1]}곳 · {deep.bidders.basis}</dd>}
          </div>
        </dl>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-ink-500">이 공고의 직전 낙찰</h4>
            {deep?.prior ? (
              <dl className="mt-2 divide-y divide-ink-100 text-sm">
                <div className="py-2"><dt className="text-xs text-ink-400">공고명</dt><dd className="mt-0.5">{deep.prior.title}</dd></div>
                <div className="flex justify-between gap-3 py-2"><dt className="text-ink-500">낙찰일</dt><dd className="tabular-nums">{dot(deep.prior.date)}</dd></div>
                <div className="flex justify-between gap-3 py-2"><dt className="shrink-0 text-ink-500">낙찰업체</dt><dd className="text-right">{deep.prior.winner || "미공개"}</dd></div>
                <div className="flex flex-wrap justify-between gap-x-3 py-2"><dt className="text-ink-500">낙찰금액</dt><dd className="text-right font-semibold tabular-nums">{won(deep.prior.amount)}{deep.prior.rate > 0 && <Rate label="낙찰률" value={deep.prior.rate} />}</dd></div>
                {deep.prior.bidders > 0 && <div className="flex justify-between gap-3 py-2"><dt className="text-ink-500">참가업체</dt><dd className="tabular-nums">{deep.prior.bidders}곳</dd></div>}
              </dl>
            ) : (
              <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">같은 수요기관의 같은 사업 낙찰을 찾지 못했습니다. 비슷한 공고 통계로 예측합니다.</p>
            )}
            {deep?.likely && deep.likely.length > 0 && (
              <p className="mt-3 text-xs leading-relaxed text-ink-500"><b className="text-ink-700">참가 예상 기업</b> {deep.likely.join(", ")}</p>
            )}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-semibold text-ink-500">사정율 분석 · 투찰금액</h4>
            {deep?.assess && deep.assess.windows.length > 0 ? (
              <>
                <ol className="mt-2 divide-y divide-ink-100 rounded-xl border border-ink-100">
                  {deep.assess.windows.map((w, i) => (
                    <li key={w.lo} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <span className="tabular-nums"><b>{i + 1}. {w.lo.toFixed(2)}% ~ {w.hi.toFixed(2)}%</b><span className="ml-2 text-xs text-ink-400">표본 {w.n}건</span></span>
                      {w.amount ? <span className="font-semibold tabular-nums">{won(w.amount)}</span> : <span className="text-xs text-ink-400">하한율 확인 필요</span>}
                    </li>
                  ))}
                </ol>
                <p className="mt-2 text-xs leading-relaxed text-ink-400">
                  같은 수요기관 낙찰 {num(deep.assess.n)}건({dot(deep.assess.from)} ~ {dot(deep.assess.to)})의 예정가격 ÷ 기초금액에서 낙찰이 많이 몰린 0.2%p 구간입니다.
                  금액은 구간 가운데 사정율과 낙찰하한율로 계산한 투찰금액이며, 고르게 나뉘면 한 구간에 {Math.round(deep.assess.baseline * 100)}%가 듭니다.
                </p>
              </>
            ) : (
              <p className="mt-2 rounded-xl bg-paper px-3 py-2 text-sm text-ink-500">{/협상/.test(b.contractMethod) ? "기술·가격 종합평가로 낙찰자를 정하는 공고라 제안서 평가 비중이 큽니다. 사정율 분석 대신 배점표 판독과 예상 평가점수를 보세요." : "이 수요기관의 예정가격 공개 낙찰이 적어 사정율 분포를 만들지 못했습니다."}</p>
            )}
            {deep?.winRate && (
              <p className="mt-3 text-xs leading-relaxed text-ink-500"><b className="text-ink-700">과거 낙찰 기준 예상 낙찰금액</b> <span className="tabular-nums">{won(deep.winRate.amount)}</span> (낙찰률 {rateText(deep.winRate.value)}, {deep.winRate.basis})</p>
            )}
          </div>
        </div>

        <div className="mt-5 hidden overflow-x-auto sm:block">
          <table className="table-x min-w-[560px]">
            <thead><tr><th>평가 항목</th><th className="w-[160px]">득점</th><th>판정 근거</th></tr></thead>
            <tbody>
              {r.factors.map((f) => (
                <tr key={f.label}>
                  <td className="whitespace-nowrap font-semibold">{f.label}</td>
                  <td>
                    <div className="flex items-center gap-2">
                      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-ink-100"><span className={`block h-full rounded-full ${f.ok ? "bg-mint" : "bg-amber"}`} style={{ width: `${(f.score / f.max) * 100}%` }} /></span>
                      <span className="tabular-nums"><b>{f.score}</b><span className="text-xs text-ink-300"> / {f.max}</span></span>
                    </div>
                  </td>
                  <td className="text-ink-500">{f.label === "경쟁 강도" && !b.stats ? "비슷한 공고 낙찰 통계가 없어 평균 25개사 기준으로 매김" : f.note}</td>
                </tr>
              ))}
              <tr className="bg-ink-50/60">
                <td className="font-bold">합계</td>
                <td className="tabular-nums"><b>{r.score}</b><span className="text-xs text-ink-300"> / 100</span></td>
                <td className="text-ink-500">{r.grade}등급 ({GRADE_RULE})</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul className="mt-5 divide-y divide-ink-100 border-y border-ink-100 sm:hidden">
          {r.factors.map((f) => (
            <li key={f.label} className="py-3">
              <div className="flex items-center gap-3">
                <span className="w-16 shrink-0 text-sm font-semibold">{f.label}</span>
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-100"><span className={`block h-full rounded-full ${f.ok ? "bg-mint" : "bg-amber"}`} style={{ width: `${(f.score / f.max) * 100}%` }} /></span>
                <span className="w-14 shrink-0 text-right text-sm tabular-nums"><b>{f.score}</b><span className="text-xs text-ink-300"> / {f.max}</span></span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-500">{f.label === "경쟁 강도" && !b.stats ? "비슷한 공고 낙찰 통계가 없어 평균 25개사 기준으로 매김" : f.note}</p>
            </li>
          ))}
          <li className="bg-ink-50/60 px-2 py-3">
            <div className="flex items-center justify-between text-sm"><span className="font-bold">합계</span><span className="tabular-nums"><b>{r.score}</b><span className="text-xs text-ink-300"> / 100</span></span></div>
            <p className="mt-1 text-xs leading-relaxed text-ink-500">{r.grade}등급 ({GRADE_RULE})</p>
          </li>
        </ul>

        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div>
            <h4 className="text-sm font-semibold text-ink-500">주요 일정</h4>
            <ol className="mt-2 divide-y divide-ink-100 text-sm">
              {timeline.map(([k, v]) => (
                <li key={k} className="flex justify-between py-2"><span className="text-ink-500">{k}</span><span className="tabular-nums">{v ? dateTime(v) : "없음"}{k === "입찰 마감" && v ? <span className="ml-1 text-xs text-ink-300">{dday(r.daysLeft)}</span> : null}</span></li>
              ))}
            </ol>
          </div>
          {points.length > 0 && (
            <div>
              <h4 className="text-sm font-semibold text-ink-500">공고 확인 사항</h4>
              <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
                {points.map((p) => <Bullet key={p}>{p}</Bullet>)}
              </ul>
            </div>
          )}
        </div>
        <p className="mt-4 text-right text-sm"><Link href={bidHref(b.id)} className="font-semibold text-mint-700 hover:underline">공고 상세에서 사정율 분석·투찰금액 계산하기</Link></p>
      </div>
    </Section>
  );
}
