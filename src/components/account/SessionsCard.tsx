"use client";

import { useCallback, useEffect, useState } from "react";
import { accountCall, type AccountMember } from "@/lib/account";
import { PasswordAsk } from "@/components/account/PasswordAsk";

interface Row { id: string; here: boolean; dev: string; ip: string; at: number; last: number }
/** 최근 로그인 성공·실패 (worker loginlog.ts) */
interface Log { ts: number; ok: number; how: string; dev: string; ip: string }
const HOW: Record<string, string> = { pw: "비밀번호", naver: "네이버", kakao: "카카오", google: "구글", code: "인증 코드 틀림", recovery: "복구 코드", reset: "비밀번호 재설정", signup: "회원가입" };
const at = (t: number) => new Date(t).toLocaleString("ko-KR", { month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Seoul" });

/** 마이페이지 회원정보: 지금 로그인된 기기 보기·끊기 (중계 서버 ?account=sessions). 끊기 전에 비밀번호를 한 번 더 확인한다 */
export function SessionsCard({ m }: { m: AccountMember }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [log, setLog] = useState<Log[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  /** 비밀번호를 기다리는 동작: 기기 번호 또는 "others" */
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const hasPw = m.login?.hasPassword !== false;

  const load = useCallback(() => { accountCall<{ rows: Row[]; log?: Log[] }>("sessions").then((r) => { setRows(r.rows); setLog(r.log ?? []); }).catch((e) => setMsg({ ok: false, t: (e as Error).message })); }, []);
  useEffect(load, [load]);

  async function end(what: string, password = "") {
    setBusy(true);
    setMsg(null);
    try {
      const r = await accountCall<{ rows: Row[] }>("sessions", { ...(what === "others" ? { others: true } : { id: what }), password });
      setRows(r.rows);
      setAsk("");
      setMsg({ ok: true, t: what === "others" ? "다른 기기를 모두 로그아웃했습니다." : "그 기기를 로그아웃했습니다." });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }
  const pick = (what: string) => { setMsg(null); if (hasPw) setAsk(what); else end(what); };

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold">로그인된 기기</p>
          <p className="mt-1 text-xs text-ink-400">모르는 기기가 있으면 로그아웃하고 비밀번호를 바꿔 주세요.</p>
        </div>
        {!!rows && rows.length > 1 && <button type="button" onClick={() => pick("others")} disabled={busy} className="btn-ghost btn-sm">다른 기기 모두 로그아웃</button>}
      </div>
      {rows ? (
        <ul className="mt-4 divide-y divide-ink-100 rounded-xl border border-ink-100">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{r.dev}</p>
                <p className="text-xs tabular-nums text-ink-400 [overflow-wrap:anywhere]">{at(r.at)} 로그인{r.here ? "" : ` · ${at(r.last)} 마지막 사용`}{r.ip ? ` · IP ${r.ip}` : ""}</p>
              </div>
              {r.here ? <span className="rounded-lg bg-mint-50 px-2 py-1 text-xs font-semibold text-mint-700">지금 이 기기</span>
                : <button type="button" onClick={() => pick(r.id)} disabled={busy} className="btn-ghost btn-sm">로그아웃</button>}
            </li>
          ))}
        </ul>
      ) : !msg && <div className="mt-4 h-16 animate-pulse rounded-xl bg-ink-100/60" />}
      {ask && <PasswordAsk key={ask} label={ask === "others" ? "다른 기기 모두 로그아웃" : "로그아웃"} busy={busy} onSubmit={(pw) => end(ask, pw)} onClose={() => setAsk("")} />}
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
      {log.length > 0 && (
        <details className="mt-4 rounded-xl border border-ink-100">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">최근 로그인 기록</summary>
          <ul className="divide-y divide-ink-100 border-t border-ink-100">
            {log.map((l, i) => (
              <li key={i} className="px-4 py-2.5">
                <p className="text-sm"><span className={`font-semibold ${l.ok ? "" : "text-coral"}`}>{l.how === "reset" ? "비밀번호 재설정" : l.ok ? "로그인" : "로그인 실패"}</span>{l.how === "reset" ? "" : ` · ${HOW[l.how] ?? l.how}`}</p>
                <p className="text-xs tabular-nums text-ink-400 [overflow-wrap:anywhere]">{at(l.ts)} · {l.dev}{l.ip ? ` · IP ${l.ip}` : ""}</p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
