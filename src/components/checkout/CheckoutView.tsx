"use client";

/**
 * 이용권 구매 화면 (/checkout). 이용권 고르기 → 주문 내용 확인·동의 → 토스페이먼츠 결제창.
 * 결제가 끝나면 /checkout/success 에서 서버가 승인하고 이용권이 바로 이용 중이 된다 (src/lib/checkout.ts).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { accountCall, useAccount, useAccountRefresh } from "@/lib/account";
import { checkoutHref, dot, loadToss, md, siteUrl, type CheckoutInfo, type Order } from "@/lib/checkout";
import { BUY_PLANS, isBuyPlan, type BuyPlanId } from "@/lib/purchase";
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
  const [msg, setMsg] = useState("");
  const inside = acc.status === "in";

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("plan");
    if (isBuyPlan(q)) setPlan(q);
  }, []);

  useEffect(() => {
    if (!inside) return;
    let live = true;
    accountCall<CheckoutInfo>("checkout")
      .then((j) => { if (live) setInfo(j); })
      .catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [inside]);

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

  async function pay() {
    if (!pv || !info?.ready || !agree || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const o = await accountCall<Order>("checkout", { plan });
      const Toss = await loadToss();
      await Toss(o.clientKey).payment({ customerKey: o.customerKey }).requestPayment({
        method: "CARD",
        amount: { currency: "KRW", value: o.amount },
        orderId: o.orderId,
        orderName: o.orderName,
        successUrl: siteUrl("/checkout/success"),
        failUrl: siteUrl("/checkout/fail"),
        ...(o.customerEmail ? { customerEmail: o.customerEmail } : {}),
        ...(o.customerName ? { customerName: o.customerName } : {}),
        card: { flowMode: "DEFAULT", useEscrow: false, useCardPoint: false, useAppCardOnly: false },
      });
    } catch (e) {
      // 결제창을 닫으면 USER_CANCEL 로 끝난다
      const code = (e as { code?: string }).code;
      setMsg(code === "USER_CANCEL" ? "결제를 취소했습니다. 다시 결제하려면 버튼을 눌러 주세요." : (e as Error).message || "결제를 시작하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  const modeText = !pv ? "" : pv.mode === "extend"
    ? `지금 쓰시는 ${planName(pv.plan)} 이용권을 한 달 연장합니다. 종료일이 ${dot(pv.current!.end)}에서 ${dot(pv.end)}로 바뀌고, 한 달 건수가 새로 시작하는 날짜는 그대로입니다.`
    : pv.mode === "switch"
      ? `${planName(pv.current!.plan)} 이용권을 ${planName(pv.plan)} 이용권으로 바꿉니다. 오늘부터 새 이용권 건수로 다시 시작합니다.${pv.bonusDays ? ` 이전 이용권의 남은 기간을 금액 비율로 바꿔 ${pv.bonusDays}일을 더해 드립니다.` : ""}`
      : "결제하면 바로 이용권이 시작됩니다.";

  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="min-w-0 space-y-5">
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
                  <span className="mt-3 block text-2xl font-extrabold tabular-nums">{won(info?.plans[p.id as BuyPlanId]?.price ?? c.price)}<span className="ml-1 text-xs font-medium text-ink-400">/ 1개월</span></span>
                  <span className="mt-2 block text-sm font-semibold text-mint-700">공고 예측 월 {(c.quota ?? 0).toLocaleString()}건 · 입찰 분석 월 {c.analysis.toLocaleString()}건</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-ink-400">두 이용권은 기능이 같고 한 달 공고 예측·입찰 분석 건수만 다릅니다. <Link href="/pricing" className="underline">요금제 자세히 보기</Link></p>
        </section>
      </div>

      <aside className="card h-fit min-w-0 p-5 sm:p-6">
        <h2 className="text-lg font-extrabold">주문 내용</h2>
        {err ? (
          <p className="mt-3 text-sm text-coral">{err}</p>
        ) : !pv ? (
          <div className="mt-3 h-40 animate-pulse rounded-xl bg-ink-100/60" />
        ) : (
          <>
            <dl className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between gap-3"><dt className="text-ink-500">이용권</dt><dd className="font-semibold">{planName(plan)} 1개월</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">구분</dt><dd className="font-semibold">{pv.mode === "extend" ? "연장" : pv.mode === "switch" ? "이용권 변경" : "새로 구매"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">이용 기간</dt><dd className="text-right font-semibold tabular-nums">{dot(pv.start)} ~ {dot(pv.end)}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-ink-500">결제 수단</dt><dd className="text-right font-semibold">카드·간편결제</dd></div>
              <div className="flex items-baseline justify-between gap-3 border-t border-ink-100 pt-3"><dt className="font-bold">결제 금액</dt><dd className="text-2xl font-extrabold tabular-nums text-mint-700">{won(price)}</dd></div>
            </dl>
            <p className="mt-1 text-right text-xs text-ink-400">VAT 포함</p>
            <p className="mt-4 rounded-xl bg-paper px-3 py-2.5 text-xs leading-relaxed text-ink-600">{modeText}</p>
            <ul className="mt-3 space-y-1 text-xs leading-relaxed text-ink-500">
              <li>한 번 결제할 때 한 달씩 이용하며 자동으로 다시 결제되지 않습니다.</li>
              <li>{md(pv.end)}이 지나면 무료 체험으로 돌아가고, 그 전에 같은 이용권을 다시 사면 한 달이 이어서 연장됩니다.</li>
              <li>결제 영수증은 결제 후 화면과 마이페이지 이용권 구매내역에서 볼 수 있습니다.</li>
            </ul>
            <label className="mt-4 flex cursor-pointer gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#12b886]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span>주문 내용(이용권·이용 기간·금액)을 확인했으며 결제에 동의합니다. 해지·환불은 <Link href="/faq#pricing" className="underline">요금 FAQ</Link> 기준을 따릅니다.</span>
            </label>
            {info?.ready ? (
              <button type="button" onClick={pay} disabled={!agree || busy || !!info.suspended} className="btn-mint mt-5 w-full disabled:cursor-not-allowed disabled:opacity-50">
                {busy ? "결제창을 여는 중…" : `${won(price)} 결제하기`}
              </button>
            ) : (
              <>
                <button type="button" disabled className="btn-mint mt-5 w-full cursor-not-allowed opacity-50">결제 준비 중</button>
                <p className="mt-2 text-xs text-ink-500">온라인 결제를 준비하고 있습니다. 지금 이용권이 필요하시면 고객센터로 문의해 주세요.</p>
              </>
            )}
            {info?.suspended && <p className="mt-2 text-xs text-coral">이용이 정지된 계정은 이용권을 구매할 수 없습니다. 고객센터로 문의해 주세요.</p>}
            {info?.test && <p className="mt-2 text-xs font-semibold text-amber-700">테스트 결제 모드입니다. 결제창에서 결제해도 실제 금액이 청구되지 않습니다.</p>}
            {msg && <p className="mt-2 text-sm text-coral" role="alert">{msg}</p>}
            <p className="mt-3 text-center text-[11px] text-ink-400">결제는 토스페이먼츠 결제창에서 안전하게 진행됩니다.</p>
          </>
        )}
      </aside>
    </div>
  );
}
