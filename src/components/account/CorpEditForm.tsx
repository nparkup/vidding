"use client";

/**
 * 사업자 정보 직접 수정 칸 (사용자 요청 2026-12-08).
 * 기업 조회로 불러온 기업명·대표·사업자 상태·본사 소재지·나라장터 참여 분야·등록 업종을 고객이 고친다.
 * 저장은 BusinessSettings 가 하고, 조회 값과 다른 칸만 corpEdit 로 남긴다 (lib/bizProfile diffCorpEdit).
 */
import { useEffect, useId, useState } from "react";
import { CORP_STATES, type CorpEdit } from "@/lib/bizProfile";

export type CorpEditValues = Required<CorpEdit>;

const DIVISIONS = ["물품", "용역", "일반용역", "기술용역", "공사", "외자"];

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

  return (
    <div className="mt-3 rounded-2xl border border-ink-100 bg-white p-4">
      <div className="grid gap-x-3 gap-y-4 sm:grid-cols-3">
        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-name`}>기업명</label>
          <input id={`${id}-name`} className="input" maxLength={100} value={v.corpName} onChange={(e) => set("corpName", e.target.value)} />
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-ceo`}>대표</label>
          <input id={`${id}-ceo`} className="input" maxLength={60} value={v.ceoName} onChange={(e) => set("ceoName", e.target.value)} />
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-state`}>사업자 상태</label>
          <select id={`${id}-state`} className="input" value={v.state} onChange={(e) => set("state", e.target.value)}>
            {!v.state && <option value="">조회 안 됨</option>}
            {CORP_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="min-w-0 sm:col-span-3">
          <label className="label" htmlFor={`${id}-region`}>본사 소재지</label>
          <input id={`${id}-region`} className="input" maxLength={80} placeholder="예: 서울특별시 강남구" value={v.region} onChange={(e) => set("region", e.target.value)} />
          <p className="mt-1 text-xs text-ink-500">시·도와 시·군·구까지 적으면 지역 제한 공고의 참가 가능 여부를 판정합니다.</p>
        </div>
        <div className="min-w-0 sm:col-span-3">
          <p className="label">나라장터 참여 분야</p>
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
            <button type="button" className="btn-ghost btn-sm shrink-0" onClick={addDiv}>추가</button>
          </div>
        </div>
        <div className="min-w-0 sm:col-span-3">
          <p className="label">나라장터 등록 업종 <span className="font-normal text-ink-500">({v.industries.length}개)</span></p>
          {v.industries.length ? (
            <ul className="flex flex-wrap gap-2">
              {v.industries.map((i) => (
                <li key={i.code || i.name} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-ink-100 bg-paper py-1 pl-3 pr-1 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">{i.name || "업종명 없음"}{i.code && <span className="ml-1 text-xs text-ink-500">{i.code}</span>}</span>
                  <button type="button" aria-label={`${i.name || i.code} 빼기`} onClick={() => set("industries", v.industries.filter((x) => x !== i))}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-ink-500 hover:bg-ink-100 hover:text-ink">×</button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-ink-500">등록 업종이 없습니다.</p>}
          <div className="relative mt-2 max-w-xl">
            <div className="flex gap-2">
              <input className="input" maxLength={120} placeholder="업종명 또는 업종코드 4자리로 찾기" value={indInput} onChange={(e) => setIndInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (suggest.length === 1) addInd(`${suggest[0][1]} (${suggest[0][0]})`); else addInd(); } }} />
              <button type="button" className="btn-ghost btn-sm shrink-0" onClick={() => addInd()}>추가</button>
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
      </div>
    </div>
  );
}
