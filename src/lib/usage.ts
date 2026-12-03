"use client";

/**
 * 공고 예측 1건 사용. 로그인했으면 중계 서버가 센다 (유료 이용권은 한 달 건수, 아니면 무료 체험 건수, account.ts ?account=use).
 * 로그인하지 않았으면 예전처럼 이 브라우저 + 사업자번호 기준 무료 체험(src/lib/trial.ts)으로 센다.
 * 돌려주는 값은 TrialState 모양에 유료 정보를 더한 것이라 화면(TrialGate)이 같은 자리에서 쓴다.
 */
import { useEffect, useState } from "react";
import { ACCOUNT_API, accountCall, refreshAccount, useAccount, type Usage, type UseEntry } from "./account";
import { useTrial, type TrialState } from "./trial";
import { TRIAL_LIMIT_ENABLED } from "./trialLimit";
import { savedAdminToken, useIsAdmin } from "./adminSession";
import type { PaidPlanId, UsageKind } from "./usagePeriod";

export type UsageState = TrialState & {
  /** 로그인 회원 (서버가 센 값) */
  server?: boolean;
  /** 유료 이용권 회원이면 이용권과 이번 기간 */
  paid?: { plan: PaidPlanId; quota: number | null; to: string };
  suspended?: boolean;
  /** 서버에 확인하지 못했을 때 */
  error?: string;
  /** 무료 체험 제한을 꺼 둔 상태 (TRIAL_LIMIT_ENABLED=false): 세지 않고 연다 */
  off?: boolean;
  /** 관리자 로그인 브라우저: 한도 없이, 세지 않고 연다 */
  admin?: boolean;
};

const OPEN: UsageState = { status: "ok", used: [], left: Number.POSITIVE_INFINITY, fresh: false, off: true };
const ADMIN: UsageState = { ...OPEN, admin: true };

type UseResp = Usage & { ok: boolean; fresh: boolean; suspended?: boolean };

function toState(r: UseResp): UsageState {
  if (r.admin && r.ok) return ADMIN;
  const used: UseEntry[] = [...r.used].sort((a, b) => a.t - b.t);
  const paid = r.mode === "paid" ? { plan: r.plan, quota: r.quota, to: r.period.to } : undefined;
  const extra = { server: true, paid, ...(r.suspended ? { suspended: true } : {}) };
  if (!r.ok) return { status: "locked", used, ...extra };
  const left = r.quota === null ? Number.POSITIVE_INFINITY : Math.max(0, r.quota - (r.count ?? used.length));
  return { status: "ok", used, left, fresh: r.fresh, ...extra };
}

/**
 * kind = "analysis" 면 입찰 분석 조회(기관 agency:, 공고 bid:, 낙찰 업체 corp:) 1건을 센다. 공고 예측과 건수는 따로다.
 */
export function useUsage(key: string | null, title?: string, kind: UsageKind = "predict"): UsageState | null {
  const acc = useAccount();
  // 관리자로 로그인한 브라우저는 한도 없이 쓰고 건수를 세지 않는다 (확인되기 전에는 세지 않고 기다린다)
  const admin = useIsAdmin();
  // 무료 체험 제한을 꺼 두면 유료 이용권 회원만 센다 (관리자 계정으로 정한 회원은 서버가 세지 않는다)
  const off = !TRIAL_LIMIT_ENABLED && !(acc.status === "in" && acc.usage?.mode === "paid" && !acc.usage.admin);
  const server = acc.status === "in" && !!ACCOUNT_API;
  // 로그인한 회원은 한도 없이 여는 경우(제한 해제 기간·관리자)에도 서버에 기록만 남긴다 (마이페이지 이용내역이 실제 사용과 맞게).
  // 서버가 건수에서 뺄지 정한다 (account.ts use 의 f 기록)
  const logKey = server && admin !== null ? key : null;
  if (off || admin !== false) key = null;
  // 로그인하지 않았을 때만 브라우저 기준으로 센다 (로그인 상태를 알기 전에는 세지 않는다)
  const local = useTrial(acc.status === "out" || (acc.status === "in" && !ACCOUNT_API) ? key : null, title, kind);
  const [srv, setSrv] = useState<{ key: string; st: UsageState } | null>(null);
  const [retry, setRetry] = useState(0);
  const logOnly = !key && !!logKey;
  useEffect(() => {
    if (!logOnly || !logKey) return;
    // 기록만: 결과는 화면에 쓰지 않는다 (실패해도 화면은 그대로 연다)
    accountCall<UseResp>("use", { k: logKey, title, ...(kind === "analysis" ? { kind } : {}), ...(admin ? { adminToken: savedAdminToken() } : {}) })
      .then((r) => { if (r.fresh) refreshAccount(); })
      .catch(() => { /* 무시 */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logOnly, logKey, kind, admin]);
  useEffect(() => {
    if (!server || !key) return;
    let alive = true;
    accountCall<UseResp>("use", { k: key, title, ...(kind === "analysis" ? { kind } : {}) })
      .then((r) => { if (!alive) return; setSrv({ key, st: toState(r) }); if (r.fresh) refreshAccount(); })
      .catch((e: Error & { status?: number }) => {
        if (!alive || e.status === 401) return; // 로그아웃되면 브라우저 기준으로 넘어간다
        setSrv({ key, st: { status: "locked", used: [], server: true, error: e.message } });
      });
    return () => { alive = false; };
    // title 은 처음 쓸 때 저장할 이름이라 바뀌어도 다시 부르지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, key, retry, kind]);
  useEffect(() => {
    // 확인 실패는 10초 뒤 한 번 더
    if (srv?.st.error) { const t = setTimeout(() => setRetry((n) => n + 1), 10_000); return () => clearTimeout(t); }
  }, [srv]);
  if (admin) return ADMIN;
  if (acc.status === "loading" || admin === null) return null;
  if (off) return OPEN;
  if (!server) return local;
  if (!key) return null;
  return srv?.key === key ? srv.st : null;
}
