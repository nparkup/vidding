import type { Metadata } from "next";
import { Suspense } from "react";
import { BidViewFallback } from "../../bids/view/BidView";
import { D2bBidView } from "./D2bBidView";

export const metadata: Metadata = { title: "국방전자조달 공고 상세" };

export default function D2bBidViewPage() {
  return (
    <Suspense fallback={<BidViewFallback />}>
      <D2bBidView />
    </Suspense>
  );
}
