"use client";

/**
 * 이용권 구매 안내. 무료 체험을 다 쓴 회원, 이용권이 끝났거나 곧 끝나는 회원, 이번 달 건수를 다 쓴 회원에게 보인다 (src/lib/checkout.ts buyReason).
 * - BuyBar: 모든 화면 상단 띠 (오늘 하루 닫기)
 * - BuyCallout: 마이페이지·예측·분석 화면 안 안내 상자
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useAccount } from "@/lib/account";
import { buyReason, checkoutHref, md, type BuyReason } from "@/lib/checkout";
import { planName } from "@/lib/plans";
import { isBuyPlan } from "@/lib/purchase";
import { kstToday } from "@/lib/usagePeriod";

const OFF_KEY = "bm-buynudge.v1";

function copy(r: { reason: BuyReason; end?: string; plan?: string }, hasSub: boolean): { text: string; cta: string; href: string } {
  const p = r.plan ? planName(r.plan) : "";
  const same = isBuyPlan(r.plan) ? r.plan : undefined;
  switch (r.reason) {
    case "trial-done":
      return { text: "무료 체험을 모두 사용했습니다. 이용권 정기결제를 신청하면 공고 예측·입찰 분석을 매달 이어서 쓸 수 있습니다.", cta: "정기결제 신청", href: checkoutHref() };
    case "pass-ended":
      return { text: `${p} 이용권이 ${md(r.end!)}에 끝났습니다. 정기결제를 신청하면 바로 이어서 쓸 수 있습니다.`, cta: "정기결제 신청", href: checkoutHref(same) };
    case "pass-ending":
      return hasSub
        ? { text: `정기결제를 해지하셔서 ${p} 이용권이 ${md(r.end!)}에 끝납니다. 해지를 취소하면 끊김 없이 이어집니다.`, cta: "해지 취소", href: "/account/purchases" }
        : { text: `${p} 이용권이 ${md(r.end!)}에 끝납니다. 정기결제를 신청하면 끝나는 다음 날부터 매월 자동으로 이어집니다.`, cta: "정기결제 신청", href: checkoutHref(same) };
    case "quota-done":
      return hasSub
        ? { text: `${p} 이용권의 이번 달 건수를 모두 사용했습니다. 다음 결제일부터 건수가 많은 이용권으로 바꿀 수 있습니다.`, cta: "이용권 바꾸기", href: "/account/purchases" }
        : { text: `${p} 이용권의 이번 달 건수를 모두 사용했습니다. 건수가 많은 이용권으로 정기결제를 신청할 수 있습니다.`, cta: "정기결제 신청", href: checkoutHref(r.plan === "lite" ? "standard" : same) };
    case "pay-failed":
      return { text: `${md(r.end!)} 이용권 정기결제가 카드 문제로 되지 않았습니다. 카드를 바꾸면 바로 다시 결제됩니다.`, cta: "카드 바꾸기", href: "/account/purchases" };
  }
}

/** 구매 화면·로그인·가입·관리자, 그리고 같은 안내 상자가 있는 마이페이지에서는 띠를 숨긴다 */
const HIDE = /^\/(checkout|login|apply|admin|account)(\/|$)/;

export function BuyBar() {
  const acc = useAccount();
  const path = usePathname() ?? "";
  const [off, setOff] = useState(true);
  const r = buyReason(acc);
  const tag = r ? `${kstToday()}:${r.reason}` : "";
  useEffect(() => {
    if (!tag) return;
    try { setOff(localStorage.getItem(OFF_KEY) === tag); } catch { setOff(false); }
  }, [tag]);
  if (!r || off || HIDE.test(path)) return null;
  const c = copy(r, !!(acc.status === "in" && acc.sub));
  return (
    <div className="border-b border-mint-100 bg-mint-50 text-sm text-ink-700" role="status">
      <div className="container-x flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 py-2 text-center">
        <span className="[overflow-wrap:anywhere]">{c.text}</span>
        <Link href={c.href} className="rounded-full bg-mint px-3 py-1 text-xs font-bold text-white hover:bg-mint-600">{c.cta}</Link>
        <button type="button" className="text-xs text-ink-400 underline underline-offset-2 hover:text-ink" onClick={() => { try { localStorage.setItem(OFF_KEY, tag); } catch { /* 이 화면에서만 닫는다 */ } setOff(true); }}>오늘 그만 보기</button>
      </div>
    </div>
  );
}

/** 화면 안 안내 상자. always: 무료 체험 중인 회원에게도 항상 보인다 (마이페이지) */
export function BuyCallout({ className = "", always = false }: { className?: string; always?: boolean }) {
  const acc = useAccount();
  if (acc.status !== "in" || !acc.usage || acc.usage.admin) return null;
  const r = buyReason(acc);
  if (!r) {
    if (!always || acc.usage.mode === "paid") return null;
    return (
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink-100 bg-paper px-4 py-3 text-sm ${className}`}>
        <span className="min-w-0 text-ink-700">지금은 무료 체험으로 이용 중입니다. 이용권 정기결제를 신청하면 매달 공고 예측·입찰 분석 건수가 새로 채워집니다.</span>
        <Link href={checkoutHref()} className="btn-mint btn-sm shrink-0">정기결제 신청</Link>
      </div>
    );
  }
  const c = copy(r, !!(acc.status === "in" && acc.sub));
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-mint-100 bg-mint-50 px-4 py-3 text-sm ${className}`}>
      <span className="min-w-0 font-semibold text-ink-700">{c.text}</span>
      <Link href={c.href} className="btn-mint btn-sm shrink-0">{c.cta}</Link>
    </div>
  );
}
