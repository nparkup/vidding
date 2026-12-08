"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { CloseDdayBadge } from "@/components/Badges";
import { ShareButton } from "@/components/FavShare";
import { DetailCtaButtons } from "@/components/PlanCtaButton";
import { D2B_HOME, d2bAgencyKey, d2bPredId, type D2bBid, type D2bBidsFile, type D2bContract, type D2bResult } from "@/lib/d2b";
import { d2bBidHref } from "@/lib/links";
import { dateTime, won } from "@/lib/format";

interface Cell { k: string; v: ReactNode; sub?: string; wide?: boolean }

const amountCell = (k: string, n: number, sub?: string): Cell => ({ k, v: <span className="tabular-nums">{won(n)}</span>, sub, wide: n >= 100_000_000 });
const ymd = (iso: string) => iso.slice(0, 10).replace(/-/g, ".");
const pct = (n: number) => `${n.toFixed(3).replace(/\.?0+$/, "")}%`;

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : undefined; };

export function D2bBidDetailView({ bid: b, data }: { bid: D2bBid; data: D2bBidsFile }) {
  const key = d2bAgencyKey(b.agency);
  const past = data.results.filter((r) => d2bAgencyKey(r.agency) === key && r.no !== b.no).sort((x, y) => y.openedAt.localeCompare(x.openedAt));
  const sameKind = data.results.filter((r) => r.kind === b.kind && r.ranks[0]?.rate && r.ranks[0].rate > 50 && r.ranks[0].rate < 120);
  const sameAgency = sameKind.filter((r) => d2bAgencyKey(r.agency) === key);
  const pool = sameAgency.length >= 5 ? sameAgency : sameKind;
  const rate = pool.length >= 5 ? median(pool.map((r) => r.ranks[0].rate!)) : undefined;
  const deals = data.contracts.filter((c) => d2bAgencyKey(c.agency) === key).sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""));
  const amount = b.base ?? b.budget;

  const cells: (Cell | undefined | false | "" | 0)[] = [
    b.base ? amountCell("기초예비가격", b.base, "예정가격 작성의 기준") : b.budget ? amountCell("예산금액", b.budget) : { k: "금액", v: "공개 안 함", sub: "원문 공고 확인" },
    b.base && b.budget && b.budget !== b.base && amountCell("예산금액", b.budget),
    b.estPrice && amountCell("추정가격", b.estPrice),
    b.lowerLimit && { k: "낙찰하한율", v: <span className="tabular-nums">{pct(b.lowerLimit)}</span> },
    b.assess && { k: "사정률 범위", v: <span className="tabular-nums">{b.assess[0]}% ~ +{b.assess[1]}%</span>, sub: "예비가격 범위" },
    b.licenses && b.licenses.length > 0 && { k: "면허 제한", v: b.licenses.join(", "), wide: true },
    b.regions && b.regions.length > 0 && { k: "참가 지역", v: b.regions.join(", "), wide: true },
    { k: "구분", v: b.kind, sub: b.side === "시설" ? "시설 경쟁입찰" : b.kind === "공개수의" ? "공개수의 협상" : "국내 경쟁입찰" },
    b.category && b.category !== b.kind && { k: "업종 분류", v: b.category },
    b.contract && { k: "계약방법", v: b.contract },
    b.award && { k: "낙찰자 결정", v: b.award },
    b.bidForm && { k: "입찰형태", v: b.bidForm },
    b.exec && { k: "집행유형", v: b.exec },
    b.demandYear && { k: "요구년도", v: b.demandYear },
    b.dcsNo && { k: "판단번호", v: b.dcsNo },
    b.workNo && { k: "공사번호", v: b.workNo },
  ];
  const shown = cells.filter((c): c is Cell => !!c);

  const points = [
    b.state && /정정/.test(b.state) && "정정공고입니다. 바뀐 일정·자격·규격을 원문 공고에서 다시 확인하세요.",
    b.state && /연기/.test(b.state) && "연기공고입니다. 바뀐 마감·개찰 일시를 확인하세요.",
    b.state && /긴급/.test(b.state) && "긴급공고입니다. 공고 기간이 짧으니 서류를 서둘러 준비하세요.",
    b.regCloseAt && "국방전자조달은 입찰서 제출 전에 입찰참가등록을 따로 마감합니다. 등록 마감을 놓치면 투찰할 수 없습니다.",
    b.kind === "공개수의" && "공개수의협상은 견적서를 내고 협상으로 계약상대자를 정합니다. 협상 일정과 견적 조건을 원문에서 확인하세요.",
    "국방전자조달 입찰은 국방전자조달 업체 등록과 공동인증서가 필요합니다. 나라장터 등록과 별개입니다.",
  ].filter((x): x is string => !!x);

  const timeline = [
    ...(b.postedAt ? [{ label: "공고 게시", at: b.postedAt }] : []),
    ...(b.regCloseAt ? [{ label: "참가등록 마감", at: b.regCloseAt }] : []),
    { label: b.kind === "공개수의" ? "견적서 제출 마감" : "입찰서 제출 마감", at: b.closeAt, strong: true },
    ...(b.openAt && b.openAt !== b.closeAt ? [{ label: b.kind === "공개수의" ? "협상" : "개찰", at: b.openAt }] : []),
  ].sort((x, y) => +new Date(x.at) - +new Date(y.at)) as { label: string; at: string; strong?: boolean }[];

  return (
    <div className="container-x py-6 sm:py-8">
      <Link href="/d2b-bids" className="text-sm text-ink-500 hover:text-ink">국방전자조달 공고 목록으로</Link>

      <header className="mt-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <CloseDdayBadge iso={b.closeAt} />
            <span className="chip">국방전자조달 · {b.kind}</span>
            {b.contract && <span className="chip">{b.contract}</span>}
            {b.state && !/정상|일반/.test(b.state) && <span className="chip border-amber/40 bg-amber-100/60 text-ink">{b.state}</span>}
            <span className="chip">공고번호 {b.no}{b.ord ? `-${b.ord}` : ""}</span>
          </div>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">{b.title}</h1>
          <p className="mt-2 text-ink-500 [overflow-wrap:anywhere]">{b.agency}</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <a href={D2B_HOME} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">국방전자조달에서 보기</a>
          {b.kind !== "공개수의" && new Date(b.closeAt).getTime() > Date.now() && <DetailCtaButtons predictHref={`/premium/d2b?bid=${encodeURIComponent(d2bPredId(b))}#predict`} />}
          {rate && <a href="#rate" className="btn-ghost btn-sm">지난 1순위 낙찰율 <span className="font-extrabold tabular-nums text-mint">{pct(rate)}</span></a>}
          <div className="ml-auto flex items-center gap-2">
            <ShareButton href={d2bBidHref(b.id)} title={b.title} />
          </div>
        </div>
        <p className="mt-2 text-xs text-ink-400">국방전자조달에서 공고번호 {b.no}{b.dcsNo ? ` 또는 판단번호 ${b.dcsNo}` : ""}로 찾을 수 있습니다.</p>
      </header>

      <div className="mt-5 min-w-0 space-y-4">
        <section className="card p-5">
          <h2 className="text-lg font-bold">핵심 요약</h2>
          <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 [&>*]:min-w-0">
            {shown.map((c) => (
              <div key={c.k} className={`min-w-0 rounded-xl bg-paper p-3${c.wide ? " col-span-2" : ""}`}>
                <dt className="text-xs text-ink-500">{c.k}</dt>
                <dd className="mt-1 break-words font-bold">{c.v}</dd>
                {c.sub && <dd className="mt-0.5 text-xs text-ink-500">{c.sub}</dd>}
              </div>
            ))}
          </dl>
          <ul className="mt-5 space-y-2">
            {points.map((p) => (
              <li key={p} className="flex gap-2 text-sm leading-relaxed">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-mint" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{p}</span>
              </li>
            ))}
          </ul>
        </section>

        {b.items && b.items.length > 0 && (
          <section className="card p-5">
            <h2 className="text-lg font-bold">품목</h2>
            <ul className="mt-4 divide-y divide-ink-100/70 text-sm">
              {b.items.map((i, n) => (
                <li key={`${i.name}-${n}`} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{i.name}</span>
                  {i.qty && <span className="shrink-0 tabular-nums text-ink-500">{i.qty}{i.unit ? ` ${i.unit}` : ""}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-ink-300">국방전자조달 품목명세서의 앞부분입니다. 전체 규격은 원문에서 확인하세요.</p>
          </section>
        )}

        <section className="card p-5">
          <h2 className="text-lg font-bold">일정</h2>
          <ol className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
            {timeline.map((t) => (
              <li key={t.label} className={`min-w-0 rounded-xl border p-3 ${t.strong ? "border-coral bg-coral-100/50" : "border-ink-100"}`}>
                <p className={`text-xs font-semibold ${t.strong ? "text-coral" : "text-ink-500"}`}>{t.label}</p>
                <p className="mt-1 text-sm font-bold">{dateTime(t.at)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="rate" className="card scroll-mt-24 p-5">
          <h2 className="text-lg font-bold">지난 개찰로 본 낙찰율</h2>
          <p className="mt-1 text-sm text-ink-500">국방전자조달 {b.kind} 공고의 개찰 1순위{sameAgency.length >= 5 ? ` · ${b.agency}` : ""}</p>
          {rate ? (
            <>
              <div className="mt-4 rounded-xl bg-ink p-4 text-white">
                <p className="text-xs text-ink-300">1순위 낙찰율 가운데값</p>
                {amount ? <p className="mt-1 text-2xl font-extrabold tabular-nums">{won(Math.round((amount * rate) / 100 / 1000) * 1000)}</p> : null}
                <p className={amount ? "mt-1 text-sm tabular-nums text-ink-200" : "mt-1 text-2xl font-extrabold tabular-nums"}>{amount ? `${b.base ? "기초예비가격" : "예산금액"} 기준 ${pct(rate)}` : pct(rate)}</p>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-ink-500">{data.from ? `${ymd(data.from)}부터` : "최근"} 국방전자조달 개찰 결과 {pool.length.toLocaleString()}건의 1순위 낙찰율 가운데값입니다. 금액은 이 공고 금액에 곱한 참고값입니다.</p>
            </>
          ) : (
            <p className="mt-4 rounded-xl bg-paper p-3 text-sm text-ink-500">같은 구분의 지난 개찰 결과가 5건이 안 돼 낙찰율을 보여 주지 않습니다.</p>
          )}
        </section>

        <PastResults rows={past} agency={b.agency} from={data.from} />
        <PastContracts rows={deals} agency={b.agency} from={data.from} />
      </div>
    </div>
  );
}

function PastResults({ rows, agency, from }: { rows: D2bResult[]; agency: string; from?: string }) {
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">같은 기관 지난 개찰 결과</h2>
        <span className="chip">국방전자조달 입찰결과</span>
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 rounded-xl bg-paper p-3 text-sm text-ink-500">{from ? `${ymd(from)}부터` : "최근"} {agency}의 국방전자조달 개찰 결과가 없습니다.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.slice(0, 8).map((r) => (
            <li key={r.id} className="min-w-0 rounded-xl bg-paper p-3 text-sm sm:p-4">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
                <span>{ymd(r.openedAt)} 개찰</span>
                {r.result && <span className={`chip ${/유찰/.test(r.result) ? "border-coral/30 bg-coral-100/60 text-coral" : ""}`}>{r.result}</span>}
                {r.bidders ? <span>{r.bidders}개사 참가</span> : null}
              </div>
              <p className="mt-1 font-semibold [overflow-wrap:anywhere]">{r.title}</p>
              {r.ranks.length > 0 && (
                <ol className="mt-2 space-y-1">
                  {r.ranks.slice(0, 3).map((x, i) => (
                    <li key={`${x.rank}-${i}`} className="grid min-w-0 grid-cols-[2.5rem_1fr_auto] gap-2">
                      <span className="text-ink-500">{x.rank ? `${x.rank}위` : "-"}</span>
                      <span className="min-w-0 truncate">{x.name}</span>
                      <span className="text-right tabular-nums">{x.amount ? won(x.amount) : "-"}{x.rate ? <span className="ml-1 text-xs text-ink-500">({pct(x.rate)})</span> : null}</span>
                    </li>
                  ))}
                </ol>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PastContracts({ rows, agency, from }: { rows: D2bContract[]; agency: string; from?: string }) {
  if (!rows.length) return null;
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">같은 기관 최근 계약</h2>
        <span className="chip">국방전자조달 계약정보</span>
      </div>
      <ul className="mt-4 divide-y divide-ink-100/70 text-sm">
        {rows.slice(0, 8).map((c) => (
          <li key={c.no} className="grid min-w-0 gap-1 py-3 sm:grid-cols-[1fr_auto] sm:gap-4">
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{c.name}</p>
              <p className="mt-0.5 text-xs text-ink-500 [overflow-wrap:anywhere]">{[c.date && ymd(c.date), c.method, c.corp].filter(Boolean).join(" · ")}</p>
            </div>
            <p className="font-bold tabular-nums sm:text-right">{c.amount ? won(c.amount) : "-"}{c.rate ? <span className="ml-1 text-xs font-normal text-ink-500">({pct(c.rate)})</span> : null}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-300">{agency}가 국방전자조달로 맺은 계약입니다{from ? ` (${ymd(from)}부터)` : ""}.</p>
    </section>
  );
}
