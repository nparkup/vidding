import type { Metadata } from "next";
import { VerifyForm } from "@/components/account/VerifyForm";

export const metadata: Metadata = { title: "이메일 확인" };

export default function VerifyPage() {
  return <div className="container-x max-w-lg py-10 sm:py-16"><VerifyForm /></div>;
}
