"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollRow } from "@/components/ScrollRow";
import { Sentences } from "@/components/Sentences";
import { useMyboxOn } from "@/lib/useMyboxOn";
import { openWelcomeGuide } from "@/components/WelcomeGuide";
import { BuyCallout } from "@/components/checkout/BuyNudge";
import { SubManage } from "@/components/checkout/SubManage";
import { MyBox } from "@/components/MyBox";
import { UsageCard } from "@/components/account/AccountView";
import { accountCall, useAccount, useAccountRefresh, type SubInfo } from "@/lib/account";
import { planName } from "@/lib/plans";
import { kstToday, periodOf } from "@/lib/usagePeriod";
import { analysisHref, analysisLabel, analysisTarget } from "@/lib/analysisUsage";

/** 마이페이지 하위 메뉴 (회원정보 화면이 /account) */
export const MYPAGE_MENU = [
  { href: "/account/business", label: "사업자정보설정" },
  { href: "/account/diagnosis", label: "우리 회사 진단" },
  { href: "/account/purchases", label: "이용권 구매내역" },
  { href: "/account/usage", label: "이용권 이용내역" },
  { href: "/account/predictions", label: "입찰점수예측 이용내역" },
  { href: "/account/analysis", label: "입찰분석 이용내역" },
  // 내 공고 보관함: 2026-12-30 입찰 분석 메뉴에서 마이페이지로 옮김 (관리자 설정 '내 공고 보관함'을 끄면 숨김)
  { href: "/account/favorites", label: "내 공고 보관함" },
  { href: "/account/mail", label: "맞춤 공고 메일" },
  { href: "/account", label: "회원정보" },
];

const clean = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p);

/** 넓은 화면은 왼쪽 세로 메뉴, 휴대폰은 위쪽 가로 탭 */
export function MyPageNav() {
  const path = clean(usePathname() ?? "");
  const myboxOn = useMyboxOn();
  const menu = MYPAGE_MENU.filter((t) => myboxOn || t.href !== "/account/favorites");
  return (
    <>
      <ScrollRow as="nav" active={path} className="flex gap-1 lg:hidden" aria-label="마이페이지">
        {menu.map((t) => {
          const on = path === t.href;
          return (
            <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined} className={`shrink-0 rounded-full border px-4 py-2 text-sm font-semibold ${on ? "border-ink bg-ink text-white" : "border-ink-100 bg-white text-ink-500 hover:text-ink"}`}>
              {t.label}
            </Link>
          );
        })}
        <button type="button" onClick={openWelcomeGuide} className="shrink-0 rounded-full border border-ink-100 bg-white px-4 py-2 text-sm font-semibold text-ink-500 hover:text-ink">이용 가이드</button>
      </ScrollRow>
      <nav aria-label="마이페이지" className="hidden lg:block">
        <ul className="overflow-hidden rounded-2xl border border-ink-100 bg-white">
          {menu.map((t) => {
            const on = path === t.href;
            return (
              <li key={t.href} className="border-b border-ink-100 last:border-b-0">
                <Link href={t.href} aria-current={on ? "page" : undefined} className={`block px-4 py-3 text-[15px] font-bold transition ${on ? "bg-mint-50 text-mint-600" : "text-ink hover:bg-paper"}`}>
                  {t.label}
                </Link>
              </li>
            );
          })}
        </ul>
        <button type="button" onClick={openWelcomeGuide} className="mt-3 w-full rounded-2xl border border-ink-100 bg-white px-4 py-3 text-left text-sm font-semibold text-ink-500 hover:bg-paper hover:text-ink">이용 가이드 다시 보기</button>
      </nav>
    </>
  );
}

/** 로그인한 회원만 보는 화면. 로그인 전이면 로그인 안내 */
export function MemberOnly({ next, children }: { next: string; children: ReactNode }) {
  const acc = useAccount();
  if (acc.status === "loading") return <div className="h-64 animate-pulse rounded-2xl bg-ink-100/60" />;
  if (acc.status === "out") {
    return (
      <div className="card p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">로그인이 필요합니다</p>
        <p className="mt-2 text-sm text-ink-500">로그인하면 회원정보와 이용권, 입찰점수 예측·입찰 분석 이용내역, 즐겨찾기를 볼 수 있습니다.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href={`/login?next=${next}`} className="btn-primary">로그인</Link>
          <Link href="/apply" className="btn-ghost">회원가입</Link>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export function PageTitle({ title, lead }: { title: string; lead?: string }) {
  return (
    <div className="mb-5">
      <h2 className="text-xl font-extrabold sm:text-2xl lg:leading-9">{title}</h2>
      {lead && <p className="mt-1 text-sm text-ink-500"><Sentences>{lead}</Sentences></p>}
      <BuyCallout always className="mt-4" />
    </div>
  );
}

/* ---------- 내역 자료 (중계 서버 ?account=history) ---------- */

/** f = 건수에서 빼지 않고 기록만 남긴 사용 (무료 체험 제한 해제 기간, 관리자 계정·관리자 로그인 브라우저) */
interface HistEntry { k: string; t: number; title?: string; f?: 1 }
interface History {
  sub?: SubInfo | null;
  pass: { plan: string; status: string; start: string; end: string; payments: { date: string; kind: "pay" | "refund"; amount: number; method: string }[] } | null;
  periods: { from: string; used: HistEntry[] }[];
  trial: HistEntry[];
  /** 입찰 분석 조회 기록 (기관·공고·낙찰 업체) */
  analysis: { periods: { from: string; used: HistEntry[] }[]; trial: HistEntry[] };
}

function useHistory() {
  const acc = useAccount();
  const [h, setH] = useState<History | null>(null);
  const [err, setErr] = useState("");
  const inside = acc.status === "in";
  useEffect(() => {
    if (!inside) return;
    let live = true;
    accountCall<History>("history")
      .then((j) => { if (live) setH({ sub: j.sub ?? null, pass: j.pass ?? null, periods: j.periods ?? [], trial: j.trial ?? [], analysis: { periods: j.analysis?.periods ?? [], trial: j.analysis?.trial ?? [] } }); })
      .catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [inside]);
  return { h, err };
}

const day = (d: string) => (d ? `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : "");
const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
const kday = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
const hm = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(11, 16);
const won = (n: number) => `${n.toLocaleString()}원`;
const STATUS: Record<string, string> = { active: "이용 중", cancelled: "해지", expired: "기간 끝남", refunded: "환불", none: "없음" };

function Loading({ err }: { err: string }) {
  if (err) return <p className="card p-5 text-sm text-coral">{err}</p>;
  return <div className="h-48 animate-pulse rounded-2xl bg-ink-100/60" />;
}

function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card p-6 text-sm leading-relaxed text-ink-500 sm:p-8">
      {children}
      {action && <div className="mt-4 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

/* ---------- 이용권 구매내역 ---------- */

export function PurchaseHistory() {
  return <MemberOnly next="/account/purchases"><PurchaseInner /></MemberOnly>;
}

function PurchaseInner() {
  const { h, err } = useHistory();
  if (!h) return <Loading err={err} />;
  const p = h.pass;
  if (!p && !h.sub) {
    return (
      <Empty action={<><Link href="/checkout" className="btn-mint btn-sm">정기결제 신청</Link><Link href="/pricing" className="btn-ghost btn-sm">요금제 보기</Link></>}>
        아직 이용권이 없습니다. 지금은 무료 체험으로 이용 중입니다.<br />카드를 등록하면 바로 이용권이 시작되고 매월 자동 결제되며, 매달 공고 예측·입찰 분석 건수가 새로 채워집니다. 언제든 해지할 수 있습니다.
      </Empty>
    );
  }
  if (!p) return <SubManage sub={h.sub ?? null} />;
  const pays = [...p.payments].sort((a, b) => b.date.localeCompare(a.date));
  const paid = pays.reduce((s, x) => s + (x.kind === "pay" ? x.amount : -x.amount), 0);
  return (
    <div className="space-y-5">
      <SubManage sub={h.sub ?? null} />
      <section className="card p-5 sm:p-6">
        <p className="text-xs font-semibold text-ink-500">이용권</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <p className="text-lg font-extrabold">{planName(p.plan)} 이용권</p>
          <span className={`chip ${p.status === "active" ? "border-mint bg-mint-50 text-mint-700" : ""}`}>{STATUS[p.status] ?? p.status}</span>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-ink-400">이용 시작일</dt><dd className="mt-0.5 font-semibold tabular-nums">{day(p.start) || "-"}</dd></div>
          <div><dt className="text-xs text-ink-400">이용 종료일</dt><dd className="mt-0.5 font-semibold tabular-nums">{day(p.end) || "정하지 않음"}</dd></div>
          <div><dt className="text-xs text-ink-400">결제 합계</dt><dd className="mt-0.5 font-semibold tabular-nums">{won(paid)}</dd></div>
        </dl>
      </section>
      <section className="card p-5 sm:p-6">
        <p className="font-bold">결제 내역</p>
        {pays.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead><tr className="border-b border-ink-100 text-left text-xs text-ink-400"><th className="py-2 font-semibold">날짜</th><th className="py-2 font-semibold">구분</th><th className="py-2 font-semibold">결제 수단</th><th className="py-2 text-right font-semibold">금액</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {pays.map((x, i) => (
                  <tr key={i}>
                    <td className="py-2.5 tabular-nums">{day(x.date)}</td>
                    <td className={`py-2.5 font-semibold ${x.kind === "refund" ? "text-coral" : ""}`}>{x.kind === "refund" ? "환불" : "결제"}</td>
                    <td className="py-2.5 text-ink-500">{x.method || "-"}</td>
                    <td className="py-2.5 text-right font-semibold tabular-nums">{x.kind === "refund" ? "-" : ""}{won(x.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-sm text-ink-500">등록된 결제 내역이 없습니다.</p>
        )}
        <p className="mt-3 text-xs text-ink-400">금액은 부가세 포함입니다.</p>
      </section>
    </div>
  );
}

/* ---------- 이용권 이용내역 ---------- */

export function PassUsageHistory() {
  return <MemberOnly next="/account/usage"><PassUsageInner /></MemberOnly>;
}

function PassUsageInner() {
  useAccountRefresh();
  const acc = useAccount();
  const { h, err } = useHistory();
  const usage = acc.status === "in" ? acc.usage : undefined;
  const usageA = acc.status === "in" ? acc.usageAnalysis : undefined;
  const quota = usage?.quota ?? null;
  const quotaA = usageA?.quota ?? null;
  // 공고 예측·입찰 분석 기간을 합친 목록 (최근 순)
  const rowsOf = (hh: History) => {
    // 건수에 세는 것만 (기록만 남긴 f 는 빼고)
    const n = (u: HistEntry[]) => u.filter((e) => !e.f).length;
    const m = new Map<string, { p: number; a: number }>();
    for (const x of hh.periods) m.set(x.from, { p: n(x.used), a: 0 });
    for (const x of hh.analysis.periods) m.set(x.from, { p: m.get(x.from)?.p ?? 0, a: n(x.used) });
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 36);
  };
  return (
    <div className="space-y-5">
      <UsageCard usage={usage} list={false} />
      {usageA && <UsageCard usage={usageA} list={false} kind="analysis" />}
      {!h ? <Loading err={err} /> : (
        <section className="card p-5 sm:p-6">
          <p className="font-bold">월별 이용내역</p>
          {rowsOf(h).length ? (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead><tr className="border-b border-ink-100 text-left text-xs text-ink-400"><th className="py-2 font-semibold">이용 기간</th><th className="py-2 text-right font-semibold">입찰점수 예측</th><th className="py-2 text-right font-semibold">입찰 분석</th></tr></thead>
                <tbody className="divide-y divide-ink-100">
                  {rowsOf(h).map(([from, c]) => {
                    const to = periodOf(h.pass?.start || undefined, from).to;
                    const cur = usage?.mode === "paid" && usage.period.from === from;
                    return (
                      <tr key={from}>
                        <td className="py-2.5 tabular-nums">{day(from)} ~ {day(dayBefore(to))}{cur && <span className="ml-2 text-xs font-semibold text-mint-700">이번 달</span>}</td>
                        <td className="py-2.5 text-right font-semibold tabular-nums">{c.p.toLocaleString()}건{cur && quota !== null ? ` / ${quota.toLocaleString()}건` : ""}</td>
                        <td className="py-2.5 text-right font-semibold tabular-nums">{c.a.toLocaleString()}건{cur && quotaA !== null ? ` / ${quotaA.toLocaleString()}건` : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-2 text-sm text-ink-500">이용권으로 분석·조회한 기록이 아직 없습니다.</p>
          )}
          {(h.trial.length > 0 || h.analysis.trial.length > 0) && <p className="mt-3 text-sm text-ink-500">무료 체험으로 쓴 공고 예측 {h.trial.length.toLocaleString()}건·입찰 분석 {h.analysis.trial.length.toLocaleString()}건은 이용권 건수에 들어가지 않습니다.</p>}
          {free(h) > 0 && <p className="mt-2 text-sm text-ink-500">건수를 빼지 않고 연 {free(h).toLocaleString()}건은 위 표에 들어가지 않고, 각 이용내역 목록에 &lsquo;차감 없음&rsquo;으로 보입니다.</p>}
          <p className="mt-3 text-xs text-ink-400">이용권 한 달 건수는 이용 시작일과 같은 날짜에 새로 시작합니다.</p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <Link href="/account/predictions" className="text-sm font-semibold text-mint-600 hover:underline">분석한 공고 목록 보기</Link>
            <Link href="/account/analysis" className="text-sm font-semibold text-mint-600 hover:underline">조회한 입찰 분석 목록 보기</Link>
          </div>
        </section>
      )}
    </div>
  );
}

/** 이용권 기간 기록 중 건수를 빼지 않은 것 (공고 예측·입찰 분석) */
const free = (h: History) => [...h.periods, ...h.analysis.periods].reduce((a, p) => a + p.used.filter((e) => e.f).length, 0);

/** 목록 오른쪽 표시: 무료 체험 / 차감 없음 */
function UseTag({ e }: { e: HistEntry & { kind: "paid" | "trial" } }) {
  if (e.f) return <span className="mr-2 font-semibold text-ink-500">{e.kind === "trial" ? "무료 체험 · 차감 없음" : "차감 없음"}</span>;
  return e.kind === "trial" ? <span className="mr-2 font-semibold text-ink-500">무료 체험</span> : null;
}

/* ---------- 입찰점수예측 이용내역 ---------- */

const SRC = (k: string) => (k.startsWith("apt:") ? "공동주택" : k.startsWith("nuri:") ? "누리장터" : k.startsWith("d2b:") ? "국방전자조달" : "나라장터");
const predictHref = (k: string) =>
  k.startsWith("apt:") ? `/premium/apt?bid=${encodeURIComponent(k.slice(4))}&from=history#predict`
    : k.startsWith("nuri:") ? `/premium/nuri?bid=${encodeURIComponent(k.slice(5))}&from=history#predict`
      : k.startsWith("d2b:") ? `/premium/d2b?bid=${encodeURIComponent(k.slice(4))}&from=history#predict`
      : `/premium?bid=${encodeURIComponent(k.slice(5))}&from=history#predict`;

export function PredictHistory() {
  return <MemberOnly next="/account/predictions"><PredictInner /></MemberOnly>;
}

function PredictInner() {
  const { h, err } = useHistory();
  const [src, setSrc] = useState("");
  const [n, setN] = useState(50);
  const rows = useMemo(() => {
    if (!h) return [];
    const seen = new Set<string>();
    const out: (HistEntry & { kind: "paid" | "trial" })[] = [];
    for (const p of h.periods) for (const e of p.used) out.push({ ...e, kind: "paid" });
    for (const e of h.trial) out.push({ ...e, kind: "trial" });
    return out.sort((a, b) => b.t - a.t).filter((e) => { const key = `${e.kind}:${e.k}:${e.t}`; if (seen.has(key)) return false; seen.add(key); return true; });
  }, [h]);
  if (!h) return <Loading err={err} />;
  if (!rows.length) {
    return (
      <Empty action={<><Link href="/premium#predict" className="btn-mint btn-sm">나라장터 입찰 예측</Link><Link href="/premium/apt" className="btn-ghost btn-sm">공동주택 입찰 예측</Link><Link href="/premium/nuri" className="btn-ghost btn-sm">누리장터 입찰 예측</Link><Link href="/premium/d2b" className="btn-ghost btn-sm">국방전자조달 입찰 예측</Link></>}>
        아직 입찰점수 예측으로 분석한 공고가 없습니다.
      </Empty>
    );
  }
  const srcs = [...new Set(rows.map((e) => SRC(e.k)))];
  const shown = rows.filter((e) => !src || SRC(e.k) === src);
  const today = kstToday();
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setSrc("")} className={`chip ${!src ? "border-ink text-ink" : ""}`}>전체 {rows.length.toLocaleString()}</button>
        {srcs.length > 1 && srcs.map((s) => <button key={s} type="button" onClick={() => setSrc(s)} className={`chip ${src === s ? "border-ink text-ink" : ""}`}>{s} {rows.filter((e) => SRC(e.k) === s).length.toLocaleString()}</button>)}
      </div>
      <ul className="mt-3 divide-y divide-ink-100 text-sm">
        {shown.slice(0, n).map((e) => (
          <li key={`${e.kind}${e.k}${e.t}`} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <Link href={predictHref(e.k)} className="min-w-0 font-semibold hover:text-mint-600 [overflow-wrap:anywhere]">
              <span className="mr-1.5 text-xs font-medium text-ink-400">{SRC(e.k)}</span>
              {e.title || e.k.replace(/^(nara|apt|nuri|d2b):/, "공고 ")}
            </Link>
            <span className="shrink-0 text-xs tabular-nums text-ink-400">
              <UseTag e={e} />
              {kday(e.t) === today ? `오늘 ${hm(e.t)}` : `${day(kday(e.t))} ${hm(e.t)}`}
            </span>
          </li>
        ))}
      </ul>
      {shown.length > n && <button type="button" onClick={() => setN((x) => x + 100)} className="mt-2 text-sm font-semibold text-mint-600 hover:underline">{(shown.length - n).toLocaleString()}건 더 보기</button>}
      <p className="mt-3 text-xs text-ink-400">공고를 처음 분석한 시각입니다. 이미 분석한 공고는 다시 열어도 차감되지 않습니다. 예측 결과는 저장되어 다시 열면 저장한 결과를 보여 주고, 공고 마감일 기준 3개월 뒤 자동으로 지워집니다. 저장 결과가 없는 마감·취소 공고는 공고 상세로 열립니다.</p>
    </section>
  );
}

/* ---------- 입찰분석 이용내역 ---------- */

export function AnalysisHistory() {
  return <MemberOnly next="/account/analysis"><AnalysisInner /></MemberOnly>;
}

function AnalysisInner() {
  const { h, err } = useHistory();
  const [kind, setKind] = useState("");
  const [n, setN] = useState(50);
  const rows = useMemo(() => {
    if (!h) return [];
    const out: (HistEntry & { kind: "paid" | "trial" })[] = [];
    for (const p of h.analysis.periods) for (const e of p.used) out.push({ ...e, kind: "paid" });
    for (const e of h.analysis.trial) out.push({ ...e, kind: "trial" });
    return out.sort((a, b) => b.t - a.t);
  }, [h]);
  if (!h) return <Loading err={err} />;
  if (!rows.length) {
    return (
      <Empty action={<><Link href="/analysis/agency" className="btn-mint btn-sm">발주처 분석</Link><Link href="/awards" className="btn-ghost btn-sm">최근 낙찰 결과</Link><Link href="/analysis/rival" className="btn-ghost btn-sm">경쟁사 투찰 성향</Link></>}>
        아직 입찰 분석으로 조회한 기관·공고·낙찰 업체가 없습니다.
      </Empty>
    );
  }
  const kinds = [...new Set(rows.map((e) => analysisTarget(e.k)))];
  const shown = rows.filter((e) => !kind || analysisTarget(e.k) === kind);
  const today = kstToday();
  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setKind("")} className={`chip ${!kind ? "border-ink text-ink" : ""}`}>전체 {rows.length.toLocaleString()}</button>
        {kinds.length > 1 && kinds.map((s) => <button key={s} type="button" onClick={() => setKind(s)} className={`chip ${kind === s ? "border-ink text-ink" : ""}`}>{s} {rows.filter((e) => analysisTarget(e.k) === s).length.toLocaleString()}</button>)}
      </div>
      <ul className="mt-3 divide-y divide-ink-100 text-sm">
        {shown.slice(0, n).map((e) => {
          const href = analysisHref(e.k);
          const label = <><span className="mr-1.5 text-xs font-medium text-ink-400">{analysisTarget(e.k)}</span>{e.title || analysisLabel(e.k)}</>;
          return (
            <li key={`${e.kind}${e.k}${e.t}`} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              {href ? <Link href={href} className="min-w-0 font-semibold hover:text-mint-600 [overflow-wrap:anywhere]">{label}</Link> : <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{label}</span>}
              <span className="shrink-0 text-xs tabular-nums text-ink-400">
                <UseTag e={e} />
                {kday(e.t) === today ? `오늘 ${hm(e.t)}` : `${day(kday(e.t))} ${hm(e.t)}`}
              </span>
            </li>
          );
        })}
      </ul>
      {shown.length > n && <button type="button" onClick={() => setN((x) => x + 100)} className="mt-2 text-sm font-semibold text-mint-600 hover:underline">{(shown.length - n).toLocaleString()}건 더 보기</button>}
      <p className="mt-3 text-xs text-ink-400">처음 조회한 시각입니다. 이용권은 한 달 안에 같은 항목을 다시 열면 차감되지 않습니다.</p>
    </section>
  );
}

/* ---------- 즐겨찾기 ---------- */

export function Favorites() {
  return <MemberOnly next="/account/favorites"><MyBox embedded /></MemberOnly>;
}
