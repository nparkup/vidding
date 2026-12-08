"use client";

/**
 * 입찰 분석 화면의 공동주택·국방전자조달·누리장터 버전. 나라장터 화면과 같은 자리(최근 낙찰 결과·낙찰 공고 찾기·발주처 분석·
 * 업종별 분석·경쟁사 투찰 성향·계약현황)를 출처마다 공개된 자료로 만든다. 자료 형식·계산은 src/lib/srcAnalysis.ts.
 * 조회 건수: 기관(agency:{출처}.{id}) · 공고(bid:{출처}.{공고번호}) · 업체(corp:{출처}.{id}) 를 나라장터와 같은 방식으로 센다.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AnalysisGate, AnalysisUsageIntro } from "./AnalysisGate";
import { Tile, WinnersSort, type WinnersBy } from "./AgencyExplorer";
import { ListFind, MoreButton, useMoreList } from "./MoreList";
import { ColumnChart } from "@/components/charts/ColumnChart";
import { HBarList } from "@/components/charts/HBarList";
import { loadSiteJson } from "@/lib/useSiteJson";
import { rateText, won } from "@/lib/format";
import { SRC_LABEL, SRC_NOTE, corpIndex, corpOf, shortId, statsOf, type AptSaSummary, type SaContract, type SaCorp, type SaCorpLite, type SaFile, type SaRow, type SaStats, type Src } from "@/lib/srcAnalysis";

export type SaMode = "awards" | "find" | "agency" | "industry" | "rival" | "contract" | "prespec";
type AltSrc = Exclude<Src, "g2b">;

const dot = (d: string) => d.replace(/-/g, ".");
const safe = (s: string) => s.replace(/[^0-9A-Za-z-]/g, "").slice(0, 50);
const bidKey = (src: AltSrc, no: string) => `bid:${src}.${safe(no)}`;
/** 기관 이름 (공동주택은 단지) */
const agName = (src: AltSrc) => (src === "apt" ? "단지" : "발주기관");

/** 국방전자조달·누리장터 한 파일 / 공동주택 요약과 지역 파일 */
function useFile(src: AltSrc): SaFile | null | undefined {
  const [f, setF] = useState<SaFile | null | undefined>();
  useEffect(() => {
    if (src === "apt") return;
    let alive = true;
    (async () => {
      const d = await loadSiteJson<SaFile | null>(`src-analysis/${src}.json`);
      // 국방전자조달은 지난 해 줄을 1년씩 따로 둔다: 함께 받아 합친다
      if (d?.parts) {
        const more = await Promise.all(Array.from({ length: d.parts }, (_, i) => loadSiteJson<SaRow[]>(`src-analysis/${src}-p${i}.json`).catch(() => [] as SaRow[])));
        return { ...d, rows: [...d.rows, ...more.flatMap((x) => x ?? [])] };
      }
      return d;
    })().then((d) => alive && setF(d)).catch(() => alive && setF(null));
    return () => { alive = false; };
  }, [src]);
  return f;
}
function useAptSummary(on: boolean): AptSaSummary | null | undefined {
  const [s, setS] = useState<AptSaSummary | null | undefined>();
  useEffect(() => {
    if (!on) return;
    let alive = true;
    loadSiteJson<AptSaSummary | null>("src-analysis/apt.json").then((d) => alive && setS(d)).catch(() => alive && setS(null));
    return () => { alive = false; };
  }, [on]);
  return s;
}
function useAptRegion(i: number | null): SaRow[] | undefined {
  const [rows, setRows] = useState<SaRow[] | undefined>();
  useEffect(() => {
    if (i === null) { setRows(undefined); return; }
    let alive = true;
    setRows(undefined);
    loadSiteJson<SaRow[]>(`src-analysis/apt-r${i}.json`).then((d) => alive && setRows(d ?? [])).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [i]);
  return rows;
}

/** 주소 값 바꾸기 (출처는 그대로) */
function useQuery() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) if (v) p.set(k, v); else p.delete(k);
    router.push(`${path}?${p.toString()}`, { scroll: false });
  };
  return { get: (k: string) => sp.get(k) ?? "", set };
}

export function SrcAnalysisView({ src, mode }: { src: AltSrc; mode: SaMode }) {
  const file = useFile(src);
  const apt = useAptSummary(src === "apt");
  const data = src === "apt" ? apt : file;
  if (mode === "prespec") return <Note src={src} text={`사전규격 공개는 나라장터 절차입니다. ${SRC_LABEL[src]}에는 사전규격 공개 자료가 없어 이 화면은 나라장터만 제공합니다.`} />;
  if (data === undefined) return <div className="container-x py-8"><div className="card h-40 animate-pulse" /></div>;
  if (data === null || (src !== "apt" ? !(data as SaFile).rows.length : !(data as AptSaSummary).total)) return <Note src={src} text={`${SRC_LABEL[src]} 분석 자료를 아직 만들지 못했습니다. 다음 정기 배포 때 채워집니다.`} />;
  const range = `${dot(data.from)}~${dot(data.to)}`;
  return (
    <div className="container-x space-y-4 py-6 sm:py-8">
      <p className="rounded-xl bg-paper px-4 py-3 text-sm text-ink-600">
        <b className="text-ink">{SRC_LABEL[src]}</b> · 자료 기간 {range} · {SRC_NOTE[src]}
      </p>
      {mode === "awards" && <RecentView src={src} file={file} apt={apt} />}
      {mode === "find" && <FindView src={src} file={file} apt={apt} />}
      {mode === "agency" && <AgencyView src={src} file={file} apt={apt} />}
      {mode === "industry" && <IndustryView src={src} file={file} apt={apt} />}
      {mode === "rival" && <RivalView src={src} file={file} apt={apt} />}
      {mode === "contract" && <ContractView src={src} file={file} />}
    </div>
  );
}

function Note({ src, text }: { src: AltSrc; text: string }) {
  return (
    <div className="container-x py-6 sm:py-8">
      <div className="card p-6">
        <p className="font-bold">{SRC_LABEL[src]}</p>
        <p className="mt-2 text-sm text-ink-600">{text}</p>
      </div>
    </div>
  );
}

type Props = { src: AltSrc; file: SaFile | null | undefined; apt: AptSaSummary | null | undefined };

/* ---------- 낙찰 한 줄 (누르면 개찰 순위·응찰 업체 펼침) ---------- */

function RowCard({ src, r, showAgency = true }: { src: AltSrc; r: SaRow; showAgency?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`rounded-2xl border bg-white transition ${open ? "border-mint" : "border-ink-100 hover:border-mint"}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="group grid w-full min-w-0 grid-cols-1 gap-3 p-4 text-left sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {r.fail ? <span className="chip border-coral/30 bg-coral-100/60 text-coral">{r.fail} {dot(r.d)}</span> : <span className="chip border-mint/30 bg-mint-100/60 text-mint-700">낙찰 {dot(r.d)}</span>}
            <span className="chip">{r.cat}</span>
            {r.m && <span className="chip">{r.m}</span>}
            {(r.n ?? 0) > 0 && <span className="chip">{r.n!.toLocaleString()}곳 참가</span>}
            {r.rg && <span className="chip">{r.rg}</span>}
          </div>
          <p className="mt-2 text-[16px] font-semibold leading-snug group-hover:text-mint-600 [overflow-wrap:anywhere]">{r.t}</p>
          <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{[showAgency ? r.ag : "", r.w ? `낙찰 ${r.w}` : ""].filter(Boolean).join(" · ")}</p>
          <p className="mt-0.5 text-xs text-ink-400">공고번호 {r.no}</p>
        </div>
        <div className="sm:text-right">
          {r.fail ? <p className="text-sm font-semibold text-coral">{r.fail}</p> : r.a ? <p className="text-lg font-bold tabular-nums">{won(r.a)}</p> : <p className="text-sm text-ink-400">금액 없음</p>}
          {r.rate ? <p className="text-xs text-ink-400">1순위 투찰률 {rateText(r.rate)}</p> : null}
          <p className="mt-1 text-xs font-semibold text-mint-700">{open ? "접기" : src === "apt" ? "응찰 업체 보기" : "개찰 순위 보기"}</p>
        </div>
      </button>
      {open && (
        <div className="border-t border-ink-100 p-4 sm:p-5">
          <AnalysisGate k={bidKey(src, r.no)} title={r.t} noteClass="mb-3">
            <RowDetail src={src} r={r} />
          </AnalysisGate>
        </div>
      )}
    </div>
  );
}

function RowDetail({ src, r }: { src: AltSrc; r: SaRow }) {
  if (src === "apt") {
    return (
      <div className="text-sm">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile k="낙찰금액" v={r.a ? won(r.a) : "-"} wide />
          <Tile k="계약기간" v={r.s ? `${dot(r.s)}~${r.e ? dot(r.e) : ""}` : "-"} wide />
        </dl>
        {r.en?.length ? (
          <>
            <p className="mt-4 font-semibold">응찰 업체 {r.en.length}곳</p>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {r.en.map((n) => <li key={n} className={`chip ${n === r.w ? "border-mint bg-mint-50 font-bold text-mint-700" : ""}`}>{n}{n === r.w ? " · 낙찰" : ""}</li>)}
            </ul>
          </>
        ) : <p className="mt-4 text-ink-500">이 낙찰은 아직 응찰 업체를 조회하지 못했습니다. 응찰 업체는 최근 낙찰부터 매 배포마다 채워집니다.</p>}
        <p className="mt-3 text-xs text-ink-400">공동주택(K-apt)은 업체별 입찰가격과 순위를 공개하지 않아 낙찰 업체 외 금액은 없습니다.</p>
      </div>
    );
  }
  if (!r.rk?.length) return <p className="text-sm text-ink-500">이 공고는 개찰 순위가 공개되지 않았거나 아직 받지 못했습니다.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-sm">
        <thead><tr className="border-b border-ink-100 text-left text-xs text-ink-500"><th className="py-2 pr-2">순위</th><th className="py-2 pr-2">업체</th><th className="py-2 pr-2 text-right">투찰금액</th><th className="py-2 text-right">투찰률</th></tr></thead>
        <tbody>
          {r.rk.map(([rank, name, bizno, amount, rate]) => (
            <tr key={`${rank}-${name}`} className="border-b border-ink-100/60 last:border-0">
              <td className="py-2 pr-2 tabular-nums">{rank}</td>
              <td className="py-2 pr-2 font-semibold">{name}{bizno ? <span className="ml-1 text-xs font-normal text-ink-400">{bizno.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3")}</span> : null}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{amount ? won(amount) : "-"}</td>
              <td className="py-2 text-right tabular-nums">{rate ? rateText(rate) : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {(r.n ?? 0) > r.rk.length && <p className="mt-2 text-xs text-ink-400">참가 {r.n!.toLocaleString()}곳 중 상위 {r.rk.length}곳입니다.</p>}
      {src === "nuri" && <p className="mt-1 text-xs text-ink-400">투찰률은 투찰금액을 공고의 기준금액(없으면 배정예산)으로 나눈 값입니다.</p>}
    </div>
  );
}

function RowList({ src, rows, step = 20, showAgency = true, empty = "해당하는 낙찰이 없습니다." }: { src: AltSrc; rows: SaRow[]; step?: number; showAgency?: boolean; empty?: string }) {
  const [n, setN] = useState(step);
  useEffect(() => setN(step), [rows, step]);
  if (!rows.length) return <p className="text-sm text-ink-500">{empty}</p>;
  return (
    <>
      <div className="space-y-3">{rows.slice(0, n).map((r) => <RowCard key={r.id} src={src} r={r} showAgency={showAgency} />)}</div>
      <MoreButton left={rows.length - n} step={50} unit="건" onClick={() => setN((v) => v + 50)} />
    </>
  );
}

/** 업종·검색어로 거르기 */
function Filters({ cats, cat, setCat, q, setQ, placeholder }: { cats: string[]; cat: string; setCat: (c: string) => void; q: string; setQ: (v: string) => void; placeholder: string }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[220px_1fr]">
      <select className="input" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="업종">
        <option value="">전체 업종</option>
        {cats.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label="검색어" />
    </div>
  );
}

const match = (r: SaRow, q: string) => !q || [r.t, r.ag, r.no, r.w ?? ""].some((x) => x.toLowerCase().includes(q.toLowerCase()));

/* ---------- 최근 낙찰 결과 ---------- */

function RecentView({ src, file, apt }: Props) {
  const [cat, setCat] = useState("");
  const [q, setQ] = useState("");
  const base = useMemo(() => {
    if (src === "apt") return apt?.recent ?? [];
    const rows = file?.rows ?? [];
    const to = file?.to ?? "";
    const from = new Date(new Date(`${to}T00:00:00Z`).getTime() - 31 * 864e5).toISOString().slice(0, 10);
    return rows.filter((r) => r.d >= from);
  }, [src, file, apt]);
  const cats = useMemo(() => [...new Set(base.map((r) => r.cat))].sort(), [base]);
  const rows = base.filter((r) => (!cat || r.cat === cat) && match(r, q));
  const st = useMemo(() => statsOf(rows), [rows]);
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">최근 {src === "apt" ? "낙찰" : "개찰"} {rows.length.toLocaleString()}건 <span className="text-sm font-normal text-ink-400">{src === "apt" ? `가장 최근 ${base.length.toLocaleString()}건` : "최근 한 달"}</span></h2>
        <div className="mt-3"><Filters cats={cats} cat={cat} setCat={setCat} q={q} setQ={setQ} placeholder={`공고명·${agName(src)}·낙찰 업체·공고번호`} /></div>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile k="낙찰 건수" v={`${st.won.toLocaleString()}건`} sub={st.n > st.won ? `유찰 등 ${(st.n - st.won).toLocaleString()}건` : undefined} />
          <Tile k="낙찰금액 합계" v={won(st.amount)} wide />
          <Tile k={src === "apt" ? "평균 응찰 업체" : "평균 참가 업체"} v={st.bidders ? `${st.bidders}곳` : "-"} />
        </dl>
      </section>
      <AnalysisUsageIntro />
      <RowList src={src} rows={rows} />
    </>
  );
}

/* ---------- 낙찰 공고 찾기 ---------- */

function FindView({ src, file, apt }: Props) {
  const qs = useQuery();
  const [q, setQ] = useState(qs.get("q"));
  const [region, setRegion] = useState<number | null>(src === "apt" ? apt?.regions[0]?.[1] ?? 0 : null);
  const regionRows = useAptRegion(src === "apt" ? region : null);
  const pool = src === "apt" ? regionRows : file?.rows;
  const rows = useMemo(() => (q.trim().length >= 2 ? (pool ?? []).filter((r) => match(r, q.trim())) : []), [pool, q]);
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">지난 {src === "apt" ? "낙찰" : "개찰"} 찾기</h2>
        {src === "apt" && apt && (
          <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="지역">
            {apt.regions.map(([name, i, n]) => (
              <button key={i} type="button" aria-pressed={region === i} onClick={() => setRegion(i)} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${region === i ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
                {name} <span className="font-normal opacity-70">{n.toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}
        <input className="input mt-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`공고번호·공고명·${agName(src)}·낙찰 업체 (두 글자 이상)`} aria-label="검색어" />
        <p className="mt-2 text-xs text-ink-400">{src === "apt" ? "고른 지역의 최근 3개 연도 낙찰에서 찾습니다." : `${SRC_LABEL[src]} ${dot(file?.from ?? "")}부터의 개찰 결과에서 찾습니다.`}</p>
      </section>
      <AnalysisUsageIntro />
      {pool === undefined ? <div className="card h-24 animate-pulse" /> : q.trim().length >= 2 ? (
        <>
          <p className="text-sm text-ink-500">{rows.length.toLocaleString()}건</p>
          <RowList src={src} rows={rows} empty="찾는 공고가 없습니다." />
        </>
      ) : null}
    </>
  );
}

/* ---------- 집계 화면 (발주처·업종 공용) ---------- */

function StatsBlocks({ src, st, rows, agencyLinks }: { src: AltSrc; st: SaStats; rows?: SaRow[]; agencyLinks?: boolean }) {
  const [by, setBy] = useState<WinnersBy>("count");
  const winners = [...st.winners].sort((a, b) => (by === "amount" ? b[2] - a[2] : b[1] - a[1] || b[2] - a[2]));
  const months = st.months.slice(-24);
  return (
    <>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile k="낙찰 건수" v={`${st.won.toLocaleString()}건`} sub={st.n > st.won ? `전체 ${st.n.toLocaleString()}건 중` : undefined} />
        <Tile k="낙찰금액 합계" v={won(st.amount)} wide />
        {st.rate ? <Tile k="1순위 투찰률 가운데값" v={rateText(st.rate[0])} sub={`가운데 절반 ${rateText(st.rate[1])}~${rateText(st.rate[2])}`} /> : <Tile k="평균 낙찰금액" v={st.won ? won(st.amount / st.won) : "-"} wide={src === "apt"} />}
        <Tile k={src === "apt" ? "평균 응찰 업체" : "평균 참가 업체"} v={st.bidders ? `${st.bidders}곳` : "-"} />
      </dl>
      {months.length > 1 && (
        <section className="card p-6">
          <h3 className="font-bold">달마다 낙찰 건수</h3>
          <ColumnChart cols={months.map(([m, n, a]) => ({ key: m, label: `${Number(m.slice(5))}월`, value: n, tip: [`${m.slice(0, 4)}년 ${Number(m.slice(5))}월`, `${n.toLocaleString()}건`, won(a)] }))} fmt={(v) => `${v}`} ariaLabel="달마다 낙찰 건수" />
        </section>
      )}
      <div className={`grid gap-4 ${st.cats.length > 1 ? "lg:grid-cols-2" : ""}`}>
        <section className="card min-w-0 p-6">
          <h3 className="font-bold">낙찰방법별</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-ink-100 text-left text-xs text-ink-500"><th className="py-2 pr-2">낙찰방법</th><th className="py-2 pr-2 text-right">건수</th>{src !== "apt" && <th className="py-2 pr-2 text-right">평균 1순위 투찰률</th>}<th className="py-2 text-right">평균 참가</th></tr></thead>
              <tbody>{st.methods.slice(0, 8).map(([m, n, rate, b]) => (
                <tr key={m} className="border-b border-ink-100/60 last:border-0"><td className="py-2 pr-2">{m}</td><td className="py-2 pr-2 text-right tabular-nums">{n.toLocaleString()}</td>{src !== "apt" && <td className="py-2 pr-2 text-right tabular-nums">{rate ? rateText(rate) : "-"}</td>}<td className="py-2 text-right tabular-nums">{b ? `${b}곳` : "-"}</td></tr>
              ))}</tbody>
            </table>
          </div>
        </section>
        {st.cats.length > 1 && (
          <section className="card min-w-0 p-6">
            <h3 className="font-bold">업종별 낙찰</h3>
            <HBarList rows={st.cats.slice(0, 10).map(([c, n, a]) => ({ label: c, value: n, text: `${n.toLocaleString()}건 · ${won(a)}` }))} />
          </section>
        )}
      </div>
      <section className="card p-6">
        <h3 className="font-bold">1순위 투찰률 분포</h3>
        {st.rateBins ? (
          <>
            <ColumnChart cols={st.rateBins.map(([b, n]) => ({ key: String(b), label: `${b}`, value: n, tip: [`${b}~${b + 0.5}%`, `${n.toLocaleString()}건`] }))} fmt={(v) => `${v}`} ariaLabel="1순위 투찰률 분포" />
            <p className="mt-2 text-xs text-ink-400">0.5%p 구간마다 1순위 투찰률 건수입니다.{src === "nuri" ? " 누리장터 투찰률은 1순위 투찰금액 ÷ 기준금액(없으면 배정예산)입니다." : ""}</p>
          </>
        ) : <p className="mt-2 text-sm text-ink-500">{src === "apt" ? "공동주택(K-apt)은 업체별 입찰가격과 예정가격을 공개하지 않아 투찰률·사정율 분포를 제공하지 않습니다." : "투찰률이 공개된 낙찰이 적어 분포를 그리지 않았습니다."}</p>}
      </section>
      <section className="card p-6">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <h3 className="font-bold">낙찰받은 업체 순위</h3>
          <WinnersSort by={by} setBy={setBy} />
        </div>
        {winners.length ? <HBarList rows={winners.slice(0, 20).map(([n, c, a], i) => ({ label: `${i + 1}. ${n}`, value: by === "amount" ? a : c, text: by === "amount" ? `${won(a)} · ${c.toLocaleString()}건` : `${c.toLocaleString()}건 · ${won(a)}` }))} />
          : <p className="mt-2 text-sm text-ink-500">{src === "apt" ? "응찰 업체를 조회한 낙찰이 아직 없습니다. 최근 낙찰부터 매 배포마다 채워집니다." : "낙찰 업체 자료가 없습니다."}</p>}
        {src === "apt" && winners.length > 0 && <p className="mt-2 text-xs text-ink-400">공동주택 낙찰 업체는 응찰 업체를 조회한 낙찰만 셉니다.</p>}
      </section>
      {agencyLinks && st.agencies.length > 0 && (
        <section className="card p-6">
          <h3 className="font-bold">주요 {agName(src)}</h3>
          <HBarList rows={st.agencies.slice(0, 15).map(([id, n, c, a]) => ({ label: n, value: c, text: `${c.toLocaleString()}건 · ${won(a)}`, href: `/analysis/agency?src=${src}&id=${encodeURIComponent(id)}` }))} />
        </section>
      )}
      {st.regions && st.regions.length > 1 && (
        <section className="card p-6">
          <h3 className="font-bold">지역별 낙찰</h3>
          <HBarList rows={st.regions.slice(0, 17).map(([r, n]) => ({ label: r, value: n, text: `${n.toLocaleString()}건` }))} />
        </section>
      )}
      {rows && (
        <section className="space-y-3">
          <h3 className="font-bold">낙찰 목록 <span className="text-sm font-normal text-ink-400">{rows.length.toLocaleString()}건</span></h3>
          <RowList src={src} rows={rows} showAgency={!!agencyLinks} />
        </section>
      )}
    </>
  );
}

/* ---------- 발주처 분석 ---------- */

function AgencyView({ src, file, apt }: Props) {
  const qs = useQuery();
  const id = qs.get("id");
  const list: [string, string, string, number, number][] = useMemo(() => {
    if (src === "apt") return apt?.agencies ?? [];
    const m = new Map<string, [string, string, string, number, number]>();
    for (const r of file?.rows ?? []) { const v = m.get(r.agId) ?? [r.agId, r.ag, "", 0, 0]; v[3]++; v[4] += r.fail ? 0 : r.a ?? 0; m.set(r.agId, v); }
    return [...m.values()].sort((a, b) => b[3] - a[3]);
  }, [src, file, apt]);
  const picked = list.find((x) => x[0] === id);
  const regionIdx = src === "apt" && picked ? apt?.regions.find(([n]) => n === (picked[2] || "기타"))?.[1] ?? null : null;
  const regionRows = useAptRegion(regionIdx);
  const rows = useMemo(() => (picked ? (src === "apt" ? regionRows : file?.rows)?.filter((r) => r.agId === picked[0]) : undefined), [picked, src, regionRows, file]);
  const m = useMoreList(list, (x) => `${x[1]} ${x[2]}`, 30);
  if (picked) {
    return (
      <>
        <button type="button" onClick={() => qs.set({ id: null })} className="text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">{agName(src)} 목록으로</button>
        <section className="card p-6">
          <h2 className="text-xl font-extrabold [overflow-wrap:anywhere]">{picked[1]}</h2>
          <p className="mt-1 text-sm text-ink-500">{[SRC_LABEL[src], picked[2], `낙찰 ${picked[3].toLocaleString()}건`].filter(Boolean).join(" · ")}</p>
        </section>
        <AnalysisGate k={`agency:${src}.${safe(picked[0])}`} title={picked[1]}>
          {rows === undefined ? <div className="card h-40 animate-pulse" /> : <div className="space-y-4"><StatsBlocks src={src} st={statsOf(rows)} rows={rows} /></div>}
        </AnalysisGate>
      </>
    );
  }
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">{agName(src)} {list.length.toLocaleString()}곳 <span className="text-sm font-normal text-ink-400">낙찰 많은 순</span></h2>
        <ListFind id="sa-ag-q" q={m.q} setQ={m.setQ} placeholder={`${agName(src)} 이름${src === "apt" ? "·지역" : ""}으로 찾기`} />
        <ul className="mt-3 divide-y divide-ink-100">
          {m.visible.map(({ row: [aid, name, rg, n, a] }) => (
            <li key={aid}>
              <button type="button" onClick={() => qs.set({ id: aid })} className="group flex w-full min-w-0 items-baseline justify-between gap-3 py-2.5 text-left">
                <span className="min-w-0 font-semibold group-hover:text-mint-700 [overflow-wrap:anywhere]">{name}{rg ? <span className="ml-1.5 text-xs font-normal text-ink-400">{rg}</span> : null}</span>
                <span className="shrink-0 text-xs tabular-nums text-ink-500">{n.toLocaleString()}건 · {won(a)}</span>
              </button>
            </li>
          ))}
        </ul>
        {m.searching && !m.matched && <p className="mt-2 text-sm text-ink-500">찾는 {agName(src)}이 없습니다.</p>}
        <MoreButton left={m.left} step={m.step} onClick={m.more} />
      </section>
      <AnalysisUsageIntro />
    </>
  );
}

/* ---------- 업종별 분석 ---------- */

function IndustryView({ src, file, apt }: Props) {
  const qs = useQuery();
  const cat = qs.get("cat");
  const cats: [string, number, number][] = useMemo(() => (src === "apt" ? apt?.all.cats ?? [] : statsOf(file?.rows ?? []).cats), [src, file, apt]);
  const rows = useMemo(() => (src === "apt" ? apt?.recent.filter((r) => r.cat === cat) : file?.rows.filter((r) => r.cat === cat)), [src, file, apt, cat]);
  const st = useMemo(() => (src === "apt" ? apt?.cats[cat] : rows ? statsOf(rows) : undefined), [src, apt, cat, rows]);
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">업종 고르기</h2>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="업종">
          {cats.map(([c, n]) => (
            <button key={c} type="button" aria-pressed={c === cat} onClick={() => qs.set({ cat: c === cat ? null : c })} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${c === cat ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
              {c} <span className="font-normal opacity-70">{n.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </section>
      {cat && st ? (
        <div className="space-y-4">
          <StatsBlocks src={src} st={st} agencyLinks />
          {rows && rows.length > 0 && (
            <section className="space-y-3">
              <h3 className="font-bold">최근 낙찰 <span className="text-sm font-normal text-ink-400">{rows.length.toLocaleString()}건{src === "apt" ? " (전체 최근 낙찰 중 이 업종)" : ""}</span></h3>
              <RowList src={src} rows={rows} />
            </section>
          )}
        </div>
      ) : (
        <section className="card p-6">
          <h3 className="font-bold">업종 한눈에 보기</h3>
          <HBarList rows={cats.map(([c, n, a]) => ({ label: c, value: n, text: `${n.toLocaleString()}건 · ${won(a)}`, onToggle: () => qs.set({ cat: c }) }))} />
        </section>
      )}
    </>
  );
}

/* ---------- 경쟁사 투찰 성향 ---------- */

function RivalView({ src, file, apt }: Props) {
  const qs = useQuery();
  const cid = qs.get("cid");
  const [q, setQ] = useState("");
  const index: [string, string, string | undefined, number][] = useMemo(() => (src === "apt" ? (apt?.corps ?? []).map((c) => [c.name, c.name, undefined, c.bids] as [string, string, string | undefined, number]) : corpIndex(file?.rows ?? [])), [src, file, apt]);
  const found = cid ? index.find(([k]) => shortId(k) === cid) : undefined;
  const qq = q.trim().replace(/-/g, "").toLowerCase();
  const hits = qq.length >= 2 ? index.filter(([, name, bizno]) => name.toLowerCase().includes(qq) || (bizno ?? "").includes(qq)).slice(0, 30) : [];
  if (found) {
    return (
      <>
        <button type="button" onClick={() => qs.set({ cid: null })} className="text-sm font-semibold text-mint-700 underline-offset-2 hover:underline">다른 업체 찾기</button>
        <AnalysisGate k={`corp:${src}.${cid}`} title={found[1]}>
          {src === "apt" ? <AptCorpView src={src} c={apt!.corps.find((c) => c.name === found[0])!} /> : <CorpView src={src} c={corpOf(file!.rows, found[0])} />}
        </AnalysisGate>
      </>
    );
  }
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">업체 찾기</h2>
        <input className="input mt-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder={src === "d2b" ? "기업명 또는 사업자번호 (두 글자 이상)" : "기업명 (두 글자 이상)"} aria-label="업체" />
        <p className="mt-2 text-xs text-ink-400">{src === "apt" ? "공동주택 낙찰·응찰 업체에서 찾습니다. 응찰 업체는 조회한 낙찰만 담겨 있습니다." : `${SRC_LABEL[src]} 개찰 상위 5위에 든 업체에서 찾습니다.`}</p>
        {hits.length > 0 && (
          <ul className="mt-3 divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-100">
            {hits.map(([k, name, bizno, n]) => (
              <li key={k}>
                <button type="button" onClick={() => qs.set({ cid: shortId(k) })} className="flex w-full items-baseline justify-between gap-3 px-3 py-2 text-left hover:bg-paper">
                  <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{name}{bizno ? <span className="ml-1.5 text-xs font-normal text-ink-400">{bizno.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3")}</span> : null}</span>
                  <span className="shrink-0 text-xs text-ink-500">{n.toLocaleString()}건</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {qq.length >= 2 && !hits.length && <p className="mt-3 text-sm text-ink-500">찾는 업체가 없습니다.</p>}
      </section>
      <AnalysisUsageIntro />
      {!qq && (
        <section className="card p-6">
          <h3 className="font-bold">{src === "apt" ? "낙찰·응찰이 많은 업체" : "상위 순위에 자주 든 업체"}</h3>
          <HBarList rows={index.slice(0, 15).map(([k, name, , n]) => ({ label: name, value: n, text: `${n.toLocaleString()}건`, onToggle: () => qs.set({ cid: shortId(k) }) }))} />
        </section>
      )}
    </>
  );
}

function CorpView({ src, c }: { src: AltSrc; c: SaCorp | null }) {
  if (!c) return <p className="card p-6 text-sm text-ink-500">이 업체의 개찰 자료가 없습니다.</p>;
  const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };
  return (
    <div className="space-y-4">
      <section className="card p-6">
        <h2 className="text-xl font-extrabold [overflow-wrap:anywhere]">{c.name}</h2>
        <p className="mt-1 text-sm text-ink-500">{[SRC_LABEL[src], c.bizno?.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3")].filter(Boolean).join(" · ")}</p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile k="상위 5위에 든 공고" v={`${c.bids.toLocaleString()}건`} />
          <Tile k="1순위" v={`${c.wins.toLocaleString()}건`} sub={c.bids ? `${Math.round((c.wins / c.bids) * 100)}%` : undefined} />
          <Tile k="1순위 금액 합계" v={won(c.amount)} wide />
          <Tile k="1순위 투찰률 가운데값" v={c.winRates.length ? rateText(med(c.winRates)) : "-"} />
          <Tile k="투찰률 가운데값" v={c.rates.length ? rateText(med(c.rates)) : "-"} sub="상위 순위에 든 공고 기준" />
        </dl>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card min-w-0 p-6">
          <h3 className="font-bold">주요 발주기관</h3>
          <HBarList rows={c.agencies.map(([id, n, k]) => ({ label: n, value: k, text: `${k.toLocaleString()}건`, href: `/analysis/agency?src=${src}&id=${encodeURIComponent(id)}` }))} />
        </section>
        <section className="card min-w-0 p-6">
          <h3 className="font-bold">함께 상위에 든 업체</h3>
          {c.rivals.length ? <HBarList rows={c.rivals.map(([n, k]) => ({ label: n, value: k, text: `${k.toLocaleString()}회` }))} /> : <p className="mt-2 text-sm text-ink-500">없습니다.</p>}
        </section>
      </div>
      <section className="card p-6">
        <h3 className="font-bold">업종</h3>
        <HBarList rows={c.cats.map(([n, k]) => ({ label: n, value: k, text: `${k.toLocaleString()}건` }))} />
      </section>
      <section className="space-y-3">
        <h3 className="font-bold">참가한 공고 <span className="text-sm font-normal text-ink-400">{c.rows.length.toLocaleString()}건</span></h3>
        <RowList src={src} rows={c.rows} />
      </section>
    </div>
  );
}

function AptCorpView({ src, c }: { src: AltSrc; c: SaCorpLite | undefined }) {
  if (!c) return <p className="card p-6 text-sm text-ink-500">이 업체의 자료가 없습니다.</p>;
  return (
    <div className="space-y-4">
      <section className="card p-6">
        <h2 className="text-xl font-extrabold [overflow-wrap:anywhere]">{c.name}</h2>
        <p className="mt-1 text-sm text-ink-500">공동주택 · 최근 3개 연도</p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Tile k="응찰한 낙찰 공고" v={`${c.bids.toLocaleString()}건`} />
          <Tile k="낙찰" v={`${c.wins.toLocaleString()}건`} sub={c.bids ? `${Math.round((c.wins / c.bids) * 100)}%` : undefined} />
          <Tile k="낙찰금액 합계" v={won(c.amount)} wide />
        </dl>
        <p className="mt-3 text-xs text-ink-400">공동주택(K-apt)은 업체별 입찰가격을 공개하지 않아 투찰률은 제공되지 않습니다. 응찰은 응찰 업체를 조회한 낙찰만 셉니다.</p>
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card min-w-0 p-6">
          <h3 className="font-bold">자주 응찰한 단지</h3>
          <HBarList rows={c.agencies.map(([id, n, k]) => ({ label: n, value: k, text: `${k.toLocaleString()}건`, href: `/analysis/agency?src=apt&id=${encodeURIComponent(id)}` }))} />
        </section>
        <section className="card min-w-0 p-6">
          <h3 className="font-bold">업종 · 지역</h3>
          <HBarList rows={c.cats.map(([n, k]) => ({ label: n, value: k, text: `${k.toLocaleString()}건` }))} />
          <p className="mt-3 text-sm text-ink-600">{c.regions.map(([r, k]) => `${r} ${k}건`).join(" · ")}</p>
        </section>
      </div>
      <section className="space-y-3">
        <h3 className="font-bold">최근 낙찰</h3>
        <RowList src={src} rows={c.recent} empty="최근 낙찰이 없습니다." />
      </section>
    </div>
  );
}

/* ---------- 계약현황 ---------- */

function ContractView({ src, file }: { src: AltSrc; file: SaFile | null | undefined }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  if (src === "apt") {
    return (
      <section className="card p-6">
        <p className="text-sm text-ink-600">공동주택(K-apt)은 계약 공개 자료 대신 낙찰 결과에 계약기간과 낙찰금액을 싣습니다. <Link href="/awards?src=apt" className="font-semibold text-mint-700 underline underline-offset-2">최근 낙찰 결과</Link>에서 공고를 누르면 계약기간을 볼 수 있습니다.</p>
      </section>
    );
  }
  const all = file?.contracts ?? [];
  const cats = [...new Set(all.map((c) => c.cat).filter((x): x is string => !!x))].sort();
  const rows = all.filter((c) => (!cat || c.cat === cat) && (!q || [c.t, c.ag, c.corp ?? "", c.no].some((x) => x.toLowerCase().includes(q.toLowerCase()))));
  return (
    <>
      <section className="card p-6">
        <h2 className="font-bold">최근 한 달 계약 {rows.length.toLocaleString()}건</h2>
        <div className="mt-3"><Filters cats={cats} cat={cat} setCat={setCat} q={q} setQ={setQ} placeholder="계약명·발주기관·계약 업체·계약번호" /></div>
      </section>
      <ContractList rows={rows} />
    </>
  );
}

function ContractList({ rows }: { rows: SaContract[] }) {
  const [n, setN] = useState(30);
  if (!rows.length) return <p className="text-sm text-ink-500">해당하는 계약이 없습니다.</p>;
  return (
    <>
      <div className="space-y-3">
        {rows.slice(0, n).map((c) => (
          <div key={c.no} className="grid min-w-0 grid-cols-1 gap-2 rounded-2xl border border-ink-100 bg-white p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
            <div className="min-w-0">
              <div className="flex flex-wrap gap-1.5">
                {c.d && <span className="chip border-mint/30 bg-mint-100/60 text-mint-700">계약 {dot(c.d)}</span>}
                {c.cat && <span className="chip">{c.cat}</span>}
                {c.m && <span className="chip">{c.m}</span>}
              </div>
              <p className="mt-2 font-semibold leading-snug [overflow-wrap:anywhere]">{c.t}</p>
              <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">{[c.ag, c.corp ? `계약 ${c.corp}` : "", c.period ?? ""].filter(Boolean).join(" · ")}</p>
              <p className="mt-0.5 text-xs text-ink-400">계약번호 {c.no}</p>
            </div>
            <div className="sm:text-right">
              {c.a ? <p className="text-lg font-bold tabular-nums">{won(c.a)}</p> : <p className="text-sm text-ink-400">금액 없음</p>}
              {c.planned ? <p className="text-xs text-ink-400">예정가격 {won(c.planned)}{c.rate ? ` (낙찰률 ${rateText(c.rate)})` : ""}</p> : null}
            </div>
          </div>
        ))}
      </div>
      <MoreButton left={rows.length - n} step={50} unit="건" onClick={() => setN((v) => v + 50)} />
    </>
  );
}
