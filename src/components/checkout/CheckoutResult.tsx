"use client";

/**
 * 정기결제 카드 등록 결제창에서 돌아온 화면. 결제창 결과는 중계 서버(?smartro-return)가 받아 빌링키 확인·첫 결제를 마친 뒤
 * ?sub=done(성공) 또는 ?sub=new|card&code=(실패)로 이 화면에 보낸다. 까닭은 주소가 아니라 서버(?account=sub 의 msg)에서 읽는다: 주소에 적힌 글을 그대로 보여 주면 가짜 안내 링크를 만들 수 있다. 성공이면 서버에서 정기결제 상태를 다시 읽어 보여 준다.
 * 새로고침하면 주소 값이 지워지므로(resetOnReload) 결과는 마이페이지 이용권 구매내역에서 다시 본다.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { accountCall, refreshAccount, useAccount, type SubInfo } from "@/lib/account";
import { dot } from "@/lib/checkout";
import { planName } from "@/lib/plans";

/** 서버가 보내는 실패 코드 (worker subscription.ts). 모르는 값은 FAIL 로 본다 */
const WHY: Record<string, string> = {
  READ: "카드 등록 결과를 읽지 못했습니다. 금액은 청구되지 않았습니다.",
  EXPIRED: "카드 등록 요청을 찾지 못했습니다. 처음부터 다시 진행해 주세요.",
  BUSY: "결제를 처리하고 있습니다. 잠시 뒤 이용권 구매내역에서 확인해 주세요.",
  FAIL: "카드 등록이나 결제를 마치지 못했습니다.",
};

export function CheckoutSuccess() {
  const acc = useAccount();
  const [err, setErr] = useState("");
  const [none, setNone] = useState(false);
  const [sub, setSub] = useState<SubInfo | null | undefined>(undefined);
  const sent = useRef(false);
  const inside = acc.status === "in";

  useEffect(() => {
    if (!inside || sent.current) return;
    const q = new URLSearchParams(window.location.search);
    if (!q.has("sub")) { setNone(true); return; }
    sent.current = true;
    const code = q.get("code");
    if (code) {
      if (code !== "FAIL" && Object.hasOwn(WHY, code)) { setErr(WHY[code]); return; }
      accountCall<{ msg?: string }>("sub").then((j) => setErr(j.msg || WHY.FAIL), () => setErr(WHY.FAIL));
      return;
    }
    accountCall<{ sub: SubInfo | null }>("sub")
      .then((j) => { setSub(j.sub ?? null); refreshAccount(); })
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
  return (
    <Box title="정기결제를 확인하고 있습니다">
      <p>잠시만 기다려 주세요. 이 화면을 닫거나 새로고침하지 마세요.</p>
      <div className="mt-5 h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full w-1/3 animate-pulse rounded-full bg-mint" /></div>
    </Box>
  );
}

export function CheckoutFail() {
  const [code, setCode] = useState("");
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setCode((q.get("code") ?? "").replace(/[^0-9A-Za-z_-]/g, "").slice(0, 20));
  }, []);
  const cancel = !code || code === "USER_CANCEL";
  return (
    <Box title={cancel ? "결제를 취소했습니다" : "결제가 완료되지 않았습니다"} tone={cancel ? undefined : "bad"}>
      <p>{cancel ? "결제창을 닫아 결제가 진행되지 않았습니다. 금액은 청구되지 않았습니다." : "결제 중 문제가 생겼습니다. 금액은 청구되지 않았습니다."}</p>
      {code && !cancel && <p className="mt-1 text-xs text-ink-400">사유 코드 {code}</p>}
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
