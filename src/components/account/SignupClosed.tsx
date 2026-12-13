import Link from "next/link";

/** 관리자 설정에서 신규 회원가입을 꺼 두었을 때 가입 화면 대신 보이는 안내 (features.signupOpen) */
export function SignupClosed({ onCancel }: { onCancel?: () => void }) {
  return (
    <div className="card space-y-3 p-6 sm:p-8">
      <h2 className="text-xl font-extrabold">회원가입 안내</h2>
      <p className="text-sm text-ink-600">지금은 신규 회원가입을 받지 않습니다. 가입을 다시 받게 되면 이 화면에서 바로 가입하실 수 있습니다.</p>
      <p className="text-sm text-ink-600">이미 가입하신 분은 로그인해 주세요.</p>
      <div className="flex flex-wrap gap-2 pt-1">
        <Link href="/login" className="btn-mint btn-sm">로그인</Link>
        {onCancel && <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>돌아가기</button>}
      </div>
    </div>
  );
}
