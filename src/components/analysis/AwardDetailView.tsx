"use client";

import { MemberOnlyNotice } from "@/components/MemberOnlyNotice";
import Link from "next/link";
import { AnalysisGate } from "./AnalysisGate";
import { bidUseKey } from "@/lib/analysisUsage";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { AgencyLogo } from "@/components/AgencyLogo";
import { METHOD_NAME, type AgencyRow, type MethodCode } from "@/lib/awards/analysis";
import type { AgencySummary } from "@/lib/awards/agency";
import type { AgencyRecentFile } from "@/lib/awards/agencyRecent";
import { readFail, type FailLink } from "@/lib/awards/failLink";
import { agencyBackHref } from "@/lib/agencyReturn";
import type { OpeningDetail, OpeningRow } from "@/lib/awards/opening";
import { won } from "@/lib/format";
import { FIND_RETURN, asNoticeNo, type FindRow } from "@/lib/awards/find";
import { findByNo } from "@/lib/awards/findClient";
import { SrcAwardDetail } from "./SrcAwardViews";
import { srcOf } from "@/lib/srcAnalysis";

const STATIC = process.env.NEXT_PUBLIC_STATIC_SITE === "1";
const BASE = STATIC ? process.env.NEXT_PUBLIC_BASE_PATH ?? "" : "";
const API = STATIC ? process.env.NEXT_PUBLIC_CORP_API ?? "" : "";
const pct = (n: number, d = 3) => `${(Math.round(n * 10 ** d) / 10 ** d).toFixed(d)}%`;
const g2bUrl = (no: string, ord: string) => `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${no}&bidPbancOrd=${ord}`;
const PAGE = 50;

/** 화면이 쓰는 낙찰 기본 정보 (최근 1년 자료 또는 발주처 요약의 최근 낙찰에서) */
interface Base {
  no: string; title: string; date: string; biz: string; method: MethodCode; amount: number; rate: number; bidders: number; winner: string;
  price?: number; base?: number; plnprc?: number; lwlt?: number; wr?: number; top?: AgencyRow[14]; wrg?: string; basis?: string; drawn?: number[];
  /** 차수 (낙찰 공고 찾기 자료에만) */ ord?: string;
}

function fromRow(r: AgencyRow): Base {
  return { no: r[0], title: r[1], date: r[2], biz: r[3], amount: r[4], rate: r[5], bidders: r[6], method: r[7], price: r[8], base: r[9], plnprc: r[10], lwlt: r[11], winner: r[12], wr: r[13], top: r[14], wrg: r[16], basis: r[17], drawn: r[18] };
}

/** 낙찰 상세: /awards/view?agency=수요기관id&no=공고번호, 유찰 상세: /awards/view?fail=1&no=…(src/lib/awards/failLink.ts) */
export function AwardDetailView() {
  const sp = useSearchParams();
  const src = srcOf(sp.get("src"));
  if (src !== "g2b") return <SrcAwardDetail key={`${src}-${sp.get("no")}`} src={src} />;
  const fail = readFail(sp);
  if (fail) return <FailDetail key={`${fail.no}-${fail.ord}`} f={fail} />;
  // 기관 없이 공고번호만: 낙찰 공고 찾기(/awards/find)에서 온 것
  // from=recent: 최근 낙찰 결과 카드의 '낙찰 상세 보기'에서 온 것 (돌아가기를 최근 낙찰 결과로)
  if (!sp.get("agency")) return <FindDetail key={sp.get("no") ?? ""} no={(sp.get("no") ?? "").replace(/[^0-9A-Za-z-]/g, "")} fromRecent={sp.get("from") === "recent"} />;
  return <AwardDetail sp={sp} />;
}

/** 낙찰 공고 찾기로 돌아갈 주소: 마지막 검색 조건 (브라우저에서만 읽는다) */
function useFindBack() {
  const [href, setHref] = useState("/awards/find");
  useEffect(() => { try { const v = sessionStorage.getItem(FIND_RETURN); if (v?.startsWith("/awards/find")) setHref(v); } catch { /* 없으면 첫 화면 */ } }, []);
  return { href, label: "낙찰 공고 찾기로" };
}

/** 낙찰 공고 찾기의 상세: 공고번호로 찾기 색인에서 줄을 받아 낙찰 상세(또는 유찰 상세)로 */
function FindDetail({ no, fromRecent }: { no: string; fromRecent?: boolean }) {
  const findBack = useFindBack();
  const back = fromRecent ? { href: "/awards", label: "최근 낙찰 결과로" } : findBack;
  const [r, setR] = useState<FindRow | null | undefined>();
  useEffect(() => {
    const n = asNoticeNo(no);
    if (!n) { setR(null); return; }
    let alive = true;
    findByNo(n).then((x) => alive && setR(x)).catch(() => alive && setR(null));
    return () => { alive = false; };
  }, [no]);
  if (r === undefined) return <div className="container-x py-10"><div className="card h-60 animate-pulse" /></div>;
  if (r === null) {
    return (
      <div className="container-x py-10">
        <MemberOnlyNotice what="공고번호로 낙찰 정보 찾기는" className="mb-4" />
        <p className="card p-6 text-sm text-ink-500">이 공고의 낙찰 정보를 찾지 못했습니다. {fromRecent ? "낙찰 정보는 매일 아침 모으니, 오늘 낙찰된 공고는 내일 다시 확인해 주세요." : "낙찰 공고 찾기에서 다시 골라 주세요."}</p>
        <Link href={back.href} className="btn-ghost mt-4">{back.label}</Link>
      </div>
    );
  }
  if (r[19] !== 0) {
    const [reason, text, rbid] = r[19];
    return <FailDetail f={{ no: r[0], ord: r[1], biz: r[5], title: r[2], date: r[4], reason, text, bidders: r[9], agency: r[3], rbid }} back={back} />;
  }
  const b: Base = { no: r[0], title: r[2], date: r[4], biz: r[5], method: (r[6] || "O") as MethodCode, amount: r[7], rate: r[8], bidders: r[9], winner: r[10],
    price: r[12], base: r[13], plnprc: r[14], lwlt: r[15], wr: r[16], wrg: r[17], basis: r[18], ord: r[1] };
  return <AwardBody b={b} agencyName={r[3]} back={back} gateKey={bidUseKey(b.no)} />;
}

function useOpening(no: string | undefined, biz: string | undefined) {
  const [open, setOpen] = useState<OpeningDetail | null | undefined>();
  useEffect(() => {
    if (!no) return;
    if (!API) { setOpen(null); return; }
    let alive = true;
    setOpen(undefined);
    fetch(`${API}?opening=${encodeURIComponent(no)}&biz=${encodeURIComponent(biz ?? "")}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: OpeningDetail | null) => alive && setOpen(d && Array.isArray(d.rows) ? d : null))
      .catch(() => alive && setOpen(null));
    return () => { alive = false; };
  }, [no, biz]);
  return open;
}

/** 유찰 공고 상세: 목록에서 넘겨받은 값 + 중계 서버의 개찰 참가 업체·복수예비가격 */
/** 돌아갈 발주처 주소: 저장 값은 브라우저에서만 읽는다 (정적 HTML 과 첫 그림을 맞추려고 effect 에서) */
function useBackHref(id: string) {
  const [href, setHref] = useState(`/analysis/agency?id=${id}`);
  useEffect(() => { if (id) setHref(agencyBackHref(id)); }, [id]);
  return href;
}

function FailDetail({ f, back: backOver }: { f: FailLink; back?: { href: string; label: string } }) {
  const backHref = useBackHref(f.agencyId ?? "");
  const open = useOpening(f.no, f.biz);
  const base = open?.base || 0;
  const plnprc = open?.plnprc || 0;
  const assess = base && plnprc ? (plnprc / base) * 100 : 0;
  const ord = open?.ord && open.ord !== "000" ? open.ord : f.ord;
  const rbid = open?.rbid && open.rbid !== "000" ? open.rbid : f.rbid;
  const bidders = open?.total || f.bidders || 0;
  const cells: [string, string, string?][] = [
    ["유찰 사유", f.reason || "-"],
    ["개찰일", f.date || "-"],
    ["참가업체", bidders ? `${bidders.toLocaleString()}곳` : f.reason.includes("단독") ? "1곳" : "-"],
    ["기초금액", base ? won(base) : "-"],
    ["예정가격", plnprc ? won(plnprc) : "-", assess ? `사정율 ${pct(assess, 4)}` : undefined],
  ];
  const back = backOver ?? (f.agencyId ? { href: backHref, label: "발주처 분석으로" } : { href: "/awards", label: "최근 낙찰 결과로" });
  const stub: Base = { no: f.no, title: f.title, date: f.date, biz: f.biz, method: "" as unknown as MethodCode, amount: 0, rate: 0, bidders, winner: "" };
  return (
    <div className="container-x space-y-6 py-8 sm:py-10">
      <AnalysisGate k={bidUseKey(f.no, f.agencyId || undefined)} title={f.title || undefined} noteClass="">
      <div className="flex flex-wrap gap-2">
        <Link href={back.href} className="btn-ghost btn-sm">{back.label}</Link>
      </div>
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          {f.biz && <span className="chip">{f.biz}</span>}
          <span className="chip border-coral/30 bg-coral-100/60 text-coral">유찰{f.reason ? ` · ${f.reason}` : ""}</span>
          {f.date && <span className="chip">개찰 {f.date}</span>}
          {rbid && rbid !== "000" && <span className="chip">재입찰 {Number(rbid)}회차</span>}
          {open?.basis && <span className="chip">적격심사 기준 {open.basis}</span>}
        </div>
        <h1 className="mt-3 text-xl font-extrabold leading-snug tracking-tight sm:text-2xl">{f.title || `공고번호 ${f.no}`}</h1>
        <p className="mt-2 text-sm text-ink-500">
          {f.agency && <><AgencyLogo name={f.agency} size={18} className="mr-1.5 -mt-0.5" />{f.agency} · </>}공고번호 {f.no}{ord !== "000" ? `-${ord}` : ""}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {cells.map(([k, v, sub]) => (
            <div key={k} className={`min-w-0 rounded-xl px-3 py-2 ${k === "유찰 사유" ? "bg-coral-100/60 ring-1 ring-coral/30" : "bg-paper"}`}>
              <dt className={`text-xs ${k === "유찰 사유" ? "font-semibold text-coral" : "text-ink-500"}`}>{k}</dt>
              <dd className={`mt-0.5 font-bold tabular-nums [overflow-wrap:anywhere] ${k === "유찰 사유" ? "text-coral" : ""}`}>{v}</dd>
              {sub && <dd className="text-xs text-ink-400">{sub}</dd>}
            </div>
          ))}
        </dl>
        {f.text && f.text !== f.reason && <p className="mt-3 rounded-xl border border-ink-100 px-3 py-2.5 text-sm"><span className="text-ink-400">개찰 결과</span> {f.text}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={g2bUrl(f.no, ord)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">나라장터에서 보기</a>
        </div>
      </section>

      {open === undefined || (open && open.rows.length > 0) ? <Ranks b={stub} open={open} /> : (
        <section className="card p-5 sm:p-6">
          <h2 className="font-bold">참가 업체 개찰 순위</h2>
          <p className="mt-2 text-sm text-ink-500">나라장터 공개 자료(낙찰정보서비스)에 이 유찰 공고의 업체별 투찰 내역이 없습니다. 유찰된 공고는 대부분 업체별 순위·투찰금액을 공개 자료로 내주지 않습니다.</p>
          <a href={g2bUrl(f.no, ord)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm mt-3">나라장터 개찰 결과 보기</a>
        </section>
      )}

      {open && open.prices.length > 0 && <Prices prices={open.prices} base={base} />}
      </AnalysisGate>
    </div>
  );
}

function AwardDetail({ sp }: { sp: ReturnType<typeof useSearchParams> }) {
  const agency = (sp.get("agency") ?? "").replace(/[^0-9a-z]/gi, "");
  const no = (sp.get("no") ?? "").replace(/[^0-9A-Za-z-]/g, "");
  const backHref = useBackHref(agency);
  const [b, setB] = useState<Base | null | undefined>();
  const [agencyName, setAgencyName] = useState("");

  useEffect(() => {
    if (!agency || !no) { setB(null); return; }
    let alive = true;
    setB(undefined);
    (async () => {
      const get = async <T,>(p: string) => { try { const r = await fetch(`${BASE}${p}`); return r.ok ? ((await r.json()) as T) : null; } catch { return null; } };
      const [rec, sum] = await Promise.all([get<AgencyRecentFile>(`/agency-recent/${agency}.json`), get<AgencySummary>(`/agency-data/${agency}.json`)]);
      if (!alive) return;
      if (sum) setAgencyName(sum.name);
      const row = rec?.rows.find((r) => r[0] === no);
      if (row) { setB(fromRow(row)); return; }
      const s = sum?.recent.find((r) => r[0] === no);
      setB(s ? { no: s[0], title: s[1], date: s[2], biz: s[3], method: s[4], amount: s[5], rate: s[6], bidders: s[7], winner: s[8] } : null);
    })();
    return () => { alive = false; };
  }, [agency, no]);

  if (b === undefined) return <div className="container-x py-10"><div className="card h-60 animate-pulse" /></div>;
  if (b === null) {
    return (
      <div className="container-x py-10">
        <p className="card p-6 text-sm text-ink-500">이 낙찰 정보를 찾지 못했습니다. 발주처 분석의 최근 낙찰에서 다시 골라 주세요.</p>
        <Link href="/analysis/agency" className="btn-ghost mt-4">발주처 분석으로</Link>
      </div>
    );
  }

  return <AwardBody b={b} agencyName={agencyName} back={{ href: backHref, label: "발주처 분석으로" }} gateKey={bidUseKey(b.no, agency)} />;
}

function AwardBody({ b, agencyName, back, gateKey }: { b: Base; agencyName: string; back: { href: string; label: string }; gateKey: string }) {
  const open = useOpening(b.no, b.biz);
  const base = open?.base || b.base || 0;
  const plnprc = open?.plnprc || b.plnprc || 0;
  const assess = base && plnprc ? (plnprc / base) * 100 : 0;
  const basis = open?.basis || b.basis || "";
  const ord = open?.ord ?? b.ord ?? "000";
  const cells: [string, string, string?][] = [
    ["낙찰금액", b.amount > 100 ? won(b.amount) : "-", b.rate ? `낙찰률 ${pct(b.rate)}` : undefined],
    ["기초금액", base ? won(base) : "-"],
    ["예정가격", plnprc ? won(plnprc) : "-", assess ? `사정율 ${pct(assess, 4)}` : undefined],
    ["추정가격", b.price ? won(b.price) : "-"],
    ["낙찰하한 금액", b.lwlt && base ? won(Math.round((base * b.lwlt) / 100)) : "-", b.lwlt ? `낙찰하한율 ${pct(b.lwlt)} · 기초금액 기준` : undefined],
    ["참가업체", (open?.total || b.bidders) ? `${(open?.total || b.bidders).toLocaleString()}곳` : "-"],
  ];

  return (
    <div className="container-x space-y-6 py-8 sm:py-10">
      <AnalysisGate k={gateKey} title={b.title} noteClass="">
      <div className="flex flex-wrap gap-2">
        <Link href={back.href} className="btn-ghost btn-sm">{back.label}</Link>
      </div>

      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="chip">{b.biz}</span>
          <span className="chip">{METHOD_NAME[b.method] ?? "기타"}</span>
          <span className="chip">낙찰 {b.date}</span>
          {basis && <span className="chip">적격심사 기준 {basis}</span>}
        </div>
        <h1 className="mt-3 text-xl font-extrabold leading-snug tracking-tight sm:text-2xl">{b.title}</h1>
        <p className="mt-2 text-sm text-ink-500">
          {agencyName && <><AgencyLogo name={agencyName} size={18} className="mr-1.5 -mt-0.5" />{agencyName} · </>}공고번호 {b.no}{ord !== "000" ? `-${ord}` : ""}
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {cells.map(([k, v, sub]) => (
            <div key={k} className={`min-w-0 rounded-xl px-3 py-2 ${k === "낙찰금액" ? "bg-mint-100 ring-1 ring-mint-300" : "bg-paper"}`}>
              <dt className={`text-xs ${k === "낙찰금액" ? "font-semibold text-mint-700" : "text-ink-500"}`}>{k}</dt>
              <dd className={`mt-0.5 font-bold tabular-nums [overflow-wrap:anywhere] ${k === "낙찰금액" ? "text-mint-700" : ""}`}>{v}</dd>
              {sub && <dd className={`text-xs ${k === "낙찰금액" ? "text-mint-700/80" : "text-ink-400"}`}>{sub}</dd>}
            </div>
          ))}
        </dl>
        <div className="mt-3 rounded-xl border border-ink-100 px-3 py-2.5 text-sm">
          <span className="text-ink-400">낙찰업체</span> <span className="font-semibold">{b.winner || "-"}</span>
          {b.wrg && <span className="ml-1.5 text-xs text-ink-400">소재지 {b.wrg}</span>}
          {b.wr ? <span className="ml-1.5 text-xs text-ink-400">개찰 {b.wr}위</span> : null}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={g2bUrl(b.no, ord)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm">나라장터에서 보기</a>
        </div>
      </section>

      <Ranks b={b} open={open} />

      {open && open.prices.length > 0 && <Prices prices={open.prices} base={base} />}
      </AnalysisGate>
    </div>
  );
}

/** 개찰 참가 업체 전체 순위 (중계 서버). 못 받으면 저장해 둔 1~5위 */
function Ranks({ b, open }: { b: Base; open: OpeningDetail | null | undefined }) {
  const [q, setQ] = useState("");
  const [n, setN] = useState(PAGE);
  const rows = open?.rows ?? [];
  const shown = useMemo(() => {
    const k = q.trim();
    return k ? rows.filter((r) => r[1].includes(k) || r[2].includes(k.replace(/\D/g, "") || "\u0000")) : rows;
  }, [rows, q]);
  const scored = rows.some((r) => r[10] > 0 || r[11] > 0);
  const notes = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (r[5]) m.set(r[5], (m.get(r[5]) ?? 0) + 1);
    return [...m.entries()].sort((a, c) => c[1] - a[1]);
  }, [rows]);

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-bold">참가 업체 개찰 순위 {rows.length > 0 && <span className="text-sm font-normal text-ink-400">{rows.length.toLocaleString()}곳</span>}</h2>
        {rows.length > 10 && (
          <input className="input h-9 w-full text-sm sm:w-56" placeholder="업체명 또는 사업자번호" value={q} onChange={(e) => { setQ(e.target.value); setN(PAGE); }} aria-label="참가 업체 찾기" />
        )}
      </div>
      {open === undefined && <p className="mt-3 text-sm text-ink-400">나라장터 개찰 결과를 불러오는 중…</p>}
      {open !== undefined && rows.length === 0 && (
        b.top && b.top.length > 0 ? (
          <>
            <p className="mt-2 text-xs text-ink-500">지금은 전체 참가 업체를 불러오지 못해 받아 둔 1~5위만 보여 드립니다.</p>
            <ol className="mt-2 divide-y divide-ink-100 text-sm">
              {b.top.map(([name, rate, amount], i) => (
                <li key={`${i}-${name}`} className="flex min-w-0 flex-wrap gap-x-3 py-2">
                  <span className="w-10 shrink-0 text-ink-400">{i + 1}위</span>
                  <span className={`min-w-0 flex-1 ${name === b.winner ? "font-semibold" : ""}`}>{name}</span>
                  <span className="tabular-nums">{amount ? won(amount) : ""}{rate ? <span className="ml-1 text-xs text-ink-500">({pct(rate)})</span> : null}</span>
                </li>
              ))}
            </ol>
          </>
        ) : <p className="mt-3 text-sm text-ink-500">개찰 결과를 불러오지 못했습니다. 나라장터에서 확인해 주세요.</p>
      )}
      {notes.length > 0 && (
        <p className="mt-2 text-xs text-ink-500">{notes.map(([k, v]) => `${k} ${v.toLocaleString()}곳`).join(" · ")}</p>
      )}
      {rows.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="table-x min-w-[640px] text-sm">
            <thead className="text-xs text-ink-500">
              <tr><th className="py-1.5">순위</th><th>업체</th><th>투찰금액</th><th>투찰률</th><th>비고</th><th>선택 번호</th>{scored && <th>평가점수</th>}</tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {shown.slice(0, n).map((r) => <RankRow key={`${r[0]}-${r[2]}-${r[1]}`} r={r} win={r[1] === b.winner} scored={scored} />)}
            </tbody>
          </table>
        </div>
      )}
      {shown.length > n && <button type="button" className="btn-ghost mt-3 w-full" onClick={() => setN((v) => v + PAGE)}>더 보기 ({(shown.length - n).toLocaleString()}곳 남음)</button>}
      {open && open.total > rows.length && <p className="mt-2 text-xs text-ink-400">참가 {open.total.toLocaleString()}곳 중 {rows.length.toLocaleString()}곳만 받았습니다.</p>}
      {rows.length > 0 && <p className="mt-2 text-xs text-ink-400">나라장터 개찰 결과(낙찰정보서비스)를 그대로 옮겼습니다. 선택 번호는 업체가 투찰할 때 고른 복수예비가격 번호입니다.</p>}
    </section>
  );
}

function RankRow({ r, win, scored }: { r: OpeningRow; win: boolean; scored: boolean }) {
  const [rank, name, bizno, amount, rate, note, , d1, d2, price, tech, total] = r;
  return (
    <tr className={win ? "bg-mint-50" : ""}>
      <td className="whitespace-nowrap py-2 tabular-nums text-ink-500">{rank ? `${rank}위` : "-"}</td>
      <td className="min-w-0">
        {bizno ? <Link href={`/analysis/rival?bizno=${bizno}`} className="font-semibold hover:underline">{name}</Link> : <span className="font-semibold">{name}</span>}
        {win && <span className="ml-1.5 rounded bg-mint-100 px-1.5 py-0.5 text-[11px] font-semibold text-mint-700">낙찰</span>}
      </td>
      <td className="whitespace-nowrap tabular-nums">{amount ? won(amount) : "-"}</td>
      <td className="whitespace-nowrap tabular-nums">{rate ? pct(rate) : "-"}</td>
      <td className="text-xs">{note ? <span className="rounded bg-coral-100/60 px-1.5 py-0.5 text-coral">{note}</span> : <span className="text-ink-300">정상</span>}</td>
      <td className="whitespace-nowrap text-xs tabular-nums text-ink-500">{[d1, d2].filter(Boolean).join("·") || "-"}</td>
      {scored && <td className="whitespace-nowrap text-xs tabular-nums text-ink-500">{tech || price ? `기술 ${tech} · 가격 ${price}${total ? ` · 합계 ${total}` : ""}` : "-"}</td>}
    </tr>
  );
}

/** 복수예비가격 (기초금액 대비 %), 추첨된 번호 강조 */
function Prices({ prices, base }: { prices: [number, number, boolean][]; base: number }) {
  const picked = prices.filter((p) => p[2]);
  return (
    <section className="card p-5 sm:p-6">
      <h2 className="font-bold">복수예비가격 <span className="text-sm font-normal text-ink-400">{prices.length}개{picked.length ? ` · 추첨 ${picked.map((p) => p[0]).join("·")}번` : ""}</span></h2>
      <ol className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-5">
        {prices.map(([sno, v, on]) => (
          <li key={sno} className={`min-w-0 rounded-xl px-3 py-2 ${on ? "bg-mint-100 text-mint-700" : "bg-paper text-ink-700"}`}>
            <span className="block text-xs text-ink-400">{sno}번{on ? " 추첨" : ""}</span>
            <span className={`block tabular-nums [overflow-wrap:anywhere] ${on ? "font-semibold" : ""}`}>{won(v)}</span>
            {base > 0 && <span className="block text-xs tabular-nums text-ink-400">{pct((v / base) * 100, 4)}</span>}
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-ink-400">비율은 기초금액 대비입니다. 예정가격은 추첨된 예비가격의 평균입니다.</p>
    </section>
  );
}
