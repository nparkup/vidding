"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { MemberOnly } from "@/components/account/MyPage";
import { RivalExplorer } from "@/components/analysis/RivalExplorer";
import { useAccount } from "@/lib/account";

function Inner() {
  const acc = useAccount();
  if (acc.status !== "in") return null;
  return <RivalExplorer mode="mine" fixed={{ bizno: acc.bizno, name: acc.company }} />;
}

/** 마이페이지 우리 회사 진단: 회원 사업자번호로 자기 회사를 바로 진단 */
export function MyDiagnosis() {
  return <MemberOnly next="/account/diagnosis"><Inner /></MemberOnly>;
}

/** 예전 주소(/analysis/mine)는 마이페이지로 옮긴다. 로그인 전이면 로그인 뒤 돌아온다 */
export function MineRedirect() {
  const router = useRouter();
  const acc = useAccount();
  useEffect(() => {
    if (acc.status === "loading") return;
    router.replace(acc.status === "in" ? "/account/diagnosis" : "/login?next=/account/diagnosis");
  }, [acc.status, router]);
  return <div className="container-x py-16 text-center text-sm text-ink-500">우리 회사 진단은 마이페이지로 옮겼습니다. 이동하는 중…</div>;
}
