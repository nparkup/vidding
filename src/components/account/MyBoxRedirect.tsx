"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** 예전 /mybox 주소로 오면 마이페이지 내 공고 보관함으로 보낸다 (뒤로 가기에 예전 주소가 남지 않게 replace) */
export function MyBoxRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace("/account/favorites"); }, [router]);
  return (
    <div className="container-x py-16 text-sm text-ink-500">
      내 공고 보관함은 마이페이지로 옮겼습니다. <Link href="/account/favorites" className="font-semibold text-mint-700 underline">마이페이지 내 공고 보관함</Link>으로 이동합니다.
    </div>
  );
}
