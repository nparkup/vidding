"use client";

/**
 * 사업자 정보 직접 수정 칸 (사용자 요청 2026-12-08, 2026-12-10 조회 결과 전 항목으로 확대).
 * 조회 결과 카드(CorpPanel)의 줄 순서대로: 기본(기업명·대표), 사업자 상태, 조달업체 등록(개업일·종업원·제조/공급·등록일·
 * 참여 분야·소재지·주소·등록 업종·대표 업종), 기업 기본정보, 재무 요약, 부정당제재, 공공구매 확인서.
 * 저장은 BusinessSettings 가 하고, 조회 값과 다른 칸만 corpEdit 로 남긴다 (lib/corpEdit diffCorpEdit).
 */
import { type ReactNode, useEffect, useId, useState } from "react";
import { CORP_STATES, type CorpEditValues, type EditCert } from "@/lib/corpEdit";

export type { CorpEditValues };

const DIVISIONS = ["물품", "용역", "일반용역", "기술용역", "공사", "외자"];
const TAX_TYPES = ["부가가치세 일반과세자", "부가가치세 간이과세자", "부가가치세 면세사업자", "고유번호가 부여된 단체"];
const MARKETS = ["유가증권", "코스닥", "코넥스", "기타"];

/** 나라장터 업종코드 표: 고칠 때만 따로 받는다 (화면 첫 번들에 싣지 않음) */
let codeTable: Promise<[string, string][]> | null = null;
const loadCodes = () => (codeTable ??= import("@/lib/industryCodes.json").then((m) => Object.entries(m.default as Record<string, string>)));

/** "업종명 (1234)" · "1234" · "업종명" 을 업종 하나로 */
function parseIndustry(raw: string, codes: [string, string][]): { name: string; code: string } | null {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return null;
  const m = s.match(/^(.*?)\s*\(?(\d{4})\)?$/);
  if (m) {
    const code = m[2];
    const name = m[1].trim() || codes.find(([c]) => c === code)?.[1] || "";
    return { name, code };
  }
  const hit = codes.find(([, n]) => n === s);
  return { name: s, code: hit?.[0] ?? "" };
}

/** 금액 입력: 쉼표 포함 표시, 숫자만 받는다 */
function WonInput({ value, onChange, label }: { value?: number; onChange: (v?: number) => void; label: string }) {
  return (
    <label className="block min-w-0">
      <span className="text-xs text-ink-500">{label}</span>
      <input className="input mt-0.5 tabular-nums" inputMode="numeric" value={value === undefined ? "" : value.toLocaleString("ko-KR")}
        onChange={(e) => { const raw = e.target.value.replace(/[^\d-]/g, ""); onChange(raw === "" || raw === "-" ? undefined : Number(raw)); }} />
    </label>
  );
}

/** 카드의 한 줄 (CorpPanel 과 같은 제목·출처) */
function Section({ title, source, children }: { title: string; source?: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-t border-ink-100 py-4 first:border-t-0 first:pt-0 lg:grid-cols-[8rem_1fr]">
      <div><p className="text-sm font-bold">{title}</p>{source && <p className="text-xs text-ink-500">{source}</p>}</div>
      <div className="min-w-0 space-y-3">{children}</div>
    </div>
  );
}

const Field = ({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) => (
  <label className={`block min-w-0 ${className}`}><span className="label">{label}</span>{children}</label>
);

function CertField({ label, v, onChange }: { label: string; v: EditCert | null; onChange: (v: EditCert | null) => void }) {
  const has = v?.has ?? false;
  return (
    <div className="grid gap-2 sm:grid-cols-[1fr_1fr]">
      <Field label={label}>
        <select className="input" value={v === null ? "" : has ? "y" : "n"} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "y" ? { has: true, ...(v?.validTo ? { validTo: v.validTo } : {}) } : { has: false })}>
          {v === null && <option value="">조회 안 됨</option>}
          <option value="y">있음</option>
          <option value="n">없음</option>
        </select>
      </Field>
      {has && (
        <Field label="유효기간 끝">
          <input type="date" className="input" value={v?.validTo ?? ""} onChange={(e) => onChange({ has: true, ...(e.target.value ? { validTo: e.target.value } : {}) })} />
        </Field>
      )}
    </div>
  );
}

const rowBtn = "grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-ink-100 text-ink-500 hover:border-ink-300 hover:text-ink";
const addBtn = "btn-ghost btn-sm";

export function CorpEditForm({ v, onChange }: { v: CorpEditValues; onChange: (v: CorpEditValues) => void }) {
  const id = useId();
  const [codes, setCodes] = useState<[string, string][]>([]);
  const [indInput, setIndInput] = useState("");
  const [divInput, setDivInput] = useState("");
  useEffect(() => { void loadCodes().then(setCodes).catch(() => {}); }, []);
  const set = <K extends keyof CorpEditValues>(k: K, x: CorpEditValues[K]) => onChange({ ...v, [k]: x });

  const divOptions = [...new Set([...DIVISIONS, ...v.divisions])];
  const toggleDiv = (d: string) => set("divisions", v.divisions.includes(d) ? v.divisions.filter((x) => x !== d) : [...v.divisions, d]);
  function addDiv() {
    const d = divInput.trim();
    if (d && !v.divisions.includes(d)) set("divisions", [...v.divisions, d]);
    setDivInput("");
  }

  const q = indInput.trim();
  const suggest = q.length >= 1 ? codes.filter(([c, n]) => n.includes(q) || c.startsWith(q)).slice(0, 30) : [];
  function addInd(raw = indInput) {
    const i = parseIndustry(raw, codes);
    if (!i) return;
    const k = i.code || i.name;
    if (!v.industries.some((x) => (x.code || x.name) === k)) set("industries", [...v.industries, i]);
    setIndInput("");
  }
  const setRep = (k: string) => set("industries", v.industries.map((x) => ({ name: x.name, code: x.code, ...((x.code || x.name) === k ? { rep: true } : {}) })));

  const thisYear = new Date().getFullYear();
  const patchFin = (i: number, p: Partial<CorpEditValues["finance"][number]>) => set("finance", v.finance.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const patchSan = (i: number, p: Partial<CorpEditValues["sanctions"][number]>) => set("sanctions", v.sanctions.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const patchDir = (i: number, p: Partial<CorpEditValues["directProduction"][number]>) => set("directProduction", v.directProduction.map((f, j) => (j === i ? { ...f, ...p } : f)));

  return (
    <div className="mt-3 rounded-2xl border border-ink-100 bg-white p-4 sm:p-5">
      <Section title="기업">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="기업명"><input id={`${id}-name`} className="input" maxLength={100} value={v.corpName} onChange={(e) => set("corpName", e.target.value)} /></Field>
          <Field label="대표"><input className="input" maxLength={60} value={v.ceoName} onChange={(e) => set("ceoName", e.target.value)} /></Field>
        </div>
      </Section>

      <Section title="사업자 상태" source="국세청">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="사업자 상태">
            <select className="input" value={v.state} onChange={(e) => set("state", e.target.value)}>
              {!v.state && <option value="">조회 안 됨</option>}
              {CORP_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="과세 유형">
            <input className="input" list={`${id}-tax`} maxLength={40} value={v.taxType} onChange={(e) => set("taxType", e.target.value)} />
            <datalist id={`${id}-tax`}>{TAX_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
          </Field>
        </div>
      </Section>

      <Section title="조달업체 등록" source="나라장터">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="개업일"><input type="date" className="input" value={v.openedAt} onChange={(e) => set("openedAt", e.target.value)} /></Field>
          <Field label="종업원 (명)"><input className="input tabular-nums" inputMode="numeric" value={v.employees ?? ""} onChange={(e) => { const r = e.target.value.replace(/\D/g, ""); set("employees", r === "" ? null : Number(r)); }} /></Field>
          <Field label="제조·공급">
            <select className="input" value={v.manufacturer} onChange={(e) => set("manufacturer", e.target.value)}>
              {!["제조", "공급"].includes(v.manufacturer) && <option value={v.manufacturer}>{v.manufacturer || "조회 안 됨"}</option>}
              <option value="제조">제조</option>
              <option value="공급">공급</option>
            </select>
          </Field>
          <Field label="등록일"><input type="date" className="input" value={v.registeredAt} onChange={(e) => set("registeredAt", e.target.value)} /></Field>
        </div>
        <div>
          <p className="label">참여 분야</p>
          <div className="flex flex-wrap gap-2">
            {divOptions.map((d) => {
              const on = v.divisions.includes(d);
              return (
                <button key={d} type="button" aria-pressed={on} onClick={() => toggleDiv(d)}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold transition ${on ? "border-mint bg-mint-50 text-ink" : "border-ink-100 bg-white text-ink-500 hover:border-ink-300"}`}>
                  {d}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex max-w-sm gap-2">
            <input className="input" maxLength={30} placeholder="다른 분야 직접 입력" value={divInput} onChange={(e) => setDivInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addDiv(); } }} />
            <button type="button" className={`${addBtn} shrink-0`} onClick={addDiv}>추가</button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="본사 소재지 (시·도 시·군·구)"><input className="input" maxLength={80} placeholder="예: 서울특별시 강남구" value={v.region} onChange={(e) => set("region", e.target.value)} /></Field>
          <Field label="주소"><input className="input" maxLength={200} value={v.address} onChange={(e) => set("address", e.target.value)} /></Field>
        </div>
        <p className="-mt-1 text-xs text-ink-500">본사 소재지로 지역 제한 공고의 참가 가능 여부를 판정합니다.</p>
        <div>
          <p className="label">등록 업종 <span className="font-normal text-ink-500">({v.industries.length}개 · 대표 업종을 눌러 고르세요)</span></p>
          {v.industries.length ? (
            <ul className="flex flex-wrap gap-2">
              {v.industries.map((i) => {
                const k = i.code || i.name;
                return (
                  <li key={k} className={`flex min-w-0 max-w-full items-center gap-1 rounded-lg border py-1 pl-1 pr-1 text-sm ${i.rep ? "border-ink bg-ink text-white" : "border-ink-100 bg-paper"}`}>
                    <button type="button" onClick={() => setRep(k)} aria-pressed={!!i.rep} title="대표 업종으로"
                      className="min-w-0 rounded-md px-2 text-left [overflow-wrap:anywhere]">
                      {i.rep && <span className="mr-1 text-[10px] font-semibold">대표</span>}{i.name || "업종명 없음"}{i.code && <span className={`ml-1 text-xs ${i.rep ? "text-white/70" : "text-ink-500"}`}>{i.code}</span>}
                    </button>
                    <button type="button" aria-label={`${i.name || i.code} 빼기`} onClick={() => set("industries", v.industries.filter((x) => x !== i))}
                      className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${i.rep ? "text-white/80 hover:bg-white/15" : "text-ink-500 hover:bg-ink-100 hover:text-ink"}`}>×</button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm text-ink-500">등록 업종이 없습니다.</p>}
          <div className="relative mt-2 max-w-xl">
            <div className="flex gap-2">
              <input className="input" maxLength={120} placeholder="업종명 또는 업종코드 4자리로 찾기" value={indInput} onChange={(e) => setIndInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (suggest.length === 1) addInd(`${suggest[0][1]} (${suggest[0][0]})`); else addInd(); } }} />
              <button type="button" className={`${addBtn} shrink-0`} onClick={() => addInd()}>추가</button>
            </div>
            {suggest.length > 0 && (
              <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto overflow-x-hidden rounded-xl border border-ink-100 bg-white shadow-lift">
                {suggest.map(([c, n]) => (
                  <li key={c}>
                    <button type="button" className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm hover:bg-mint-50" onClick={() => addInd(`${n} (${c})`)}>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{n}</span><span className="shrink-0 text-xs text-ink-500">{c}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-500">업종 제한 공고는 업종코드로 판정합니다. 목록에서 골라 코드가 함께 들어가게 해 주세요.</p>
        </div>
      </Section>

      <Section title="기업 기본정보" source="금융위원회">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="설립일"><input type="date" className="input" value={v.establishedAt} onChange={(e) => set("establishedAt", e.target.value)} /></Field>
          <Field label="법인등록번호"><input className="input tabular-nums" inputMode="numeric" maxLength={14} placeholder="13자리" value={v.crno} onChange={(e) => set("crno", e.target.value.replace(/[^\d-]/g, ""))} /></Field>
          <Field label="기업 구분">
            <input className="input" list={`${id}-mkt`} maxLength={30} value={v.market} onChange={(e) => set("market", e.target.value)} />
            <datalist id={`${id}-mkt`}>{MARKETS.map((t) => <option key={t} value={t} />)}</datalist>
          </Field>
          <Field label="중소기업 여부">
            <select className="input" value={v.smallBusiness === null ? "" : v.smallBusiness ? "y" : "n"} onChange={(e) => set("smallBusiness", e.target.value === "" ? null : e.target.value === "y")}>
              {v.smallBusiness === null && <option value="">조회 안 됨</option>}
              <option value="y">중소기업</option>
              <option value="n">중소기업 아님</option>
            </select>
          </Field>
        </div>
      </Section>

      <Section title="재무 요약" source="금융위원회">
        {v.finance.map((f, i) => (
          <div key={i} className="rounded-xl bg-paper p-3">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="연도" className="w-24"><input className="input tabular-nums" inputMode="numeric" maxLength={4} value={f.year} onChange={(e) => patchFin(i, { year: e.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="기준" className="w-28">
                <select className="input" value={f.basis} onChange={(e) => patchFin(i, { basis: e.target.value })}>
                  <option value="별도">별도</option><option value="연결">연결</option>
                </select>
              </Field>
              <button type="button" aria-label={`${f.year}년 재무 빼기`} className={`${rowBtn} ml-auto`} onClick={() => set("finance", v.finance.filter((_, j) => j !== i))}>×</button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <WonInput label="매출 (원)" value={f.sales} onChange={(x) => patchFin(i, { sales: x })} />
              <WonInput label="영업이익 (원)" value={f.operatingProfit} onChange={(x) => patchFin(i, { operatingProfit: x })} />
              <WonInput label="순이익 (원)" value={f.netIncome} onChange={(x) => patchFin(i, { netIncome: x })} />
              <label className="block min-w-0">
                <span className="text-xs text-ink-500">부채비율 (%)</span>
                <input className="input mt-0.5 tabular-nums" inputMode="decimal" value={f.debtRatio ?? ""} onChange={(e) => { const r = e.target.value.replace(/[^\d.]/g, ""); patchFin(i, { debtRatio: r === "" ? undefined : Number(r) }); }} />
              </label>
            </div>
          </div>
        ))}
        <button type="button" className={addBtn} onClick={() => set("finance", [...v.finance, { year: String(thisYear - 1 - v.finance.length), basis: "별도" }])}>연도 추가</button>
        <p className="text-xs text-ink-500">부채비율을 고치면 재무비율 평가의 자기자본비율도 그 값으로 계산합니다.</p>
      </Section>

      <Section title="부정당제재" source="나라장터">
        {v.sanctions.length === 0 && <p className="text-sm text-ink-500">부정당제재 이력이 없습니다.</p>}
        {v.sanctions.map((x, i) => (
          <div key={i} className="rounded-xl bg-paper p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_9rem_9rem_auto] sm:items-end">
              <Field label="제재 기관"><input className="input" maxLength={80} value={x.agency} onChange={(e) => patchSan(i, { agency: e.target.value })} /></Field>
              <Field label="시작일"><input type="date" className="input" value={x.begin ?? ""} onChange={(e) => patchSan(i, { begin: e.target.value || undefined })} /></Field>
              <Field label="종료일"><input type="date" className="input" value={x.end ?? ""} onChange={(e) => patchSan(i, { end: e.target.value || undefined })} /></Field>
              <button type="button" aria-label="제재 빼기" className={rowBtn} onClick={() => set("sanctions", v.sanctions.filter((_, j) => j !== i))}>×</button>
            </div>
            <Field label="사유" className="mt-2"><input className="input" maxLength={200} value={x.reason ?? ""} onChange={(e) => patchSan(i, { reason: e.target.value || undefined })} /></Field>
          </div>
        ))}
        <button type="button" className={addBtn} onClick={() => set("sanctions", [...v.sanctions, { agency: "" }])}>제재 이력 추가</button>
        <p className="text-xs text-ink-500">오늘이 제재 기간 안이면 입찰 참가 불가로 판정합니다.</p>
      </Section>

      <Section title="공공구매 확인서" source="공공구매종합정보망">
        <CertField label="장애인기업확인서" v={v.disabledCert} onChange={(x) => set("disabledCert", x)} />
        <CertField label="여성기업확인서" v={v.womenCert} onChange={(x) => set("womenCert", x)} />
        <div>
          <p className="label">직접생산확인증명 <span className="font-normal text-ink-500">({v.directProduction.length}개 세부품명)</span></p>
          <div className="space-y-2">
            {v.directProduction.map((d, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <input className="input w-44 tabular-nums" inputMode="numeric" maxLength={10} placeholder="세부품명번호 10자리" aria-label="세부품명번호" value={d.itemNo} onChange={(e) => patchDir(i, { itemNo: e.target.value.replace(/\D/g, "") })} />
                <input type="date" className="input w-44" aria-label="유효기간 끝" value={d.validTo ?? ""} onChange={(e) => patchDir(i, { validTo: e.target.value || undefined })} />
                <button type="button" aria-label="직접생산확인 빼기" className={rowBtn} onClick={() => set("directProduction", v.directProduction.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
          </div>
          <button type="button" className={`${addBtn} mt-2`} onClick={() => set("directProduction", [...v.directProduction, { itemNo: "" }])}>세부품명 추가</button>
        </div>
      </Section>
    </div>
  );
}
