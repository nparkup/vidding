import type { Metadata } from "next";
import { CheckoutFail } from "@/components/checkout/CheckoutResult";

export const metadata: Metadata = { title: "이용권 결제 실패", robots: { index: false } };

export default function Page() {
  return (
    <div className="container-x py-10 sm:py-16">
      <CheckoutFail />
    </div>
  );
}
