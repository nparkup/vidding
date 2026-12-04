import type { Metadata } from "next";
import { CheckoutSuccess } from "@/components/checkout/CheckoutResult";

export const metadata: Metadata = { title: "이용권 결제 완료", robots: { index: false } };

export default function Page() {
  return (
    <div className="container-x py-10 sm:py-16">
      <CheckoutSuccess />
    </div>
  );
}
