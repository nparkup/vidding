"use client";

import { Plus } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { BidRow } from "./BidRow";
import { CategoryTiles } from "./CategoryTiles";
import { LicensePicker } from "./LicensePicker";
import { daysLeft, rank } from "@/lib/analysis";
import { BIZ_TYPES, CATEGORY_GROUPS, REGIONS, type Bid, type License, type Region } from "@/lib/types";
import { useBids } from "@/lib/useBids";
import { bidHref } from "@/lib/links";
import { perfCapOf } from "@/lib/perfCap";
import { won } from "@/lib/format";
import { closedLabel } from "@/lib/bidMethod";
import { EXCLUDE_CLOSED_LABEL } from "@/lib/openBid";
import type { ListVerdict } from "@/lib/listEligibility";
import { SortButtons } from "@/components/SortButtons";
import { useListState } from "@/lib/useListState";

/**
 * 공고 고르기 모드 (입찰점수 예측 2단계): 검색 조건을 주소 대신 화면 안에 두고,
 * judge 가 '불가'로 본 공고(조회한 기업이 참가할 수 없는 공고)는 목록·업종 건수에서 뺀다. 카드를 누르면 onPick.
 */
export interface BidPicker {
  judge: (b: Bid) => ListVerdict;
  onPick: (b: Bid) => void;
}

const PAGE = 50;

/** 정렬 기준. 기본은 최신 공고순, 적합도순은 내 조건(면허)을 넣었을 때만 고를 수 있다 */
const SORTS = [
  { v: "new", label: "최신 공고순" },
  { v: "close", label: "마감 임박순" },
  { v: "amtDesc", label: "금액 높은순" },
  { v: "amtAsc", label: "금액 낮은순" },
  { v: "score", label: "적합도 높은순", needsProfile: true },
] as const;
type SortKey = (typeof SORTS)[number]["v"];

const time = (s: string) => new Date(s).getTime() || 0;
/** 금액이 없는(0원) 공고는 금액순 정렬에서 항상 뒤로 보낸다 */
const byAmount = (dir: 1 | -1) => (a: Bid, b: Bid) =>
  Number(!a.baseAmount) - Number(!b.baseAmount) || dir * (a.baseAmount - b.baseAmount);
const COMPARE: Record<Exclude<SortKey, "score">, (a: Bid, b: Bid) => number> = {
  close: (a, b) => time(a.closeAt) - time(b.closeAt),
  new: (a, b) => time(b.postedAt) - time(a.postedAt) || time(a.closeAt) - time(b.closeAt),
  amtDesc: byAmount(-1),
  amtAsc: byAmount(1),
};

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/**
 * 검색어 매칭: 띄어쓰기로 나눈 단어가 모두 들어 있으면 일치 (순서·띄어쓰기 무관).
 * 공고명·발주기관·수요기관·공고번호(R26BK01234567, 차수 포함 R26BK01234567-000)를 함께 본다. "-단어"는 그 단어가 든 공고를 뺀다.
 */
export function matchesQuery(q: string): (b: Bid) => boolean {
  const all = q.split(/\s+/).filter(Boolean);
  // "-단어"는 제외어 (관심 키워드와 같은 규칙)
  const words = all.filter((w) => !w.startsWith("-")).map(norm).filter(Boolean);
  const not = all.filter((w) => w.startsWith("-")).map((w) => norm(w.slice(1))).filter(Boolean);
  return (b) => {
    const hay = norm(`${b.title} ${b.demandAgency} ${b.agency} ${b.bidNtceNo ?? ""} ${b.id}`);
    return words.every((w) => hay.includes(w)) && !not.some((w) => hay.includes(w));
  };
}

/** 공고 검색 (필터·내 조건 점수 계산은 모두 브라우저에서 처리: 서버/정적 배포 공용) */
/**
 * bids: 나라장터 대신 보여 줄 공고 목록 (국방전자조달 등 다른 출처를 Bid 로 바꾼 것). 주면 나라장터 공고를 받지 않는다.
 * hrefOf: 공고 카드가 여는 상세 주소 (기본 /bids/view?id=)
 */
export function BidsExplorer({ picker, bids: given, hrefOf }: { picker?: BidPicker; bids?: Bid[] | null; hrefOf?: (b: Bid) => string } = {}) {
  const own = useBids(given === undefined);
  const bids = given === undefined ? own.bids : given;
  const error = given === undefined && own.error;
  if (error) return <div className="card mt-6 p-10 text-center text-ink-500">공고를 불러오지 못했습니다. 잠시 후 새로고침해 주세요.</div>;
  if (!bids) return <BidsExplorerFallback />;
  return <Explorer bids={bids} picker={picker} hrefOf={hrefOf} />;
}

function Explorer({ bids: allBids, picker, hrefOf }: { bids: Bid[]; picker?: BidPicker; hrefOf?: (b: Bid) => string }) {
  const urlSp = useSearchParams();
  const [localSp, setLocalSp] = useState(() => new URLSearchParams());
  const sp = picker ? localSp : urlSp;
  const router = useRouter();
  const pathname = usePathname();
  const get = (k: string) => sp.get(k) ?? "";
  // 고르기 모드: 참가할 수 없는 공고는 처음부터 뺀다
  const judge = picker?.judge;
  const bids = useMemo(() => (judge ? allBids.filter((b) => daysLeft(b.closeAt) > 0 && judge(b).verdict !== "불가") : allBids), [allBids, judge]);
  const excluded = useMemo(() => (judge ? allBids.filter((b) => daysLeft(b.closeAt) > 0).length - bids.length : 0), [allBids, bids, judge]);

  const q = get("q").trim();
  const biz = get("biz");
  const cat = get("cat");
  const region = get("region");
  const urgent = get("urgent") === "1";
  const onlyOk = get("ok") === "1";
  // 참가 불가(수의시담·지명경쟁) 공고는 기본으로 뺀다. 체크를 풀면 주소에 closed=1
  const hideClosed = !!picker || get("closed") !== "1";
  const lic = picker ? [] : get("lic").split(",").filter(Boolean) as License[];
  const rg = get("rg").split(",").filter(Boolean) as Region[];
  const min = Number(get("min") || 0);
  const max = Number(get("max") || 10_000_000_000);
  const hasProfile = lic.length > 0;
  // 최근 3년·5년 유사 실적 (원). 있으면 실적 만점 가능 금액으로 거를 수 있다 (perfCap.ts)
  const p3 = Number(get("p3") || 0);
  const p5 = Number(get("p5") || 0);
  const perfOnly = get("perf") === "1" && (p3 > 0 || p5 > 0);
  const rawSort = get("sort") as SortKey;
  const sort: SortKey = SORTS.some((o) => o.v === rawSort) && (rawSort !== "score" || hasProfile) ? rawSort : "new";

  // 더 보기로 펼친 건수: 상세 화면에 갔다 목록으로 돌아와도 보던 위치까지 그대로 펼쳐 둔다 (목록 화면별로 따로)
  const [limit, setLimit] = useListState(`${picker ? "pick" : "list"}.${pathname}.limit`, PAGE);
  const go = (patch: Record<string, string>) => {
    setLimit(PAGE);
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    if (picker) { setLocalSp(next); return; }
    router.push(`${pathname}?${next}`, { scroll: false });
  };

  const { list, matches } = useMemo(() => {
    let l = bids.filter((b) => daysLeft(b.closeAt) > 0 && (!hideClosed || !closedLabel(b)));
    if (q) l = l.filter(matchesQuery(q));
    if (biz) l = l.filter((b) => (b.bizType ?? "용역") === biz);
    if (cat) l = l.filter((b) => b.category === cat);
    if (region) l = l.filter((b) => b.region === "전국" || (b.regions ?? [b.region]).includes(region as Region));
    if (urgent) l = l.filter((b) => daysLeft(b.closeAt) <= 3);
    if (perfOnly) l = l.filter((b) => b.baseAmount <= perfCapOf(b.bizType, { y3: p3, y5: p5 }));
    const m = hasProfile ? rank(l, { licenses: lic, regions: rg, minAmount: min, maxAmount: max, pastPerformance: p3 || p5 || max }) : null;
    if (sort !== "score") {
      const cmp = COMPARE[sort];
      l = [...l].sort(cmp);
      m?.sort((a, b) => cmp(a.bid, b.bid));
    }
    return { list: l, matches: m };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bids, sp]);

  // 업종 타일 숫자: 마감 전 공고 기준 업종별 건수
  const catCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const b of bids) if (daysLeft(b.closeAt) > 0 && (!hideClosed || !closedLabel(b))) c[b.category] = (c[b.category] ?? 0) + 1;
    return c;
  }, [bids, hideClosed]);
  const groupOf = (c: string) => Object.entries(CATEGORY_GROUPS).find(([, cs]) => (cs as readonly string[]).includes(c))?.[0] ?? "";

  const shown = matches ? (onlyOk ? matches.filter((m) => m.eligible) : matches) : null;
  const profileQs = new URLSearchParams({ lic: lic.join(","), rg: rg.join(","), min: String(min), max: String(max), ...(p3 ? { p3: String(p3) } : {}), ...(p5 ? { p5: String(p5) } : {}) }).toString();

  return (
    <>
      <CategoryTiles value={cat} counts={catCounts} onPick={(c) => go({ cat: c, biz: c && biz && groupOf(c) !== biz ? "" : biz })} />
      <form
        key={sp.toString()}
        className="card mt-3 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const nb = String(f.get("biz") ?? "");
          // 업무 구분을 바꿔 고른 업종과 맞지 않으면 업종 선택을 푼다
          go({ q: String(f.get("q") ?? ""), biz: nb, cat: cat && nb && groupOf(cat) !== nb ? "" : cat, region: String(f.get("region") ?? ""), urgent: f.get("urgent") ? "1" : "", closed: f.get("hideClosed") ? "" : "1" });
        }}
      >
        <input name="q" defaultValue={q} placeholder="공고명, 발주기관, 공고번호 검색 (예: 청사 유지보수, R26BK01234567)" className="input sm:col-span-2 lg:col-span-1" />
        <select name="biz" defaultValue={biz} className="input lg:w-36" aria-label="업무 구분">
          <option value="">용역·공사·물품</option>
          {BIZ_TYPES.map((b) => <option key={b}>{b}</option>)}
        </select>
        <select name="region" defaultValue={region} className="input lg:w-32" aria-label="지역">
          <option value="">전체 지역</option>
          {REGIONS.map((r) => <option key={r}>{r}</option>)}
        </select>
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="urgent" value="1" defaultChecked={urgent} className="h-4 w-4 accent-[#1F64C2]" /> 3일 내 마감
        </label>
        {picker ? <input type="hidden" name="hideClosed" value="1" /> : (
        <label className="flex items-center gap-2 whitespace-nowrap px-1 text-sm">
          <input type="checkbox" name="hideClosed" value="1" defaultChecked={hideClosed} className="h-4 w-4 accent-[#1F64C2]" /> {EXCLUDE_CLOSED_LABEL}
        </label>
        )}
        <button className="btn-primary">검색</button>
      </form>

      {hasProfile ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-mint-100 bg-mint-50 p-4 text-sm">
          <p className="min-w-0"><b>내 조건 적용 중</b> · 면허 {lic.length > 4 ? `${lic.slice(0, 4).join(", ")} 외 ${lic.length - 4}개` : lic.join(", ")} · 지역 {rg.join(", ") || "미지정"}{(p3 > 0 || p5 > 0) && ` · 실적 ${[p3 ? `3년 ${won(p3)}` : "", p5 ? `5년 ${won(p5)}` : ""].filter(Boolean).join(", ")}`}</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => go({ ok: onlyOk ? "" : "1" })} className="btn-ghost btn-sm">{onlyOk ? "전체 보기" : "참가 가능만 보기"}</button>
            {(p3 > 0 || p5 > 0) && <button type="button" onClick={() => go({ perf: perfOnly ? "" : "1" })} className="btn-ghost btn-sm">{perfOnly ? "실적 거르기 해제" : "실적 만점 공고만"}</button>}
            <button type="button" onClick={() => go({ lic: "", rg: "", min: "", max: "", ok: "", p3: "", p5: "", perf: "" })} className="btn-ghost btn-sm">조건 해제</button>
          </div>
        </div>
      ) : picker ? null : (
        <ProfileForm onApply={(p) => go(p)} />
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">
          {picker ? `참가할 수 있는 공고 ${list.length.toLocaleString()}건${excluded ? ` · 참가 조건이 맞지 않는 공고 ${excluded.toLocaleString()}건 제외` : ""}` : <>{(shown ?? list).length.toLocaleString()}건{matches && ` · 참가 가능 ${matches.filter((m) => m.eligible).length.toLocaleString()}건`}</>}
        </p>
        <SortButtons
          value={sort}
          onChange={(v) => go({ sort: v })}
          options={SORTS.filter((o) => !("needsProfile" in o) || hasProfile).map((o) => [o.v, o.label] as const)}
        />
      </div>
      <div className="mt-3 space-y-3">
        {shown
          ? shown.slice(0, limit).map((m) => <BidRow key={m.bid.id} bid={m.bid} match={m} href={hrefOf ? hrefOf(m.bid) : bidHref(m.bid.id, profileQs)} />)
          : list.slice(0, limit).map((b) => {
            if (!picker) return <BidRow key={b.id} bid={b} href={hrefOf?.(b)} />;
            const v = picker.judge(b);
            return <BidRow key={b.id} bid={b} onPick={picker.onPick} note={v.verdict === "확인 필요" ? `참가자격 확인 필요: ${v.reasons.join(" · ")}` : undefined} />;
          })}
        {(shown ?? list).length === 0 && <div className="card p-10 text-center text-ink-500">{picker && !bids.length ? "조회한 기업이 참가할 수 있는 마감 전 공고가 없습니다." : "검색 조건에 맞는 공고가 없습니다."}</div>}
      </div>
      {(shown ?? list).length > limit && (
        <button type="button" onClick={() => setLimit(limit + PAGE)} className="btn-ghost mt-4 w-full">
          더 보기 ({limit.toLocaleString()} / {(shown ?? list).length.toLocaleString()}건)
        </button>
      )}
    </>
  );
}

function ProfileForm({ onApply }: { onApply: (p: Record<string, string>) => void }) {
  const [lic, setLic] = useState<string[]>([]);
  const [rg, setRg] = useState<string[]>([]);
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  return (
    <details className="card mt-4 p-4">
      <summary className="cursor-pointer list-none text-sm font-semibold">
        <span className="inline-flex items-center gap-1.5 text-mint-600"><Plus className="h-4 w-4" />내 면허·지역·규모 입력하고 입찰 가능성 점수 보기</span>
      </summary>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const p3 = Number(f.get("p3") || 0) * 10000, p5 = Number(f.get("p5") || 0) * 10000;
          onApply({ lic: lic.join(","), rg: rg.join(","), min: String(Number(f.get("min") || 0) * 10000), max: String(Number(f.get("max") || 50000) * 10000), p3: p3 ? String(p3) : "", p5: p5 ? String(p5) : "", perf: f.get("perf") && (p3 || p5) ? "1" : "" });
        }}
      >
        <div>
          <p className="label">보유 면허 (투찰가능업종)</p>
          <LicensePicker selected={lic} onChange={setLic} />
        </div>
        <div>
          <p className="label">영업 지역</p>
          <div className="flex flex-wrap gap-1.5">
            {REGIONS.map((r) => (
              <button key={r} type="button" onClick={() => setRg(toggle(rg, r))} className={`rounded-full border px-3 py-1.5 text-sm ${rg.includes(r) ? "border-mint bg-mint text-white" : "border-ink-100 bg-white text-ink-500"}`}>{r}</button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><p className="label">최소 규모 (만원)</p><input name="min" type="number" defaultValue={0} className="input" /></div>
          <div><p className="label">최대 규모 (만원)</p><input name="max" type="number" defaultValue={50000} className="input" /></div>
          <div><p className="label">최근 3년 유사 실적 (만원)</p><input name="p3" type="number" placeholder="용역·물품 기준" className="input" /></div>
          <div><p className="label">최근 5년 유사 실적 (만원)</p><input name="p5" type="number" placeholder="공사 기준" className="input" /></div>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="perf" value="1" className="mt-1 h-4 w-4 accent-[#1F64C2]" />
          <span>실적으로 만점 받을 수 있는 공고만 보기<span className="block text-xs text-ink-500">용역·물품은 3년, 공사는 5년 실적이 공고 금액의 1배 이상인 공고. 공고별 정확한 기준은 입찰점수 예측에서 계산합니다.</span></span>
        </label>
        <button className="btn-mint w-full" disabled={lic.length === 0}>조건 적용</button>
      </form>
    </details>
  );
}

export function BidsExplorerFallback() {
  return <div className="card mt-6 p-10 text-center text-ink-500">공고를 불러오는 중…</div>;
}

