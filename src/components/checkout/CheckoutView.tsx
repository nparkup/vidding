"use client";

/**
 * 이용권 매월 정기결제 신청 화면 (/checkout, 사용자 결정 2026-12-30). 이용권 고르기 → 정기결제 내용 확인·동의 → 포트원 카드 등록창
 * → 서버가 빌링키를 확인하고 첫 달을 결제(이용 중인 이용권이 있으면 그 이용권이 끝난 다음 날 첫 결제) → /checkout/success?sub=done
 * 이후 매월 청구·해지·변경은 중계 서버 subscription.ts 와 마이페이지 이용권 구매내역(SubManage).
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { accountCall, refreshAccount, useAccount, useAccountRefresh } from "@/lib/account";
import { checkoutHref, dot, md, registerCard, siteUrl, type CheckoutInfo } from "@/lib/checkout";
import { BUY_PLANS, isBuyPlan, monthsLater, passEnd, type BuyPlanId } from "@/lib/purchase";
import { kstToday, nextDay } from "@/lib/usagePeriod";
import { PLANS, planName } from "@/lib/plans";
import { plansOf, useSiteConfig } from "@/lib/siteConfig";

const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

export function CheckoutView() {
  useAccountRefresh();
  const acc = useAccount();
  const site = useSiteConfig();
  const cfg = plansOf(site);
  const [plan, setPlan] = useState<BuyPlanId>("lite");
  const [info, setInfo] = useState<CheckoutInfo | null>(null);
  const [err, setErr] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  // 버튼을 빠르게 두 번 눌러도 주문·결제창이 한 번만 열리게 (state 는 다음 그리기까지 바뀌지 않는다)
  const lock = useRef(false);
  const [msg, setMsg] = useState("");
  const inside = acc.status === "in";

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("plan");
    if (isBuyPlan(q)) setPlan(q);
  }, []);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!inside) return;
    let live = true;
    accountCall<CheckoutInfo>("checkout")
      .then((j) => { if (live) { setInfo(j); if (j.settled?.some((o) => o.status === "done")) refreshAccount(); } })
      .catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [inside, tick]);

  // 결제창에서 뒤로가기로 돌아오면(브라우저가 예전 화면을 그대로 보여 줄 때) 서버 상태를 다시 받는다
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) { setBusy(false); setAgree(false); setTick((n) => n + 1); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  if (acc.status === "loading") return <div className="h-96 animate-pulse rounded-2xl bg-ink-100/60" />;
  if (acc.status === "out") {
    return (
      <div className="card mx-auto max-w-xl p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">로그인하고 이용권을 구매하세요</p>
        <p className="mt-2 text-sm leading-relaxed text-ink-500">이용권은 회원 계정에 바로 적용됩니다.<br />아직 회원이 아니면 가입부터 해 주세요. 가입하면 무료 체험도 함께 시작됩니다.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href={`/login?next=${encodeURIComponent(checkoutHref(plan))}`} className="btn-primary">로그인</Link>
          <Link href="/apply" className="btn-ghost">회원가입</Link>
        </div>
      </div>
    );
  }

  const pv = info?.plans[plan];
  const usage = acc.usage;
  const price = pv?.price ?? cfg.find((c) => c.id === plan)?.price ?? 0;
  const sub = info?.sub ?? null;
  // 이용 중인 이용권(예전 한 달 구매·관리자 지정)이 있으면 그 이용권이 끝난 다음 날 첫 결제, 없으면 오늘 첫 결제
  const today = kstToday();
  const firstPay = pv?.current?.end && pv.current.end >= today ? nextDay(pv.current.end) : today;
  const payNow = firstPay === today;
  const firstEnd = passEnd(firstPay, 1);
  const secondPay = monthsLater(firstPay, 1);

  async function start() {
    if (!pv || !info?.ready || !agree || busy || lock.current || sub) return;
    lock.current = true;
    setBusy(true);
    setMsg("");
    try {
      // 화면에 보인 금액을 같이 보내 서버 금액과 다르면 카드 등록창을 열지 않는다
      const r = await registerCard(accountCall, { plan, amount: price, mode: "new" });
      if (r.state === "moved") return;
      if (r.state === "closed") { setMsg(r.message); setTick((n) => n + 1); return; }
      refreshAccount();
      window.location.href = siteUrl("/checkout/success?sub=done");
    } catch (e) {
      setMsg((e as Error).message || "정기결제를 시작하지 못했습니다.");
      setTick((n) => n + 1);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="min-w-0 space-y-5">
        {info?.settled?.map((o) => (
          <p key={o.orderId} className={`rounded-2xl px-4 py-3 text-sm ${o.status === "done" ? "bg-mint-50 text-ink-700" : "bg-amber-50 text-ink-700"}`} role="status">
            {o.status === "done"
              ? <>앞서 결제하신 {planName(o.plan)} 이용권을 확인해 적용했습니다. 이용 기간 {dot(o.start ?? "")} ~ {dot(o.end ?? "")}.</>
              : o.status === "refunded"
                ? <>이용권에 적용할 수 없는 결제가 있어 자동으로 취소(전액 환불)했습니다. 사유: {o.refundReason}</>
                : <>이용권에 적용할 수 없는 결제가 있는데 자동 취소를 마치지 못했습니다. 고객센터로 알려 주시면 바로 환불해 드립니다.</>}
          </p>
        ))}
        <section className="card p-5 sm:p-6">
          <p className="text-xs font-semibold text-ink-500">지금 이용 중</p>
          {usage?.mode === "paid" ? (
            <p className="mt-1 text-sm"><b className="text-base">{planName(usage.plan)} 이용권</b> · 이용 종료일 {usage.end ? dot(usage.end) : "정하지 않음"} · 이번 달 공고 예측 {(usage.count ?? usage.used.length).toLocaleString()}{usage.quota !== null ? `/${usage.quota.toLocaleString()}` : ""}건</p>
          ) : (
            <p className="mt-1 text-sm">
              <b className="text-base">무료 체험</b>
              {usage && usage.quota !== null && <> · 공고 예측 {(usage.count ?? usage.used.length)}/{usage.quota}건</>}
              {acc.usageAnalysis && acc.usageAnalysis.quota !== null && <> · 입찰 분석 {(acc.usageAnalysis.count ?? acc.usageAnalysis.used.length)}/{acc.usageAnalysis.quota}건</>}
              {acc.pass && acc.pass.end && <span className="text-ink-500"> · 이전 {planName(acc.pass.plan)} 이용권은 {dot(acc.pass.end)}에 끝났습니다</span>}
            </p>
          )}
        </section>

        <section>
          <h2 className="text-lg font-extrabold">이용권 선택</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="이용권">
            {PLANS.filter((p) => BUY_PLANS.includes(p.id as BuyPlanId)).map((p) => {
              const c = cfg.find((x) => x.id === p.id)!;
              const on = plan === p.id;
              const cur = usage?.mode === "paid" && usage.plan === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => { setPlan(p.id as BuyPlanId); setMsg(""); }}
                  className={`min-w-0 rounded-2xl border bg-white p-5 text-left transition ${on ? "border-mint ring-2 ring-mint/30" : "border-ink-100 hover:border-ink-300"}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-base font-bold">{p.name}{cur && <span className="ml-2 text-xs font-semibold text-mint-700">이용 중</span>}</span>
                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${on ? "border-mint bg-mint text-white" : "border-ink-200"}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
                  </span>
                  <span className="mt-1 block text-xs text-ink-500">{p.tagline}</span>
                  <span className="mt-3 block text-2xl font-extrabold tabular-nums">{won(info?.plans[p.id as BuyPlanId]?.price ?? c.price)}<span className="ml-1 text-xs font-medium text-ink-400">/ 월</span></span>
                  <span className="mt-2 block text-sm font-semibold text-mint-700">공고 예측 월 {(c.quota ?? 0).toLocaleString()}건 · 입찰 분석 월 {c.analysis.toLocaleString()}건</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-400">두 이용권은 기능이 같고 한 달 공고 예측·입찰 분석 건수만 다릅니다. <Link href="/pricing" className="underline">요금제 자세히 보기</Link></p>
        </section>
      </div>

      <aside className="card h-fit min-w-0 p-5 sm:p-6">
        <h2 className="text-lg font-extrabold">정기결제 신청 내용</h2>
        {err ? (
          <p className="mt-3 text-sm text-coral">{err}</p>
        ) : !pv ? (
          <div className="mt-3 h-40 animate-pulse rounded-xl bg-ink-100/60" />
        ) : sub ? (
          <div className="mt-3 space-y-3 text-sm leading-relaxed text-ink-700">
            <p>이미 <b>{planName(sub.plan)} 이용권 매월 정기결제</b>를 이용하고 있습니다.{sub.status === "canceled" ? ` 해지 신청을 해 두셔서 ${md(sub.nextPay)}부터는 결제되지 않습니다.` : sub.status === "past_due" ? " 지난 결제일에 카드 결제가 되지 않았습니다. 카드를 바꾸면 바로 다시 결제합니다." : ` 다음 결제일은 ${md(sub.nextPay)}입니다.`}</p>
            <p className="text-ink-500">이용권 변경·카드 변경·해지는 마이페이지 이용권 구매내역에서 할 수 있습니다.</p>
            <Link href="/account/purchases" className="btn-mint w-full">정기결제 관리</Link>
          </div>
        ) : (
          <>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-ink-500">이용권</dt><dd className="font-semibold">{planName(plan)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">결제 방식</dt><dd className="font-semibold">매월 정기결제(자동결제)</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">결제 수단</dt><dd className="text-right font-semibold">신용·체크카드</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">첫 결제일</dt><dd className="text-right font-semibold tabular-nums">{payNow ? `오늘 (${dot(firstPay)})` : dot(firstPay)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">첫 이용 기간</dt><dd className="text-right font-semibold tabular-nums">{dot(firstPay)} ~ {dot(firstEnd)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">다음 결제일</dt><dd className="text-right font-semibold tabular-nums">{dot(secondPay)}부터 매월 {Number(firstPay.slice(8, 10))}일</dd></div>
              <div className="flex items-baseline justify-between gap-3 border-t border-ink-100 pt-3"><dt className="font-bold">매월 결제 금액</dt><dd className="text-2xl font-extrabold tabular-nums text-mint-700">{won(price)}</dd></div>
            </dl>
            <p className="mt-1 text-right text-xs text-ink-400">VAT 포함</p>
            <p className="mt-4 rounded-xl bg-paper px-3 py-2.5 text-xs leading-relaxed text-ink-600">
              {payNow
                ? `카드를 등록하면 오늘 ${won(price)}이 결제되고 바로 이용권이 시작됩니다. 이후 해지할 때까지 매월 ${Number(firstPay.slice(8, 10))}일에 같은 카드로 자동 결제됩니다.`
                : `지금 쓰시는 ${planName(pv.current!.plan)} 이용권이 ${dot(pv.current!.end)}까지 남아 있어 오늘은 카드만 등록하고 결제하지 않습니다. ${md(firstPay)}에 첫 결제가 되고 이후 매월 자동 결제됩니다.`}
            </p>
            <ul className="mt-3 space-y-1 text-xs leading-relaxed text-ink-500">
              <li>해지할 때까지 매월 결제일에 등록한 카드로 {won(price)}(VAT 포함)이 자동 결제됩니다. 결제일 3일 전에 결제 예정 안내 메일을 보내 드립니다.</li>
              <li>마이페이지 이용권 구매내역에서 언제든 해지할 수 있습니다. 해지하면 다음 결제부터 청구되지 않고, 이미 결제한 기간은 끝까지 이용합니다.</li>
              <li>결제 후 7일 안에 공고 예측·입찰 분석을 한 건도 쓰지 않았다면 그 달 결제를 전액 환불받을 수 있습니다. 한 건이라도 쓰면 청약 철회가 제한되고, 중도 해지 시 일할 환불은 없습니다.</li>
              <li>카드 결제가 되지 않으면 다음 날과 그다음 날 다시 시도하고, 그래도 안 되면 정기결제가 끝납니다. 결제가 안 된 동안은 무료 체험으로 이용됩니다.</li>
              <li>이용권 변경은 다음 결제일부터 적용됩니다.</li>
            </ul>
            <label className="mt-4 flex cursor-pointer gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#2372D9]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>위 정기결제 내용(이용권·매월 결제일·금액·해지 방법)을 확인했으며, 해지할 때까지 매월 자동 결제되는 것에 동의합니다. 청약 철회·환불은 <Link href="/terms#a9" target="_blank" className="underline">이용약관 제9조</Link>와 <Link href="/refund" target="_blank" className="underline">환불·취소 정책</Link>을 따릅니다.</span>
            </label>
            {info?.ready ? (
              <button type="button" onClick={start} disabled={!agree || busy || !!info.suspended || !!info.withdraw} className="btn-mint mt-5 w-full disabled:cursor-not-allowed disabled:opacity-50">
                {busy ? "카드 등록창을 여는 중…" : payNow ? `카드 등록하고 ${won(price)} 결제` : "카드 등록하기"}
              </button>
            ) : (
              <>
                <button type="button" disabled className="btn-mint mt-5 w-full cursor-not-allowed opacity-50">결제 준비 중</button>
                <p className="mt-2 text-xs text-ink-500">온라인 결제를 준비하고 있습니다. 지금 이용권이 필요하시면 고객센터로 문의해 주세요.</p>
              </>
            )}
            {info?.suspended && <p className="mt-2 text-xs text-coral">이용이 정지된 계정은 정기결제를 시작할 수 없습니다. 고객센터로 문의해 주세요.</p>}
            {info?.withdraw && <p className="mt-2 text-xs text-coral">탈퇴 예약 중에는 정기결제를 시작할 수 없습니다. 마이페이지 회원정보에서 탈퇴 예약을 취소해 주세요.</p>}
            {info?.test && <p className="mt-2 text-xs font-semibold text-amber-700">테스트 결제 모드입니다. 카드를 등록해도 실제 금액이 청구되지 않습니다.</p>}
            {msg && <p className="mt-2 text-sm text-coral" role="alert">{msg}</p>}
            <p className="mt-3 text-center text-[11px] text-ink-400">카드 등록은 전자결제대행사 창에서 진행되며, 카드 번호는 이 사이트에 저장되지 않습니다.</p>
          </>
        )}
      </aside>
    </div>
  );
}
