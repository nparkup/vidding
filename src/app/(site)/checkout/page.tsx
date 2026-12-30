import type { Metadata } from "next";
import { CheckoutView } from "@/components/checkout/CheckoutView";

export const metadata: Metadata = { title: "이용권 정기결제" };

export default function Page() {
  return (
    <div className="container-x py-8 sm:py-12">
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">이용권 정기결제</h1>
      <p className="mt-2 text-sm text-ink-500">필요한 건수에 맞는 이용권을 골라 카드를 등록하면 매월 자동 결제됩니다. VAT 포함 · 약정 없음(언제든 해지) · 낙찰 성공보수 없음</p>
      <div className="mt-6">
        <CheckoutView />
      </div>
    </div>
  );
}
