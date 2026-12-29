"use client";

/**
 * 마이페이지 사업자정보설정 (사용자 요청 2026-12-01).
 * 회원가입 때 등록한 사업자등록번호로 기업 정보를 조회하고, 입찰점수 예측의 '입찰 기업 정보'(업력·종업원 수·기술인력·
 * 직접 추가 실적·신용평가등급·창업기업 여부)을 고쳐 회원 정보에 저장한다. 제안서 준비 수준은 공고마다 달라 넣지 않는다.
 * 저장한 값은 입찰점수 예측(NaraPredictFlow·ScorePredictor)이 기업 조회 뒤 자동 값 위에 덮어 쓴다.
 * 특허(2026-12-07)는 특허청 등록원부로 조회한 목록·뺀 건·직접 더한 건수를 함께 저장한다 (PatentSettings).
 * 사업자 정보(2026-12-08): 조회 결과(기업명·대표·사업자 상태·본사 소재지·참여 분야·등록 업종)를 '직접 수정'으로 고쳐 저장한다.
 * 조회 값과 다른 칸만 corpEdit 로 남기고, 다시 조회해도 고친 값이 우선한다 (CorpEditForm, lib/bizProfile applyCorpEdit).
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { accountCall, refreshAccount, useAccount, useAccountRefresh, type AccountMember } from "@/lib/account";
import { validBizno, type CorpLookup } from "@/lib/corpLookup";
import { hasLookupErrors, loadSavedCorp, mergeWithSaved, saveCorp as storeCorp, savedDate, withCompanyName } from "@/lib/bizCorp";
import { applyBizProfile, bizProfileOf, CompanyBasics, CorpPanel, CORP_LOOKUP_ON, fetchCorp, fetchPatentLookup, savedPatentLookup, useCompanyStore } from "@/components/premium/ScorePredictor";
import { PatentSettings } from "./PatentSettings";
import type { PatentLookup } from "@/lib/patents";
import { CorpCard } from "@/components/premium/NaraPredictFlow";
import { applyCorpEdit, corpEditValues, diffCorpEdit, editedKeys, type CorpEdit } from "@/lib/corpEdit";
import { CorpEditForm, type CorpEditValues } from "./CorpEditForm";
import { LoadingBar } from "@/components/premium/LoadingBar";
import { TrustPicker } from "@/components/premium/TrustPicker";
import { applyTrustAuto, trustFromCorp } from "@/lib/trustAuto";

const fmtBizno = (no: string) => no.replace(/^(\d{3})(\d{2})(\d{5})$/, "$1-$2-$3");
const when = (iso: string) => new Date(iso).toLocaleString("ko-KR", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Seoul" });

type Lookup = { status: "idle" | "loading" } | { status: "done"; corp: CorpLookup; savedAt?: string } | { status: "error"; msg: string };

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
  /** 회원가입 때 등록한 회사명: 나라장터·금융위원회에 없는 회사(신규 개인사업자 등)의 상호로 쓴다 */
  const companyName = member?.company || (acc.status === "in" ? acc.company : "");
  const [patentRes, setPatentRes] = useState<PatentLookup | null>(null);
  const [patentLoading, setPatentLoading] = useState(false);
  const [patentOff, setPatentOff] = useState<Set<string>>(new Set());
  const [patentExtra, setPatentExtra] = useState(0);
  /** 사업자 정보 직접 수정 칸 (null 이면 보기) */
  const [editing, setEditing] = useState<CorpEditValues | null>(null);
  const [corpMsg, setCorpMsg] = useState<{ ok: boolean; t: string } | null>(null);

  /** 자동 조회가 안 되면(한도·오류) 저장한 목록을 보여 주고 그대로 다시 저장한다 */
  const patentAuto = patentRes?.status === "ok" || patentRes?.status === "none";
  const patentSaved = !patentAuto && !patentLoading && patentRes ? savedPatentLookup(bizno, saved) : null;
  const shownPatents = patentSaved ?? patentRes;

  async function runPatents(no: string) {
    setPatentLoading(true);
    try { setPatentRes(await fetchPatentLookup(no)); } finally { setPatentLoading(false); }
  }

  /** 기업 조회. fresh 가 아니면 저장한 조회 결과부터 쓴다. 새로 조회한 결과는 저장해 입찰점수 예측이 불러 쓴다 */
  async function run(no: string, fresh = true) {
    setLookup({ status: "loading" });
    setMsg(null);
    applied.current = "";
    try {
      // 일부 출처 조회에 실패한 채 저장된 결과는 쓰지 않고 새로 조회한다 (일시 오류가 30일 동안 남지 않게)
      const prev = await loadSavedCorp(no);
      const saved0 = fresh ? null : prev;
      if (saved0 && !hasLookupErrors(saved0)) { store.fill(saved0); setLookup({ status: "done", corp: saved0, savedAt: saved0.savedAt }); return; }
      if (!CORP_LOOKUP_ON) { setLookup({ status: "error", msg: "기업 조회 서버에 연결할 수 없습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." }); return; }
      const c = withCompanyName(mergeWithSaved(await fetchCorp(no), prev), companyName);
      if (!c.corpName && !c.nts?.registered) setLookup({ status: "error", msg: "조회된 기업 정보가 없습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." });
      else {
        store.fill(c);
        const s0 = await storeCorp(c);
        setLookup({ status: "done", corp: c, savedAt: s0?.savedAt });
      }
    } catch (e) {
      setLookup({ status: "error", msg: (e as Error).message || "조회에 실패했습니다. 값은 아래에서 직접 넣어 저장할 수 있습니다." });
    }
  }

  const started = useRef("");
  useEffect(() => {
    if (!bizno || started.current === bizno) return;
    started.current = bizno;
    void runPatents(bizno);
    void run(bizno, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bizno]);

  // 조회가 끝나면(또는 조회 실패) 저장한 값을 자동 값 위에 덮어 쓴다. 회원 정보가 늦게 와도 한 번 적용
  const ready = lookup.status === "done" || lookup.status === "error";
  useEffect(() => {
    if (!ready || !saved) return;
    const k = `${lookup.status}:${saved.savedAt ?? ""}`;
    if (applied.current === k) return;
    applied.current = k;
    // 고친 기업 정보(개업일·종업원 수·재무 등)로 자동 값을 다시 채운 뒤 저장한 입력 값을 덮어 쓴다
    if (lookup.status === "done" && saved.corpEdit) store.fill(applyCorpEdit(lookup.corp, saved.corpEdit));
    applyBizProfile(store, saved);
    setPatentOff(new Set(saved.patentOff ?? []));
    setPatentExtra(saved.patentExtra ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, saved]);

  const lookupCorp = lookup.status === "done" ? lookup.corp : null;
  /** 신뢰도 가감점 항목 중 공공데이터로 확인되는 것(장애인기업·여성기업) */
  const trustAuto = useMemo(() => (lookupCorp ? trustFromCorp(lookupCorp) : {}), [lookupCorp]);
  // 신뢰도 가감점을 저장한 적이 없으면 공공데이터 확인값으로 1차 체크한다
  const trustSeeded = useRef("");
  useEffect(() => {
    if (!lookupCorp || saved?.trustItems || trustSeeded.current === lookupCorp.bizno) return;
    trustSeeded.current = lookupCorp.bizno;
    store.setCo((c) => ({ ...c, trustItems: applyTrustAuto(c.trustItems ?? [], trustAuto) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupCorp, saved?.trustItems, trustAuto]);
  /** 입찰 기업 정보·특허·사업자 정보 수정 값을 한 번에 저장한다 (회원 biz 하나) */
  async function persist(corpEdit: CorpEdit | undefined) {
    const list = shownPatents?.items ?? [];
    await accountCall("biz", {
      ...bizProfileOf(store),
      patents: list,
      patentCheckedAt: shownPatents?.checkedAt,
      patentOff: list.filter((p) => patentOff.has(p.no)).map((p) => p.no),
      patentExtra,
      ...(corpEdit ? { corpEdit } : {}),
    });
    await refreshAccount();
  }

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await persist(saved?.corpEdit);
      setMsg({ ok: true, t: "저장했습니다. 입찰점수 예측에서 이 값으로 계산합니다." });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }

  async function saveCorp(edit: CorpEdit | undefined, done: string) {
    setBusy(true);
    setCorpMsg(null);
    try {
      await persist(edit);
      setEditing(null);
      setCorpMsg({ ok: true, t: done });
    } catch (e) { setCorpMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(false); }
  }

  if (acc.status === "loading") return <div className="h-64 animate-pulse rounded-2xl bg-ink-100/60" />;
  if (acc.status === "out") {
    return (
      <div className="card p-6 text-center sm:p-10">
        <p className="text-xl font-extrabold">로그인이 필요합니다</p>
        <p className="mt-2 text-sm text-ink-500">로그인하면 회원가입 때 등록한 사업자정보로 입찰 기업 정보를 저장할 수 있습니다.</p>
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
  const savedEdit = saved?.corpEdit;
  // 화면에 보이는 사업자 정보 = 조회 결과 위에 고객이 고친 값. 조회를 못 했어도 고친 값이 있으면 보여 준다
  const shownCorp = corp ? applyCorpEdit(withCompanyName(corp, companyName), savedEdit) : savedEdit && lookup.status === "error" ? applyCorpEdit({ bizno, finance: [], errors: {} }, savedEdit) : null;
  const startEdit = () => {
    const c = shownCorp;
    setCorpMsg(null);
    setEditing(corpEditValues(c, member?.company || acc.company || ""));
  };
  return (
    <div className="space-y-5">
      <section className="card p-5 sm:p-6">
        <p className="font-bold">사업자 정보</p>
        <p className="mt-1 text-sm text-ink-500">회원가입 등록 기업 <b className="text-ink">{member?.company || acc.company}</b> · 사업자등록번호 {fmtBizno(bizno)}</p>
        {lookup.status === "loading" && <LoadingBar label="국세청·나라장터·금융위원회 기업 정보를 조회하는 중" />}
        {lookup.status === "error" && <p className="mt-3 rounded-xl bg-coral-100/60 px-3 py-2 text-sm text-ink">{lookup.msg}</p>}
        {editing ? (
          <>
            <CorpEditForm v={editing} onChange={setEditing} />
            <div className="mt-5 flex flex-col items-center gap-2 border-t border-ink-100 pt-5">
              {corpMsg && <p className={`text-center text-sm ${corpMsg.ok ? "text-mint-700" : "text-coral"}`}>{corpMsg.t}</p>}
              <div className="flex w-full flex-col justify-center gap-2 sm:flex-row">
                <button type="button" disabled={busy} className="btn-primary w-full sm:w-48" onClick={() => void saveCorp(diffCorpEdit(corp, editing), "저장했습니다. 다시 조회해도 고친 값을 쓰고, 입찰점수 예측에도 이 값이 반영됩니다.")}>{busy ? "저장 중…" : "저장"}</button>
                <button type="button" disabled={busy} className="btn-ghost w-full sm:w-48" onClick={() => setEditing(null)}>취소</button>
              </div>
            </div>
          </>
        ) : (
          <>
            {shownCorp && <CorpCard corp={shownCorp} blocker={null} edited={editedKeys(savedEdit)} />}
            {shownCorp && corp && (
              // 조회한 기업 정보 상세 (사용자 요청 2026-12-08): 바깥 상자·접기 없이 모두 펼쳐 둔다. 입찰점수 예측은 여기 저장된 내용을 불러 쓴다
              <CorpPanel corp={shownCorp} edited={editedKeys(savedEdit)} />
            )}
            {corp && <p className="mt-3 text-xs text-ink-500">{lookup.status === "done" && lookup.savedAt ? `${savedDate({ ...corp, savedAt: lookup.savedAt })} 조회. ` : ""}입찰점수 예측은 다시 조회하지 않고 여기 저장된 기업 정보를 불러 씁니다. 저장한 지 30일이 지나면 예측할 때 새로 조회해 함께 바꿉니다.</p>}
            {savedEdit && <p className="mt-2 text-xs text-ink-500">직접 고친 칸은 &lsquo;수정됨&rsquo;으로 표시합니다. 다시 조회해도 고친 값이 우선하며, 고치지 않은 칸은 조회할 때마다 최신 값을 씁니다.</p>}
            {/* 버튼: 카드 아래 가운데, 넓게 (사용자 요청 2026-12-30, 입찰 기업 정보 저장 버튼과 같은 모양) */}
            {(lookup.status !== "loading" || corpMsg) && (
              <div className="mt-5 flex flex-col items-center gap-2 border-t border-ink-100 pt-5">
                {corpMsg && <p className={`text-center text-sm ${corpMsg.ok ? "text-mint-700" : "text-coral"}`}>{corpMsg.t}</p>}
                {lookup.status !== "loading" && (
                  <div className="flex w-full flex-col justify-center gap-2 sm:flex-row">
                    <button type="button" className="btn-primary w-full sm:w-48" onClick={startEdit}>직접 수정</button>
                    {CORP_LOOKUP_ON && <button type="button" className="btn-ghost w-full sm:w-48" onClick={() => { void run(bizno); void runPatents(bizno); }}>다시 조회</button>}
                    {savedEdit && corp && <button type="button" disabled={busy} className="btn-ghost w-full sm:w-48" onClick={() => void saveCorp(undefined, "조회한 값으로 되돌렸습니다.")}>조회 값으로 되돌리기</button>}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </section>

      <section className="card p-5 sm:p-6">
        <p className="font-bold">입찰 기업 정보</p>
        {!ready ? <div className="mt-4 h-40 animate-pulse rounded-2xl bg-ink-100/60" /> : (
          <>
            <div className="mt-4 grid gap-x-3 gap-y-4 sm:grid-cols-3">
              <CompanyBasics store={store} corp={corp} perfAuto credit smallFirm perfLabel="실적 (억원)" />
              <PatentSettings
                res={shownPatents}
                loading={patentLoading || !patentRes}
                savedFallback={!!patentSaved}
                off={patentOff}
                onToggle={(no) => setPatentOff((s0) => { const n = new Set(s0); if (n.has(no)) n.delete(no); else n.add(no); return n; })}
                extra={patentExtra}
                onExtra={setPatentExtra}
                onRetry={() => void runPatents(bizno)}
              />
              <TrustPicker selected={store.co.trustItems ?? []} onChange={(ids) => store.setCo((c) => ({ ...c, trustItems: ids }))} auto={trustAuto} checked={!!corp} settings />
            </div>
            <p className="mt-4 text-xs leading-relaxed text-ink-500">
              저장한 값은 나라장터·공동주택·누리장터·국방전자조달 입찰 예측에서 이 회사를 조회하면 자동으로 불러옵니다. 특허는 배점표에 특허 항목이 있는 공고에서 씁니다. 신뢰도 가감점 항목은 공고 화면에서 고치면 그 공고 예측에만 반영됩니다.<br />
              업력·종업원 수는 공공데이터 값과 다르게 고친 경우에만 저장하고, 고치지 않으면 예측할 때마다 최신 공공데이터 값을 씁니다.
            </p>
            {/* 저장 버튼: 카드 아래 가운데, 넓게 (사용자 요청 2026-12-29) */}
            <div className="mt-5 flex flex-col items-center gap-2 border-t border-ink-100 pt-5">
              {msg && <p className={`text-center text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
              <button type="button" onClick={save} disabled={busy} className="btn-primary w-full sm:w-80">{busy ? "저장 중…" : "저장"}</button>
              {saved?.savedAt && <span className="text-xs text-ink-400">마지막 저장 {when(saved.savedAt)}</span>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
