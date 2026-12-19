"use client";

/**
 * 공동주택·국방전자조달·누리장터의 낙찰 공고 찾기와 낙찰 상세. 나라장터 화면(AwardFinder·AwardDetailView)과 같은 구성으로,
 * 자료는 빌드가 만든 출처 파일(/src-analysis/{src}-find{연도}.json, -ag{n}.json)에서 브라우저가 찾는다.
 * 나라장터와 달리 공개되지 않는 값(기초금액·예정가격·낙찰하한율·복수예비가격)은 그 까닭을 적는다.
 */
import { lastWinWhere, type LastWin } from "@/lib/kapt/lastWin";
import type { AptBidLine } from "@/lib/apt";
import { APT_BID_NOTE, AptBidList } from "./AptBidList";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnalysisGate, AnalysisUsageIntro } from "./AnalysisGate";
import { AwardRow, awardViewHref } from "./AgencyExplorer";
import { AgencyLogo } from "@/components/AgencyLogo";
import { METHOD_NAME, type AgencyRow } from "@/lib/awards/analysis";
import { agencyBackHref } from "@/lib/agencyReturn";
import { FIND_RETURN } from "@/lib/awards/find";
import { won } from "@/lib/format";
import { aptDetailUrl } from "@/lib/apt";
import { corpId, type SaFindRow } from "@/lib/srcAnalysis";
import { srcAgency, srcFindMeta, srcFindYear, srcHome, srcLabel, type OtherSrc } from "@/lib/srcFiles";

const PAGE = 20;
const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;
type Per = "all" | "1" | "3" | "5";
type Res = "all" | "award" | "fail";
const PERIODS: [Per, string][] = [["all", "전체 기간"], ["1", "최근 1년"], ["3", "최근 3년"], ["5", "최근 5년"]];
const RESULTS: [Res, string][] = [["award", "낙찰만"], ["all", "낙찰·유찰"], ["fail", "유찰만"]];
const BIZ = ["", "용역", "공사", "물품"];
const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const yearsAgo = (n: number) => { const t = kstToday(); return `${Number(t.slice(0, 4)) - n}${t.slice(4)}`; };
const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

interface Cond { q: string; ag: string; biz: string; per: Per; res: Res }
const readCond = (sp: { get(k: string): string | null }): Cond => ({
  q: (sp.get("q") ?? "").slice(0, 80),
  ag: (sp.get("ag") ?? "").slice(0, 60),
  biz: BIZ.includes(sp.get("biz") ?? "") ? sp.get("biz") ?? "" : "",
  per: (["all", "1", "3", "5"].includes(sp.get("per") ?? "") ? sp.get("per") : "all") as Per,
  res: (["all", "award", "fail"].includes(sp.get("res") ?? "") ? sp.get("res") : "award") as Res,
});

/** 낙찰 공고 찾기 (다른 출처) */
export function SrcAwardFinder({ src }: { src: OtherSrc }) {
  const sp = useSearchParams();
  const router = useRouter();
  const label = srcLabel(src);
  const [meta, setMeta] = useState<[number, number][] | null | undefined>();
  const [cond, setCond] = useState<Cond>(() => readCond(sp));
  const [found, setFound] = useState<{ rows: SaFindRow[]; cond: Cond; limit: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = useRef(0);
  const noFail = src === "apt";

  useEffect(() => { srcFindMeta(src).then((m) => setMeta(m?.years?.length ? m.years : null)).catch(() => setMeta(null)); }, [src]);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !meta) return;
    started.current = true;
    const c = readCond(sp);
    if (c.q || c.ag) { setCond(c); void search(c); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  async function search(c: Cond) {
    if (!meta) return;
    const words = c.q.trim().split(/\s+/).filter((w) => w.length >= 2 || /\d/.test(w));
    const ag = norm(c.ag);
    if (!words.length && ag.length < 2) { setFound(null); setErr("공고번호, 공고명 또는 발주기관을 넣어 주세요."); return; }
    setErr("");
    const p = new URLSearchParams({ src });
    if (c.q.trim()) p.set("q", c.q.trim());
    if (c.ag.trim()) p.set("ag", c.ag.trim());
    if (c.biz) p.set("biz", c.biz);
    if (c.per !== "all") p.set("per", c.per);
    if (c.res !== "award") p.set("res", c.res);
    router.replace(`/awards/find?${p}`, { scroll: false });
    try { sessionStorage.setItem(FIND_RETURN, `/awards/find?${p}`); } catch { /* 저장 못 해도 찾기는 된다 */ }
    const my = ++run.current;
    setBusy(true);
    const from = c.per === "all" ? "" : yearsAgo(Number(c.per));
    const ws = words.map(norm);
    const keep = (r: SaFindRow) => {
      if (from && r[4] < from) return false;
      if (c.biz && r[5] !== c.biz) return false;
      if (c.res === "award" && r[11]) return false;
      if (c.res === "fail" && !r[11]) return false;
      if (ag && !norm(r[2]).includes(ag)) return false;
      const t = norm(`${r[0]} ${r[1]}`);
      return ws.every((w) => t.includes(w));
    };
    const out: SaFindRow[] = [];
    try {
      for (const [y] of meta) {
        if (from && `${y}-12-31` < from) break;
        const rows = await srcFindYear(src, y);
        if (my !== run.current) return;
        for (const r of rows) if (keep(r)) out.push(r);
      }
      setFound({ rows: out, cond: c, limit: PAGE });
    } catch {
      if (my === run.current) setErr("찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      if (my === run.current) setBusy(false);
    }
  }

  const set = <K extends keyof Cond>(k: K, v: Cond[K], go = false) => {
    const c = { ...cond, [k]: v };
    setCond(c);
    if (go && found) void search(c);
  };

  if (meta === undefined) return <div className="container-x py-8"><div className="card h-40 animate-pulse" /></div>;
  if (meta === null) {
    return <div className="container-x py-8"><div className="card p-6 text-sm text-ink-500">{label} 낙찰 공고 검색 자료를 준비하고 있습니다. 다음 사이트 갱신 뒤 다시 들러 주세요.</div></div>;
  }
  const total = meta.reduce((a, [, n]) => a + n, 0);
  const first = meta[meta.length - 1]?.[0];

  return (
    <div className="container-x py-8">
      <AnalysisUsageIntro className="mb-4" />
      <form className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto] sm:items-end sm:p-5" onSubmit={(e) => { e.preventDefault(); void search(cond); }}>
        <label className="min-w-0">
          <span className="label">공고명 또는 공고번호</span>
          <input className="input" placeholder={src === "apt" ? "예: 청소용역, 승강기 유지보수" : src === "d2b" ? "예: 급식, 시설공사" : "예: 경비용역, 리모델링"} value={cond.q} onChange={(e) => set("q", e.target.value)} enterKeyHint="search" />
        </label>
        <label className="min-w-0">
          <span className="label">{src === "apt" ? "단지 이름" : "발주기관"}</span>
          <input className="input" placeholder={src === "apt" ? "예: 래미안, 푸르지오" : src === "d2b" ? "예: 국군재정관리단" : "예: 재건축정비사업조합"} value={cond.ag} onChange={(e) => set("ag", e.target.value)} enterKeyHint="search" />
        </label>
        <button type="submit" className="btn-primary h-11 w-full sm:w-28" disabled={busy}>{busy ? "찾는 중…" : "검색"}</button>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:col-span-3">
          <select className="input w-auto py-1.5 text-sm" value={cond.biz} onChange={(e) => set("biz", e.target.value, true)} aria-label="업무">
            {BIZ.map((b) => <option key={b} value={b}>{b || "업무 전체"}</option>)}
          </select>
          <select className="input w-auto py-1.5 text-sm" value={cond.per} onChange={(e) => set("per", e.target.value as Per, true)} aria-label="기간">
            {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {!noFail && (
            <div className="inline-flex overflow-hidden rounded-full border border-ink-100 text-sm" role="group" aria-label="결과 구분">
              {RESULTS.map(([k, l]) => (
                <button key={k} type="button" onClick={() => set("res", k, true)} aria-pressed={cond.res === k}
                  className={`px-3.5 py-1.5 font-semibold ${cond.res === k ? "bg-mint text-white" : "bg-white text-ink-500"}`}>{l}</button>
              ))}
            </div>
          )}
        </div>
      </form>

      {err && <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-coral">{err}</p>}

      {!found && !err && (
        <div className="card mt-4 p-5 text-sm leading-relaxed text-ink-500 sm:p-6">
          <p className="font-semibold text-ink">{label} {first ?? ""}년부터 지금까지 {noFail ? "낙찰" : "개찰"} {total.toLocaleString()}건에서 찾습니다.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>공고번호를 넣으면 그 공고를 바로 찾습니다.</li>
            <li>공고명은 띄어 쓴 낱말이 모두 들어간 공고를 찾습니다. 예: &lsquo;청소 용역&rsquo;</li>
            <li>{src === "apt" ? "단지 이름" : "발주기관"}만 넣으면 그 이름이 들어간 곳의 공고를 모두 찾습니다. 공고명과 함께 넣으면 둘 다 맞는 공고만 나옵니다.</li>
          </ul>
        </div>
      )}

      {found && (
        <>
          <p className="mt-4 text-sm text-ink-500">{found.rows.length ? `최근 순으로 ${Math.min(found.limit, found.rows.length).toLocaleString()}건을 보여 드립니다 · 조건에 맞는 공고 ${found.rows.length.toLocaleString()}건` : "조건에 맞는 공고가 없습니다."}</p>
          <div className="mt-3 space-y-3">
            {found.rows.slice(0, found.limit).map((r) => (
              <AwardRow key={`${r[0]}-${r[4]}`} href={`${awardViewHref(src, r[3], r[0])}&from=find&d=${r[4]}`} agency={r[2]} title={r[1]} date={r[4]} biz={r[5]}
                method={r[6] ? METHOD_NAME[methodOf(r[6])] : ""} amount={r[7]} rate={r[8]} bidders={r[9]} winner={r[10]} fail={r[11] || undefined} no={r[0]} rateLabel="1순위 투찰률" />
            ))}
          </div>
          {found.rows.length > found.limit && <button type="button" className="btn-ghost mt-4 w-full" onClick={() => setFound({ ...found, limit: found.limit + PAGE })}>더 보기 ({(found.rows.length - found.limit).toLocaleString()}건 남음)</button>}
          {!found.rows.length && <div className="card mt-3 p-6 text-sm text-ink-500">조건에 맞는 공고가 없습니다. 기간·업무 조건을 풀거나 검색어를 줄여 보세요.</div>}
        </>
      )}
      <p className="mt-6 text-xs leading-relaxed text-ink-400">
        {label} {src === "apt" ? "입찰결과" : "개찰 결과"}를 매일 모아 만듭니다. {src === "apt" ? "낙찰일" : "개찰일"} 기준 최근 순입니다.
        {src === "apt" ? " 공고를 누르면 응찰 업체와 업체별 응찰금액을 볼 수 있습니다. 응찰금액은 K-apt 입찰 결과 화면에서 차례로 모으고 있어 아직 일부 공고에만 있습니다." : " 공고를 누르면 개찰 상위 5위 업체와 투찰금액을 볼 수 있습니다."}
      </p>
    </div>
  );
}

const methodOf = (m: string): keyof typeof METHOD_NAME => (/협상/.test(m) ? "N" : /적격/.test(m) ? "Q" : /최저|제한경쟁|일반경쟁/.test(m) ? "L" : "O");

/** 낙찰 상세 (다른 출처): /awards/view?src=&agency=&no= */
export function SrcAwardDetail({ src }: { src: OtherSrc }) {
  const sp = useSearchParams();
  const agency = (sp.get("agency") ?? "").replace(/[^0-9a-z]/gi, "");
  const no = (sp.get("no") ?? "").replace(/[^0-9A-Za-z-]/g, "");
  const fromFind = sp.get("from") === "find";
  const label = srcLabel(src);
  const [d, setD] = useState<{ name: string; row?: AgencyRow; en?: string[]; lw?: (LastWin | 0)[]; bd?: AptBidLine[]; fail?: [string, string, string, number] } | null | undefined>();
  const [back, setBack] = useState({ href: fromFind ? `/awards/find?src=${src}` : `/analysis/agency?src=${src}&id=${agency}`, label: fromFind ? "낙찰 공고 찾기로" : "발주처 분석으로" });
  useEffect(() => {
    try {
      if (fromFind) { const v = sessionStorage.getItem(FIND_RETURN); if (v?.startsWith("/awards/find")) setBack((b) => ({ ...b, href: v })); }
      else if (agency) setBack((b) => ({ ...b, href: agencyBackHref(agency).replace("/analysis/agency?", `/analysis/agency?src=${src}&`) }));
    } catch { /* 없으면 첫 화면 */ }
  }, [fromFind, agency, src]);
  useEffect(() => {
    if (!agency || !no) { setD(null); return; }
    let alive = true;
    setD(undefined);
    (async () => {
      const p = await srcAgency(src, agency);
      if (!alive) return;
      if (!p) { setD(null); return; }
      const row = p.rows.find((r) => r[0] === no);
      let fail: [string, string, string, number] | undefined;
      if (!row) {
        // 유찰: 낙찰 공고 찾기 자료(그 해)에서 찾는다
        const y = Number((sp.get("d") ?? "").slice(0, 4));
        const x = y ? (await srcFindYear(src, y)).find((r) => r[0] === no && r[11]) : undefined;
        if (!alive) return;
        if (x) fail = [x[1], x[4], x[11], x[9]];
      }
      setD(row || fail ? { name: p.name, row, en: p.en?.[no], lw: p.lw?.[no], bd: p.bd?.[no], fail } : null);
    })().catch(() => alive && setD(null));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, agency, no]);

  if (d === undefined) return <div className="container-x py-10"><div className="card h-60 animate-pulse" /></div>;
  if (d === null) {
    return (
      <div className="container-x py-10">
        <p className="card p-6 text-sm text-ink-500">이 낙찰 정보를 찾지 못했습니다. {back.label.replace(/로$/, "")}에서 다시 골라 주세요.</p>
        <Link href={back.href} className="btn-ghost mt-4">{back.label}</Link>
      </div>
    );
  }
  const origin = src === "apt" ? aptDetailUrl(no) : srcHome[src];
  return (
    <div className="container-x space-y-6 py-8 sm:py-10">
      <AnalysisGate k={`bid:${src}.${no.slice(0, 50)}`} title={d.row?.[1] ?? d.fail?.[0]} noteClass="">
        <div className="flex flex-wrap gap-2">
          <Link href={back.href} className="btn-ghost btn-sm">{back.label}</Link>
        </div>
        {d.row ? <SrcAwardBody src={src} r={d.row} agency={d.name} agencyId={agency} en={d.en} lw={d.lw} bd={d.bd} origin={origin} /> : d.fail && (
          <section className="card p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="chip border-coral/30 bg-coral-100/60 text-coral">유찰 · {d.fail[2]}</span>
              <span className="chip">개찰 {d.fail[1]}</span>
            </div>
            <h1 className="mt-3 text-xl font-extrabold leading-snug tracking-tight sm:text-2xl">{d.fail[0]}</h1>
            <p className="mt-2 text-sm text-ink-500"><AgencyLogo name={d.name} size={18} className="mr-1.5 -mt-0.5" />{d.name} · 공고번호 {no} · 참가 {d.fail[3].toLocaleString()}곳</p>
            <p className="mt-3 text-sm text-ink-500">{label} 공개 자료에 유찰 공고의 업체별 투찰 내역은 없습니다.</p>
            <a href={origin} target="_blank" rel="noreferrer" className="btn-ghost btn-sm mt-3">{label}에서 보기</a>
          </section>
        )}
      </AnalysisGate>
    </div>
  );
}

function SrcAwardBody({ src, r, agency, agencyId, en, lw, bd, origin }: { src: OtherSrc; r: AgencyRow; agency: string; agencyId: string; en?: string[]; lw?: (LastWin | 0)[]; bd?: AptBidLine[]; origin: string }) {
  const [no, title, date, biz, amount, rate, bidders, method, , base, plnprc, , winner, wr, top] = r;
  const label = srcLabel(src);
  const isApt = src === "apt";
  const cells: [string, string, string?][] = [
    ["낙찰금액", amount > 100 ? won(amount) : "-", rate ? `1순위 투찰률 ${pct(rate)}` : undefined],
    ["참가업체", bidders ? `${bidders.toLocaleString()}곳` : "-", isApt && !bidders ? "응찰 업체 조회 전" : undefined],
    base > 0 && plnprc > 0 ? ["기초예비가격", won(base), "같은 공고의 공고 목록 값"] : ["기초금액", "비공개", `${label} 개찰 결과에 없음`],
    base > 0 && plnprc > 0 ? ["예정가격", won(plnprc), `사정율 ${pct((plnprc / base) * 100)} (추첨된 복수예비가격 평균)`] : ["예정가격", "비공개", "사정율 계산 불가"],
    ["낙찰하한 금액", "비공개", "낙찰하한율 미공개"],
    ["계약방법", METHOD_NAME[method] ?? "기타"],
  ];
  const others = useMemo(() => (en ?? []).map((n, i) => [n, lw?.[i] || undefined] as const).filter(([n]) => n !== winner), [en, lw, winner]);
  return (
    <>
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip">{biz}</span>
          <span className="chip">{METHOD_NAME[method] ?? "기타"}</span>
          <span className="chip">낙찰 {date}</span>
          <span className="chip">{label}</span>
        </div>
        <h1 className="mt-3 text-xl font-extrabold leading-snug tracking-tight sm:text-2xl">{title}</h1>
        <p className="mt-2 text-sm text-ink-500"><AgencyLogo name={agency} size={18} className="mr-1.5 -mt-0.5" />{agency} · 공고번호 {no}</p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {cells.map(([k, v, sub]) => (
            <div key={k} className={`min-w-0 rounded-xl px-3 py-2 ${k === "낙찰금액" ? "bg-mint-100 ring-1 ring-mint-300" : "bg-paper"}`}>
              <dt className={`text-xs ${k === "낙찰금액" ? "font-semibold text-mint-700" : "text-ink-500"}`}>{k}</dt>
              <dd className={`mt-0.5 font-bold tabular-nums [overflow-wrap:anywhere] ${k === "낙찰금액" ? "text-mint-700" : v === "비공개" ? "text-ink-400" : ""}`}>{v}</dd>
              {sub && <dd className={`text-xs ${k === "낙찰금액" ? "text-mint-700/80" : "text-ink-400"}`}>{sub}</dd>}
            </div>
          ))}
        </dl>
        <div className="mt-3 rounded-xl border border-ink-100 px-3 py-2.5 text-sm">
          <span className="text-ink-400">낙찰업체</span> <span className="font-semibold">{winner || "-"}</span>
          {wr && !isApt ? <span className="ml-1.5 text-xs text-ink-400">개찰 {wr}위</span> : null}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {winner && <Link href={`/analysis/rival?src=${src}&cid=${corpId(winner)}`} className="btn-ghost btn-sm">이 업체 투찰 성향</Link>}
          <Link href={`/analysis/agency?src=${src}&id=${agencyId}`} className="btn-ghost btn-sm">{isApt ? "이 단지" : "이 기관"} 발주처 분석</Link>
          <a href={origin} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">{label}에서 보기</a>
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="font-bold">{isApt ? "응찰 업체" : "참가 업체 개찰 순위"} {(isApt ? (en?.length ?? 0) : top.length) > 0 && <span className="text-sm font-normal text-ink-400">{(isApt ? en!.length : top.length).toLocaleString()}곳</span>}</h2>
        {isApt ? (
          bd?.length ? (
            <>
              <div className="mt-3"><AptBidList bids={bd} method={METHOD_NAME[method]} /></div>
              <p className="mt-2 text-xs text-ink-400">{APT_BID_NOTE}</p>
            </>
          ) : en?.length ? (
            <>
              <ol className="mt-3 divide-y divide-ink-100 text-sm">
                {winner && <li className="flex min-w-0 flex-wrap gap-x-3 py-2"><span className="w-10 shrink-0 text-mint-700">낙찰</span><span className="min-w-0 flex-1 font-semibold">{winner}</span><span className="tabular-nums">{amount > 100 ? won(amount) : ""}</span></li>}
                {others.map(([n, w]) => (
                  <li key={n} className="flex min-w-0 flex-wrap items-center gap-x-3 py-2">
                    <span className="w-10 shrink-0 text-ink-400">응찰</span>
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{n}</span>
                    {w ? (
                      <span className="min-w-0 text-right">
                        <span className="block text-xs text-ink-500">최근 낙찰 <b className="tabular-nums text-ink">{won(w[1])}</b></span>
                        <span className="block text-[11px] text-ink-400 [overflow-wrap:anywhere]">{lastWinWhere(w)} · {w[0]}</span>
                      </span>
                    ) : <span className="text-xs text-ink-400">최근 3년 같은 업종 낙찰 없음</span>}
                  </li>
                ))}
              </ol>
              <p className="mt-2 text-xs text-ink-400">공동주택관리정보시스템(K-apt)은 응찰 업체 이름과 낙찰 여부만 공개하고 업체별 입찰가격·순위는 공개하지 않습니다.<br />그래서 응찰 업체 옆에는 그 업체가 같은 업종 공고를 가장 최근에 낙찰받은 금액을 적었습니다. 같은 단지 낙찰이 먼저이고, 없으면 다른 단지 낙찰입니다.</p>
            </>
          ) : <p className="mt-3 text-sm text-ink-500">이 공고의 응찰 업체는 아직 조회하지 않았습니다. 응찰 업체는 최근 낙찰부터 차례로 채워집니다.</p>
        ) : top.length ? (
          <>
            <ol className="mt-3 divide-y divide-ink-100 text-sm">
              {top.map(([name, rt, amt], i) => (
                <li key={`${i}-${name}`} className="flex min-w-0 flex-wrap gap-x-3 py-2">
                  <span className="w-10 shrink-0 text-ink-400">{i + 1}위</span>
                  <span className={`min-w-0 flex-1 ${name === winner ? "font-semibold" : ""}`}><Link href={`/analysis/rival?src=${src}&cid=${corpId(name)}`} className="hover:underline">{name}</Link></span>
                  <span className="tabular-nums">{amt ? won(amt) : ""}{rt ? <span className="ml-1 text-xs text-ink-500">({pct(rt)})</span> : null}</span>
                </li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-ink-400">{label} 개찰 결과는 상위 5위까지 받아 둡니다. 복수예비가격과 업체별 선택 번호는 공개 자료에 없습니다.</p>
          </>
        ) : <p className="mt-3 text-sm text-ink-500">이 공고의 개찰 순위는 아직 받지 않았습니다.</p>}
      </section>
    </>
  );
}
