"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { won } from "@/lib/format";
import { contractHref, contractUrl, type Contract } from "@/lib/contracts";
import { loadSiteJson } from "@/lib/useSiteJson";
import { useListState } from "@/lib/useListState";
import { SortButtons } from "@/components/SortButtons";
import { useAnalysisSrc } from "./SourcePicker";
import { isOther, srcHome, srcJson, srcLabel, type OtherSrc } from "@/lib/srcFiles";
import { aptDetailUrl } from "@/lib/apt";

const SRC_NOTE: Record<OtherSrc, string> = {
  apt: "공동주택은 계약 공개 자료가 없어, 최근 한 달 K-apt 입찰결과의 낙찰(계약 상대 결정)을 계약으로 보여 드립니다. 계약기간은 공고에 적힌 기간입니다.",
  d2b: "국방전자조달 계약정보에서 최근 한 달 동안 등록된 계약입니다. 계약 상세 항목은 공개 자료에 없어 목록만 보여 드립니다.",
  nuri: "누리장터 계약정보에서 최근 한 달 동안 등록된 계약입니다. 계약 상세 항목은 공개 자료에 없어 목록만 보여 드립니다.",
};

type Sort = "new" | "amount" | "end";

/** 업무·분야·계약방법 칩: 같은 글자는 한 번만 */
function chips(c: Contract): string[] {
  const xs = [c.div && c.div !== c.biz ? `${c.biz} · ${c.div}` : c.biz, c.category, c.method, c.kind && c.kind !== "신규" ? c.kind : ""];
  return [...new Set(xs.filter((x): x is string => !!x))];
}

/** 계약현황: 최근 2주 나라장터 경쟁 계약을 기관·업체·사업자번호로 찾는다 */
export function ContractExplorer() {
  const src = useAnalysisSrc();
  const other = isOther(src);
  const [list, setList] = useState<Contract[] | null>(null);
  const [q, setQ] = useListState("contracts.q", "");
  const [corp, setCorp] = useListState("contracts.corp", "");
  const [biz, setBiz] = useListState("contracts.biz", "");
  const [cat, setCat] = useListState("contracts.cat", "");
  const [min, setMin] = useListState("contracts.min", "");
  const [max, setMax] = useListState("contracts.max", "");
  const [sort, setSort] = useListState<Sort>("contracts.sort", "new");
  const [limit, setLimit] = useListState("contracts.limit", 50);

  useEffect(() => {
    (other ? srcJson<Contract[]>(src as OtherSrc, "contracts").then((l) => l ?? []) : loadSiteJson<Contract[]>("contracts-data.json")).then(setList).catch(() => setList([]));
    try {
      const p = new URLSearchParams(location.search);
      if (p.get("corp")) setCorp(p.get("corp")!);
      if (p.get("q")) setQ(p.get("q")!);
    } catch { /* 주소 읽기 실패는 무시 */ }
  }, []);

  const cats = useMemo(() => [...new Set((list ?? []).filter((c) => !biz || c.biz === biz).map((c) => c.category))].sort(), [list, biz]);
  const shown = useMemo(() => {
    const words = q.trim().split(/\s+/).filter(Boolean);
    const cw = corp.trim();
    const cd = cw.replace(/\D/g, "");
    const lo = Number(min) * 1e4 || 0, hi = Number(max) * 1e4 || Infinity;
    const xs = (list ?? []).filter((c) =>
      (!biz || c.biz === biz) && (!cat || c.category === cat) && c.amount >= lo && c.amount <= hi &&
      (!cw || c.corps.some((k) => (cd.length === 10 ? k.bizNo === cd : k.name.includes(cw)))) &&
      words.every((w) => `${c.title} ${c.agency} ${c.demand}`.includes(w)));
    const by: Record<Sort, (a: Contract, b: Contract) => number> = {
      new: (a, b) => b.date.localeCompare(a.date) || b.amount - a.amount,
      amount: (a, b) => b.amount - a.amount,
      end: (a, b) => (a.end ?? "9").localeCompare(b.end ?? "9"),
    };
    return xs.sort(by[sort]);
  }, [list, q, corp, biz, cat, min, max, sort]);
  const total = useMemo(() => shown.reduce((s, c) => s + c.amount, 0), [shown]);
  // 업체로 찾았을 때 그 업체의 계약 요약
  const corpSummary = useMemo(() => {
    if (!corp.trim()) return null;
    const agencies = new Map<string, number>();
    for (const c of shown) agencies.set(c.demand, (agencies.get(c.demand) ?? 0) + 1);
    return { n: shown.length, top: [...agencies.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) };
  }, [corp, shown]);

  return (
    <div className="container-x py-8">
      <div className="card grid grid-cols-2 gap-3 p-4 lg:grid-cols-6 sm:p-5">
        <label className="col-span-2 min-w-0">
          <span className="label">계약명·기관</span>
          <input className="input" placeholder="예: 청소, 교육청" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="col-span-2 min-w-0">
          <span className="label">계약업체 (이름 또는 사업자번호)</span>
          <input className="input" placeholder="예: 경쟁사 이름" value={corp} onChange={(e) => setCorp(e.target.value)} />
        </label>
        <label className="min-w-0">
          <span className="label">업무</span>
          <select className="input" value={biz} onChange={(e) => { setBiz(e.target.value); setCat(""); }}>
            <option value="">전체</option><option>용역</option><option>공사</option><option>물품</option>
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">분야</span>
          <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">전체</option>
            {cats.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">계약금액 (만원 이상)</span>
          <input className="input" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/\D/g, ""))} />
        </label>
        <label className="min-w-0">
          <span className="label">계약금액 (만원 이하)</span>
          <input className="input" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ""))} />
        </label>
        <div className="col-span-2 flex flex-wrap items-end gap-2 lg:col-span-4 lg:self-end lg:pb-1">
          <SortButtons value={sort} onChange={setSort} options={[["new", "최근 계약순"], ["amount", "금액 큰순"], ["end", "계약 끝나는 날 빠른순"]] as const} />
        </div>
      </div>
      <p className="mt-3 text-sm text-ink-500">
        {list ? `${other ? `${srcLabel(src)} 최근 한 달 ${src === "apt" ? "낙찰(계약)" : "계약"}` : "최근 2주 경쟁 계약"} ${list.length.toLocaleString()}건 중 ${shown.length.toLocaleString()}건${total ? ` · 합계 ${won(total)}` : ""}` : "불러오는 중…"}
      </p>
      {corpSummary && corpSummary.n > 0 && (
        <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">이 업체는 {other ? "최근 한 달" : "최근 2주"} {corpSummary.n}건을 계약했습니다.<br />주요 기관: {corpSummary.top.map(([a, n]) => `${a} ${n}건`).join(", ")}</p>
      )}

      <ul className="mt-3 space-y-3">
        {shown.slice(0, limit).map((c) => {
          const end = c.end;
          return (
            <li key={c.no} className="card grid min-w-0 grid-cols-1 gap-3 p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-5 sm:p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="chip border-ink bg-ink text-white">계약 {c.date}</span>
                  {chips(c).map((x) => <span key={x} className="chip">{x}</span>)}
                  {c.corps.length > 1 && <span className="chip">공동수급 {c.corps.length}개사</span>}
                </div>
                <h3 className="mt-2 font-bold leading-snug [overflow-wrap:anywhere]">{other ? c.title : <Link href={contractHref(c.no)} className="hover:text-mint-700">{c.title}</Link>}</h3>
                <p className="mt-1 text-sm text-ink-500 [overflow-wrap:anywhere]">
                  {[c.demand === c.agency ? c.demand : `${c.demand} (계약 ${c.agency})`, `계약금액 ${won(c.amount)}`, c.total && c.total !== c.amount ? `총 ${won(c.total)}` : "", end ? `계약 끝 ${end}` : c.period ? `기간 ${c.period}` : ""].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-0.5 text-sm">
                  {c.corps.map((k, i) => (
                    <span key={i} className="mr-3 inline-block">
                      <button type="button" className="font-semibold underline decoration-ink-200 underline-offset-2 hover:text-mint-700" onClick={() => setCorp(k.bizNo ?? k.name)}>{k.name}</button>
                      {k.share && c.corps.length > 1 ? <span className="text-ink-400"> {k.share}%</span> : null}
                    </span>
                  ))}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 sm:flex-col sm:items-stretch">
                {!other && <Link href={contractHref(c.no)} className="btn-primary btn-sm whitespace-nowrap">계약 상세 보기</Link>}
                <a href={src === "apt" ? aptDetailUrl(c.no) : other ? srcHome[src as OtherSrc] : contractUrl(c)} target="_blank" rel="noreferrer" className="btn-ghost btn-sm whitespace-nowrap">{srcLabel(src)}에서 보기</a>
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length > limit && <button type="button" onClick={() => setLimit((l) => l + 50)} className="btn-ghost mt-4 w-full">더 보기 ({(shown.length - limit).toLocaleString()}건 남음)</button>}
      {list && !shown.length && <div className="card mt-3 p-6 text-sm text-ink-500">{list.length ? "조건에 맞는 계약이 없습니다. 금액 조건을 풀거나 검색어를 줄여 보세요." : "계약 자료를 아직 만들지 못했습니다. 다음 사이트 갱신(영업일 06:40·11:40·16:40) 뒤에 다시 확인해 주세요."}</div>}
      {other ? <p className="mt-6 text-xs leading-relaxed text-ink-400">{SRC_NOTE[src as OtherSrc]}<br />업체 이름을 누르면 그 업체의 계약만 모아 봅니다.</p> : <p className="mt-6 text-xs leading-relaxed text-ink-400">
        나라장터 계약정보에서 최근 2주 동안 등록된 일반·제한·지명경쟁 계약입니다.<br />수의계약은 뺐습니다.<br />장기계속계약은 이번 차수 금액을 계약금액으로 보여 줍니다.<br />업체 이름을 누르면 그 업체의 계약만 모아 봅니다.
      </p>}
    </div>
  );
}
