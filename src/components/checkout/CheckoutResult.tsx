"use client";

/**
 * 결제창에서 돌아온 화면. success: 서버가 포트원에 결제를 확인(?account=confirm) → 이용권 시작. 실패·취소면 이유를 보여 준다.
 * 새로고침하면 주소의 결제 값이 지워지므로(resetOnReload) 승인 결과는 마이페이지 이용권 구매내역에서 다시 본다.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { accountCall, refreshAccount, useAccount, type SubInfo } from "@/lib/account";
import { dot, type ConfirmedOrder } from "@/lib/checkout";
import { planName } from "@/lib/plans";

const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

export function CheckoutSuccess() {
  const acc = useAccount();
  const [order, setOrder] = useState<ConfirmedOrder | null>(null);
  const [err, setErr] = useState("");
  const [none, setNone] = useState(false);
  const [sub, setSub] = useState<SubInfo | null | undefined>(undefined);
  const sent = useRef(false);
  const inside = acc.status === "in";

  useEffect(() => {
    if (!inside || sent.current) return;
    const q = new URLSearchParams(window.location.search);
    // 매월 정기결제: PC는 신청 화면이 끝낸 뒤 ?sub=done, 휴대폰은 카드 등록창이 ?sub=new|card&billingKey= 로 돌려보낸다
    if (q.has("sub")) {
      if (q.get("code")) { setErr(q.get("message") || "카드 등록을 마치지 못했습니다. 금액은 청구되지 않았습니다."); return; }
      sent.current = true;
      const key = q.get("billingKey");
      (key ? accountCall<{ sub: SubInfo | null }>("sub", { billingKey: key }) : accountCall<{ sub: SubInfo | null }>("sub"))
        .then((j) => { setSub(j.sub ?? null); refreshAccount(); })
        .catch((e: Error) => setErr(e.message));
      return;
    }
    const paymentId = q.get("paymentId");
    if (!paymentId) { setNone(true); return; }
    // 휴대폰 결제창이 실패·취소로 돌려보낸 경우
    if (q.get("code")) { setErr(q.get("message") || "결제가 완료되지 않았습니다."); return; }
    sent.current = true;
    accountCall<{ order: ConfirmedOrder }>("confirm", { paymentId })
      .then((j) => { setOrder(j.order); refreshAccount(); })
      .catch((e: Error) => setErr(e.message));
  }, [inside]);

  if (acc.status === "out") {
    return (
      <Box title="로그인이 필요합니다">
        <p>결제를 마무리하려면 같은 계정으로 로그인해 주세요. 결제가 승인되지 않았다면 금액은 청구되지 않습니다.</p>
        <Actions><Link href="/login?next=/account/purchases" className="btn-primary">로그인</Link></Actions>
      </Box>
    );
  }
  if (none) {
    return (
      <Box title="결제 결과를 마이페이지에서 확인해 주세요">
        <p>이 화면에는 결제 정보가 없습니다. 결제한 이용권은 마이페이지 이용권 구매내역에서 볼 수 있습니다.</p>
        <Actions><Link href="/account/purchases" className="btn-primary">이용권 구매내역</Link><Link href="/checkout" className="btn-ghost">이용권 구매</Link></Actions>
      </Box>
    );
  }
  if (err) {
    return (
      <Box title="결제를 마치지 못했습니다" tone="bad">
        <p>{err}</p>
        <p className="mt-2 text-ink-500">승인되지 않은 결제는 청구되지 않습니다. 카드 승인 문자를 받으셨는데 이용권이 보이지 않으면 고객센터로 문의해 주세요.</p>
        <Actions><Link href="/checkout" className="btn-primary">다시 구매하기</Link><Link href="/account/purchases" className="btn-ghost">이용권 구매내역</Link></Actions>
      </Box>
    );
  }
  if (sub === null) {
    return (
      <Box title="정기결제를 확인하지 못했습니다" tone="bad">
        <p>이용 중인 정기결제가 없습니다. 카드 등록이나 첫 결제가 끝나지 않았다면 금액은 청구되지 않았습니다.</p>
        <Actions><Link href="/checkout" className="btn-primary">다시 신청하기</Link><Link href="/account/purchases" className="btn-ghost">이용권 구매내역</Link></Actions>
      </Box>
    );
  }
  if (sub) {
    const u = acc.status === "in" ? acc.usage : undefined;
    return (
      <Box title={`${planName(sub.plan)} 이용권 매월 정기결제가 시작되었습니다`} tone="good">
        <dl className="mt-1 space-y-2">
          <Row k="이용권" v={`${planName(sub.plan)} · 매월 자동결제`} />
          {u?.mode === "paid" && u.end && <Row k="지금 이용권 종료일" v={dot(u.end)} />}
          <Row k="다음 결제일" v={dot(sub.nextPay)} />
          {sub.card && <Row k="결제 카드" v={sub.card} />}
        </dl>
        <p className="mt-4 text-xs text-ink-500">결제일 3일 전에 결제 예정 안내 메일을 보내 드립니다. 해지·이용권 변경·카드 변경은 마이페이지 이용권 구매내역에서 할 수 있습니다.</p>
        <Actions>
          <Link href="/premium" className="btn-mint">입찰점수 예측 시작</Link>
          <Link href="/account/purchases" className="btn-ghost">정기결제 관리</Link>
        </Actions>
      </Box>
    );
  }
  if (!order) {
    return (
      <Box title="결제를 승인하고 있습니다">
        <p>잠시만 기다려 주세요. 이 화면을 닫거나 새로고침하지 마세요.</p>
        <div className="mt-5 h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full w-1/3 animate-pulse rounded-full bg-mint" /></div>
      </Box>
    );
  }
  return (
    <Box title={`${planName(order.plan)} 이용권이 시작되었습니다`} tone="good">
      <dl className="mt-1 space-y-2">
        <Row k="이용 기간" v={`${dot(order.start)} ~ ${dot(order.end)}`} />
        <Row k="결제 금액" v={`${won(order.amount)} (VAT 포함)`} />
        {order.method && <Row k="결제 수단" v={order.method} />}
        <Row k="주문 번호" v={order.orderId} />
      </dl>
      <Actions>
        <Link href="/premium" className="btn-mint">입찰점수 예측 시작</Link>
        <Link href="/account/purchases" className="btn-ghost">이용권 구매내역</Link>
        {order.receipt && /^https:\/\//.test(order.receipt) && <a href={order.receipt} target="_blank" rel="noreferrer" className="btn-ghost">영수증 보기</a>}
      </Actions>
    </Box>
  );
}

export function CheckoutFail() {
  const [why, setWhy] = useState<{ code: string; message: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setWhy({ code: q.get("code") ?? "", message: q.get("message") ?? "" });
  }, []);
  const cancel = why?.code === "PAY_PROCESS_CANCELED" || why?.code === "USER_CANCEL";
  return (
    <Box title={cancel ? "결제를 취소했습니다" : "결제가 완료되지 않았습니다"} tone={cancel ? undefined : "bad"}>
      <p>{cancel ? "결제창을 닫아 결제가 진행되지 않았습니다. 금액은 청구되지 않았습니다." : why?.message || "결제 중 문제가 생겼습니다. 금액은 청구되지 않았습니다."}</p>
      {why?.code && !cancel && <p className="mt-1 text-xs text-ink-400">사유 코드 {why.code}</p>}
      <Actions><Link href="/checkout" className="btn-primary">다시 구매하기</Link><Link href="/pricing" className="btn-ghost">요금제 보기</Link></Actions>
    </Box>
  );
}

function Box({ title, tone, children }: { title: string; tone?: "good" | "bad"; children: React.ReactNode }) {
  return (
    <div className="card mx-auto max-w-xl p-6 sm:p-10">
      <p className={`text-xl font-extrabold ${tone === "good" ? "text-mint-700" : tone === "bad" ? "text-coral" : ""}`}>{title}</p>
      <div className="mt-3 text-sm leading-relaxed text-ink-700">{children}</div>
    </div>
  );
}

const Actions = ({ children }: { children: React.ReactNode }) => <div className="mt-6 flex flex-wrap gap-2">{children}</div>;
const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3 border-b border-ink-100 pb-2 last:border-0"><dt className="text-ink-500">{k}</dt><dd className="text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{v}</dd></div>
);
