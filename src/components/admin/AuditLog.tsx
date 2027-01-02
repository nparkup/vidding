"use client";

import { useCallback, useEffect, useState } from "react";
import type { TabProps } from "./AdminConsole";
import { downloadCsv, dt } from "./adminApi";

interface AuditRow { ts: number; action: string; detail: string; ip: string; who?: string }
interface AuditRes { rows: AuditRow[]; review: { ts: number; detail: string } | null }

const AUDIT: Record<string, string> = {
  login: "로그인", "login-fail": "로그인 실패", "login-locked": "잠긴 상태 로그인 시도", "login-step": "로그인 1단계 통과", logout: "로그아웃", "totp-on": "2단계 인증 켬", "totp-off": "2단계 인증 끔",
  "members-view": "회원 목록 조회", "billing-view": "결제 기록 조회", "usage-view": "이용내역 조회", download: "CSV·연락처 보기", "member-edit": "회원 수정", "member-create": "회원 등록", "member-delete": "탈퇴 처리",
  "withdraw-cancel": "탈퇴 예약 취소", "password-temp": "임시 비밀번호", "sessions-end": "회원 로그아웃시킴", "member-otp-off": "회원 2단계 인증 끔", "mail-fail": "계정 메일 발송 안 됨", "trial-reset": "체험 초기화", "member-limit": "이용 한도", "usage-reset": "이용권 사용 초기화", billing: "결제 기록 변경",
  settings: "페이지 설정", opsconfig: "API 한도·환율", backup: "백업", "backup-verify": "복구 시험", "log-review": "접속기록 점검",
  "pay-card": "카드 등록", "pay-card-fail": "카드 등록 실패", "pay-ok": "자동결제 승인", "pay-fail": "자동결제 실패", "pay-unknown": "결제 결과 모름", "pay-bad-result": "결제 검증 안 맞음", "pay-stop": "정기결제 해지",
  "pay-refund": "결제 취소", "pay-refund-fail": "결제 취소 안 됨", "pay-resolve": "결제 결과 정함", "pay-check": "결제 대조에서 확인할 것", "pay-code-fail": "결제 처리 인증 코드 틀림", "pay-key-left": "카드 키 삭제 안 됨",
};
/** 점검 때 먼저 볼 기록 */
const WATCH = new Set(["login-fail", "login-locked", "download", "totp-off", "member-delete", "pay-unknown", "pay-bad-result", "pay-refund", "pay-resolve", "pay-check", "pay-code-fail", "member-otp-off", "mail-fail"]);
/** 접속기록 점검 간격: 한 달에 한 번 */
const REVIEW_DAYS = 31;
const DAY = 86400_000;
const today = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() + 9 * 3600_000 - n * DAY).toISOString().slice(0, 10);
const kst = (d: string) => Date.parse(`${d}T00:00:00+09:00`);

/** 관리자 접속기록 보기·점검 (ISMS-P 2.9.4·2.9.5). 400일 보관, 사본은 매일 백업 저장소에 따로 둔다 (worker backup.ts exportAudit) */
export function AuditLog({ call, guard }: Pick<TabProps, "call" | "guard">) {
  const [from, setFrom] = useState(() => daysAgo(30));
  const [to, setTo] = useState(today);
  const [res, setRes] = useState<AuditRes | null>(null);
  const [only, setOnly] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(() => {
    const a = kst(from), b = kst(to) + DAY;
    if (!Number.isFinite(a) || !Number.isFinite(b)) return;
    guard(call<AuditRes>("audit", { params: { from: String(a), to: String(b), limit: "5000" } })).then((r) => r && setRes(r)).catch((e) => setMsg((e as Error).message));
  }, [call, guard, from, to]);
  useEffect(load, [load]);

  async function review() {
    setBusy(true);
    setMsg("");
    try {
      await guard(call("audit", { body: { note: `${from}~${to} 점검: ${note.trim() || "이상 없음"}` } }));
      setNote("");
      setMsg("점검한 날과 의견을 기록했습니다.");
      load();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  }

  const rows = (res?.rows ?? []).filter((r) => !only || WATCH.has(r.action));
  const count = (k: string) => (res?.rows ?? []).filter((r) => r.action === k).length;
  const due = res && (!res.review || Date.now() - res.review.ts > REVIEW_DAYS * DAY);

  return (
    <section className="card mt-4 p-5 sm:p-6">
      <h2 className="text-lg font-bold">관리자 접속기록</h2>
      <p className="mt-1 text-sm text-ink-500">누가 언제 어느 IP에서 어떤 회원 정보를 보고 바꿨는지 400일 동안 보관하고, 매일 암호화한 사본을 백업 저장소에 따로 둡니다.</p>
      {res && (
        <p className={`mt-3 rounded-xl px-4 py-3 text-sm font-semibold ${due ? "bg-coral/10 text-coral" : "bg-paper text-ink-700"}`}>
          {res.review ? `마지막 점검은 ${dt(res.review.ts)}입니다.` : "아직 점검한 기록이 없습니다."}{due ? " 한 달에 한 번 아래 기록을 확인하고 점검 완료를 눌러 주세요." : ""}
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="au-from">시작일</label><input id="au-from" type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="au-to">종료일</label><input id="au-to" type="date" className="input" value={to} min={from} max={today()} onChange={(e) => setTo(e.target.value)} /></div>
        <label className="flex items-center gap-2 py-2 text-sm"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />주의해서 볼 기록만</label>
        <button type="button" className="btn-ghost" disabled={!rows.length} onClick={() => downloadCsv("관리자접속기록", ["일시", "계정", "IP", "한 일", "내용"], rows.map((r) => [dt(r.ts), r.who ?? "", r.ip, AUDIT[r.action] ?? r.action, r.detail]))}>CSV 내려받기</button>
      </div>
      {res ? (
        <>
          <p className="mt-3 text-sm text-ink-500">기간 안 {res.rows.length.toLocaleString("ko-KR")}건 · 로그인 실패 {count("login-fail") + count("login-locked")}건 · CSV·연락처 보기 {count("download")}건 · 탈퇴 처리 {count("member-delete")}건</p>
          <ul className="mt-3 max-h-[32rem] divide-y divide-ink-100 overflow-y-auto text-sm">
            {rows.slice(0, 500).map((a, i) => (
              <li key={`${a.ts}-${i}`} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 py-1.5 sm:grid-cols-[10rem_9rem_minmax(0,1fr)_11rem]">
                <span className="tabular-nums text-ink-500">{dt(a.ts)}</span>
                <span className={`font-semibold ${/^login-(fail|locked)$/.test(a.action) ? "text-coral" : ""}`}>{AUDIT[a.action] ?? a.action}</span>
                <span className="col-span-2 text-ink-500 [overflow-wrap:anywhere] sm:col-span-1">{a.detail}</span>
                <span className="col-span-2 text-xs tabular-nums text-ink-400 [overflow-wrap:anywhere] sm:col-span-1 sm:text-right">{a.who ? `${a.who} · ` : ""}{a.ip}</span>
              </li>
            ))}
            {!rows.length && <li className="py-6 text-center text-ink-400">기록이 없습니다.</li>}
          </ul>
          {rows.length > 500 && <p className="mt-2 text-xs text-ink-400">화면에는 최근 500건만 보입니다. 전체는 CSV로 받아 주세요.</p>}
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-ink-100 pt-4">
            <div className="min-w-0 flex-1 basis-64"><label className="label" htmlFor="au-note">점검 의견</label><input id="au-note" className="input" maxLength={150} placeholder="비워 두면 이상 없음" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            <button type="button" className="btn-primary" disabled={busy} onClick={review}>점검 완료</button>
          </div>
        </>
      ) : !msg && <p className="mt-3 text-sm text-ink-400">불러오는 중…</p>}
      {msg && <p role="status" className="mt-3 text-sm font-semibold text-ink-700">{msg}</p>}
    </section>
  );
}
