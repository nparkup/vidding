"use client";

/**
 * 마이페이지 사업자정보설정 (사용자 요청 2026-12-01).
 * 회원가입 때 등록한 사업자등록번호로 기업 정보를 조회하고, 입찰점수 예측의 '점수 계산에 쓰는 값'(업력·종업원 수·기술인력·
 * 직접 추가 실적·신용평가등급·창업기업 여부)을 고쳐 회원 정보에 저장한다. 제안서 준비 수준은 공고마다 달라 넣지 않는다.
 * 저장한 값은 입찰점수 예측(NaraPredictFlow·ScorePredictor)이 기업 조회 뒤 자동 값 위에 덮어 쓴다.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { accountCall, refreshAccount, useAccount, useAccountRefresh, type AccountMember } from "@/lib/account";
import { validBizno, type CorpLookup } from "@/lib/corpLookup";
import { applyBizProfile, bizProfileOf, CompanyBasics, CORP_LOOKUP_ON, fetchCorp, useCompanyStore } from "@/components/premium/ScorePredictor";
import { CorpCard } from "@/components/premium/NaraPredictFlow";
import { LoadingBar } from "@/components/premium/LoadingBar";

const fmtBizno = (no: string) => no.replace(/^(\d{3})(\d{2})(\d{5})$/, "$1-$2-$3");
const when = (iso: string) => new Date(iso).toLocaleString("ko-KR", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" });

type Lookup = { status: "idle" | "loading" } | { status: "done"; corp: CorpLookup } | { status: "error"; msg: string };

export function BusinessSettings() {
  const acc = useAccount();
  useAccountRefresh();
  const store = useCompanyStore();
  const [lookup, setLookup] = useState<Lookup>({ status: "idle" });
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const applied = useRef("");
  const bizno = acc.status === "in" && validBizno(acc.bizno) ? acc.bizno : "";
  const member: AccountMember | undefined = acc.status === "in" ? acc.member : undefined;
  const saved = member?.biz;

  async function run(no: string) {
    setLookup({ status: "loading" });
    setMsg(null);
    applied.current = "";
    try {
      const c = await fetchCorp(no);
      if (!c.corpName && !c.nts?.registered) setLookup({ status: "error", msg: "조회된 기업 정보가 없습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." });
      else { store.fill(c); setLookup({ status: "done", corp: c }); }
    } catch (e) {
      setLookup({ status: "error", msg: (e as Error).message || "조회에 실패했습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." });
    }
  }

  const started = useRef("");
  useEffect(() => {
    if (!bizno || started.current === bizno) return;
    started.current = bizno;
    if (CORP_LOOKUP_ON) run(bizno);
    else setLookup({ status: "error", msg: "기업 조회 서버에 연결할 수 없습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bizno]);

  // 조회가 끝나면(또는 조회 실패) 저장한 값을 자동 값 위에 덮어 쓴다. 회원 정보가 늦게 와도 한 번 적용
  const ready = lookup.status === "done" || lookup.status === "error";
  useEffect(() => {
    if (!ready || !saved) return;
    const k = `${lookup.status}:${saved.savedAt ?? ""}`;
    if (applied.current === k) return;
    applied.current = k;
    applyBizProfile(store, saved);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, saved]);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await accountCall("biz", bizProfileOf(store));
      await refreshAccount();
      setMsg({ ok: true, t: "저장했습니다. 입찰점수 예측에서 이 값으로 계산합니다." });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }

  if (acc.status === "loading") return <div className="h-64 animate-pulse rounded-2xl bg-ink-100/60" />;
  if (acc.status === "out") {
    return (
      <div className="card p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">로그인이 필요합니다</p>
        <p className="mt-2 text-sm text-ink-500">로그인하면 회원가입 때 등록한 사업자정보로 점수 계산에 쓰는 값을 저장할 수 있습니다.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link href="/login?next=/account/business" className="btn-primary">로그인</Link>
          <Link href="/apply" className="btn-ghost">회원가입</Link>
        </div>
      </div>
    );
  }
  if (!bizno) {
    return <div className="card p-6 text-sm text-ink-500 sm:p-8">회원 정보에 사업자등록번호가 없어 기업을 조회할 수 없습니다.</div>;
  }
  const corp = lookup.status === "done" ? lookup.corp : null;
  return (
    <div className="space-y-5">
      <section className="card p-5 sm:p-6">
        <p className="font-bold">사업자 정보</p>
        <p className="mt-1 text-sm text-ink-500">회원가입 등록 기업 <b className="text-ink">{member?.company || acc.company}</b> · 사업자등록번호 {fmtBizno(bizno)}</p>
        {lookup.status === "loading" && <LoadingBar label="국세청·나라장터·금융위원회 기업 정보를 조회하는 중" />}
        {lookup.status === "error" && <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-ink">{lookup.msg}</p>}
        {corp && <CorpCard corp={corp} blocker={null} />}
        {lookup.status !== "loading" && CORP_LOOKUP_ON && <button type="button" className="mt-3 text-xs font-semibold text-ink-500 underline-offset-4 hover:text-ink hover:underline" onClick={() => run(bizno)}>다시 조회</button>}
      </section>

      <section className="card p-5 sm:p-6">
        <p className="font-bold">점수 계산에 쓰는 값</p>
        {!ready ? <div className="mt-4 h-40 animate-pulse rounded-2xl bg-ink-100/60" /> : (
          <>
            <div className="mt-4 grid gap-x-3 gap-y-4 sm:grid-cols-3">
              <CompanyBasics store={store} corp={corp} perfAuto credit smallFirm perfLabel="실적 (억원)" />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-ink-500">
              저장한 값은 나라장터·누리장터 입찰 예측에서 이 회사를 조회하면 자동으로 불러옵니다.<br />
              업력·종업원 수는 공공데이터 값과 다르게 고친 경우에만 저장하고, 고치지 않으면 예측할 때마다 최신 공공데이터 값을 씁니다.
            </p>
            {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="button" onClick={save} disabled={busy} className="btn-primary btn-sm">{busy ? "저장 중…" : "저장"}</button>
              {saved?.savedAt && <span className="text-xs text-ink-400">마지막 저장 {when(saved.savedAt)}</span>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
