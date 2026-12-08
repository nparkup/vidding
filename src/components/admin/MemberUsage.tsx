"use client";

/**
 * 회원 상세 '이용내역 관리': 입찰점수 예측(공고 예측)·입찰 분석 사용 기록을 기간별로 보고, 한 줄씩 추가·고치기·지우기.
 * 저장된 입찰점수 예측 결과(마감 3개월 보관)도 보고 지울 수 있다. 중계 서버 ?admin=member-usage · pred-delete.
 * 기록을 지우면 그 건수만큼 한도가 돌아오고, '무차감'으로 바꾸면 기록은 남기되 한도에 세지 않는다.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { dt, type Member, memberKey } from "./adminApi";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

type Kind = "predict" | "analysis";
interface Use { k: string; t: number; title?: string; f?: 1 }
interface Side { periods: { from: string; used: Use[] }[]; trial: Use[] }
interface Pred { k: string; savedAt?: string; exp?: string }
interface Data { predict: Side; analysis: Side; preds: Pred[]; current: string | null }

const KIND_NAME: Record<Kind, string> = { predict: "입찰점수 예측", analysis: "입찰 분석" };
const SRC: Record<string, string> = { nara: "나라장터", apt: "공동주택", nuri: "누리장터", d2b: "국방전자조달", agency: "발주처", bid: "낙찰 공고", corp: "낙찰 업체" };
const HINT: Record<Kind, string> = { predict: "nara:공고번호 · apt:입찰번호 · nuri:공고번호 · d2b:공고번호", analysis: "agency:기관코드 · bid:공고번호.기관코드 · corp:사업자번호" };

export const labelOf = (k: string) => {
  const [src, ...rest] = k.split(":");
  return { src: SRC[src] ?? src, id: rest.join(":") };
};
const bidLink = (k: string) => (k.startsWith("d2b:") ? `/premium/d2b?bid=${encodeURIComponent(k.slice(4))}#predict` : k.startsWith("apt:") ? `/apt-bids/view?no=${encodeURIComponent(k.slice(4))}` : k.startsWith("nuri:") ? `/nuri-bids/view?no=${encodeURIComponent(k.slice(5).replace(/-\d+$/, ""))}` : k.startsWith("nara:") ? `/bids/view?id=${encodeURIComponent(k.slice(5))}` : "");
const toLocalInput = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 16);
const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+09:00`).toISOString() : undefined);

export function MemberUsage({ m, call, guard, onSaved }: { m: Member; call: TabProps["call"]; guard: TabProps["guard"]; onSaved: (m: Member, msg: string) => void }) {
  const id = memberKey(m);
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("predict");
  const [scope, setScope] = useState<string>("");

  const load = useCallback(async () => {
    setErr("");
    try {
      const r = await guard(call<Data>("member-usage", { params: { bizno: id } }));
      if (r) setData(r);
    } catch (e) { setErr((e as Error).message); }
  }, [call, guard, id]);
  useEffect(() => { load(); }, [load]);

  /** 고를 수 있는 기간: 지금 이용권 기간(파일이 없어도), 예전 기간들, 무료 체험 */
  const scopes = useMemo(() => {
    if (!data) return [] as { v: string; label: string }[];
    const set = new Set<string>(data[kind].periods.map((p) => p.from));
    if (data.current) set.add(data.current);
    const list = [...set].sort().reverse().map((v) => ({ v, label: `${v} 시작 기간${v === data.current ? " (지금)" : ""}` }));
    return [...list, { v: "trial", label: "무료 체험 (누적)" }];
  }, [data, kind]);
  useEffect(() => {
    if (scopes.length && !scopes.some((x) => x.v === scope)) setScope(data?.current ?? "trial");
  }, [scopes, scope, data]);

  const rows: Use[] = useMemo(() => {
    if (!data) return [];
    const side = data[kind];
    return scope === "trial" ? side.trial : side.periods.find((p) => p.from === scope)?.used ?? [];
  }, [data, kind, scope]);

  async function send(body: Record<string, unknown>, msg: string) {
    setBusy(true);
    setErr("");
    try {
      const r = await guard(call<{ used: Use[] }>("member-usage", { params: { bizno: id }, body: { kind, scope, ...body } }));
      if (!r || !data) return;
      const side = data[kind];
      const next: Side = scope === "trial" ? { ...side, trial: r.used } : {
        ...side,
        periods: side.periods.some((p) => p.from === scope) ? side.periods.map((p) => (p.from === scope ? { ...p, used: r.used } : p)) : [{ from: scope, used: r.used }, ...side.periods],
      };
      setData({ ...data, [kind]: next });
      // 목록의 한도 사용 건수도 맞춘다 (지금 세는 기간일 때만)
      const charged = r.used.filter((e) => !e.f).length;
      const nowScope = data.current ?? "trial";
      let nm: Member = m;
      if (kind === "predict" && scope === "trial") nm = { ...nm, trial: r.used.map((e) => ({ k: e.k, t: e.t })) };
      if (m.quota && scope === nowScope) {
        nm = kind === "predict" ? { ...nm, quota: { ...m.quota, used: charged } } : { ...nm, quota: { ...m.quota, analysis: m.quota.analysis ? { ...m.quota.analysis, used: charged } : m.quota.analysis } };
      }
      onSaved(nm, msg);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function delPred(k: string) {
    setBusy(true);
    setErr("");
    try {
      if (await guard(call("pred-delete", { params: { bizno: id }, body: { k } })) && data) {
        setData({ ...data, preds: data.preds.filter((p) => p.k !== k) });
        onSaved(m, `${m.company} 저장된 예측 결과 ${k}를 지웠습니다.`);
      }
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  const charged = rows.filter((e) => !e.f).length;

  return (
    <section className="mt-5 border-t border-ink-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">이용내역 관리</p>
        <button type="button" onClick={load} className="btn-ghost btn-sm" disabled={busy}>새로 불러오기</button>
      </div>
      <p className="mt-1 text-xs text-ink-500">기록을 지우면 그만큼 한도가 돌아오고, 무차감으로 바꾸면 기록은 남기되 한도에 세지 않습니다. 회원 마이페이지 이용내역에도 같은 내용이 보입니다.</p>
      {err && <p className="mt-2 rounded-xl bg-coral-100 p-3 text-sm text-coral">{err}</p>}
      {!data ? <p className="mt-3 text-sm text-ink-400">{err ? "" : "불러오는 중…"}</p> : (
        <>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex gap-1" role="tablist">
              {(["predict", "analysis"] as Kind[]).map((x) => (
                <button key={x} type="button" role="tab" aria-selected={kind === x} onClick={() => setKind(x)}
                  className={`rounded-xl px-3 py-1.5 text-sm font-semibold ${kind === x ? "bg-ink text-white" : "bg-ink-50 text-ink-700 hover:bg-ink-100"}`}>{KIND_NAME[x]}</button>
              ))}
            </div>
            <select className="input sm:w-auto" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="기간">
              {scopes.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
            </select>
            <span className="text-xs text-ink-500">한도에 세는 건수 {charged.toLocaleString()}건 / 기록 {rows.length.toLocaleString()}건</span>
          </div>

          <ul className="mt-3 divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-100 bg-white text-sm">
            {rows.map((e) => <UseRow key={e.k} e={e} busy={busy} onEdit={(b, msg) => send({ op: "edit", k: e.k, ...b }, msg)} onRemove={() => send({ op: "remove", k: e.k }, `${e.k} 기록을 지웠습니다.`)} />)}
            {!rows.length && <li className="p-3 text-center text-ink-400">이 기간 기록이 없습니다.</li>}
          </ul>
          <AddUse kind={kind} busy={busy} onAdd={(b) => send({ op: "add", ...b }, `${b.k} 기록을 추가했습니다.`)} />

          <div className="mt-5">
            <p className="text-sm font-bold">저장된 입찰점수 예측 결과 <span className="text-xs font-semibold text-ink-400">{data.preds.length.toLocaleString()}건 · 마감 3개월 뒤 자동 삭제</span></p>
            {data.preds.length ? (
              <ul className="mt-2 divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-100 bg-white text-sm">
                {data.preds.map((p) => {
                  const l = labelOf(p.k);
                  return (
                    <li key={p.k} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <a href={`${base}${bidLink(p.k)}`} target="_blank" rel="noreferrer" className="font-semibold text-mint-600 [overflow-wrap:anywhere] hover:underline">{l.src} {l.id}</a>
                        <p className="text-xs tabular-nums text-ink-400">저장 {dt(p.savedAt) || "-"}{p.exp ? ` · 삭제 예정 ${p.exp.slice(0, 10)}` : ""}</p>
                      </div>
                      <ConfirmBtn label="삭제" busy={busy} onYes={() => delPred(p.k)} />
                    </li>
                  );
                })}
              </ul>
            ) : <p className="mt-1 text-sm text-ink-400">저장된 결과가 없습니다.</p>}
          </div>
        </>
      )}
    </section>
  );
}

function UseRow({ e, busy, onEdit, onRemove }: { e: Use; busy: boolean; onEdit: (b: Record<string, unknown>, msg: string) => void; onRemove: () => void }) {
  const [edit, setEdit] = useState(false);
  const [title, setTitle] = useState(e.title ?? "");
  const [when, setWhen] = useState(toLocalInput(e.t));
  const l = labelOf(e.k);
  const link = bidLink(e.k);
  if (edit) {
    return (
      <li className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-center">
        <input className="input" value={title} onChange={(x) => setTitle(x.target.value)} placeholder="공고명·메모" aria-label="이름" />
        <input className="input" type="datetime-local" value={when} onChange={(x) => setWhen(x.target.value)} aria-label="이용 시각" />
        <div className="flex gap-2">
          <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => { onEdit({ title, t: fromLocalInput(when) }, `${e.k} 기록을 고쳤습니다.`); setEdit(false); }}>저장</button>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setEdit(false)}>취소</button>
        </div>
      </li>
    );
  }
  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2">
          {link ? <a href={`${base}${link}`} target="_blank" rel="noreferrer" className="font-semibold text-mint-600 [overflow-wrap:anywhere] hover:underline">{l.src} {l.id}</a> : <span className="font-semibold [overflow-wrap:anywhere]">{l.src} {l.id}</span>}
          {e.f && <span className="rounded-lg bg-ink-50 px-2 py-0.5 text-xs font-semibold text-ink-500">무차감</span>}
        </p>
        {e.title && <p className="text-xs text-ink-600 [overflow-wrap:anywhere]">{e.title}</p>}
        <p className="text-xs tabular-nums text-ink-400">{dt(e.t)}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => onEdit({ f: !e.f }, e.f ? `${e.k}를 한도에 다시 셉니다.` : `${e.k}를 무차감으로 바꿨습니다.`)}>{e.f ? "차감으로" : "무차감으로"}</button>
        <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => setEdit(true)}>수정</button>
        <ConfirmBtn label="삭제" busy={busy} onYes={onRemove} />
      </div>
    </li>
  );
}

function AddUse({ kind, busy, onAdd }: { kind: Kind; busy: boolean; onAdd: (b: Record<string, unknown>) => void }) {
  const [k, setK] = useState("");
  const [title, setTitle] = useState("");
  const [free, setFree] = useState(false);
  const [when, setWhen] = useState("");
  return (
    <form className="mt-3 grid gap-2 rounded-xl bg-ink-50/60 p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_12rem]" onSubmit={(e) => {
      e.preventDefault();
      if (!k.trim()) return;
      onAdd({ k: k.trim(), title, f: free, ...(when ? { t: fromLocalInput(when) } : {}) });
      setK(""); setTitle(""); setFree(false); setWhen("");
    }}>
      <p className="text-xs font-semibold text-ink-500 sm:col-span-3">기록 추가 ({HINT[kind]})</p>
      <input className="input" value={k} onChange={(e) => setK(e.target.value)} placeholder={kind === "predict" ? "nara:R26BK01838374" : "agency:1234567"} aria-label="항목 키" />
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="공고명·메모 (선택)" aria-label="이름" />
      <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="이용 시각 (비우면 지금)" />
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />무차감 (기록만 남기고 한도에 세지 않음)</label>
      <button className="btn-primary btn-sm justify-self-start sm:justify-self-end" disabled={busy || !k.trim()}>추가</button>
    </form>
  );
}

function ConfirmBtn({ label, busy, onYes }: { label: string; busy: boolean; onYes: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="btn-ghost btn-sm text-coral" disabled={busy} onClick={() => setAsk(true)}>{label}</button>;
  return (
    <span className="flex gap-1">
      <button type="button" className="rounded-full bg-coral px-3 py-1 text-sm font-bold text-white" disabled={busy} onClick={() => { setAsk(false); onYes(); }}>{label} 확인</button>
      <button type="button" className="btn-ghost btn-sm" onClick={() => setAsk(false)}>취소</button>
    </span>
  );
}
