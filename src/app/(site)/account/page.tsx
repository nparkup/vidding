import type { Metadata } from "next";
import { AccountView } from "@/components/account/AccountView";
import { PageTitle } from "@/components/account/MyPage";

export const metadata: Metadata = { title: "마이페이지 · 회원정보" };

export default function AccountPage() {
  return (
    <>
      <PageTitle title="회원정보" lead="가입 정보와 비밀번호를 바꾸고, 로그아웃하거나 탈퇴할 수 있습니다." />
      <AccountView email={process.env.NEXT_PUBLIC_APPLY_EMAIL || "hello@bidmatrix.kr"} />
    </>
  );
}
