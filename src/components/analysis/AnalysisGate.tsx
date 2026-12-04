"use client";

/**
 * 입찰 분석 조회 건수: 발주처 분석의 기관, 낙찰 상세의 공고, 경쟁사 투찰 성향·우리 회사 진단의 낙찰 업체를
 * 1건 조회할 때마다 1건을 센다 (공고 예측과 따로). 이미 조회한 항목은 다시 열어도 차감하지 않는다.
 * 세는 방법은 공고 예측과 같다 (src/lib/usage.ts useUsage, kind "analysis").
 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { useUsage, type UsageState } from "@/lib/usage";
import { useAccount } from "@/lib/account";
import { useSiteConfig } from "@/lib/siteConfig";
import { useIsAdmin } from "@/lib/adminSession";
import { planName } from "@/lib/plans";
import { TRIAL_LIMIT_ENABLED } from "@/lib/trialLimit";
import { allowedTrial, readTrial } from "@/lib/trial";
import { checkoutHref } from "@/lib/checkout";
import { analysisHref, analysisLabel, analysisTarget } from "@/lib/analysisUsage";

const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;

/** 조회하기 전 안내: 1건 조회마다 1건 차감, 지금 남은 건수 */
export function AnalysisUsageIntro({ className = "" }: { className?: string }) {
  const site = useSiteConfig();
  const acc = useAccount();
  const admin = useIsAdmin();
  const [local, setLocal] = useState(0);
  useEffect(() => { setLocal(allowedTrial(readTrial("analysis"), "analysis").length); }, [site.trialAnalysis]);
  const u = acc.status === "in" ? acc.usageAnalysis : undefined;
  const paidPass = acc.status === "in" && acc.usage?.mode === "paid";
  const box = (body: ReactNode) => <p className={`rounded-xl bg-paper px-3 py-2 text-xs text-ink-600 ${className}`}>{body}</p>;
  if (admin) return box("관리자로 로그인되어 있어 입찰 분석을 한도 없이 조회하고, 사용 건수에 넣지 않습니다.");
  if (u?.admin) return null;
  if (u?.mode === "paid") {
    const n = u.count ?? u.used.length;
    return box(
      <>
        <b className="text-ink">기관·공고·낙찰 업체를 1건 조회할 때마다 입찰 분석 1건이 차감됩니다.</b>{" "}
        {planName(u.plan)} 이용권 이번 달 {n.toLocaleString()}{u.quota !== null ? `/${u.quota.toLocaleString()}건 사용, ${Math.max(0, u.quota - n).toLocaleString()}건 남음` : "건 조회"} · {md(u.period.to)}에 새로 시작 · 이미 조회한 항목은 다시 열어도 차감되지 않습니다.
      </>,
    );
  }
  // 무료 체험 제한을 꺼 둔 동안(유료 이용권 회원 제외)에는 건수를 세지 않으므로 안내하지 않는다
  if (!TRIAL_LIMIT_ENABLED || paidPass) return null;
  const max = u?.quota ?? site.trialAnalysis;
  const used = u ? u.count ?? u.used.length : local;
  return box(
    <>
      <b className="text-ink">기관·공고·낙찰 업체를 1건 조회할 때마다 입찰 분석 1건이 차감됩니다.</b>{" "}
      무료 체험 {used}/{max ?? "-"}건 사용{max !== null ? `, ${Math.max(0, max - used)}건 남음` : ""} · 이미 조회한 항목은 다시 열어도 차감되지 않습니다.{" "}
      <Link href={checkoutHref()} className="font-semibold text-mint-700 underline underline-offset-2">이용권 구매</Link>
    </>,
  );
}

/** 조회한 뒤: 이번 조회로 차감됐는지와 남은 건수 */
export function AnalysisNote({ state, className = "" }: { state: UsageState | null; className?: string }) {
  const site = useSiteConfig();
  if (state?.admin) return <p className={`rounded-xl bg-ink-50 px-3 py-2 text-xs text-ink-500 ${className}`}>관리자로 로그인되어 있어 한도 없이 조회하고, 사용 건수에 넣지 않습니다.</p>;
  if (!state || state.status !== "ok" || state.off) return null;
  const head = state.fresh ? "이 조회로 입찰 분석 1건이 차감되었습니다." : "이미 조회한 항목이라 차감되지 않았습니다.";
  if (state.paid) {
    const n = state.used.length;
    const q = state.paid.quota;
    return (
      <p className={`rounded-xl bg-mint-50 px-3 py-2 text-xs text-ink-700 ${className}`}>
        <b className="text-mint-700">{head}</b> {planName(state.paid.plan)} 이용권 이번 달 입찰 분석 {q === null ? `${n.toLocaleString()}건 조회` : `${n.toLocaleString()}/${q.toLocaleString()}건 사용 · 남은 ${Math.max(0, q - n).toLocaleString()}건`}
        <span className="text-ink-500"> · {md(state.paid.to)}에 새로 시작</span>
      </p>
    );
  }
  const max = site.trialAnalysis;
  const n = state.used.length || max - state.left;
  return (
    <p className={`rounded-xl bg-mint-50 px-3 py-2 text-xs text-ink-700 ${className}`}>
      <b className="text-mint-700">{head}</b> 무료 체험 입찰 분석 {n}/{max}건 사용{state.left > 0 ? ` · 남은 ${state.left}건` : " · 남은 건수 없음"}
      {state.left <= 1 && <> <Link href={checkoutHref()} className="font-bold text-mint-700 underline underline-offset-2">이용권 구매</Link></>}
    </p>
  );
}

/** 건수를 다 써서 새 항목을 조회할 수 없을 때 */
export function AnalysisLocked({ state }: { state: UsageState }) {
  const site = useSiteConfig();
  const acc = useAccount();
  const paid = state.paid;
  const shown = [...state.used].sort((a, b) => b.t - a.t).slice(0, 10);
  return (
    <aside className="card min-w-0 p-6">
      {state.error ? (
        <>
          <p className="font-bold">사용 건수를 확인하지 못했습니다</p>
          <p className="mt-2 text-sm text-ink-700">{state.error} 잠시 뒤 자동으로 다시 확인합니다.</p>
        </>
      ) : state.suspended ? (
        <>
          <p className="font-bold">이용이 정지된 계정입니다</p>
          <p className="mt-2 text-sm text-ink-700">새 항목을 조회할 수 없습니다.<br />고객센터로 문의해 주세요.</p>
        </>
      ) : paid ? (
        <>
          <p className="font-bold">이번 달 입찰 분석 {paid.quota?.toLocaleString()}건을 모두 사용했습니다</p>
          <p className="mt-2 text-sm text-ink-700">
            {planName(paid.plan)} 이용권은 {md(paid.to)}에 다시 {paid.quota?.toLocaleString()}건으로 시작합니다.<br />그전에 더 조회하려면 건수가 많은 이용권으로 바꿔 주세요. 이미 조회한 기관·공고·낙찰 업체는 다시 열 수 있습니다.
          </p>
        </>
      ) : (
        <>
          <p className="font-bold">무료 체험 입찰 분석 {site.trialAnalysis}건을 모두 사용했습니다</p>
          <p className="mt-2 text-sm text-ink-700">
            무료 체험은 기관·공고·낙찰 업체 조회를 합쳐 {site.trialAnalysis}건까지 제공합니다.<br />다른 항목을 조회하려면 이용권을 구매해 주세요. 결제하면 바로 이어서 조회할 수 있습니다. 이미 조회한 항목은 다시 열 수 있습니다.
          </p>
        </>
      )}
      {shown.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-semibold text-ink-500">{paid ? "이번 달 조회한 항목 (최근 10건)" : "체험으로 조회한 항목"}</p>
          <ul className="mt-2 space-y-1">
            {shown.map((e) => {
              const href = analysisHref(e.k);
              const label = (
                <>
                  <span className="mr-1.5 text-xs font-medium text-ink-400">{analysisTarget(e.k)}</span>
                  {e.title || analysisLabel(e.k)}
                </>
              );
              return (
                <li key={e.k}>
                  {href ? (
                    <Link href={href} className="block w-full rounded-xl bg-paper px-3 py-2 text-left text-sm font-semibold hover:bg-ink-100/60 [overflow-wrap:anywhere]">{label}</Link>
                  ) : (
                    <span className="block rounded-xl bg-paper px-3 py-2 text-sm text-ink-500 [overflow-wrap:anywhere]">{label}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {!state.error && !state.suspended && (
        <div className="mt-5 flex flex-wrap gap-2">
          <Link href={paid ? checkoutHref(paid.plan === "lite" ? "standard" : undefined) : acc.status === "in" ? checkoutHref() : `/login?next=${encodeURIComponent(checkoutHref())}`} className="btn-mint">{paid ? "이용권 바꾸기" : "이용권 구매"}</Link>
          <Link href="/pricing" className="btn-ghost">요금제 보기</Link>
        </div>
      )}
      {acc.status !== "in" && (
        <p className="mt-3 text-xs text-ink-400">
          이용권을 쓰고 계시면 <Link href="/login" className="font-semibold text-mint-600 underline">로그인</Link>해 주세요.
        </p>
      )}
    </aside>
  );
}

/**
 * 조회 결과를 감싼다: k(조회 항목 키)가 정해지면 1건을 세고, 건수가 남았으면 차감 안내와 결과를, 다 썼으면 잠금 안내를 보인다.
 * k 가 null 이면(아직 고르지 않음) 그대로 보인다.
 */
export function AnalysisGate({ k, title, children, noteClass = "mb-4" }: { k: string | null; title?: string; children: ReactNode; noteClass?: string }) {
  const st = useUsage(k, title, "analysis");
  if (!k) return <>{children}</>;
  if (!st) return <p className="card p-6 text-sm text-ink-400">이용 건수를 확인하는 중…</p>;
  if (st.status === "locked") return <AnalysisLocked state={st} />;
  return (
    <>
      <AnalysisNote state={st} className={noteClass} />
      {children}
    </>
  );
}
