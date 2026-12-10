"use client";

/**
 * 마이페이지 '맞춤 공고 메일' (사용자 결정 2026-12-06).
 * 관심 키워드·관심 업종(공고 검색의 업종 분류)·관심 지역과 수신 여부를 저장한다 (중계 서버 ?account=me).
 * 영업일 아침 메일 작업(.github/workflows/mail.yml)이 이 값으로 나라장터·공동주택·누리장터·국방전자조달 새 공고를 골라 보낸다.
 * 첨부파일은 읽지 않고 공고 API 값(공고명·업종 분류·투찰가능업종·참가가능지역)으로만 고른다.
 */
import { useEffect, useState } from "react";
import { accountCall, refreshAccount, useAccount, useAccountRefresh, type AccountMember } from "@/lib/account";
import { CATEGORY_GROUPS, REGIONS } from "@/lib/types";
import { MAX_KEYWORDS, parseKeywords } from "@/lib/keywords";
import { MemberOnly } from "@/components/account/MyPage";

export function MailSettings() {
  return <MemberOnly next="/account/mail"><Inner /></MemberOnly>;
}

function Inner() {
  const acc = useAccount();
  useAccountRefresh();
  const m: AccountMember | undefined = acc.status === "in" ? acc.member : undefined;
  if (!m) return <div className="h-64 animate-pulse rounded-2xl bg-ink-100/60" />;
  return <Form m={m} />;
}

const fromMember = (m: AccountMember) => ({
  on: !!m.agreeMail,
  keywords: m.keywords ?? "",
  industries: new Set(m.industries ?? []),
  regions: new Set(m.mailRegions ?? []),
});

function Form({ m }: { m: AccountMember }) {
  const [f, setF] = useState(() => fromMember(m));
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(fromMember(m)); }, [m]);

  const toggle = (k: "industries" | "regions", v: string) => setF((x) => {
    const s = new Set(x[k]);
    if (s.has(v)) s.delete(v); else s.add(v);
    return { ...x, [k]: s };
  });
  const setGroup = (cats: readonly string[], on: boolean) => setF((x) => {
    const s = new Set(x.industries);
    for (const c of cats) if (on) s.add(c); else s.delete(c);
    return { ...x, industries: s };
  });

  const kws = parseKeywords(f.keywords);
  const hasKw = kws.some((k) => !k.startsWith("-"));
  const ready = hasKw || f.industries.size > 0 || f.regions.size > 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await accountCall("me", { agreeMail: f.on, keywords: kws.join(", "), industries: [...f.industries], mailRegions: [...f.regions] });
      await refreshAccount();
      setMsg({ ok: true, t: f.on ? (ready ? "저장했습니다. 다음 영업일 아침부터 새 공고를 메일로 보내 드립니다." : "저장했습니다. 조건이 없어 낙찰받은 공고와 비슷한 공고만 보내 드립니다.") : "저장했습니다. 맞춤 공고 메일을 보내지 않습니다." });
    } catch (err) { setMsg({ ok: false, t: (err as Error).message }); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={save} className="grid gap-4">
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-bold">메일 받기</p>
            <p className="mt-1 text-sm text-ink-500">영업일 아침, 지난 메일 이후 새로 올라온 공고를 <b className="text-ink">{m.email}</b>로 보냅니다. 맞는 새 공고가 없는 날은 보내지 않습니다.</p>
          </div>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold">
            <input type="checkbox" className="peer sr-only" checked={f.on} onChange={(e) => setF((x) => ({ ...x, on: e.target.checked }))} />
            <span className="relative h-6 w-11 rounded-full bg-ink-200 transition after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:bg-mint peer-checked:after:translate-x-5" aria-hidden />
            {f.on ? "받음" : "받지 않음"}
          </label>
        </div>
        <ol className="mt-3 grid gap-1 text-sm text-ink-500 sm:grid-cols-2">
          <li><b>1. 오늘 올라온 공고</b> · 2~5번 공고 중 오늘 게시</li>
          <li><b>2. 낙찰받은 공고와 비슷한 공고</b> · 귀사 나라장터 낙찰 기록 기준, 관련도 순</li>
          <li><b>3. 관심 키워드 공고</b></li>
          <li><b>4. 관심 업종 공고</b></li>
          <li><b>5. 관심 지역 공고</b> · 그 지역 업체만 참가하는 지역 제한 공고</li>
          <li><b>6. D-1 마감 공고</b> · 2·3번에 해당하는 공고 중 내일 마감</li>
          <li><b>7. D-7 마감 공고</b> · 2·3번에 해당하는 공고 중 7일 뒤 마감</li>
        </ol>
        <p className="mt-2 text-xs text-ink-400">묶음마다 10건까지 보이고 나머지는 사이트에서 볼 수 있습니다. 2~5번은 한 공고를 앞 묶음에 한 번만 싣고, 6·7번은 지난 메일에서 본 공고도 다시 알려 드립니다. 대상: 나라장터·공동주택(K-apt)·누리장터·국방전자조달 입찰 공고. 공고마다 직전 낙찰금액·예상 참가 업체 수를 함께 적습니다. 공고명·업종 분류·투찰가능업종·참가가능지역 값으로 고르며, 참가 자격과 제출 서류는 공고문 원문으로 확인해 주세요.</p>
      </section>

      <section className="card p-5 sm:p-6">
        <label className="font-bold" htmlFor="mail-kw">관심 키워드</label>
        <p className="mt-1 text-sm text-ink-500">공고명·세부품명·투찰가능업종에 들어 있는 공고를 지역과 상관없이 모읍니다. 쉼표로 나눠 최대 {MAX_KEYWORDS}개, 띄어 쓴 낱말은 모두 들어 있어야 맞습니다. 앞에 -를 붙이면 그 낱말이 든 공고는 뺍니다.</p>
        <input id="mail-kw" className="input mt-3" maxLength={200} placeholder="예: CCTV, 학교 청소, 급식, -설계" value={f.keywords} onChange={(e) => setF((x) => ({ ...x, keywords: e.target.value }))} />
        {kws.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {kws.map((k) => <span key={k} className={`chip ${k.startsWith("-") ? "text-coral" : ""}`}>{k.startsWith("-") ? `제외 ${k.slice(1)}` : k}</span>)}
          </div>
        )}
      </section>

      <section className="card p-5 sm:p-6">
        <p className="font-bold">관심 업종 <span className="text-sm font-normal text-ink-400">{f.industries.size ? `${f.industries.size}개 선택` : "선택 안 함"}</span></p>
        <p className="mt-1 text-sm text-ink-500">공고 검색의 업종 분류와 같습니다. 고른 업종의 새 공고를 보냅니다. 관심 지역을 고르면 지역 제한이 없는 공고는 여기에, 고른 지역의 지역 제한 공고는 관심 지역 묶음에 싣습니다.</p>
        <div className="mt-4 grid gap-4">
          {Object.entries(CATEGORY_GROUPS).map(([g, cats]) => {
            const all = cats.every((c) => f.industries.has(c));
            return (
              <div key={g}>
                <div className="mb-2 flex items-center gap-2">
                  <p className="text-xs font-semibold text-ink-400">{g}</p>
                  <button type="button" className="text-xs font-semibold text-mint-600 hover:underline" onClick={() => setGroup(cats, !all)}>{all ? "모두 해제" : "모두 선택"}</button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {cats.map((c) => <Pick key={c} on={f.industries.has(c)} onClick={() => toggle("industries", c)}>{c}</Pick>)}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <p className="font-bold">관심 지역 <span className="text-sm font-normal text-ink-400">{f.regions.size ? `${f.regions.size}곳 선택` : "전국"}</span></p>
        <p className="mt-1 text-sm text-ink-500">고른 지역 업체만 참가할 수 있는 지역 제한 공고를 따로 모아 보냅니다. 관심 업종을 골랐으면 그 업종 안에서만 고릅니다. 고르지 않으면 이 묶음은 비고, 관심 업종 공고는 전국에서 고릅니다.</p>
        <div className="mt-4 flex flex-wrap gap-1.5">
          <Pick on={f.regions.size === 0} onClick={() => setF((x) => ({ ...x, regions: new Set() }))}>전국</Pick>
          {REGIONS.map((r) => <Pick key={r} on={f.regions.has(r)} onClick={() => toggle("regions", r)}>{r}</Pick>)}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
        {msg && <p className={`text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
        {!msg && f.on && !ready && <p className="text-sm text-ink-500">조건을 정하지 않으면 낙찰받은 공고와 비슷한 공고만 보냅니다.</p>}
      </div>
    </form>
  );
}

function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`rounded-full border px-3 py-1.5 text-sm font-semibold transition ${on ? "border-mint bg-mint-50 text-mint-700" : "border-ink-100 bg-white text-ink-500 hover:border-ink-200 hover:text-ink"}`}>
      {children}
    </button>
  );
}
