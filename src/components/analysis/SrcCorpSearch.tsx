"use client";

import { useState } from "react";
import { corpKey } from "@/lib/srcAnalysis";
import { srcCorps, srcLabel, type OtherSrc } from "@/lib/srcFiles";

const fmtBizno = (n: string) => n.replace(/(\d{3})(\d{2})(\d{5})/, "$1-$2-$3");

/**
 * 공동주택·국방전자조달·누리장터 경쟁사 찾기: 기업명(또는 국방전자조달 사업자번호)으로 그 출처 낙찰·개찰 기록의 업체를 고른다.
 * 나라장터 기업명 찾기(CorpSearch)와 같은 모양. 목록은 /src-analysis/{src}-corps.json.
 */
export function SrcCorpSearch({ id, src, label, value, onChange, onPick, busy }: {
  id: string;
  src: OtherSrc;
  label: string;
  value: string;
  onChange: (v: string) => void;
  onPick: (cid: string, name: string) => void;
  busy?: boolean;
}) {
  const [hits, setHits] = useState<{ q: string; total: number; rows: [string, string, number, number, string][] } | null>(null);
  const [searching, setSearching] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit() {
    const v = value.trim();
    setMsg(""); setHits(null);
    if (!v) return;
    const digits = v.replace(/\D/g, "");
    const k = corpKey(v);
    if (digits.length !== 10 && k.length < 2) { setMsg("기업명은 법인 형태(주식회사 등)를 빼고 두 글자 이상 넣어 주세요."); return; }
    setSearching(true);
    try {
      const list = (await srcCorps(src)) ?? [];
      const found = list.filter((r) => (digits.length === 10 ? r[4] === digits : corpKey(r[0]).includes(k)));
      if (!found.length) { setMsg(`'${v}'이(가) 들어간 업체를 ${srcLabel(src)} 낙찰·개찰 기록에서 찾지 못했습니다.`); return; }
      if (found.length === 1) { onChange(found[0][0]); onPick(found[0][1], found[0][0]); return; }
      setHits({ q: v, total: found.length, rows: found.slice(0, 30) });
    } finally { setSearching(false); }
  }

  const loading = busy || searching;
  return (
    <div className="min-w-0">
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="label" htmlFor={id}>{label}</label>
        <div className="flex gap-2">
          <input id={id} className="input" placeholder={src === "d2b" ? "기업명 또는 000-00-00000" : "기업명"} value={value} autoComplete="off"
            onChange={(e) => { onChange(e.target.value); if (hits) setHits(null); if (msg) setMsg(""); }} />
          <button className="btn-primary btn-sm shrink-0" disabled={loading || !value.trim()}>{searching ? "찾는 중" : busy ? "조회 중" : "조회"}</button>
        </div>
      </form>
      {msg && <p className="mt-2 text-sm text-coral">{msg}</p>}
      {hits && (
        <div className="mt-2 overflow-hidden rounded-2xl border border-ink-100 bg-white">
          <p className="border-b border-ink-100 px-3 py-2 text-xs text-ink-500">
            &apos;{hits.q}&apos;이(가) 들어간 업체 {hits.total.toLocaleString()}곳{hits.total > hits.rows.length ? ` 중 낙찰 많은 ${hits.rows.length}곳` : ""}. 골라 주세요.
          </p>
          <ul className="max-h-80 divide-y divide-ink-100 overflow-y-auto overflow-x-hidden">
            {hits.rows.map(([name, cid, wins, bids, bizno]) => (
              <li key={cid}>
                <button type="button" className="block w-full px-3 py-2.5 text-left hover:bg-mint-50" onClick={() => { setHits(null); onChange(name); onPick(cid, name); }}>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="min-w-0 break-all text-sm font-semibold">{name}</span>
                    {bizno && <span className="text-xs tabular-nums text-ink-500">{fmtBizno(bizno)}</span>}
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-500">
                    {[wins ? `낙찰 ${wins.toLocaleString()}건` : "낙찰 없음", bids > wins ? `${src === "apt" ? "응찰" : "개찰 5위 안"} ${bids.toLocaleString()}건` : ""].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
