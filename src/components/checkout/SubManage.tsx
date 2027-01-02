"use client";

/**
 * 마이페이지 이용권 구매내역 맨 위 매월 정기결제 관리 (중계 서버 ?account=sub·sub-plan·sub-cancel·sub-resume·sub-start mode card).
 * 다음 결제일·금액·카드, 이용권 변경(다음 결제일부터), 카드 변경(결제가 밀렸으면 바로 다시 결제), 해지(다음 결제부터 멈춤)·해지 되돌리기.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { accountCall, refreshAccount, type SubInfo } from "@/lib/account";
import { dot, md, registerCard } from "@/lib/checkout";
import { planName } from "@/lib/plans";
import { BUY_PLANS, type BuyPlanId } from "@/lib/purchase";
import { plansOf, useSiteConfig } from "@/lib/siteConfig";

const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

export function SubManage({ sub: first }: { sub: SubInfo | null }) {
  const [sub, setSub] = useState<SubInfo | null>(first);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [ask, setAsk] = useState(false);
  const cfg = plansOf(useSiteConfig());
  const priceOf = (p: string) => cfg.find((c) => c.id === p)?.price ?? 0;
  /** 이 회원이 실제로 내는 금액: 동의한 금액과 지금 요금 중 적은 쪽 (서버 subscription.ts nextCharge 와 같은 식) */
  const myPrice = (p: string) => { const agreed = p === sub?.nextPlan ? sub?.nextPrice : p === sub?.plan ? sub?.price : null; return agreed ? Math.min(agreed, priceOf(p) || agreed) : priceOf(p); };
  // 카드 변경 결제창을 마치면 서버가 이 화면 ?card=done 으로 돌려보낸다
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("card") !== "done") return;
    setMsg("결제 카드를 바꿨습니다. 결제가 밀려 있었다면 새 카드로 바로 결제했습니다.");
    refreshAccount();
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  if (!sub) {
    return (
      <section className="card flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="font-bold">매월 정기결제</p>
          <p className="mt-1 text-sm text-ink-500">이용 중인 정기결제가 없습니다. 카드를 등록하면 매월 자동 결제되고 언제든 해지할 수 있습니다.</p>
        </div>
        <Link href="/checkout" className="btn-mint btn-sm shrink-0">정기결제 신청</Link>
      </section>
    );
  }

  const nextPlan = sub.nextPlan ?? sub.plan;
  const act = async (label: string, run: () => Promise<{ sub: SubInfo | null }>) => {
    if (busy) return;
    setBusy(label);
    setMsg("");
    try { const j = await run(); setSub(j.sub); refreshAccount(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(""); setAsk(false); }
  };
  const changeCard = async () => {
    if (busy) return;
    setBusy("card");
    setMsg("");
    try {
      // 결제창 결과는 서버가 받아 카드를 바꾸고(결제가 밀려 있으면 바로 청구) 이 화면 ?card=done 으로 돌려보낸다
      await registerCard(accountCall, { mode: "card" });
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(""); }
  };

  return (
    <section className={`card p-5 sm:p-6 ${sub.status === "past_due" ? "border-coral/40" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-semibold text-ink-500">매월 정기결제</p>
        <span className={`chip ${sub.status === "active" ? "border-mint bg-mint-50 text-mint-700" : sub.status === "past_due" ? "border-coral/40 text-coral" : ""}`}>
          {sub.status === "active" ? "이용 중" : sub.status === "canceled" ? "해지 신청됨" : "결제 실패"}
        </span>
      </div>
      <p className="mt-1 text-lg font-extrabold">{planName(sub.plan)} 이용권 · 매월 {won(myPrice(sub.plan))}</p>
      {sub.checking && <p className="mt-3 rounded-xl bg-paper px-3 py-2.5 text-sm text-ink-700" role="status">카드사에서 결제 결과를 받지 못해 확인하고 있습니다. 확인을 마칠 때까지 다시 결제되지 않습니다.</p>}
      {sub.status === "past_due" && (
        <p className="mt-3 rounded-xl bg-coral/10 px-3 py-2.5 text-sm text-ink-700" role="alert">
          {md(sub.nextPay)} 결제일에 카드 결제가 되지 않았습니다{sub.lastError ? ` (${sub.lastError})` : ""}. 하루에 한 번 다시 시도하며, 카드를 바꾸면 바로 다시 결제합니다. 결제가 될 때까지는 무료 체험으로 이용됩니다.
        </p>
      )}
      {sub.status === "canceled" && (
        <p className="mt-3 rounded-xl bg-paper px-3 py-2.5 text-sm text-ink-700">해지를 신청하셨습니다. 이미 결제한 기간은 {dot(dayBefore(sub.nextPay))}까지 이용하고, {md(sub.nextPay)}부터는 결제되지 않습니다. 그 전에는 해지를 취소할 수 있습니다.</p>
      )}
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-ink-400">{sub.status === "past_due" ? "밀린 결제일" : sub.status === "canceled" ? "이용 종료일" : "다음 결제일"}</dt><dd className="mt-0.5 font-semibold tabular-nums">{dot(sub.status === "canceled" ? dayBefore(sub.nextPay) : sub.nextPay)}</dd></div>
        <div><dt className="text-xs text-ink-400">다음 결제 금액</dt><dd className="mt-0.5 font-semibold tabular-nums">{sub.status === "canceled" ? "없음" : `${won(myPrice(nextPlan))} (${planName(nextPlan)})`}</dd></div>
        <div><dt className="text-xs text-ink-400">결제 카드</dt><dd className="mt-0.5 font-semibold">{sub.card || "등록한 카드"}</dd></div>
      </dl>
      {sub.nextPlan && sub.status !== "canceled" && <p className="mt-3 text-sm text-mint-700">{md(sub.nextPay)} 결제부터 {planName(sub.nextPlan)} 이용권으로 바뀝니다.</p>}

      {sub.status !== "canceled" && (
        <div className="mt-5 border-t border-ink-100 pt-4">
          <p className="text-sm font-bold">이용권 변경</p>
          <p className="mt-0.5 text-xs text-ink-500">다음 결제일부터 바꾼 이용권의 건수와 금액이 적용됩니다.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {BUY_PLANS.map((p: BuyPlanId) => (
              <button key={p} type="button" disabled={!!busy || nextPlan === p} onClick={() => act("plan", () => accountCall("sub-plan", { plan: p, amount: priceOf(p) }))}
                className={`rounded-xl border px-3 py-2 text-sm font-semibold ${nextPlan === p ? "border-mint bg-mint-50 text-mint-700" : "border-ink-100 hover:border-ink-300"} disabled:cursor-default`}>
                {planName(p)} · 월 {won(myPrice(p))}{p === sub.plan && !sub.nextPlan ? " (이용 중)" : p === sub.nextPlan ? " (다음 결제부터)" : ""}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2 border-t border-ink-100 pt-4">
        {sub.status !== "canceled" && <button type="button" className={sub.status === "past_due" ? "btn-mint btn-sm" : "btn-ghost btn-sm"} disabled={!!busy} onClick={changeCard}>{busy === "card" ? "카드 등록창을 여는 중…" : sub.status === "past_due" ? "카드 바꾸고 다시 결제" : "결제 카드 변경"}</button>}
        {sub.status === "canceled" ? (
          <button type="button" className="btn-mint btn-sm" disabled={!!busy} onClick={() => act("resume", () => accountCall("sub-resume", {}))}>해지 취소</button>
        ) : ask ? (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-ink-700">{sub.status === "past_due" ? "정기결제를 바로 끝냅니다." : `${md(sub.nextPay)}부터 결제되지 않습니다.`} 해지할까요?</span>
            <button type="button" className="btn-ghost btn-sm text-coral" disabled={!!busy} onClick={() => act("cancel", () => accountCall("sub-cancel", {}))}>해지</button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setAsk(false)}>그대로 두기</button>
          </span>
        ) : (
          <button type="button" className="btn-ghost btn-sm" disabled={!!busy} onClick={() => setAsk(true)}>정기결제 해지</button>
        )}
      </div>
      {msg && <p className="mt-3 text-sm text-ink-700" role="status">{msg}</p>}
      <p className="mt-3 text-xs text-ink-400">결제일 3일 전에 결제 예정 안내 메일을 보내 드립니다. 해지해도 이미 결제한 기간은 끝까지 이용하며 일할 환불은 없습니다. 결제 후 7일 안에 한 건도 쓰지 않았다면 <Link href="/refund" className="underline">환불·취소 정책</Link>에 따라 전액 환불됩니다.</p>
    </section>
  );
}

const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
