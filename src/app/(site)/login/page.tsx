import type { Metadata } from "next";
import { LoginForm } from "@/components/account/LoginForm";
import { CONTACT_EMAIL } from "@/lib/privacy";

export const metadata: Metadata = { title: "로그인" };

export default function LoginPage() {
  return (
    <div className="container-x max-w-lg py-10 sm:py-16">
      <LoginForm email={CONTACT_EMAIL} />
    </div>
  );
}
