/**
 * 사이트 빌드(scripts/fetch-bids.ts)가 낙찰 저장소(R2)에서 읽는 것:
 * - 예상 최저 경쟁 투찰률 통계 (최근 1년 업무·계약방법·금액대·업종별 낙찰률 + 같은 수요기관의 과거 유사 공고)
 * - 지금 공고의 세부품명·중분류 (유사 실적 비교 기준. 조회 때 조달청 API를 부르지 않게 미리 붙인다)
 * Cloudflare 토큰이 없거나 저장소가 아직 비어 있으면 null 을 돌려주고, 빌드는 예전 방식으로 간다.
 */
import { gunzipSync } from "zlib";
import { AWARD_OPS, BIZ_OF_OP, FRGN_OP, OPS, addDays, kstNow, mondayOf, type AwardBiz, type AwardMeta, type OpenRawRow, type RankRawEntry } from "../../src/lib/awards/format";
import { failReason, type FailIndexFile } from "../../src/lib/awards/fail";
import { noteCounts } from "../../src/lib/awards/analysis";
import { RECENT_AWARD_DAYS, RECENT_SCORED, RECENT_TOP, type RecentAwardRow, type RecentAwardsFile, type RecentFailRow, type RecentTop } from "../../src/lib/recentAwards";
import { similarity, titleKey, type PriorTarget } from "../../src/lib/nara/awardStats";
import type { AwardStats, PriorMatch, RateStat } from "../../src/lib/rivalRate";
import type { Bid } from "../../src/lib/types";
import { r2Get, r2Put } from "./r2";
import { ASSESS_PREFIX, ASSESS_SHARDS, assessShard } from "../../src/lib/awards/assessShard";
import { buildRateRows, type RateInput, type RateTable } from "../../src/lib/rateTable";
import { agencySummary, isVagueAgency, type AgencySummary } from "../../src/lib/awards/agency";
import type { IndustrySummary } from "../../src/lib/awards/industry";
import { agencyBucket, analyzeBid, forecast, keywords, kwBucket, type AgencyIndexFile, type AwardAnalysis, type KwIndexFile, type KwLookup, type SimilarIndexFile } from "../../src/lib/awards/analysis";
import { ASSESS_FEW, assessSamples, usesAssess } from "../../src/lib/awards/assess";
import type { NeighborFile } from "../../src/lib/awards/neighbors";
import { gzipSync } from "zlib";
import { LWLT_TABLE_KEY, type LwltTable } from "../../src/lib/awards/lwltTable";
import { predLogKey, type PredLogFile, type PredRec } from "../../src/lib/awards/predLog";

const canUse = () => !!process.env.R2_LOCAL_DIR || (!!process.env.CLOUDFLARE_API_TOKEN && !!process.env.CLOUDFLARE_ACCOUNT_ID);

export async function awardMeta(): Promise<AwardMeta | null> {
  if (!canUse()) return null;
  const b = await r2Get("stats/meta.json");
  return b ? (JSON.parse(b.toString()) as AwardMeta) : null;
}

/** 아파트(K-apt) 누적 공고·낙찰 건수 (scripts/awards/apt.ts 가 쓴다) */
export async function aptMeta(): Promise<{ notices: number; awards: number; noticeFrom: string; builtAt: string } | null> {
  if (!canUse()) return null;
  const b = await r2Get("stats/apt-meta.json");
  if (!b) return null;
  const m = JSON.parse(b.toString()) as { notices: number; noticesAll?: number; awards: number; noticeFrom: string; builtAt: string };
  // 공고 API가 지난 공고를 일부만 주므로 낙찰 API에만 나온 공고번호도 공고로 센다
  return { notices: m.noticesAll ?? m.notices, awards: m.awards, noticeFrom: m.noticeFrom, builtAt: m.builtAt };
}

/** 저장소에 최근 1년 낙찰이 다 있으면 통계를 만들고, 아니면 null */
export async function awardStatsFromR2(targets: PriorTarget[]): Promise<AwardStats | null> {
  const meta = await awardMeta();
  if (!meta || meta.weeks < 52) return null;
  const rates = await r2Get("stats/rates.json");
  const agencyGz = await r2Get("stats/agency.json.gz");
  if (!rates || !agencyGz) return null;
  const r = JSON.parse(rates.toString()) as { windows: Record<string, { from: string; strata: Record<string, RateStat> }> };
  const agency = JSON.parse(gunzipSync(agencyGz).toString("utf8")) as Record<string, [string, string, number, "Q" | "N", string][]>;

  // 지금 공고와 수요기관이 같고 공고명이 비슷한 과거 낙찰 공고 (저장 기간 전체) (비슷한 순, 같으면 최근 순)
  const prior: Record<string, PriorMatch[]> = {};
  const priorRate: NonNullable<AwardStats["priorRate"]> = {};
  const now = Date.now();
  const keyMemo = new Map<string, string>();
  const keyOf = (t: string) => keyMemo.get(t) ?? (keyMemo.set(t, titleKey(t)), keyMemo.get(t)!);
  for (const t of targets) {
    const pool = agency[t.demandAgency];
    if (!pool) continue;
    const key = titleKey(t.title);
    const all = pool
      .filter(([no]) => no !== t.id.split("-")[0])
      .map((a) => ({ a, s: similarity(key, keyOf(a[1])) }))
      .filter((x) => x.s >= 0.6);
    const hits = [...all]
      .sort((x, y) => y.s - x.s || y.a[4].localeCompare(x.a[4]))
      .slice(0, 3)
      .map(({ a, s }): PriorMatch => ({ no: a[0], title: a[1], rate: a[2], method: a[3] === "N" ? "협상에 의한 계약" : "적격심사", similarity: Math.round(s * 100) / 100 }));
    if (hits.length) prior[t.id] = hits;
    // 비슷한 공고 전체를 유사도 × 최근 가중(90일마다 절반)으로 평균 (2026-12-09 되짚어 보기 7,679건: 오차 가운데값 0.83 → 0.41%p)
    const ok = all.filter((x) => x.a[2] > 50 && x.a[2] <= 110);
    if (ok.length) {
      const ws = ok.map((x) => ({ v: x.a[2], w: x.s * Math.pow(0.5, Math.max(0, now - Date.parse(x.a[4].slice(0, 10))) / (PRIOR_HALF_LIFE * 864e5)) }));
      const tot = ws.reduce((a, b) => a + b.w, 0);
      if (tot > 0) priorRate[t.id] = { rate: Math.round((ws.reduce((a, b) => a + b.v * b.w, 0) / tot) * 1000) / 1000, n: ok.length };
    }
  }
  const weeks = Math.min(52, meta.weeks);
  return {
    year: kstNow().getUTCFullYear(),
    label: "최근 1년",
    coverage: { weeks, totalWeeks: 52, noticeDays: weeks * 7, totalNoticeDays: 364 },
    strata: r.windows["1y"]?.strata ?? {},
    prior,
    priorRate,
    builtAt: new Date().toISOString(),
  };
}

/** 같은 수요기관 비슷한 공고 낙찰률 평균의 최근 가중 반감 기간(일) */
const PRIOR_HALF_LIFE = 90;

/** 최근 weeks 주 공고 원자료에서 공고번호 → 분류. 저장소가 없으면 빈 맵 */
export async function recentNoticeClasses(weeks = 10): Promise<Map<string, NonNullable<Bid["cls"]>>> {
  const out = new Map<string, NonNullable<Bid["cls"]>>();
  if (!(await awardMeta())) return out;
  const cur = mondayOf(kstNow());
  for (let i = weeks - 1; i >= 0; i--) {
    const w = addDays(cur, -7 * i);
    for (const op of Object.values(OPS)) {
      const b = await r2Get(`raw/notice/${op}/${w}.json.gz`).catch(() => null);
      if (!b) continue;
      for (const r of JSON.parse(gunzipSync(b).toString("utf8")) as unknown[][]) {
        const [no, , , , clsNo, clsNm, mid, lrg, work] = r as string[];
        if (!clsNo && !mid && !work) continue;
        out.set(no, { no: clsNo || undefined, nm: clsNm || undefined, mid: mid || undefined, lrg: lrg || undefined, work: work || undefined });
      }
    }
  }
  return out;
}

/**
 * 지금 공고마다 낙찰 결과 분석 (전년도 같은 사업, 과거 같은 사업 추이, 비슷한 공고). src/lib/awards/analysis.ts
 * 색인(idx/)이 아직 없으면 null. 수요기관 색인은 지금 공고들의 수요기관이 들어 있는 파일만 받는다
 */
export async function awardAnalysesFromR2(items: Bid[]): Promise<Record<string, AwardAnalysis> | null> {
  if (!(await awardMeta())) return null;
  wantAgencies(items);
  const simGz = await r2Get("idx/similar.json.gz");
  if (!simGz) return null;
  const similar = JSON.parse(gunzipSync(simGz).toString("utf8")) as SimilarIndexFile;
  const need = new Map<string, Bid[]>();
  for (const b of items) {
    const k = agencyBucket(b.demandAgency);
    (need.get(k) ?? need.set(k, []).get(k)!).push(b);
  }
  const range = { from: "", to: similar.to };
  // 공고명 핵심어 색인: 지금 공고들의 핵심어가 든 파일만 받는다 (색인이 아직 없으면 핵심어 비교 없이 간다)
  const kwFiles = new Map<string, KwIndexFile>();
  for (const k of new Set(items.flatMap((b) => keywords(b.title).map(kwBucket)))) {
    const gz = await r2Get(`idx/kw/${k}.json.gz`).catch(() => null);
    if (gz) kwFiles.set(k, JSON.parse(gunzipSync(gz).toString("utf8")) as KwIndexFile);
  }
  const anyKw = [...kwFiles.values()][0];
  const kw: KwLookup | undefined = anyKw ? { n: anyKw.n, get: (k) => kwFiles.get(kwBucket(k))?.kw[k] } : undefined;
  // 공고 특징 코사인으로 미리 구한 비슷한 과거 낙찰의 참여 기업 (낙찰 수집이 만든다. 없으면 예전 방식)
  const nbGz = await r2Get("idx/neighbors.json.gz").catch(() => null);
  const nb = nbGz ? (JSON.parse(gunzipSync(nbGz).toString("utf8")) as NeighborFile).items : {};
  let nbHit = 0;
  const out: Record<string, AwardAnalysis> = {};
  const cov = { total: 0, old4y: 0, wideOk: 0, few: 0, similar: 0, none: 0 };
  for (const [k, bids] of need) {
    const file = await agencyFile(k);
    for (const b of bids) {
      const rows = file?.agencies[b.demandAgency];
      if (rows?.length && (!range.from || rows[rows.length - 1][2] < range.from)) range.from = rows[rows.length - 1][2];
      out[b.id] = analyzeBid(b, rows, similar.groups, range, { kw });
      const n = nb[b.bidNtceNo];
      if (n) { out[b.id].neighbors = n; nbHit++; }
      if (usesAssess(b.contractMethod)) {
        const a = out[b.id], n = a.assess?.samples.length ?? 0;
        const old = assessSamples(rows, b.bizType === "공사" || b.bizType === "물품" ? b.bizType : "용역", b.bidNtceNo, b.postedAt.slice(0, 10))?.samples.length ?? 0;
        cov.total++;
        if (old >= ASSESS_FEW) cov.old4y++;
        if (a.assess?.wide && n >= ASSESS_FEW) cov.wideOk++;
        else if (n > 0 && n < ASSESS_FEW) cov.few++;
        else if (!n && a.assessSimilar) cov.similar++;
        else if (!n) cov.none++;
      }
    }
  }
  console.log(`비슷한 과거 낙찰(공고 특징 코사인): ${items.length}건 중 ${nbHit}건`);
  console.log(`사정율 표본: 가격 경쟁 공고 ${cov.total}건 중 최근 4년 5건 이상 ${cov.old4y}, 기간 넓혀 5건 이상 ${cov.wideOk}, 1~4건 ${cov.few}, 비슷한 공고 참고 ${cov.similar}, 자료 없음(100%) ${cov.none}`);
  return out;
}

/**
 * 발주 기준·금액 구간별 낙찰하한율 집계 (기준표 화면). 최근 weeks 주 공고 원자료에서 공고번호마다 최신 차수만 센다.
 * 저장소가 없거나 비어 있으면 null (빌드는 진행 중 공고로 만든다)
 */
export async function rateTableFromR2(weeks = 26): Promise<RateTable | null> {
  if (!(await awardMeta())) return null;
  const cur = mondayOf(kstNow());
  const latest = new Map<string, { ord: string; input: RateInput }>();
  let from = "";
  let to = "";
  for (let i = weeks - 1; i >= 0; i--) {
    const w = addDays(cur, -7 * i);
    for (const [biz, op] of Object.entries(OPS) as [RateInput["biz"], string][]) {
      const b = await r2Get(`raw/notice/${op}/${w}.json.gz`).catch(() => null);
      if (!b) continue;
      if (!from) from = w;
      to = w;
      for (const r of JSON.parse(gunzipSync(b).toString("utf8")) as unknown[][]) {
        const [no, ord, method, price, , , , , , , , lwlt] = r as [string, string, string, number, ...unknown[]];
        const prev = latest.get(no);
        if (prev && prev.ord >= ord) continue;
        latest.set(no, { ord, input: { biz, method, presmpt: price || undefined, lwlt: (lwlt as number) || undefined } });
      }
    }
  }
  if (!latest.size) return null;
  const inputs = [...latest.values()].map((x) => x.input);
  return { builtAt: new Date().toISOString(), from, to, source: "낙찰 저장소", notices: inputs.filter((x) => (x.lwlt ?? 0) > 0).length, rows: buildRateRows(inputs) };
}

/** 수요기관 색인 파일 (빌드 한 번에 같은 파일을 두 번 받지 않게 기억한다) */
/**
 * 지금 공고의 수요기관 이름. 색인 파일 64개를 다 들고 있으면 힙 6GB를 넘으므로(2026-11-30 run 46326403080,
 * 행에 비고·점수 칸이 늘어난 뒤) 파일을 읽자마자 이 기관들의 행만 남긴다
 */
let wantedAgencies: Set<string> | null = null;
function wantAgencies(items: Bid[]) {
  wantedAgencies ??= new Set();
  for (const b of items) if (b.demandAgency) wantedAgencies.add(b.demandAgency);
}
const agencyFiles = new Map<string, Promise<AgencyIndexFile | null>>();
function agencyFile(k: string): Promise<AgencyIndexFile | null> {
  let p = agencyFiles.get(k);
  if (!p) {
    p = r2Get(`idx/agency/${k}.json.gz`).catch(() => null).then((gz) => {
      if (!gz) return null;
      const f = JSON.parse(gunzipSync(gz).toString("utf8")) as AgencyIndexFile;
      if (!wantedAgencies) return f;
      const agencies: AgencyIndexFile["agencies"] = {};
      for (const n of wantedAgencies) if (f.agencies[n]) agencies[n] = f.agencies[n];
      return { ...f, agencies };
    });
    agencyFiles.set(k, p);
  }
  return p;
}

/** 수요기관 유찰 색인 파일 (idx/fail, 2026-11-29부터). 없으면 null */
const failFiles = new Map<string, Promise<FailIndexFile | null>>();
function failFile(k: string): Promise<FailIndexFile | null> {
  let p = failFiles.get(k);
  if (!p) {
    p = r2Get(`idx/fail/${k}.json.gz`).catch(() => null).then((gz) => (gz ? (JSON.parse(gunzipSync(gz).toString("utf8")) as FailIndexFile) : null));
    failFiles.set(k, p);
  }
  return p;
}

/** 지금 공고의 수요기관마다 발주처 분석 (src/lib/awards/agency.ts). 키는 수요기관 이름. 색인이 없으면 null */
export async function agencySummariesFromR2(items: Bid[]): Promise<Record<string, AgencySummary> | null> {
  if (!(await awardMeta())) return null;
  const today = kstNow().toISOString().slice(0, 10);
  wantAgencies(items);
  const names = [...new Set(items.map((b) => b.demandAgency).filter((n) => n && !isVagueAgency(n)))];
  const out: Record<string, AgencySummary> = {};
  for (const name of names) {
    const file = await agencyFile(agencyBucket(name));
    const rows = file?.agencies[name];
    const s = rows?.length ? agencySummary(name, rows, today) : undefined;
    const f = (await failFile(agencyBucket(name)))?.agencies[name];
    if (s) { if (f) s.fail = f; out[name] = s; }
  }
  return out;
}

/** 업종별 분석 (낙찰 수집이 만든 stats/industry.json.gz, src/lib/awards/industry.ts). 키는 업종. 없으면 null */
export async function industrySummariesFromR2(): Promise<Record<string, IndustrySummary> | null> {
  const gz = await r2Get("stats/industry.json.gz").catch(() => null);
  if (!gz) return null;
  return (JSON.parse(gunzipSync(gz).toString("utf8")) as { industries: Record<string, IndustrySummary> }).industries ?? null;
}

/** R2 원자료 한 파일 (빌드 한 번에 같은 파일을 두 번 받지 않게 기억한다). 없으면 [] */
const rawMemo = new Map<string, Promise<unknown[][]>>();
function rawRows(key: string): Promise<unknown[][]> {
  let p = rawMemo.get(key);
  if (!p) {
    p = r2Get(key).catch(() => null).then((b) => (b ? (JSON.parse(gunzipSync(b).toString("utf8")) as unknown[][]) : []));
    rawMemo.set(key, p);
  }
  return p;
}

/**
 * 최근 낙찰 결과 목록 (/awards): 최근 RECENT_AWARD_DAYS일 최종낙찰분.
 * 낙찰 원자료에 같은 공고의 계약방법·낙찰하한율(공고), 기초금액, 예정가격, 개찰 순위 1~3위를 붙인다.
 * 공고·기초금액은 공고가 나온 주에 들어 있어 낙찰 주보다 NOTICE_WEEKS 주 앞까지 본다. 저장소가 없으면 null
 */
export async function recentAwardsFromR2(days = RECENT_AWARD_DAYS): Promise<RecentAwardsFile | null> {
  if (!(await awardMeta())) return null;
  const NOTICE_WEEKS = 10;
  const today = kstNow();
  const to = today.toISOString().slice(0, 10);
  const from = new Date(today.getTime() - (days - 1) * 86400e3).toISOString().slice(0, 10);
  const cur = mondayOf(today);
  const awardWeeks: string[] = [];
  for (let w = cur; w >= mondayOf(new Date(Date.parse(from))); w = addDays(w, -7)) awardWeeks.push(w);
  const leadWeeks: string[] = [];
  for (let i = 0; i < awardWeeks.length + NOTICE_WEEKS; i++) leadWeeks.push(addDays(cur, -7 * i));

  const rows: RecentAwardRow[] = [];
  const fails: RecentFailRow[] = [];
  let opened = 0;
  for (const op of AWARD_OPS) {
    const biz = BIZ_OF_OP[op] as AwardBiz;
    // 공고: 공고번호 → 마지막 차수의 계약방법·낙찰하한율
    const notice = new Map<string, { ord: string; method: string; lwlt: number }>();
    const base = new Map<string, { ord: string; amt: number }>();
    const plan = new Map<string, { ord: string; plnprc: number; base: number; basis: string; prices: number[]; drawn: number[] }>();
    const keep = <T extends { ord: string }>(m: Map<string, T>, k: string, v: T) => { const p = m.get(k); if (!p || p.ord <= v.ord) m.set(k, v); };
    for (const w of leadWeeks) {
      for (const r of await rawRows(`raw/notice/${op}/${w}.json.gz`)) {
        const [no, ord, method, , , , , , , , , lwlt] = r as [string, string, string, number, string, string, string, string, string, string, string, number?];
        keep(notice, no, { ord, method: method ?? "", lwlt: lwlt || 0 });
      }
      for (const r of op === FRGN_OP ? [] : await rawRows(`raw/base/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, amt] = r as [string, string, string, number];
        keep(base, `${no}|${clsfc}`, { ord, amt });
        keep(base, no, { ord, amt });
      }
      for (const r of await rawRows(`raw/plan/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, rbid, plnprc, bssamt, basis, prices, drawn] = r as [string, string, string, string, number, number, string?, number[]?, number[]?];
        const v = { ord, plnprc, base: bssamt, basis: basis ?? "", prices: prices ?? [], drawn: drawn ?? [] };
        keep(plan, `${no}|${clsfc}|${rbid}`, v);
        keep(plan, `${no}|${clsfc}`, v);
      }
    }
    const seen = new Set<string>();
    for (const w of awardWeeks) {
      const top = new Map<string, RecentTop[]>();
      const notes = new Map<string, ReturnType<typeof noteCounts>>();
      for (const [no, ord, list, nt] of (await rawRows(`raw/rank/${op}/${w}.json.gz`)) as RankRawEntry[]) {
        if (nt) notes.set(`${no}|${ord}`, noteCounts(nt));
        for (const [clsfc, rbid, rank, , name, amt, rt, d1, d2, note, , ps, ts] of list) {
          const scored = (ts ?? 0) > 0 || (ps ?? 0) > 0;
          if (!(rank >= 1 && rank <= RECENT_TOP) && !scored) continue;
          const k = `${no}|${ord}|${clsfc}|${rbid}`;
          const cell: RecentTop = [rank, name, amt, rt];
          if (note !== undefined) cell.push(note ?? "", d1 || 0, d2 || 0, ts || 0, ps || 0);
          (top.get(k) ?? top.set(k, []).get(k)!).push(cell);
        }
      }
      for (const r of await rawRows(`raw/award/${op}/${w}.json.gz`)) {
        const [no, ord, clsfc, rbid, title, bidders, winner, bizno, amount, rate, agency, date, wrg] =
          r as [string, string, string, string, string, number, string, string, number, number, string, string, string?];
        if (!date || date < from || date > to || !winner) continue;
        const id = `${no}-${ord}-${clsfc}-${rbid}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const nt = notice.get(no);
        const pl = plan.get(`${no}|${clsfc}|${rbid}`) ?? plan.get(`${no}|${clsfc}`);
        const bs = base.get(`${no}|${clsfc}`)?.amt || pl?.base || base.get(no)?.amt || 0;
        // 1~3위 뒤에 협상 평가 업체(순위 없는 부적격 포함). 순위 0은 맨 뒤
        const tp = (top.get(`${no}|${ord}|${clsfc}|${rbid || "000"}`) ?? []).sort((a, b) => (a[0] || 999) - (b[0] || 999)).slice(0, Math.max(RECENT_TOP, RECENT_SCORED));
        const pbase = pl?.base || bs;
        rows.push([
          no, ord, biz, title, agency, date, bidders || 0, winner, bizno, amount || 0, rate || 0, bs, pl?.plnprc || 0,
          nt?.method ?? "", nt?.lwlt || 0, tp,
          wrg ?? "", pl?.basis ?? "",
          pbase > 0 && pl?.prices.length ? pl.prices.map((p) => Math.round((p / pbase - 1) * 100000)) : [],
          pl?.drawn ?? [], notes.get(`${no}|${ord}`) ?? 0,
        ]);
      }
      // 유찰: 개찰결과 목록에서 개찰일이 기간 안인 것
      for (const r of (await rawRows(`raw/open/${op}/${w}.json.gz`)) as OpenRawRow[]) {
        const [no, ord, , rbid, title, agency, date, bidders, state, text] = r;
        if (!date || date < from || date > to) continue;
        opened++;
        if (state === 1) fails.push([no, ord, biz, title, agency, date, bidders, failReason(text, bidders), text, rbid]);
      }
    }
  }
  rows.sort((a, b) => b[5].localeCompare(a[5]) || b[9] - a[9]);
  fails.sort((a, b) => b[5].localeCompare(a[5]));
  return { from, to, builtAt: new Date().toISOString(), rows, ...(opened ? { fails, opened } : {}) };
}

/**
 * 공고별 사정율 표본(assess·assessSimilar)을 R2 assess/00~ff.json 샤드로 올린다.
 * 공개 파일(/award-analysis/*.json)에서는 빠지고, 로그인 회원만 worker(?account=assess&id=)로 받는다 (src/lib/awards/assessShard.ts).
 * 샤드는 매번 전부 새로 써서 지난 공고 표본은 자연히 지워진다. 실패해도 배포는 계속 (회원 화면에 사정율 분석이 빠질 뿐)
 */
export async function uploadAssessShards(analyses: Record<string, AwardAnalysis>): Promise<{ ids: number; bytes: number } | null> {
  if (!canUse()) return null;
  const shards: Record<string, Record<string, Pick<AwardAnalysis, "assess" | "assessSimilar">>> = {};
  for (let i = 0; i < ASSESS_SHARDS; i++) shards[i.toString(16).padStart(2, "0")] = {};
  let ids = 0;
  for (const [id, a] of Object.entries(analyses)) {
    if (!a.assess && !a.assessSimilar) continue;
    shards[assessShard(id)][id] = { ...(a.assess ? { assess: a.assess } : {}), ...(a.assessSimilar ? { assessSimilar: a.assessSimilar } : {}) };
    ids++;
  }
  let bytes = 0;
  for (const [name, data] of Object.entries(shards)) {
    const body = Buffer.from(JSON.stringify(data));
    bytes += body.length;
    await r2Put(`${ASSESS_PREFIX}${name}.json`, body, "application/json");
  }
  return { ids, bytes };
}

/**
 * 개찰 전 예측 기록 (src/lib/awards/predLog.ts): 아직 개찰 전인 공고의 예측값을 공고일 파일에 남긴다.
 * 공고번호마다 처음 기록한 값만 둔다 (나중 배포에서 덮어쓰지 않는다). 공고 1만 건이면 하루 파일 몇백 KB.
 */
export async function logPredictions(items: Bid[], analyses: Record<string, AwardAnalysis>, baseOf: (b: Bid) => number | undefined = () => undefined): Promise<{ added: number; files: number }> {
  const now = new Date();
  const today = kstNow().toISOString().slice(0, 10);
  const byDay = new Map<string, Bid[]>();
  for (const b of items) {
    if (!analyses[b.id] || !b.openAt || Date.parse(b.openAt) <= now.getTime()) continue;
    const d = b.postedAt.slice(0, 10);
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(b);
  }
  let added = 0, files = 0;
  for (const [day, bids] of byDay) {
    const key = predLogKey(day);
    const gz = await r2Get(key).catch(() => null);
    const file: PredLogFile = gz ? (JSON.parse(gunzipSync(gz).toString("utf8")) as PredLogFile) : { v: 1, rows: {} };
    let n = 0;
    for (const b of bids) {
      // 기초금액은 공고보다 늦게 공개되기도 한다: 처음 기록 때 없었으면 나중 배포에서 채운다 (예측값은 처음 것 그대로)
      const base = baseOf(b) ?? 0;
      const had = file.rows[b.bidNtceNo];
      if (had) { if (!had[1] && base) { had[1] = base; n++; } continue; }
      const fc = forecast(analyses[b.id], b);
      if (!fc.winRate && !fc.likely?.length) continue;
      const rec: PredRec = [today, base, fc.pre?.value ?? 0, fc.winRate?.value ?? 0, fc.bidders?.q[1] ?? 0, (fc.likely ?? []).slice(0, 8).map((x) => x.name)];
      file.rows[b.bidNtceNo] = rec;
      n++;
    }
    if (!n) continue;
    await r2Put(key, gzipSync(Buffer.from(JSON.stringify(file))), "application/gzip");
    added += n; files++;
  }
  return { added, files };
}

/** 낙찰방법 이름별 최근 하한율 표 (없으면 null) */
export async function lwltTableFromR2(): Promise<LwltTable | null> {
  if (!canUse()) return null;
  const gz = await r2Get(LWLT_TABLE_KEY).catch(() => null);
  return gz ? (JSON.parse(gunzipSync(gz).toString("utf8")) as LwltTable) : null;
}
