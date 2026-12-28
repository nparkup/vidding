"use client";

import { MemberOnlyNotice } from "@/components/MemberOnlyNotice";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnalysisUsageIntro } from "./AnalysisGate";
import { AwardRow } from "./AgencyExplorer";
import { METHOD_NAME } from "@/lib/awards/analysis";
import { FIND_RETURN, monthOfId, parseQuery, type FindMeta, type FindQuery, type FindRow } from "@/lib/awards/find";
import { candidates, collect, findReady, loadMeta } from "@/lib/awards/findClient";
import { useAnalysisSrc } from "./SourcePicker";
import { SrcAwardFinder } from "./SrcAwardViews";
import { isOther } from "@/lib/srcFiles";

const PAGE = 20;

type Per = "all" | "1" | "3" | "5";
type Res = "all" | "award" | "fail";
const PERIODS: [Per, string][] = [["all", "전체 기간"], ["1", "최근 1년"], ["3", "최근 3년"], ["5", "최근 5년"]];
// 기본은 낙찰만 (사용자 요청 2026-12-07). 유찰은 고를 때만
const RESULTS: [Res, string][] = [["award", "낙찰만"], ["all", "낙찰·유찰"], ["fail", "유찰만"]];
const BIZ = ["", "용역", "공사", "물품", "외자"];

const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const yearsAgo = (n: number) => { const t = kstToday(); return `${Number(t.slice(0, 4)) - n}${t.slice(4)}`; };

interface Cond { q: string; ag: string; biz: string; per: Per; res: Res }
interface Found { fq: FindQuery; ids: number[]; rows: FindRow[]; next: number; cond: Cond }

const readCond = (sp: { get(k: string): string | null }): Cond => ({
  q: (sp.get("q") ?? "").slice(0, 80),
  ag: (sp.get("ag") ?? "").slice(0, 60),
  biz: BIZ.includes(sp.get("biz") ?? "") ? sp.get("biz") ?? "" : "",
  per: (["all", "1", "3", "5"].includes(sp.get("per") ?? "") ? sp.get("per") : "all") as Per,
  res: (["all", "award", "fail"].includes(sp.get("res") ?? "") ? sp.get("res") : "award") as Res,
});
const condQuery = (c: Cond) => {
  const p = new URLSearchParams();
  if (c.q.trim()) p.set("q", c.q.trim());
  if (c.ag.trim()) p.set("ag", c.ag.trim());
  if (c.biz) p.set("biz", c.biz);
  if (c.per !== "all") p.set("per", c.per);
  if (c.res !== "award") p.set("res", c.res);
  return p.toString();
};

/** 낙찰 공고 찾기: 지난 공고를 공고번호·공고명·발주기관으로 찾아 낙찰 상세로. 다른 출처는 같은 화면(SrcAwardFinder) */
export function AwardFinder() {
  const src = useAnalysisSrc();
  return isOther(src) ? <SrcAwardFinder src={src} /> : <G2bAwardFinder />;
}

function G2bAwardFinder() {
  const sp = useSearchParams();
  const router = useRouter();
  const [meta, setMeta] = useState<FindMeta | null | undefined>();
  const [cond, setCond] = useState<Cond>(() => readCond(sp));
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [metaErr, setMetaErr] = useState("");
  const run = useRef(0);

  useEffect(() => {
    if (!findReady()) { setMeta(null); return; }
    // 로그인하지 않았으면 서버가 401을 돌려준다: '자료 준비 중' 대신 로그인 안내를 보인다
    loadMeta().then(setMeta).catch((e: Error) => { setMetaErr(e.message || ""); setMeta(null); });
  }, []);

  // 주소에 조건이 있으면 (상세에서 돌아왔을 때) 바로 찾는다
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !meta) return;
    started.current = true;
    const c = readCond(sp);
    if (c.q || c.ag) { setCond(c); void search(c); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta]);

  const keepOf = (c: Cond) => {
    const from = c.per === "all" ? "" : yearsAgo(Number(c.per));
    return (r: FindRow) => (!from || r[4] >= from) && (!c.biz || r[5] === c.biz) && (c.res === "all" || (c.res === "fail" ? r[19] !== 0 : r[19] === 0));
  };

  async function search(c: Cond) {
    if (!meta) return;
    const fq = parseQuery(c.q, c.ag);
    const my = ++run.current;
    setErr("");
    if (!fq.no && !fq.words.length && fq.agency.length < 2) {
      setFound(null);
      setErr(fq.dropped.length ? "공고명은 두 글자 이상 넣어 주세요." : "공고번호, 공고명 또는 발주기관을 넣어 주세요.");
      return;
    }
    const qs = condQuery(c);
    router.replace(`/awards/find${qs ? `?${qs}` : ""}`, { scroll: false });
    try { sessionStorage.setItem(FIND_RETURN, `/awards/find${qs ? `?${qs}` : ""}`); } catch { /* 저장 못 해도 찾기는 된다 */ }
    setBusy(true);
    try {
      let ids = await candidates(fq, meta);
      if (c.per !== "all") { const ym = yearsAgo(Number(c.per)).slice(0, 7); ids = ids.filter((id) => monthOfId(id) >= ym); }
      const { rows, next } = await collect(ids, 0, fq, keepOf(c), PAGE);
      if (my !== run.current) return;
      setFound({ fq, ids, rows, next, cond: c });
    } catch (e) {
      if (my === run.current) setErr((e as Error).message || "찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
    } finally {
      if (my === run.current) setBusy(false);
    }
  }

  async function more() {
    if (!found) return;
    const my = run.current;
    setBusy(true);
    try {
      const { rows, next } = await collect(found.ids, found.next, found.fq, keepOf(found.cond), PAGE);
      if (my === run.current) setFound({ ...found, rows: [...found.rows, ...rows], next });
    } catch (e) {
      setErr((e as Error).message);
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
    const member = metaErr.includes("로그인");
    return (
      <div className="container-x py-8">
        {member && <MemberOnlyNotice what="낙찰 공고 찾기는" className="mb-4" />}
        <div className="card p-6 text-sm text-ink-500">{member ? "로그인하면 나라장터 10년치 낙찰·유찰 공고를 찾을 수 있습니다." : metaErr && !metaErr.includes("받지 못") ? metaErr : "낙찰 공고 검색 자료를 준비하고 있습니다. 매일 아침 낙찰 자료를 모은 뒤 만들어지니 잠시 뒤 다시 들러 주세요."}</div>
      </div>
    );
  }

  const left = found ? found.ids.length - found.next : 0;
  return (
    <div className="container-x py-8">
      <MemberOnlyNotice what="낙찰 공고 찾기는" className="mb-4" />
      <AnalysisUsageIntro className="mb-4" />
      <form className="card grid grid-cols-1 gap-3 p-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto] sm:items-end sm:p-5" onSubmit={(e) => { e.preventDefault(); void search(cond); }}>
        <label className="min-w-0">
          <span className="label">공고명 또는 공고번호</span>
          <input className="input" placeholder="예: 청사 청소용역, R26BK01838374" value={cond.q} onChange={(e) => set("q", e.target.value)} enterKeyHint="search" />
        </label>
        <label className="min-w-0">
          <span className="label">발주기관 (수요기관)</span>
          <input className="input" placeholder="예: 강남구, 한국도로공사" value={cond.ag} onChange={(e) => set("ag", e.target.value)} enterKeyHint="search" />
        </label>
        <button type="submit" className="btn-primary h-11 w-full sm:w-28" disabled={busy}>{busy && !found ? "찾는 중…" : "검색"}</button>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:col-span-3">
          <select className="input w-auto py-1.5 text-sm" value={cond.biz} onChange={(e) => set("biz", e.target.value, true)} aria-label="업무">
            {BIZ.map((b) => <option key={b} value={b}>{b || "업무 전체"}</option>)}
          </select>
          <select className="input w-auto py-1.5 text-sm" value={cond.per} onChange={(e) => set("per", e.target.value as Per, true)} aria-label="기간">
            {PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <div className="inline-flex overflow-hidden rounded-full border border-ink-100 text-sm" role="group" aria-label="결과 구분">
            {RESULTS.map(([k, l]) => (
              <button key={k} type="button" onClick={() => set("res", k, true)} aria-pressed={cond.res === k}
                className={`px-3.5 py-1.5 font-semibold ${cond.res === k ? "bg-mint text-white" : "bg-white text-ink-500"}`}>{l}</button>
            ))}
          </div>
        </div>
      </form>

      {err && <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-coral">{err}</p>}

      {!found && !err && (
        <div className="card mt-4 p-5 text-sm leading-relaxed text-ink-500 sm:p-6">
          <p className="font-semibold text-ink">나라장터 {Object.keys(meta.months).sort()[0]?.slice(0, 4) ?? ""}년부터 지금까지 낙찰 {meta.awards.toLocaleString()}건, 유찰 {meta.fails.toLocaleString()}건에서 찾습니다.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>공고번호를 넣으면 그 공고 하나를 바로 찾습니다. 차수(-000)는 빼도 됩니다.</li>
            <li>공고명은 띄어 쓴 낱말이 모두 들어간 공고를 찾습니다. 예: &lsquo;청사 청소&rsquo;</li>
            <li>발주기관만 넣으면 그 기관 이름이 들어간 수요기관의 공고를 모두 찾습니다. 공고명과 함께 넣으면 둘 다 맞는 공고만 나옵니다.</li>
          </ul>
        </div>
      )}

      {found && (
        <>
          <p className="mt-4 text-sm text-ink-500">
            {found.ids.length ? <>최근 순으로 {found.rows.length.toLocaleString()}건을 보여 드립니다{found.fq.no ? "" : ` · 검색어가 들어간 공고 약 ${found.ids.length.toLocaleString()}건`}</> : "조건에 맞는 공고가 없습니다."}
            {found.fq.dropped.length > 0 && ` · 한 글자 낱말(${found.fq.dropped.join(", ")})은 빼고 찾았습니다`}
          </p>
          <div className="mt-3 space-y-3">
            {found.rows.map((r) => (
              <AwardRow key={`${r[0]}-${r[1]}`} href={`/awards/view?no=${encodeURIComponent(r[0])}`} agency={r[3]} title={r[2]} date={r[4]} biz={r[5]}
                method={r[6] ? METHOD_NAME[r[6]] ?? "" : ""} amount={r[7]} rate={r[8]} bidders={r[9]} winner={r[10]} fail={r[19] === 0 ? undefined : r[19][0]} no={r[0]} />
            ))}
          </div>
          {found.ids.length > 0 && !found.rows.length && !busy && left === 0 && <div className="card mt-3 p-6 text-sm text-ink-500">조건에 맞는 공고가 없습니다. 기간·업무 조건을 풀거나 검색어를 줄여 보세요.</div>}
          {left > 0 && (
            <button type="button" className="btn-ghost mt-4 w-full" onClick={() => void more()} disabled={busy}>
              {busy ? "찾는 중…" : found.rows.length ? "더 보기" : "더 찾아보기"}
            </button>
          )}
        </>
      )}
      <p className="mt-6 text-xs leading-relaxed text-ink-400">
        나라장터 낙찰정보·개찰결과를 매일 아침 모아 만듭니다. 낙찰일(유찰은 개찰일) 기준 최근 순이며, 같은 공고번호는 마지막 차수 한 건만 나옵니다.
        공고를 누르면 참가 업체 전체 개찰 순위와 투찰금액, 복수예비가격을 볼 수 있습니다.
      </p>
    </div>
  );
}
