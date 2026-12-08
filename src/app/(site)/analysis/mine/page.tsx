import type { Metadata } from "next";
import { MineRedirect } from "@/components/account/MyDiagnosis";

export const metadata: Metadata = { title: "우리 회사 진단", robots: { index: false } };

/** 우리 회사 진단은 마이페이지(/account/diagnosis)로 옮겼다 */
export default function MinePage() {
  return <MineRedirect />;
}
