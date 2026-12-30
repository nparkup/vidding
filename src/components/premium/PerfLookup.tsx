"use client";

import { useEffect, useMemo, useState } from "react";
import { won } from "@/lib/format";
import {
  CHUNK_CONCURRENCY, CHUNK_WEEKS, NTCE_BATCH, PERF_YEARS, chunk, judgeSimilarity, kstDate, perfBizOf, perfWindows, spanOf, yearsBefore,
  type NtceClass, type PerfPeriod, type PerfChunk, type PerfWin, type SimLevel,
} from "@/lib/perfLookup";
import type { Bid } from "@/lib/types";
import { PERF_DEFAULT_YEARS, PERF_MAX_YEARS, firstLicense, metaCovers } from "@/lib/awards/format";
import type { AwardLookup } from "@/lib/awards/read";
import { LoadingBar } from "./LoadingBar";
import { PERF_CHECK_MAX, type PerfCheckResult } from "@/lib/perfCheck";

/** 분류를 조회할 낙찰 건 수 상한. 넘는 건은 공고명 키워드로만 판정한다 */
const MAX_CLASSIFY = 60;

export interface PerfSummary {
  amount: number; count: number; wins?: { amount: number; date: string }[];
  /** 낙찰 이력 조회·인정 확인이 아직 끝나지 않음 (끝나기 전 점수는 바뀔 수 있어 화면이 '확인 중'으로 둔다) */
  pending?: boolean;
}

interface Row extends PerfWin { cls?: NtceClass; level: SimLevel | null; why: string }

const LEVEL_STYLE: Record<SimLevel, string> = {
  동일: "bg-mint-50 text-mint-700",
  유사: "bg-ink-100 text-ink",
  키워드: "bg-paper text-ink-500",
};

/** "2021-01-01" → "2021.01.01" */
const dot = (d: string) => d.replace(/-/g, ".");

/** 빌드 때 붙인 공고 분류를 유사도 비교 형식으로 */
const clsOfBid = (bid: Bid): NtceClass | undefined => {
  const lic = firstLicense(bid.licenseRaw) || undefined;
  if (!bid.cls && !lic) return undefined;
  return { bidNtceNo: bid.bidNtceNo, clsfcNo: bid.cls?.no, clsfcNm: bid.cls?.nm, midNm: bid.cls?.mid, lrgNm: bid.cls?.lrg, mainWork: bid.cls?.work, lic };
};

/**
 * 사업자번호를 조회하면 먼저 낙찰 저장소(R2, 평가표 인정 기간, 최대 PERF_MAX_YEARS년)에서 그 업체의 낙찰 건을 한 번에 읽는다. 조달청 API는 부르지 않는다.
 * 저장소가 아직 그 기간을 다 채우지 못했으면 예전처럼 나라장터 낙찰 이력(최근 PERF_YEARS년, 공고 업무구분 하나)을 7일 단위로 나눠 동시에 가져오고,
 * 선택 공고와 세부품명 → 중분류 → 공고명 키워드 순으로 비교해 유사 실적을 고른다. 사용자가 행마다 인정 여부를 바꿀 수 있다.
 */
export function PerfLookup({ api, bid, bizno, since, sheetPeriod, rules, checkApi, onChange }: {
  api: string;
  /** 공고서·평가표의 실적 인정 기준 문장 (낙찰 건마다 인정 여부를 확인할 때 함께 보낸다) */
  rules?: string[];
  /** 낙찰 건 인정 확인 주소 (중계 서버). 없으면 규칙 판정만 쓴다 */
  checkApi?: string;
  bid: Bid;
  bizno: string;
  /** 조달업체 등록일: 이 전 주는 조회하지 않는다 */
  since?: string;
  /** 평가표에 적힌 실적 인정 기간 (최근 N년 또는 특정일 이후) */
  sheetPeriod?: PerfPeriod;
  onChange: (s: PerfSummary) => void;
}) {
  const biz = perfBizOf(bid.bizType);
  const [source, setSource] = useState<"r2" | "live">("r2");
  // 인정 기간은 공고일 기준이다: 평가표의 "최근 N년"은 공고일부터 거꾸로 N년, "2021.1.1 이후"는 그 날짜부터.
  // 평가표에 기간이 없으면 최근 5년. 자동 조회는 저장소 최근 5년(직접 조회 1년)까지라 그보다 앞은 직접 입력으로 안내한다
  const noticeDate = kstDate(bid.postedAt);
  const sheetFrom = sheetPeriod?.from ?? yearsBefore(noticeDate, sheetPeriod?.years ?? PERF_DEFAULT_YEARS);
  const capOf = (s: "r2" | "live") => yearsBefore(kstDate(), s === "r2" ? PERF_MAX_YEARS : PERF_YEARS);
  const fromOf = (s: "r2" | "live") => (sheetFrom > capOf(s) ? sheetFrom : capOf(s));
  // 저장소가 아직 앞선 해를 채우는 중이면 채운 데까지만 본다 (그 이전은 직접 입력 안내)
  const [r2Floor, setR2Floor] = useState("");
  const from = source === "r2" && r2Floor > fromOf("r2") ? r2Floor : fromOf(source);
  const cut = sheetFrom < from;
  const periodText = sheetPeriod?.from ? `${dot(sheetPeriod.from)} 이후` : `공고일 기준 최근 ${sheetPeriod?.years ?? PERF_DEFAULT_YEARS}년`;
  const [done, setDone] = useState(0);
  const [total, setTotal] = useState(0);
  const [phase, setPhase] = useState<"wins" | "classes" | "done" | "error">("wins");
  const [rows, setRows] = useState<Row[]>([]);
  const [failed, setFailed] = useState(0);
  const [err, setErr] = useState("");
  const [off, setOff] = useState<Set<string>>(new Set());
  const [on, setOn] = useState<Set<string>>(new Set());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    // 공고·번호가 바뀌거나 화면을 떠나면 남은 요청을 끊는다 (공공데이터포털 초당 요청제한을 아끼려고)
    const ac = new AbortController();
    setDone(0);
    setTotal(0);
    setPhase("wins");
    setRows([]);
    setFailed(0);
    setErr("");
    setOff(new Set());
    setOn(new Set());
    setR2Floor("");

    (async () => {
      // 1. 낙찰 저장소: 인정 기간(최대 10년)을 한 번에 (분류까지 붙어 있다)
      try {
        const r = await fetch(`${api}?${new URLSearchParams({ awards: bizno, biz })}`, { signal: ac.signal });
        const j = r.ok ? ((await r.json()) as AwardLookup) : undefined;
        const want = fromOf("r2");
        // 10년치를 아직 채우는 중이어도 기본 기간(최근 5년)만큼 있으면 저장소를 쓰고, 채운 범위까지만 본다
        const covered = j?.ready && j.meta ? (metaCovers(j.meta, want) ? want
          : metaCovers(j.meta, yearsBefore(kstDate(), PERF_DEFAULT_YEARS)) && j.meta.from > want ? j.meta.from : "") : "";
        const from = covered || want;
        if (covered) {
          if (!alive) return;
          let target = clsOfBid(bid);
          if (!bid.cls) {
            // 빌드 때 분류를 못 붙인 공고만 공고번호로 한 번 조회한다
            try {
              const c = await fetch(`${api}?${new URLSearchParams({ ntce: bid.bidNtceNo, biz })}`, { signal: ac.signal });
              if (c.ok) target = { ...((await c.json()) as NtceClass[])[0], lic: target?.lic };
            } catch { /* 공고명 키워드로 판정 */ }
          }
          if (!alive) return;
          const t = { title: bid.title, cls: target };
          setSource("r2");
          setR2Floor(from > want ? from : "");
          setRows(j!.wins
            .filter((w) => w.date >= from && w.bidNtceNo !== bid.bidNtceNo)
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((w) => ({ ...w, ...judgeSimilarity(t, { title: w.title, cls: w.cls }) })));
          setPhase("done");
          return;
        }
      } catch {
        if (ac.signal.aborted) return;
      }
      if (!alive) return;

      // 2. 저장소가 아직 수집 중이면 조달청 낙찰정보를 7일 단위로 직접 조회 (최근 PERF_YEARS년)
      setSource("live");
      const liveFrom = fromOf("live");
      const groups = chunk(perfWindows(since && since > liveFrom ? since : liveFrom), CHUNK_WEEKS);
      setTotal(groups.length);
      let miss = 0;
      const chunks = await pool(groups, CHUNK_CONCURRENCY, async (g) => {
        if (ac.signal.aborted) return [] as PerfWin[];
        const { from, to } = spanOf(g);
        try {
          const r = await fetch(`${api}?${new URLSearchParams({ perf: biz, bizno, from, to })}`, { signal: ac.signal });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          const c = j as PerfChunk;
          miss += c.failed;
          return c.wins;
        } catch {
          miss += g.length;
          return [] as PerfWin[];
        } finally {
          if (alive) setDone((d) => d + 1);
        }
      });
      if (!alive) return;
      const wins = chunks.flat().sort((a, b) => b.date.localeCompare(a.date));
      setFailed(miss);
      // 절반 넘게 못 불러왔으면 결과를 믿기 어렵다: 실적으로 쓰지 않고 다시 조회하게 한다 (공공데이터포털 초당 요청제한에 걸린 경우가 대부분)
      const weeks = groups.reduce((n, g) => n + g.length, 0);
      if (miss * 2 > weeks) {
        setPhase("error");
        setErr(`나라장터 낙찰 이력 ${weeks}주 중 ${miss}주를 불러오지 못했습니다. 공공데이터포털 요청이 몰린 상태일 수 있으니 잠시 후 다시 조회해 주세요.`);
        return;
      }

      // 선택 공고와 낙찰 건의 분류(세부품명·중분류)를 공고번호로 조회한다
      setPhase("classes");
      const nos = [bid.bidNtceNo, ...new Set(wins.map((w) => w.bidNtceNo))].slice(0, MAX_CLASSIFY + 1);
      const classes = new Map<string, NtceClass>();
      await Promise.all(chunk(nos, NTCE_BATCH).map(async (g) => {
        try {
          const r = await fetch(`${api}?${new URLSearchParams({ ntce: g.join(","), biz })}`, { signal: ac.signal });
          if (!r.ok) return;
          for (const c of (await r.json()) as NtceClass[]) classes.set(c.bidNtceNo, c);
        } catch {
          // 분류를 못 받으면 공고명 키워드로 판정한다
        }
      }));
      if (!alive) return;
      const target = { title: bid.title, cls: classes.get(bid.bidNtceNo) };
      setRows(wins
        .filter((w) => w.date >= liveFrom && w.bidNtceNo !== bid.bidNtceNo)
        .map((w) => {
          const cls = classes.get(w.bidNtceNo);
          return { ...w, cls, ...judgeSimilarity(target, { title: w.title, cls }) };
        }));
      setPhase("done");
    })();
    return () => { alive = false; ac.abort(); };
  }, [api, bid, biz, bizno, since, sheetPeriod, attempt]);

  const keyOf = (r: Row) => `${r.bidNtceNo}-${r.bidNtceOrd}-${r.date}-${r.amount}`;

  // 낙찰 건마다 공고서의 실적 인정 기준으로 인정 여부를 확인한다 (최근 PERF_CHECK_MAX건). 실패하면 분류·공고명 판정을 그대로 쓴다
  const rulesKey = JSON.stringify(rules ?? []);
  const [judged, setJudged] = useState<{ k: string; map: Map<string, { ok: boolean; why: string }> } | null>(null);
  const askKey = phase === "done" && checkApi && rows.length ? `${bid.id}|${bizno}|${rulesKey}|${rows.length}|${rows[0] ? keyOf(rows[0]) : ""}` : "";
  useEffect(() => {
    if (!askKey) return;
    let alive = true;
    const ctl = new AbortController();
    // 처음 판단은 20초 넘게 걸릴 수 있다: 일찍 끊으면 규칙 판정으로 바뀌어 다시 계산할 때마다 점수가 달라진다 (서버는 끊겨도 판단을 저장한다)
    const timer = setTimeout(() => ctl.abort(), 60000);
    const ask = [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, PERF_CHECK_MAX);
    const cls = (c?: NtceClass) => [c?.clsfcNm, c?.midNm, c?.mainWork, c?.lic].filter(Boolean).join(" / ");
    const body = JSON.stringify({
      subject: { title: bid.title, agency: bid.agency, biz, item: [bid.cls?.nm, bid.cls?.mid, bid.cls?.work, firstLicense(bid.licenseRaw)].filter(Boolean).join(" / ") },
      rules: JSON.parse(rulesKey),
      wins: ask.map((r) => ({ t: r.title, a: r.agency, c: cls(r.cls) })),
    });
    const done = (map: Map<string, { ok: boolean; why: string }>) => { if (alive) setJudged({ k: askKey, map }); };
    fetch(`${checkApi}?perfcheck=1`, { method: "POST", headers: { "Content-Type": "text/plain" }, body, signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: PerfCheckResult | null) => {
        const map = new Map<string, { ok: boolean; why: string }>();
        if (j?.status === "ok" && j.items?.length === ask.length) ask.forEach((r, i) => map.set(keyOf(r), j.items![i]));
        done(map);
      })
      .catch(() => done(new Map()))
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); ctl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey]);
  const checking = !!askKey && judged?.k !== askKey;
  const shown = useMemo<Row[]>(() => {
    const map = judged?.k === askKey ? judged.map : undefined;
    if (!map?.size) return rows;
    return rows.map((r) => {
      const j = map.get(keyOf(r));
      if (!j) return r;
      return { ...r, level: j.ok ? r.level ?? "유사" : null, why: j.why ? `공고 기준 ${j.ok ? "인정" : "제외"}: ${j.why}` : r.why };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, judged, askKey]);
  const byRule = judged?.k === askKey && !judged.map.size;

  const included = (r: Row) => (r.level ? !off.has(keyOf(r)) : on.has(keyOf(r)));
  const summary = useMemo<PerfSummary>(() => {
    const inc = shown.filter(included);
    return { amount: inc.reduce((n, r) => n + r.amount, 0), count: inc.length, wins: inc.map((r) => ({ amount: r.amount, date: r.date })) };
  }, [shown, off, on]);
  const ready = phase === "done" && !checking;
  useEffect(() => { onChange(ready ? summary : { amount: 0, count: 0, pending: phase !== "error" }); }, [summary, ready, phase, onChange]);
  // 화면에서 빠지면 '확인 중'을 풀어 둔다 (점수 화면이 계속 기다리지 않게)
  useEffect(() => () => onChange({ amount: 0, count: 0 }), [onChange]);

  const toggle = (r: Row) => {
    const k = keyOf(r);
    const flip = (s: Set<string>) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; };
    if (r.level) setOff(flip); else setOn(flip);
  };

  const similar = shown.filter((r) => r.level);
  const others = shown.filter((r) => !r.level);
  const [showOthers, setShowOthers] = useState(false);

  return (
    <div className="mt-3 min-w-0 rounded-2xl border border-ink-100 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">나라장터 유사 실적 ({dot(from)} 이후 {biz} 낙찰)</p>
        {ready && <p className="tabular-nums text-ink-500">인정 {summary.count}건 · {won(summary.amount)} <span className="text-ink-300">추정</span></p>}
      </div>

      {(phase === "wins" || phase === "classes") && (
        <LoadingBar
          value={phase === "wins" && total ? (done / total) * 90 : undefined}
          label={phase === "wins" ? (total ? `낙찰 이력 조회 중 ${done}/${total}구간` : "낙찰 이력을 불러오는 중") : "낙찰 건의 세부품명·중분류를 확인하는 중"}
        />
      )}

      {phase === "error" && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-xs text-coral">{err}</p>
          <button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => setAttempt((n) => n + 1)}>다시 조회</button>
        </div>
      )}

      {phase === "done" && checking && <LoadingBar label="공고서의 실적 인정 기준으로 낙찰 건을 한 건씩 확인하는 중" />}

      {ready && (
        <>
          {rows.length === 0 ? (
            <p className="mt-2 text-xs text-ink-500">{dot(from)} 이후 나라장터 {biz} 낙찰 이력이 없습니다.<br />수의계약·민간 실적은 아래 직접 입력칸에 넣어 주세요.</p>
          ) : (
            <>
              <p className="mt-2 text-xs text-ink-500">
                낙찰 {rows.length}건 중 유사 {similar.length}건을 찾았습니다.<br />
                {byRule || !checkApi
                  ? <>세부품명이 같으면 동일, 중분류가 같으면 유사, 공고명 핵심 낱말이 겹치면 키워드로 표시합니다.<br /></>
                  : <>공고서의 실적 인정 기준과 낙찰 건의 사업 내용을 한 건씩 맞춰 인정 여부를 정했습니다{rows.length > PERF_CHECK_MAX ? ` (최근 ${PERF_CHECK_MAX}건, 그 이전은 세부품명·공고명 기준)` : ""}.<br /></>}
                체크를 바꿔 인정 여부를 조정할 수 있습니다.
              </p>
              {similar.length > 0 && <WinList rows={similar} included={included} toggle={toggle} />}
              {others.length > 0 && (
                <button type="button" className="mt-2 text-xs font-semibold text-ink-500 underline-offset-2 hover:underline" onClick={() => setShowOthers((v) => !v)}>
                  {showOthers ? "유사하지 않은 낙찰 접기" : `유사하지 않은 낙찰 ${others.length}건 보기`}
                </button>
              )}
              {showOthers && <WinList rows={others} included={included} toggle={toggle} />}
            </>
          )}
          <ul className="mt-3 space-y-0.5 text-xs text-ink-300">
            <li>인정 기간: {sheetPeriod ? `평가표 기준 ${periodText}` : `평가표에 기간이 없어 ${periodText}`}{cut ? `. 자동 조회는 ${dot(from)} 이후만 하니 그 이전 실적은 '추가 실적' 칸에 입력해 주세요.` : ""}</li>
            <li>낙찰금액 기준 추정치입니다. 변경계약·공동수급 지분은 반영되지 않으니 실적증명서로 확인해 주세요.</li>
            {failed > 0 && <li className="text-coral">일부 기간({failed}주)을 불러오지 못해 실제보다 적게 잡혔을 수 있습니다.</li>}
          </ul>
        </>
      )}
    </div>
  );
}

async function pool<T, R>(xs: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, xs.length) }, async () => {
    while (next < xs.length) { const i = next++; out[i] = await fn(xs[i]); }
  }));
  return out;
}

function WinList({ rows, included, toggle }: { rows: Row[]; included: (r: Row) => boolean; toggle: (r: Row) => void }) {
  return (
    <ul className="mt-2 divide-y divide-ink-100 overflow-hidden rounded-xl bg-paper">
      {rows.map((r) => (
        <li key={`${r.bidNtceNo}-${r.bidNtceOrd}-${r.date}-${r.amount}`}>
          <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
            <input type="checkbox" className="mt-1 shrink-0" checked={included(r)} onChange={() => toggle(r)} />
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{r.title}</span>
              <span className="block text-xs text-ink-500">{r.date} · {r.agency} · {r.why}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="block tabular-nums">{won(r.amount)}</span>
              {r.level && <span className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${LEVEL_STYLE[r.level]}`}>{r.level}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
