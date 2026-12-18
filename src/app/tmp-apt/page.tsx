import { Suspense } from "react";
import { AptPredictor } from "@/components/premium/AptPredictor";
export default function Page() {
  return <main className="mx-auto max-w-5xl px-4 py-8"><Suspense><AptPredictor /></Suspense></main>;
}
