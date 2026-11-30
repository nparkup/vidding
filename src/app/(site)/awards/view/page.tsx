import type { Metadata } from "next";
import { Suspense } from "react";
import { AwardDetailView } from "@/components/analysis/AwardDetailView";

export const metadata: Metadata = { title: "낙찰 상세" };

export default function AwardViewPage() {
  return (
    <Suspense fallback={<div className="container-x py-10"><div className="card h-60 animate-pulse" /></div>}>
      <AwardDetailView />
    </Suspense>
  );
}
