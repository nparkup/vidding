import type { Metadata } from "next";
import { Suspense } from "react";
import { BidView, BidViewFallback } from "./BidView";

export const metadata: Metadata = { title: "나라장터 공고 상세" };

export default function BidViewPage() {
  return (
    <Suspense fallback={<BidViewFallback />}>
      <BidView />
    </Suspense>
  );
}
