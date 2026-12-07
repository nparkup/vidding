"use client";

/**
 * 마이페이지 사업자정보설정의 특허 칸 (사용자 요청 2026-12-07).
 * 회원 사업자번호로 특허청 등록원부(worker ?patents=)를 조회해 권리자로 유지 중인 특허·실용신안을 보여 주고,
 * 공고에 인정되지 않을 건은 빼고, 조회에 없는 건은 건수로 더해 저장한다 (src/lib/bizProfile.ts patents·patentOff·patentExtra).
 * 입찰점수 예측은 배점표에 특허 항목이 있는 공고에서 자기 회사를 조회하면 이 선택을 쓰고,
 * 자동 조회가 안 될 때(한도·오류)는 저장한 목록으로 계산한다. 공고마다 인정 범위(실용신안·최근 N년)는 예측 화면이 다시 센다.
 */
import type { PatentLookup } from "@/lib/patents";

const tagCls = "rounded-md px-1.5 py-0.5 text-[11px] font-semibold";

export function PatentSettings({ res, loading, savedFallback, off, onToggle, extra, onExtra, onRetry }: {
  res: PatentLookup | null;
  loading: boolean;
  /** 자동 조회가 안 돼 저장한 목록을 보여 주는 중 */
  savedFallback: boolean;
  off: Set<string>;
  onToggle: (no: string) => void;
  extra: number;
  onExtra: (n: number) => void;
  onRetry?: () => void;
}) {
  const list = res?.items ?? [];
  const picked = list.filter((p) => !off.has(p.no)).length;
  const auto = !savedFallback && (res?.status === "ok" || res?.status === "none");
  const changed = off.size > 0 || extra > 0;
  const tag = loading ? null
    : auto && !changed ? <span className={`${tagCls} bg-mint-50 text-mint-700`}>자동 · 특허청 등록원부</span>
    : auto ? <span className={`${tagCls} bg-amber-100 text-ink`}>수정됨 · 자동값 {list.length.toLocaleString("ko-KR")}건</span>
    : savedFallback ? <span className={`${tagCls} bg-ink-50 text-ink-500`}>저장한 목록</span>
    : <span className={`${tagCls} bg-ink-50 text-ink-500`}>직접 입력</span>;
  const status = loading ? "특허청 등록원부에서 특허를 조회하는 중…"
    : !res ? ""
    : savedFallback ? `자동 조회가 되지 않아 ${res.reason ?? "저장한 목록"}을 보여 줍니다.`
    : res.status === "ok" ? `특허청 등록원부 조회: 권리자로 유지 중인 특허·실용신안 ${res.total.toLocaleString("ko-KR")}건${res.reason ? ` (${res.reason})` : ""}`
    : res.status === "none" ? "특허청 등록원부에 이 사업자번호로 유지 중인 특허·실용신안이 없습니다. 보유 특허가 있으면 아래에 건수를 넣어 주세요."
    : res.status === "limit" ? "이번 달 특허 자동 조회 한도에 다다랐습니다. 보유 특허 건수를 직접 넣어 주세요."
    : res.status === "off" ? "특허 자동 조회 서버에 연결할 수 없습니다. 보유 특허 건수를 직접 넣어 주세요."
    : "특허 조회에 실패했습니다. 잠시 뒤 다시 조회하거나 보유 특허 건수를 직접 넣어 주세요.";
  return (
    <div className="min-w-0 sm:col-span-3">
      <span className="label flex flex-wrap items-center gap-1.5">특허 보유 (건) {tag}</span>
      {loading ? <div className="h-16 animate-pulse rounded-xl bg-ink-100/60" /> : (
        <>
          <p className="text-xs leading-relaxed text-ink-500">
            {status}
            {onRetry && res && (savedFallback || (res.status !== "ok" && res.status !== "none")) && (
              <> <button type="button" className="font-semibold underline-offset-4 hover:text-ink hover:underline" onClick={onRetry}>다시 조회</button></>
            )}
          </p>
          <p className="mt-1 text-sm">
            반영 <b className="text-ink">{(picked + extra).toLocaleString("ko-KR")}건</b>
            <span className="text-ink-500"> (조회 {picked.toLocaleString("ko-KR")}건{extra ? ` + 직접 ${extra.toLocaleString("ko-KR")}건` : ""})</span>
          </p>
          {list.length > 0 && (
            <details className="group mt-2">
              <summary className="cursor-pointer select-none text-sm font-semibold text-ink-500 hover:text-ink">
                조회된 특허 {list.length.toLocaleString("ko-KR")}건 · 반영 {picked.toLocaleString("ko-KR")}건 <span className="group-open:hidden">펼치기</span><span className="hidden group-open:inline">접기</span>
              </summary>
              <p className="mt-2 text-xs text-ink-500">입찰에 쓰지 않을 특허는 체크를 빼세요. 공고별 인정 범위(실용신안 포함 여부·최근 N년 등록)는 입찰점수 예측에서 공고마다 다시 셉니다.</p>
              <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto overscroll-contain">
                {list.map((p) => (
                  <li key={p.no}>
                    <label className="flex min-w-0 items-start gap-2 rounded-lg bg-paper px-3 py-2 text-sm">
                      <input type="checkbox" className="mt-1 shrink-0" checked={!off.has(p.no)} onChange={() => onToggle(p.no)} />
                      <span className="min-w-0">
                        <span className="block [overflow-wrap:anywhere]">{p.title || "(발명의 명칭 없음)"}</span>
                        <span className="block text-xs text-ink-500">{p.type} 제{p.no}호{p.regDate ? ` · 등록 ${p.regDate}` : ""}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="mt-3 max-w-xs">
            <span className="label flex flex-wrap items-center gap-1.5">조회에 없는 특허 (건) <span className={`${tagCls} bg-ink-50 text-ink-500`}>직접 입력</span></span>
            <input className="input" type="number" min={0} value={extra} onChange={(e) => onExtra(Math.max(0, Math.round(Number(e.target.value) || 0)))} />
          </div>
          <p className="mt-1 text-xs text-ink-500">증빙: 특허등록원부 또는 특허증 (공고일 전 등록, 권리 존속 중)</p>
        </>
      )}
    </div>
  );
}
