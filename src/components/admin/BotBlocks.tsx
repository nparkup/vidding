"use client";

/** 접속 차단 화면의 '로봇 자동 차단' 목록 (중계 서버 ?admin=bots, worker/corp-lookup/botguard.ts) */
import { useCallback, useEffect, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { dt } from "./adminApi";

interface Row { ip: string; state: "block" | "free"; why: string; ua: string; country: string; org: string; path: string; first: number; last: number; until: number; times: number; hits: number; cf: string }
interface Res { rows: Row[]; zone: boolean; now: number }

const WHY: Record<string, string> = {
  trap: "사람에게 보이지 않는 금지 주소를 열었음",
  auto: "자동으로 조종되는 브라우저",
  fakebot: "구글·빙 검색 로봇이라고 속임",
  fakeua: "크롬 브라우저인 척했거나 이름을 숨김",
  flood: "10분 넘게 요청 한도를 계속 넘음",
};
const VIEWS = [["on", "차단 중"], ["past", "기한 끝남"], ["free", "차단 제외"]] as const;
type View = (typeof VIEWS)[number][0];
const viewOf = (r: Row, now: number): View => (r.until <= now ? "past" : r.state === "block" ? "on" : "free");

export function BotBlocks({ call, guard }: Pick<TabProps, "call" | "guard">) {
  const [d, setD] = useState<Res | null>(null);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<View>("on");
  const [q, setQ] = useState("");
  const [n, setN] = useState(30);

  const load = useCallback(async () => {
    setErr("");
    try { const r = await guard(call<Res>("bots")); if (r) setD(r); } catch (e) { setErr((e as Error).message); }
  }, [call, guard]);
  useEffect(() => { load(); }, [load]);

  async function free(ip: string) {
    setBusy(true);
    setErr("");
    setNote("");
    try {
      const r = await guard(call<Res>("bots", { body: { ip } }));
      if (r) { setD(r); setNote(`${ip} 차단을 풀었습니다. 30일 동안 자동으로 다시 막지 않습니다.`); }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const rows = d?.rows ?? [];
  const now = d?.now ?? 0;
  const count = (v: View) => rows.filter((r) => viewOf(r, now) === v).length;
  const shown = rows.filter((r) => viewOf(r, now) === view && (!q || `${r.ip} ${r.ua} ${r.org} ${r.country} ${WHY[r.why] ?? ""}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <section className="mt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold">로봇 자동 차단</h2>
          <p className="mt-1 text-sm text-ink-500">사람인 척하는 수집 로봇을 찾으면 그 IP를 자동으로 막습니다. 처음에는 7일, 다시 걸리면 30일 동안 막고, 로그인한 회원은 막지 않습니다.</p>
        </div>
        <button type="button" onClick={load} className="btn-ghost btn-sm" disabled={busy}>새로 불러오기</button>
      </div>
      {d && !d.zone && <p className="mt-2 text-sm text-ink-500">지금은 조회 서버와 사이트 화면에서 막습니다. Cloudflare 방화벽 키를 연결하면 공고 자료 파일까지 앞단에서 막습니다.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {VIEWS.map(([v, label]) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => { setView(v); setN(30); }} className={`${view === v ? "btn-primary" : "btn-ghost"} btn-sm`}>{label} {count(v).toLocaleString()}</button>
        ))}
        {rows.length > 5 && <input className="input sm:max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="IP·브라우저·통신망 검색" aria-label="로봇 차단 목록 검색" />}
      </div>
      {err && <p className="mt-3 rounded-xl bg-coral-100 p-3 text-sm text-coral">{err}</p>}
      {note && <p className="mt-3 text-sm text-mint-700">{note}</p>}
      <ul className="mt-3 divide-y divide-ink-100 overflow-hidden rounded-2xl border border-ink-100 bg-white text-sm">
        {shown.slice(0, n).map((r) => (
          <li key={r.ip} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
            <div className="min-w-0">
              <p className="[overflow-wrap:anywhere]"><span className="font-mono font-semibold">{r.ip}</span> <span className="text-ink-500">{[r.country, r.org].filter(Boolean).join(" · ")}</span></p>
              <p className="mt-0.5 font-semibold text-ink-700">{r.why === "admin" ? "관리자가 로그인한 곳" : WHY[r.why] ?? r.why}{r.times > 1 && ` (${r.times}번째)`}</p>
              {r.why !== "admin" && <p className="mt-0.5 text-xs text-ink-500 [overflow-wrap:anywhere]">{r.ua || "브라우저 이름 없음"}{r.path && ` · 요청 ${r.path}`}</p>}
              <p className="mt-0.5 text-xs tabular-nums text-ink-400">
                {view === "free" ? `${dt(r.until)}까지 자동 차단하지 않음` : `처음 ${dt(r.first)} · 마지막 ${dt(r.last)} · ${dt(r.until)}까지 · 막은 요청 ${r.hits.toLocaleString()}번`}
                {view === "on" && r.cf && " · 사이트 앞단에서도 차단"}
              </p>
            </div>
            {view === "on" && <button type="button" className="btn-ghost btn-sm shrink-0 text-coral" disabled={busy} onClick={() => free(r.ip)}>차단 해제</button>}
          </li>
        ))}
        {!shown.length && <li className="p-6 text-center text-ink-400">{d ? (q ? "검색에 맞는 항목이 없습니다." : view === "on" ? "지금 자동으로 막은 IP가 없습니다." : "항목이 없습니다.") : err ? "" : "불러오는 중…"}</li>}
      </ul>
      {shown.length > n && <button type="button" className="btn-ghost btn-sm mt-3" onClick={() => setN(n + 30)}>더 보기</button>}
    </section>
  );
}
