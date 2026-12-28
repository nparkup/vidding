"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { markGuideSeen, useAccount } from "@/lib/account";

/**
 * 첫 로그인 이용 가이드 (사용자 요청 2026-12-28, 가비아 도메인 관리툴 가이드 같은 슬라이드 창).
 * - 회원이 처음 로그인했을 때 한 번만 연다. 닫으면 서버 회원 기록 guideSeen 에 적어(worker ?account=guide) 다른 기기에서도 다시 뜨지 않는다.
 *   서버에 못 적어도 이 브라우저(bm-guide.v1, bidmate. 접두어가 아니라 새로고침 초기화에 안 지워짐)에는 남긴다.
 * - 마이페이지 '이용 가이드 다시 보기'는 openWelcomeGuide() 로 다시 연다.
 * - 관리자·로그인·가입·결제 화면에서는 열지 않는다.
 */

const SEEN_KEY = "bm-guide.v1";
const OPEN_EVENT = "bm-guide-open";

export function openWelcomeGuide() {
  try { window.dispatchEvent(new Event(OPEN_EVENT)); } catch { /* 서버 렌더링 */ }
}

/** 이 브라우저에서 가이드를 닫았는지 (비밀번호 변경 안내가 가이드와 겹치지 않게 PasswordAgeNotice.tsx도 쓴다) */
export function seenHere(id: string) {
  try { return (JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]).includes(id); } catch { return false; }
}
function rememberHere(id: string) {
  try {
    const cur = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[];
    if (!cur.includes(id)) localStorage.setItem(SEEN_KEY, JSON.stringify([...cur, id].slice(-20)));
  } catch { /* 무시 */ }
}

const SKIP = /^\/(admin|login|apply|checkout|oauth)(\/|$)/;

/* ---------- 슬라이드 뒤에 흐리게 깔리는 화면 그림 (실제 화면 구성을 단순하게 옮긴 것) ---------- */

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="h-full w-full overflow-hidden rounded-2xl border border-white/10 bg-white p-4 sm:p-6">
      <div className="mb-4 flex items-center gap-3 border-b border-ink-100 pb-3">
        <span className="h-3 w-24 rounded bg-ink" />
        <span className="hidden h-2.5 w-14 rounded bg-ink-100 sm:block" />
        <span className="hidden h-2.5 w-14 rounded bg-ink-100 sm:block" />
        <span className="hidden h-2.5 w-14 rounded bg-ink-100 sm:block" />
        <span className="ml-auto h-6 w-16 rounded-full bg-ink-100" />
      </div>
      {children}
    </div>
  );
}

function MockHome() {
  return (
    <Frame>
      <div className="grid gap-3 sm:grid-cols-3">
        {["입찰공고 찾기", "입찰 분석", "입찰점수 예측"].map((t, i) => (
          <div key={t} className="rounded-xl border border-ink-100 p-3">
            <span className={`block h-2 w-10 rounded ${i === 0 ? "bg-mint" : i === 1 ? "bg-sky" : "bg-gold"}`} />
            <p className="mt-2 text-sm font-bold text-ink">{t}</p>
            <span className="mt-2 block h-2 w-full rounded bg-ink-50" />
            <span className="mt-1.5 block h-2 w-3/4 rounded bg-ink-50" />
          </div>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-3 gap-3">
        {["금일기준", "누적입찰공고", "누적낙찰정보"].map((t) => (
          <div key={t} className="rounded-xl bg-paper p-3">
            <p className="text-[11px] text-ink-400">{t}</p>
            <span className="mt-2 block h-3 w-2/3 rounded bg-mint-300" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

function MockBids() {
  const rows = [["D-3", "청사 청소용역"], ["D-5", "도로 보수공사"], ["D-7", "사무용 가구 구매"], ["D-9", "아파트 경비용역"]];
  return (
    <Frame>
      <div className="flex flex-wrap gap-2">
        {["나라장터", "공동주택", "누리장터", "국방전자조달"].map((t, i) => (
          <span key={t} className={`rounded-full px-3 py-1 text-xs font-bold ${i === 0 ? "bg-ink text-white" : "bg-ink-50 text-ink-500"}`}>{t}</span>
        ))}
      </div>
      <div className="mt-3 space-y-2">
        {rows.map(([d, t]) => (
          <div key={t} className="flex items-center gap-3 rounded-xl border border-ink-100 p-3">
            <span className="rounded-md bg-coral-100 px-2 py-0.5 text-xs font-bold text-coral">{d}</span>
            <span className="text-sm font-bold text-ink">{t}</span>
            <span className="ml-auto hidden h-2 w-24 rounded bg-ink-50 sm:block" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

function MockAnalysis() {
  const bars = [52, 68, 44, 80, 61, 73, 57, 66];
  return (
    <Frame>
      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr]">
        <div className="rounded-xl border border-ink-100 p-3">
          <p className="text-xs font-bold text-ink-500">낙찰률 추이</p>
          <div className="mt-3 flex h-24 items-end gap-2">
            {bars.map((h, i) => <span key={i} className="flex-1 rounded-t bg-mint-300" style={{ height: `${h}%` }} />)}
          </div>
        </div>
        <div className="rounded-xl border border-ink-100 p-3">
          <p className="text-xs font-bold text-ink-500">자주 낙찰받은 업체</p>
          {[90, 72, 58, 41].map((w, i) => (
            <div key={i} className="mt-2.5 flex items-center gap-2">
              <span className="h-2 w-10 rounded bg-ink-100" />
              <span className="h-2 rounded bg-sky" style={{ width: `${w}%` }} />
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

function MockPredict() {
  return (
    <Frame>
      <div className="grid gap-3 sm:grid-cols-3">
        {[["예상 평가점수", "bg-gold"], ["예상 예정가격", "bg-mint-300"], ["참가 예상 기업", "bg-sky"]].map(([t, c]) => (
          <div key={t} className="rounded-xl bg-paper p-3">
            <p className="text-[11px] text-ink-400">{t}</p>
            <span className={`mt-2 block h-3.5 w-2/3 rounded ${c}`} />
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-xl border border-ink-100 p-3">
        <p className="text-xs font-bold text-ink-500">평가 기준과 평가표</p>
        {[80, 64, 92, 50].map((w, i) => (
          <div key={i} className="mt-2.5 flex items-center gap-3">
            <span className="h-2 w-20 rounded bg-ink-100" />
            <span className="h-2 flex-1 rounded bg-ink-50"><span className="block h-2 rounded bg-mint" style={{ width: `${w}%` }} /></span>
          </div>
        ))}
      </div>
    </Frame>
  );
}

function MockMyPage() {
  return (
    <Frame>
      <div className="grid gap-3 sm:grid-cols-[150px_1fr]">
        <div className="hidden space-y-2 sm:block">
          {["사업자정보설정", "즐겨찾기", "맞춤 공고 메일", "회원정보"].map((t, i) => (
            <p key={t} className={`rounded-lg px-3 py-2 text-xs font-bold ${i === 0 ? "bg-mint-50 text-mint-600" : "text-ink-500"}`}>{t}</p>
          ))}
        </div>
        <div className="space-y-2.5 rounded-xl border border-ink-100 p-3">
          {["보유 면허·업종", "소재지", "실적·경영상태", "관심 키워드"].map((t) => (
            <div key={t} className="flex items-center gap-3">
              <span className="w-24 shrink-0 text-xs text-ink-500">{t}</span>
              <span className="h-7 flex-1 rounded-lg border border-ink-100" />
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

type Slide = { mock: () => ReactNode; lead: ReactNode; sub: ReactNode; where?: string; href?: string; cta?: string };

const SLIDES: Slide[] = [
  {
    mock: MockHome,
    lead: <>공고를 <b className="text-gold">찾고</b>, 낙찰 흐름을 <b className="text-gold">분석하고</b>, 입찰점수를 <b className="text-gold">예측</b>하는 과정을<br className="hidden sm:block" /> 한 곳에서 이어서 할 수 있습니다.</>,
    sub: "가이드를 따라 주요 기능을 차례로 확인해 보세요",
  },
  {
    mock: MockBids,
    lead: <>나라장터·공동주택·누리장터·국방전자조달 공고를<br className="hidden sm:block" /> <b className="text-gold">한 목록</b>에서 업종·정렬로 빠르게 찾습니다.</>,
    sub: "공고를 누르면 참가자격, 제출 서류, 기초금액과 직전 낙찰을 한 화면에서 봅니다",
    where: "입찰공고 찾기 › 나라장터 입찰 공고",
    href: "/bids",
    cta: "입찰공고 찾기로 가기",
  },
  {
    mock: MockAnalysis,
    lead: <>10년간의 낙찰 기록으로 <b className="text-gold">발주처·업종·경쟁사</b>의<br className="hidden sm:block" /> 낙찰률과 낙찰 업체 흐름을 확인합니다.</>,
    sub: "최근 낙찰 결과, 발주처 분석, 업종별 분석, 경쟁사 투찰 성향을 메뉴에서 고르세요",
    where: "입찰 분석 › 최근 낙찰 결과",
    href: "/awards",
    cta: "입찰 분석으로 가기",
  },
  {
    mock: MockPredict,
    lead: <>공고를 고르면 <b className="text-gold">예상 평가점수</b>와 <b className="text-gold">예상 예정가격</b>,<br className="hidden sm:block" /> 참가 예상 기업을 한 화면에 정리합니다.</>,
    sub: "공고 하나를 예측할 때마다 이용권 건수가 1건 차감되며, 분석한 공고를 다시 열면 차감되지 않습니다",
    where: "입찰점수 예측 › 나라장터 입찰 예측",
    href: "/premium",
    cta: "입찰점수 예측으로 가기",
  },
  {
    mock: MockMyPage,
    lead: <>마이페이지 <b className="text-gold">사업자정보설정</b>에 면허·소재지·실적을 넣으면<br className="hidden sm:block" /> 참가 가능 판정과 점수 계산이 더 정확해집니다.</>,
    sub: "즐겨찾기한 공고와 맞춤 공고 메일 설정도 마이페이지에서 관리합니다",
    where: "마이페이지 › 사업자정보설정",
    href: "/account/business",
    cta: "사업자정보 설정하기",
  },
];

export function WelcomeGuide() {
  const acc = useAccount();
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const autoFor = useRef<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const memberId = acc.status === "in" && acc.member ? acc.member.id ?? acc.member.bizno : "";
  const serverSeen = acc.status === "in" && !!acc.member?.guideSeen;

  // 처음 로그인한 회원에게 한 번 연다 (회원 정보를 서버에서 받은 뒤에만 판단)
  useEffect(() => {
    if (!memberId || serverSeen || SKIP.test(path) || autoFor.current === memberId || seenHere(memberId)) return;
    autoFor.current = memberId;
    setI(0);
    setOpen(true);
  }, [memberId, serverSeen, path]);

  useEffect(() => {
    const on = () => { setI(0); setOpen(true); };
    window.addEventListener(OPEN_EVENT, on);
    return () => window.removeEventListener(OPEN_EVENT, on);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    if (memberId) {
      rememberHere(memberId);
      if (!serverSeen) void markGuideSeen();
    }
  }, [memberId, serverSeen]);

  const last = SLIDES.length - 1;
  const prev = useCallback(() => setI((n) => Math.max(0, n - 1)), []);
  const next = useCallback(() => setI((n) => Math.min(last, n + 1)), [last]);

  useEffect(() => {
    if (!open) return;
    boxRef.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    window.addEventListener("keydown", key);
    const body = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", key); document.body.style.overflow = body; };
  }, [open, close, prev, next]);

  // 손가락으로 옆으로 밀어 넘기기
  const touch = useRef<number | null>(null);

  if (!open) return null;
  const s = SLIDES[i];
  const Mock = s.mock;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-950/60 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="welcome-guide-title" className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-lift outline-none">
        {/* 머리: 제목·부제·진행 점 */}
        <div className="relative shrink-0 px-12 pb-5 pt-6 text-center sm:pb-6 sm:pt-8">
          <h2 id="welcome-guide-title" className="text-[22px] font-medium tracking-tight text-ink sm:text-[30px]">
            비드매트릭스 <b className="font-extrabold">이용 가이드</b>
          </h2>
          <p className="mt-2 text-[13px] text-ink-500 sm:text-sm">가입을 환영합니다. 비드매트릭스의 주요 기능을 소개합니다.</p>
          <div className="mt-4 flex justify-center gap-2" role="tablist" aria-label="가이드 단계">
            {SLIDES.map((_, n) => (
              <button
                key={n}
                type="button"
                role="tab"
                aria-selected={n === i}
                aria-label={`${n + 1}번째 안내`}
                onClick={() => setI(n)}
                className={`h-2.5 rounded-full transition-all ${n === i ? "w-6 bg-mint" : "w-2.5 bg-mint-300 hover:bg-mint-400"}`}
              />
            ))}
          </div>
          <button type="button" onClick={close} aria-label="가이드 닫기" className="absolute right-4 top-4 rounded-full p-2 text-ink-400 hover:bg-paper hover:text-ink sm:right-6 sm:top-6">
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* 본문: 흐린 화면 그림 위에 안내 문장 */}
        <div
          className="relative min-h-0 flex-1 overflow-y-auto bg-ink-900"
          onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touch.current === null) return;
            const dx = e.changedTouches[0].clientX - touch.current;
            touch.current = null;
            if (dx > 50) prev(); else if (dx < -50) next();
          }}
        >
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 opacity-15 sm:p-12 sm:opacity-25">
            <div className="h-full max-h-[380px] w-full max-w-3xl"><Mock /></div>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-b from-ink-900/40 via-ink-900/60 to-ink-900/80" />

          <div className="relative flex min-h-[340px] flex-col items-center justify-center px-12 py-10 text-center sm:min-h-[440px] sm:px-24">
            {s.where && <p className="mb-4 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-xs font-semibold text-white/90 sm:text-[13px]">{s.where}</p>}
            <p className="text-[17px] font-medium leading-relaxed text-white [word-break:keep-all] sm:text-[22px]">{s.lead}</p>
            <p className="mt-5 max-w-2xl text-[13px] leading-relaxed text-white/75 [word-break:keep-all] sm:text-[15px]">{s.sub}</p>
            {s.href && (
              <Link href={s.href} onClick={close} className="btn-gold btn-sm mt-6">{s.cta}</Link>
            )}
            {i === 0 && <p className="mt-8 text-[15px] font-bold text-white sm:text-lg">오른쪽 화살표를 눌러 다음 안내를 보세요</p>}
          </div>

          {i > 0 && (
            <button type="button" onClick={prev} aria-label="이전 안내" className="absolute left-1 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white sm:left-4">
              <ChevronLeft className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={1.5} />
            </button>
          )}
          {i < last && (
            <button type="button" onClick={next} aria-label="다음 안내" className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/80 hover:bg-white/10 hover:text-white sm:right-4">
              <ChevronRight className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {/* 바닥: 단계·닫기 */}
        <div className="flex shrink-0 items-center gap-3 border-t border-white/10 bg-ink-900 px-5 py-4 sm:px-8">
          <p className="hidden text-[13px] text-white/60 sm:block">마이페이지에서 언제든 다시 볼 수 있습니다</p>
          <span className="mr-auto whitespace-nowrap text-xs tabular-nums text-white/60 sm:ml-auto sm:mr-0">{i + 1} / {SLIDES.length}</span>
          {i < last ? (
            <button type="button" onClick={next} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-ink-50">다음</button>
          ) : (
            <button type="button" onClick={close} className="rounded-lg bg-gold px-4 py-2 text-sm font-bold text-ink hover:bg-gold-300">시작하기</button>
          )}
          <button type="button" onClick={close} className="rounded-lg border border-white/30 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10">닫기</button>
        </div>
      </div>
    </div>
  );
}
