import type { Metadata } from "next";
import { ResetForm } from "@/components/account/ResetForm";
import { CONTACT_EMAIL } from "@/lib/privacy";

export const metadata: Metadata = { title: "비밀번호 재설정" };

export default function ResetPage() {
  return <div className="container-x max-w-lg py-10 sm:py-16"><ResetForm email={CONTACT_EMAIL} /></div>;
}
