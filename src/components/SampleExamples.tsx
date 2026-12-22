/** 서비스 소개·메인 히어로가 함께 쓰는 화면 예시 카드 (예시 값, 실제 공고 아님) */

/** 비드아틀라스 화면 예시: 발주처 사정율 분포 */
const SAMPLE_DIST = [3, 6, 11, 19, 24, 17, 10, 6, 3, 1];

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;

export function Example({ children, title, bare = false }: { children: React.ReactNode; title: string; bare?: boolean }) {
  const card = (
    <div className="h-full min-w-0 rounded-2xl bg-white p-4 shadow-card sm:p-5">
      <p className="text-xs font-semibold text-ink-400">화면 예시 · {title}</p>
      <div className="mt-3">{children}</div>
    </div>
  );
  // bare: 바깥 연한 틀 없이 흰 카드만 (메인 히어로 화면처럼 이미 틀 안에 놓일 때)
  return bare ? card : <div className="min-w-0 rounded-[28px] bg-paper p-3 sm:p-5">{card}</div>;
}

/** trend: 넣으면 사정율 분포 오른쪽에 함께 둔다 (메인 히어로) */
export function AtlasExample({ bare = false, trend }: { bare?: boolean; trend?: React.ReactNode }) {
  const max = Math.max(...SAMPLE_DIST);
  return (
    <Example title="발주처 분석" bare={bare}>
      <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
        {["나라장터", "공동주택", "누리장터", "국방전자조달"].map((s, i) => (
          <span key={s} className={`rounded-full px-2.5 py-1 ${i === 0 ? "bg-ink text-white" : "border border-ink-100 text-ink-500"}`}>{s}</span>
        ))}
      </div>
      <p className="mt-4 text-sm font-bold">OO도 교육청 · 최근 3년 낙찰 412건</p>
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        {[["평균 낙찰률", "87.742%"], ["평균 참가", "38곳"], ["최다 낙찰", "6건"]].map(([k, v]) => (
          <div key={k} className="min-w-0 rounded-xl bg-ink-50 px-1 py-2.5">
            <p className="text-[11px] text-ink-500">{k}</p>
            <p className="mt-0.5 text-sm font-extrabold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      {trend ? (
        <div className="mt-4 grid items-end gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-ink-500">사정율 분포 (98% ~ 102%)</p>
            <div className="mt-2 flex h-24 items-end gap-1 border-b border-ink-100" aria-hidden>
              {SAMPLE_DIST.map((v, i) => (
                <div key={i} className={`flex-1 rounded-t ${v === max ? "bg-ink" : "bg-mint-400/70"}`} style={{ height: `${(v / max) * 100}%` }} />
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-400"><span>98%</span><span>100%</span><span>102%</span></div>
          </div>
          <div className="min-w-0">{trend}</div>
        </div>
      ) : (
        <>
        <p className="mt-4 text-xs font-semibold text-ink-500">사정율 분포 (98% ~ 102%)</p>
        <div className="mt-2 flex h-24 items-end gap-1 border-b border-ink-100" aria-hidden>
          {SAMPLE_DIST.map((v, i) => (
            <div key={i} className={`flex-1 rounded-t ${v === max ? "bg-ink" : "bg-mint-400/70"}`} style={{ height: `${(v / max) * 100}%` }} />
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] tabular-nums text-ink-400"><span>98%</span><span>100%</span><span>102%</span></div>
        </>
      )}
      <ul className="mt-4 divide-y divide-ink-100 border-t border-ink-100 text-sm">
        {[["(주)OO전기", "6건", 2_418_300_000], ["OO종합건설(주)", "5건", 3_104_920_000], ["(주)OO조경", "4건", 861_050_000]].map(([n, c, a]) => (
          <li key={n as string} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className="font-semibold">{n}</span>
            <span className="tabular-nums text-ink-500">{c} · {won(a as number)}</span>
          </li>
        ))}
      </ul>
    </Example>
  );
}

/** 한눈에 보기 예시: 참가 예상 기업 중 세 곳과 예상 투찰금액 (이름은 가린 예시) */
const SAMPLE_LIKELY: [string, number][] = [
  ["(주)OO환경", 1_889_604_000],
  ["OO수처리(주)", 1_892_815_000],
  ["(주)OO엔지니어링", 1_896_240_000],
];

/** navyPrice: 예상 예정가격 상자도 남색 바탕·노란 금액, likely: 참가 예상 기업 세 곳과 예상 투찰금액 (메인 히어로) */
export function InsightExample({ bare = false, navyPrice = false, likely = false }: { bare?: boolean; navyPrice?: boolean; likely?: boolean }) {
  return (
    <Example title="한눈에 보기" bare={bare}>
      <p className="text-sm font-bold leading-snug">2026년 하수처리장 운영관리 용역</p>
      <p className="mt-0.5 text-xs text-ink-500">적격심사 · 기초금액 2,156,000,000원</p>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl bg-ink p-3.5 text-white">
          <p className="text-[11px] text-ink-300">예상 평가점수</p>
          <p className="mt-0.5 text-2xl font-extrabold tabular-nums">95.4<span className="text-sm font-bold text-ink-300"> / 100점</span></p>
          <p className="mt-0.5 text-[11px] text-gold">통과 기준 95점 이상</p>
        </div>
        <div className={`min-w-0 rounded-xl p-3.5 ${navyPrice ? "bg-ink text-white" : "bg-mint-50"}`}>
          <p className={`text-[11px] ${navyPrice ? "text-ink-300" : "text-ink-500"}`}>예상 예정가격</p>
          <p className={`mt-0.5 font-extrabold tabular-nums ${navyPrice ? "whitespace-nowrap text-2xl text-gold lg:text-[length:clamp(18px,1.6vw,21px)]" : "text-base text-mint-700"}`}>2,158,371,600원</p>
                  </div>
      </div>
      <ul className="mt-3 divide-y divide-ink-100 border-t border-ink-100 text-sm">
        {[
          ["이 공고의 직전 낙찰", "1,893,402,000원"],
          ["예상 최저 경쟁 투찰금액", "1,889,604,000원"],
          ["참가 예상 기업", "41곳"],
        ].map(([k, v]) => (
          <li key={k} className="flex flex-wrap justify-between gap-x-3 py-2">
            <span className="text-ink-500">{k}</span>
            <span className="font-bold tabular-nums">{v}</span>
          </li>
        ))}
      </ul>
      {likely && (
        <div className="mt-2 rounded-xl border border-ink-100">
          <p className="flex justify-between gap-3 border-b border-ink-100 px-3 py-2 text-[11px] font-semibold text-ink-400">
            <span>예상 참가 기업</span>
            <span>예상 투찰금액</span>
          </p>
          <ul className="divide-y divide-ink-100 text-sm">
            {SAMPLE_LIKELY.map(([n, a]) => (
              <li key={n} className="flex flex-wrap justify-between gap-x-3 px-3 py-2">
                <span className="font-semibold">{n}</span>
                <span className="font-bold tabular-nums">{won(a)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Example>
  );
}

