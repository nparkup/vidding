/**
 * 회원 맞춤 공고 메일 (영업일 아침, .github/workflows/mail.yml → scripts/mail/daily.ts).
 *
 * 회원이 마이페이지 '맞춤 공고 메일'에 등록한 관심 키워드·관심 업종(·관심 지역)에 맞는 새 공고만 보낸다.
 * 첨부파일을 읽지 않고, 공고 API 값(공고명·업종 분류·세부품명·투찰가능업종·참가가능지역)만으로 규칙 판정한다.
 * 나라장터·공동주택(K-apt)·누리장터·국방전자조달 네 곳 공고를 같은 모양(MailBid)으로 바꿔 한 번에 맞춘다.
 * 메일 본문은 공고마다 직전 낙찰·예상 참가 업체 수·경쟁 강도(insight, 메일 작업이 사이트 분석 파일로 채움)와
 * 묶음·마감 일정·업종·금액 구간 분포 막대를 표로 그린다 (이미지·SVG를 지우는 메일 프로그램이 있어 그림은 쓰지 않는다).
 *
 * 이 파일은 브라우저·중계 서버(worker)·메일 스크립트가 함께 쓰므로 server-only 모듈을 가져오지 않는다.
 */
import type { Bid, Region, ServiceCategory } from "./types";
import { CATEGORIES, REGIONS } from "./types";
import type { MailPrefs } from "./mailPrefs";
export { cleanIndustries, cleanRegions, type MailPrefs } from "./mailPrefs";
import { splitKeywords } from "./keywords";
import { classify } from "./classify";
import type { AptBid } from "./apt";
import type { NuriBid } from "./nuri";
import type { D2bBid } from "./d2b";

export type MailSource = "g2b" | "apt" | "nuri" | "d2b";
export const MAIL_SOURCES: MailSource[] = ["g2b", "apt", "nuri", "d2b"];
export const SOURCE_LABEL: Record<MailSource, string> = { g2b: "나라장터", apt: "공동주택", nuri: "누리장터", d2b: "국방전자조달" };

/** 공고 한 건의 분석 값 (메일에 숫자로 싣는다) */
export interface MailInsight {
  /** 이 공고의 직전 낙찰(공동주택은 같은 단지 직전 낙찰·수의계약) */
  prior?: { label: string; amount: number; rate?: number; winner?: string; date?: string };
  /** 예상 참가 업체 수 [적게, 보통, 많게] */
  bidders?: [number, number, number];
  /** 경쟁 강도 */
  level?: string;
  /** 과거 같은 사업 낙찰률(%) */
  winRate?: number;
}

/** 메일 한 통에 싣는 공고 상한 (키워드·업종 묶음마다) */
export const MAIL_SECTION_MAX = 10;

const CAT_SET = new Set<string>(CATEGORIES);

/** 메일에 싣는 공고 한 건 (세 출처 공통) */
export interface MailBid {
  /** 보냈는지 가리는 키. 정정 차수가 바뀌어도 같은 공고는 한 번만 보낸다 */
  key: string;
  src: MailSource;
  title: string;
  agency: string;
  category: ServiceCategory;
  /** 참가 가능 시·도. 비어 있으면 지역 제한 없음 */
  regions: Region[];
  /** 키워드를 찾는 글 (공고명·세부품명·투찰가능업종·분류) */
  text: string;
  postedAt: string;
  closeAt: string;
  /** 기초금액·배정예산 (모르면 0) */
  amount: number;
  /** 사이트 안 상세 주소 (사이트 주소 뒤에 붙인다) */
  path: string;
  /** 세부품명번호·이름 (나라장터만) */
  clsNo?: string;
  clsNm?: string;
  /** 투찰가능업종 원문 (나라장터·누리장터) */
  lic?: string;
  /** 나라장터 공고 id (공고번호-차수): 메일 작업이 이 공고의 낙찰 분석 파일을 찾는 키 */
  ref?: string;
  /** 계약 방법 (적격심사·협상 등) */
  method?: string;
  /** 낙찰하한율(%) */
  lowerLimit?: number;
  /** 분석 값 (있을 때만) */
  insight?: MailInsight;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, "");

/** 시·도 이름 → 사이트 지역 값 ("전남광주" 처럼 두 곳을 묶은 K-apt 표기도) */
function regionsOf(names: string[]): Region[] {
  const out = new Set<Region>();
  for (const n of names) {
    const t = String(n ?? "").replace(/\s+/g, "");
    if (!t || t === "전국") continue;
    for (const r of REGIONS) if (t.includes(r)) out.add(r);
    if (/충청북|충북/.test(t)) out.add("충북");
    if (/충청남|충남/.test(t)) out.add("충남");
    if (/전라북|전북/.test(t)) out.add("전북");
    if (/전라남|전남/.test(t)) out.add("전남");
    if (/경상북|경북/.test(t)) out.add("경북");
    if (/경상남|경남/.test(t)) out.add("경남");
  }
  return [...out];
}

export function fromNara(b: Bid): MailBid {
  const rs = b.regions?.length ? b.regions : [b.region];
  return {
    key: `g2b:${b.bidNtceNo || b.id.split("-")[0]}`,
    src: "g2b",
    title: b.title,
    agency: b.demandAgency || b.agency,
    category: b.category,
    regions: rs.includes("전국") ? [] : regionsOf(rs),
    text: norm(`${b.title} ${b.cls?.nm ?? ""} ${b.licenseRaw ?? ""} ${b.category}`),
    postedAt: b.postedAt,
    closeAt: b.closeAt,
    amount: b.baseAmount || 0,
    path: `/bids/view?id=${encodeURIComponent(b.id)}`,
    clsNo: b.cls?.no || undefined,
    clsNm: b.cls?.nm || undefined,
    lic: b.licenseRaw || undefined,
    ref: b.id,
    method: b.contractMethod,
    lowerLimit: b.lowerLimitRate || undefined,
  };
}

/** K-apt 분야 → 공고 검색 업종 */
const APT_CAT: Partial<Record<string, ServiceCategory>> = {
  청소: "청소", 경비: "경비", 소독: "방역·소독",
  승강기유지: "시설관리", 전기안전관리: "시설관리", "정화조·저수조": "시설관리", "주택관리(위탁)": "통합관리",
};

export function fromApt(b: AptBid): MailBid {
  const category = APT_CAT[b.category] ?? classify(b.title, "", b.category === "공사" ? "공사" : b.category === "물품·기타" ? "물품" : "용역");
  return {
    key: `apt:${b.no}`,
    src: "apt",
    title: b.title,
    agency: b.apt,
    category,
    regions: regionsOf([b.region]),
    text: norm(`${b.title} ${b.classLabel ?? ""} ${b.category} ${category}`),
    postedAt: b.postedAt,
    closeAt: b.closeAt,
    amount: 0,
    path: `/apt-bids/view?no=${encodeURIComponent(b.no)}`,
    method: b.award,
    insight: b.prior?.amount ? {
      prior: { label: b.prior.via === "수의계약" ? "같은 단지 직전 수의계약" : "같은 단지 직전 낙찰", amount: b.prior.amount, winner: b.prior.company, date: b.prior.closedAt },
    } : undefined,
  };
}

export function fromNuri(b: NuriBid): MailBid {
  const category = (CAT_SET.has(b.category) ? b.category : classify(b.title, "", b.biz === "공사" ? "공사" : b.biz === "물품" ? "물품" : "용역")) as ServiceCategory;
  const lic = (b.licenseGroups ?? []).flat().map((l) => l.name).join(" ");
  return {
    key: `nuri:${b.no}`,
    src: "nuri",
    title: b.title,
    agency: b.agency,
    category,
    regions: regionsOf(b.regions ?? []),
    text: norm(`${b.title} ${b.kind ?? ""} ${lic} ${category}`),
    postedAt: b.postedAt,
    closeAt: b.closeAt,
    amount: b.budget || b.refAmount || 0,
    path: `/nuri-bids/view?no=${encodeURIComponent(b.no)}`,
    lic: lic || undefined,
  };
}

export function fromD2b(b: D2bBid): MailBid {
  const biz = b.kind === "시설공사" ? "공사" : b.kind === "물품" ? "물품" : "용역";
  const category = (CAT_SET.has(b.category) ? b.category : classify(b.title, "", biz)) as ServiceCategory;
  const lic = (b.licenses ?? []).join(" ");
  return {
    key: `d2b:${b.no}${b.dcsNo || b.workNo ? `:${b.dcsNo ?? b.workNo}` : ""}`,
    src: "d2b",
    title: b.title,
    agency: b.agency,
    category,
    regions: regionsOf(b.regions ?? []),
    text: norm(`${b.title} ${b.category} ${lic} ${(b.items ?? []).map((i) => i.name).join(" ")} ${category}`),
    postedAt: b.postedAt ?? "",
    closeAt: b.closeAt,
    amount: b.base || b.budget || b.estPrice || 0,
    path: `/d2b-bids/view?${new URLSearchParams({ id: b.id })}`,
    lic: lic || undefined,
    method: b.award,
    lowerLimit: b.lowerLimit || undefined,
  };
}

/** 회원 사업자의 나라장터 낙찰 한 건 (중계 서버 ?awards= 응답에서 쓰는 값만) */
export interface MailWin {
  title: string;
  agency: string;
  /** 낙찰일 YYYY-MM-DD */
  date: string;
  amount: number;
  clsNo?: string;
  clsNm?: string;
  /** 첫 업종제한 업종명 */
  lic?: string;
}

/** 낙찰 유사 공고 한 건: 관련도(0~100)와 가장 비슷한 낙찰 */
export interface SimilarBid { bid: MailBid; score: number; win: MailWin; wins: number }

export interface MailMatch {
  /** 1) 이 회사가 낙찰받은 공고와 비슷한 새 공고 (관련도 높은 순) */
  similar: SimilarBid[];
  /** 2) 키워드마다 맞는 새 공고 */
  keywords: { keyword: string; bids: MailBid[] }[];
  /** 3) 관심 업종 공고. 관심 지역을 골랐으면 지역 제한 없는 공고만 (지역 제한 공고는 4로) */
  industries: MailBid[];
  /** 4) 관심 지역 업체만 참가할 수 있는 지역 제한 공고 (관심 업종을 골랐으면 그 업종 안에서) */
  regions: MailBid[];
  /** 0) 1~4 묶음 공고 중 오늘(한국 날짜) 게시된 공고. 게시 늦은 순. 1~4에도 그대로 남는다 */
  today: DueBid[];
  /** 5) 낙찰 유사·관심 키워드 공고 중 하루 남은 공고 (예전에 보낸 공고 포함). 금요일은 월요일 마감까지 */
  due1: DueBid[];
  /** 6) 같은 기준으로 7일 남은 공고. 금요일은 그다음 일요일 마감까지 */
  due7: DueBid[];
  /** 메일에 실린 서로 다른 공고 수 */
  total: number;
}

/** 마감 임박 한 건: 왜 실렸는지 (낙찰 유사 관련도 또는 키워드) */
export interface DueBid { bid: MailBid; why: string }

const byClose = (a: MailBid, b: MailBid) => +new Date(a.closeAt) - +new Date(b.closeAt);

/* ---- 낙찰 유사도 ---- */

/** 공고명에서 뜻이 약한 낱말(연도·공통 접미어)을 지운 글자 묶음 */
const STOP = /\d{2,4}년도?|\d+차|\(?긴급\)?|\(?재공고\)?|연간|단가계약|단가|위탁|용역|공사|구매|사업|및|의|외\s*\d*건?/g;
function bigrams(title: string): Set<string> {
  const t = title.replace(/\[[^\]]*\]|\([^)]*\)/g, " ").replace(STOP, " ").replace(/[^가-힣a-zA-Z0-9]+/g, "").toLowerCase();
  const out = new Set<string>();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  return out;
}
function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return (2 * n) / (a.size + b.size);
}
const agencyNorm = (s: string) => s.replace(/\s+|\(.*?\)|주식회사|㈜/g, "");

/**
 * 새 공고와 낙찰 한 건의 관련도 (0~100).
 * 공고명 글자 겹침 최대 40, 세부품명 같음 30(번호)·25(이름), 업종제한 업종 같음 15, 같은 발주기관 15.
 */
function relate(b: MailBid, bt: Set<string>, w: MailWin, wt: Set<string>): number {
  let s = 40 * dice(bt, wt);
  if (b.clsNo && w.clsNo && b.clsNo === w.clsNo) s += 30;
  else if (b.clsNm && w.clsNm && b.clsNm === w.clsNm) s += 25;
  if (w.lic && b.lic && b.lic.includes(w.lic)) s += 15;
  if (w.agency && b.agency && agencyNorm(w.agency) === agencyNorm(b.agency)) s += 15;
  return Math.min(100, Math.round(s));
}

/** 이 점수 이상이면 '낙찰 유사'로 싣는다 (세부품명만 같아도 넘는다. 발주기관만 같으면 못 넘는다) */
export const SIMILAR_MIN = 30;

/** 새 공고마다 이 회사 낙찰 중 가장 비슷한 건과 관련도. 관련도 높은 순, 같으면 비슷한 낙찰이 많은 순 */
export function similarToWins(pool: MailBid[], wins: MailWin[]): SimilarBid[] {
  if (!wins.length) return [];
  const wt = wins.map((w) => bigrams(w.title));
  const out: SimilarBid[] = [];
  for (const b of pool) {
    const bt = bigrams(b.title);
    let best = -1, bi = 0, n = 0;
    for (let i = 0; i < wins.length; i++) {
      const s = relate(b, bt, wins[i], wt[i]);
      if (s >= SIMILAR_MIN) n++;
      if (s > best || (s === best && wins[i].date > wins[bi].date)) { best = s; bi = i; }
    }
    if (best >= SIMILAR_MIN) out.push({ bid: b, score: best, win: wins[bi], wins: n });
  }
  return out.sort((x, y) => y.score - x.score || y.wins - x.wins || byClose(x.bid, y.bid));
}

/**
 * 새 공고를 네 묶음(낙찰 유사·키워드·업종·지역)으로 나누고, 그중 오늘 게시된 공고와 마감 임박(D-1·D-7) 공고를 따로 모은다. 한 공고는 한 묶음에만 싣는다 (앞 묶음 우선: 낙찰 유사 → 키워드 → 업종 → 지역).
 * - 낙찰 유사: 회원 사업자번호의 나라장터 낙찰 이력과 관련도 SIMILAR_MIN 이상 (관련도 순)
 * - 키워드: 공고명·세부품명·투찰가능업종에 키워드의 낱말이 모두 (keywords.ts 와 같은 규칙, "-단어"는 모든 묶음에서 제외). 지역은 보지 않는다
 * - 업종: 공고 업종 분류가 관심 업종 중 하나. 관심 지역을 골랐으면 지역 제한 없는 공고만
 * - 지역: 관심 지역 업체가 참가할 수 있는 지역 제한 공고, 공동주택은 단지 소재지 (관심 업종을 골랐으면 그 업종만)
 * 마감이 한 시간 안으로 남았거나 지난 공고는 뺀다.
 */
/** 한국 날짜 YYYY-MM-DD 에 n일 더하기 */
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const kstDay = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
const closeDay = (b: MailBid) => { const t = Date.parse(b.closeAt); return Number.isFinite(t) ? kstDay(t) : ""; };

/**
 * 마감 임박 묶음의 마감일 범위. 메일은 평일에만 가므로 다음 메일 날(다음 평일)까지 빈틈 없게 넓힌다.
 * D-1: 내일 ~ 다음 평일 (금요일 메일은 토·일·월 마감), D-7: 7일 뒤 ~ 다음 평일 + 6일
 */
export function dueRanges(now = new Date()): { d1: [string, string]; d7: [string, string] } {
  const today = kstDay(now.getTime());
  let next = addDay(today, 1);
  while ([0, 6].includes(new Date(`${next}T00:00:00Z`).getUTCDay())) next = addDay(next, 1);
  return { d1: [addDay(today, 1), next], d7: [addDay(today, 7), addDay(next, 6)] };
}

/**
 * 낙찰 유사·관심 키워드에 맞는 진행 중 공고(새 공고가 아니어도) 중 마감이 다가온 공고.
 * 이 묶음은 알림이라 앞 네 묶음에 이미 실린 공고도 다시 싣는다.
 */
function dueOf(open: MailBid[], prefs: MailPrefs, wins: MailWin[], range: [string, string], exclude: string[]): DueBid[] {
  const pool = open.filter((b) => { const d = closeDay(b); return d >= range[0] && d <= range[1] && !exclude.some((w) => b.text.includes(w)); });
  const out = new Map<string, DueBid>();
  for (const x of similarToWins(pool, wins)) out.set(x.bid.key, { bid: x.bid, why: `낙찰 유사 관련도 ${x.score}` });
  for (const keyword of splitKeywords(prefs.keywords).include) {
    const words = keyword.split(/\s+/).map(norm).filter(Boolean);
    if (!words.length) continue;
    for (const b of pool) if (!out.has(b.key) && words.every((w) => b.text.includes(w))) out.set(b.key, { bid: b, why: `키워드 "${keyword}"` });
  }
  return [...out.values()].sort((a, b) => byClose(a.bid, b.bid));
}

export function matchMail(fresh: MailBid[], prefs: MailPrefs, wins: MailWin[] = [], now = new Date(), open: MailBid[] = fresh): MailMatch {
  const { include, exclude } = splitKeywords(prefs.keywords);
  const limit = now.getTime() + 3600_000;
  const pool = fresh.filter((b) => new Date(b.closeAt).getTime() > limit && !exclude.some((w) => b.text.includes(w)));
  const used = new Set<string>();
  const take = <T extends { key: string }>(l: T[]) => l.filter((b) => !used.has(b.key) && (used.add(b.key), true));

  const similar = similarToWins(pool, wins).filter((x) => !used.has(x.bid.key) && (used.add(x.bid.key), true));
  const keywords = include.map((keyword) => {
    const words = keyword.split(/\s+/).map(norm).filter(Boolean);
    return { keyword, bids: words.length ? take(pool.filter((b) => words.every((w) => b.text.includes(w))).sort(byClose)) : [] };
  }).filter((k) => k.bids.length);
  const cats = new Set<string>(prefs.industries);
  const inCats = (b: MailBid) => !cats.size || cats.has(b.category);
  const rs = prefs.regions;
  const industries = cats.size ? take(pool.filter((b) => cats.has(b.category) && (!rs.length || !b.regions.length)).sort(byClose)) : [];
  const regions = rs.length ? take(pool.filter((b) => b.regions.length && b.regions.some((r) => rs.includes(r)) && inCats(b)).sort(byClose)) : [];
  const td = kstDay(now.getTime());
  const postDay = (b: MailBid) => (b.postedAt.length === 10 ? b.postedAt : Number.isFinite(Date.parse(b.postedAt)) ? kstDay(Date.parse(b.postedAt)) : "");
  const today: DueBid[] = [
    ...similar.map((x) => ({ bid: x.bid, why: `낙찰 유사 관련도 ${x.score}` })),
    ...keywords.flatMap((k) => k.bids.map((bid) => ({ bid, why: `키워드 "${k.keyword}"` }))),
    ...industries.map((bid) => ({ bid, why: `관심 업종 ${bid.category}` })),
    ...regions.map((bid) => ({ bid, why: `관심 지역 ${bid.regions.filter((r) => prefs.regions.includes(r)).join("·")}` })),
  ].filter((d) => postDay(d.bid) === td).sort((a, b) => b.bid.postedAt.localeCompare(a.bid.postedAt));
  const live = open.filter((b) => new Date(b.closeAt).getTime() > limit);
  const r = dueRanges(now);
  const due1 = dueOf(live, prefs, wins, r.d1, exclude);
  const due7 = dueOf(live, prefs, wins, r.d7, exclude);
  for (const d of [...due1, ...due7]) used.add(d.bid.key);
  return { today, similar, keywords, industries, regions, due1, due7, total: used.size };
}

/* ---------------- 메일 본문 ---------------- */

/* 비드매트릭스 사이트 색 (tailwind.config.ts, 2026-12-06 남색·노랑 팔레트): 남색 ink, 파랑 강조(이름은 mint), 노랑 gold, 연남청 paper */
const C = {
  ink: "#012060", ink900: "#001647", ink800: "#0A2B70", ink700: "#243F7C", sub: "#4B5873", muted: "#6A768F", faint: "#97A1B7",
  line: "#E2E7F1", line2: "#CAD2E1", paper: "#F0F3FA", ink50: "#F0F3FA",
  blue: "#2372D9", blue700: "#1A55A6", blue600: "#1F64C2", blue400: "#4C95EC", blue100: "#DCE9FA", blue50: "#EEF4FC",
  sky: "#59ACF8", sky100: "#E2EEFA", gold: "#FED500", gold100: "#FFF3BF", gold600: "#E5BF00",
  coral: "#EF5A43", coral100: "#FDE4DF", white: "#FFFFFF",
};
/** 출처 색 (메인 업종 섹션과 같게: 나라장터 남색, 공동주택 파랑, 누리장터 하늘색, 국방전자조달 노랑) */
const SRC_COLOR: Record<MailSource, string> = { g2b: C.ink, apt: C.blue, nuri: C.sky, d2b: C.gold };
const FONT = "Pretendard,-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic','맑은 고딕',sans-serif";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const kst = (iso: string) => {
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00+09:00` : iso);
  return Number.isFinite(t) ? new Date(t + 9 * 3600_000) : null;
};
export function closeLabel(iso: string, now = new Date()): string {
  const d = kst(iso);
  if (!d) return "";
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const days = Math.round((Date.parse(d.toISOString().slice(0, 10)) - Date.parse(today)) / 86400_000);
  const md = `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${days <= 0 ? "오늘마감" : `D-${days}`} (${md})`;
}
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const pct = (n: number) => `${+n.toFixed(3)}%`;
const nf = (n: number) => n.toLocaleString("ko-KR");

export interface MailCtx {
  site: string;
  name: string;
  company: string;
  /** 수신 거부 주소 (로그인 없이 한 번에) */
  unsub: string;
  now?: Date;
  /** 묶음 설명에 보일 관심 키워드·업종·지역 */
  prefs: MailPrefs;
  /** 낙찰 기록이 하나도 없으면 false (낙찰 유사 묶음 안내 문구) */
  hasWins?: boolean;
  /** 지난 메일 이후 출처별 새 공고 수 (전체 시장 대비 비중) */
  fresh?: Partial<Record<MailSource, number>>;
  /** 사이트 미리보기: 묶음마다 이 건수까지만 (기본 MAIL_SECTION_MAX) */
  max?: number;
  /** 사이트 미리보기: 남색 요약 카드만 (문서 틀 없이 표 하나) */
  summaryOnly?: boolean;
}

function dDays(iso: string, now = new Date()): number | null {
  const d = kst(iso);
  if (!d) return null;
  const today = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(d.toISOString().slice(0, 10)) - Date.parse(today)) / 86400_000);
}
const closeAtText = (iso: string) => {
  const d = kst(iso);
  return d ? `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` : "";
};
const day = (d: string) => (d ? `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : "");

/** 메일에 실린 서로 다른 공고 (묶음 순서대로) */
export function mailBids(m: MailMatch): MailBid[] {
  const out = new Map<string, MailBid>();
  for (const b of [...m.today.map((d) => d.bid), ...m.similar.map((x) => x.bid), ...m.keywords.flatMap((k) => k.bids), ...m.industries, ...m.regions, ...m.due1.map((d) => d.bid), ...m.due7.map((d) => d.bid)]) if (!out.has(b.key)) out.set(b.key, b);
  return [...out.values()];
}

/** 메일 본문에 실제로 보이는 공고 (묶음마다 max건까지): 메일 작업이 이 공고들만 분석 값을 채운다 */
export function shownBids(m: MailMatch, max = MAIL_SECTION_MAX): MailBid[] {
  const out = new Map<string, MailBid>();
  const add = (l: MailBid[]) => { for (const b of l.slice(0, max)) out.set(b.key, b); };
  add(m.today.map((d) => d.bid)); add(m.similar.map((x) => x.bid)); for (const k of m.keywords) add(k.bids);
  add(m.industries); add(m.regions); add(m.due1.map((d) => d.bid)); add(m.due7.map((d) => d.bid));
  return [...out.values()];
}

/* ---- 표로 그리는 작은 부품 ---- */

const T = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const sp = (h: number) => `<div style="height:${h}px;line-height:${h}px;font-size:0">&nbsp;</div>`;

/** 사이트 배지 모양 (둥근 알약) */
function badge(text: string, fg: string, bg: string, border = bg) {
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;border:1px solid ${border};background:${bg};color:${fg};font-size:11px;font-weight:700;line-height:16px;white-space:nowrap">${esc(text)}</span>`;
}
const SRC_BADGE: Record<MailSource, [string, string, string]> = {
  g2b: [C.white, C.ink, C.ink],
  apt: [C.white, C.blue, C.blue],
  nuri: [C.ink, C.sky100, C.sky],
  d2b: [C.ink, C.gold100, C.gold],
};
const srcBadge = (s: MailSource) => { const [fg, bg, bd] = SRC_BADGE[s]; return badge(SOURCE_LABEL[s], fg, bg, bd); };
function ddayBadge(iso: string, now?: Date) {
  const n = dDays(iso, now);
  if (n === null) return "";
  if (n <= 0) return badge("오늘마감", C.white, C.coral);
  return n <= 3 ? badge(`D-${n}`, C.coral, C.coral100) : badge(`D-${n}`, C.sub, C.white, C.line);
}
const LEVEL_COLOR: Record<string, [string, string]> = { 낮음: [C.blue700, C.blue50], 보통: [C.ink, C.ink50], 높음: [C.coral, C.coral100], "매우 높음": [C.white, C.coral] };
const levelBadge = (l: string) => { const [fg, bg] = LEVEL_COLOR[l] ?? [C.ink, C.ink50]; return badge(`경쟁 ${l}`, fg, bg); };

/** 가로 막대 한 줄: 이름 · 막대 · 값 (값 / 최댓값 비율) */
function hbar(label: string, v: number, max: number, color: string, value: string, opt: { dark?: boolean; href?: string; labelW?: number; h?: number } = {}) {
  const bh = opt.h ?? 10;
  const w = max > 0 ? Math.max(v > 0 ? 3 : 0, Math.round((v / max) * 100)) : 0;
  const track = opt.dark ? "#1B3672" : C.ink50;
  const fg = opt.dark ? "#CAD2E1" : C.sub;
  const val = opt.dark ? C.white : C.ink;
  const lab = opt.href ? `<a href="${opt.href}" style="color:${fg};text-decoration:none">${esc(label)}</a>` : esc(label);
  const bar = `<table ${T} width="100%" style="border-collapse:separate"><tr>${w > 0 ? `<td width="${w}%" height="${bh}" bgcolor="${color}" style="height:${bh}px;background:${color};border-radius:3px;font-size:0;line-height:0">&nbsp;</td>` : ""}${w < 100 ? `<td height="${bh}" bgcolor="${track}" style="height:${bh}px;background:${track};border-radius:3px;font-size:0;line-height:0">&nbsp;</td>` : ""}</tr></table>`;
  return `<tr><td width="${opt.labelW ?? 96}" style="padding:5px 10px 5px 0;font-size:12px;line-height:16px;color:${fg};white-space:nowrap">${lab}</td><td style="padding:5px 0">${bar}</td>${value ? `<td width="56" align="right" style="padding:5px 0 5px 8px;font-size:12px;line-height:16px;font-weight:700;color:${val};white-space:nowrap">${value}</td>` : ""}</tr>`;
}

/** 세로 막대 그래프 (마감 일정): 막대 위에 건수, 아래에 이름 */
function columns(cols: { label: string; n: number; hot?: boolean }[], height = 72) {
  const max = Math.max(1, ...cols.map((c) => c.n));
  const w = Math.floor(100 / cols.length);
  const top = cols.map((c) => {
    const h = c.n ? Math.max(4, Math.round((c.n / max) * height)) : 2;
    const color = c.n ? (c.hot ? C.coral : C.blue) : C.line;
    return `<td width="${w}%" valign="bottom" align="center" style="padding:0 3px">
<div style="font-size:11px;line-height:14px;font-weight:700;color:${c.n ? C.ink : C.faint};padding-bottom:3px">${c.n}</div>
<table ${T} width="100%"><tr><td height="${h}" bgcolor="${color}" style="height:${h}px;background:${color};border-radius:3px 3px 0 0;font-size:0;line-height:0">&nbsp;</td></tr></table></td>`;
  }).join("");
  const labels = cols.map((c) => `<td align="center" style="padding:6px 0 0;font-size:10px;line-height:13px;color:${c.hot ? C.coral : C.muted};font-weight:${c.hot ? 700 : 400};white-space:nowrap">${esc(c.label)}</td>`).join("");
  return `<table ${T} width="100%" style="height:${height + 18}px"><tr>${top}</tr><tr><td colspan="${cols.length}" height="1" bgcolor="${C.line2}" style="height:1px;background:${C.line2};font-size:0;line-height:0">&nbsp;</td></tr><tr>${labels}</tr></table>`;
}

/** 100% 누적 막대 (출처 비중) */
function stack(parts: { n: number; color: string }[]) {
  const sum = parts.reduce((a, p) => a + p.n, 0);
  if (!sum) return "";
  const cells = parts.filter((p) => p.n).map((p) => `<td width="${Math.max(2, Math.round((p.n / sum) * 100))}%" height="12" bgcolor="${p.color}" style="height:12px;background:${p.color};font-size:0;line-height:0">&nbsp;</td>`).join("");
  return `<table ${T} width="100%" style="border-radius:4px;overflow:hidden"><tr>${cells}</tr></table>`;
}

/** 흰 카드 안 소제목 */
const h3 = (t: string, note = "") => `<div style="font-size:13px;font-weight:800;color:${C.ink};letter-spacing:-0.01em">${esc(t)}${note ? ` <span style="font-weight:400;color:${C.muted};font-size:11px">${esc(note)}</span>` : ""}</div>`;

/** 로고: 남색 둥근 네모 안 3x3 격자, 가운데 칸 노랑 (SVG를 지우는 메일 프로그램이 있어 표로 그린다) */
function logo() {
  const cell = (o: number, mid = false) => `<td style="width:5px;height:5px;padding:0;background:${mid ? C.gold : `rgba(255,255,255,${o})`};border-radius:1.5px;font-size:0;line-height:0">&nbsp;</td>`;
  const gap = `<td style="width:2px;padding:0;font-size:0;line-height:0">&nbsp;</td>`;
  const r = (cells: string[]) => `<tr>${cells.join(gap)}</tr>`;
  const vgap = `<tr><td colspan="5" style="height:2px;padding:0;font-size:0;line-height:0">&nbsp;</td></tr>`;
  const grid = `<table ${T} style="border-collapse:separate">${r([cell(0.62), cell(0.38), cell(0.62)])}${vgap}${r([cell(0.38), cell(0, true), cell(0.38)])}${vgap}${r([cell(0.62), cell(0.38), cell(0.62)])}</table>`;
  return `<table ${T}><tr>
<td style="width:32px;height:32px;background:${C.ink};border-radius:8px;padding:0" align="center" valign="middle">${grid}</td>
<td style="padding-left:10px;line-height:1">
<div style="font-size:17px;font-weight:800;letter-spacing:-0.04em;color:${C.ink}">비드<span style="color:${C.blue}">매트릭스</span></div>
<div style="margin-top:4px;font-size:9px;font-weight:700;letter-spacing:0.14em;color:${C.muted}">DAILY BID BRIEF</div>
</td></tr></table>`;
}

/* ---- 공고 ---- */

/** 공고 한 건의 분석 값 한 줄 (직전 낙찰·예상 참가·경쟁 강도·낙찰하한율) */
function insightLine(b: MailBid) {
  const i = b.insight;
  const parts: string[] = [];
  if (i?.prior) parts.push(`${esc(i.prior.label)} <b style="color:${C.ink}">${esc(won(i.prior.amount))}</b>${i.prior.rate ? ` <span style="color:${C.muted}">(${pct(i.prior.rate)})</span>` : ""}`);
  if (i?.bidders) parts.push(`예상 참가 <b style="color:${C.ink}">${i.bidders[0] === i.bidders[2] ? `${i.bidders[1]}곳` : `${i.bidders[0]}~${i.bidders[2]}곳`}</b>`);
  if (b.lowerLimit && !i?.prior?.rate) parts.push(`낙찰하한율 ${pct(b.lowerLimit)}`);
  if (!parts.length && !i?.level) return "";
  return `<table ${T} width="100%" style="margin-top:8px"><tr><td style="padding:7px 10px;border-left:3px solid ${C.blue};background:${C.blue50};font-size:12px;line-height:1.7;color:${C.sub}">${i?.level ? `${levelBadge(i.level)} ` : ""}${parts.join(`<span style="color:${C.faint}"> · </span>`)}</td></tr></table>`;
}

/** 공고 한 건 (사이트 공고 카드 줄 모양: 출처·업종·D-day 배지, 공고명, 기관·지역, 마감·기초금액, 분석 값, 실린 이유) */
function row(b: MailBid, c: MailCtx, why = "", last = false) {
  const region = b.regions.length ? `${b.regions.join("·")} ${b.src === "apt" ? "소재" : "참가"}` : "지역 제한 없음";
  const meta = [b.agency, region].filter(Boolean).map(esc).join(`<span style="color:${C.faint}"> · </span>`);
  return `<tr><td style="padding:16px 0;${last ? "" : `border-bottom:1px solid ${C.line};`}">
<div style="line-height:20px">${srcBadge(b.src)} ${badge(b.category, C.sub, C.white, C.line)} ${ddayBadge(b.closeAt, c.now)}</div>
<a href="${c.site}${b.path}" style="display:block;margin-top:7px;color:${C.ink};text-decoration:none;font-weight:700;font-size:15px;line-height:1.5;letter-spacing:-0.01em">${esc(b.title)}</a>
<div style="margin-top:3px;font-size:12px;color:${C.sub};line-height:1.6">${meta}</div>
<table ${T} width="100%" style="margin-top:6px"><tr>
<td style="font-size:12px;color:${C.muted}">마감 <span style="color:${C.ink};font-weight:600">${esc(closeAtText(b.closeAt))}</span></td>
<td align="right" style="font-size:13px;font-weight:800;color:${C.ink};white-space:nowrap">${b.amount ? esc(won(b.amount)) : `<span style="font-size:12px;font-weight:400;color:${C.faint}">금액 공고문 참조</span>`}</td>
</tr></table>
${insightLine(b)}
${why ? `<div style="margin-top:6px;font-size:12px;line-height:1.6;color:${C.sub}">${why}</div>` : ""}
</td></tr>`;
}

function similarWhy(x: SimilarBid) {
  const w = x.win;
  return `<b style="color:${C.blue700}">관련도 ${x.score}</b><span style="color:${C.faint}"> · </span>귀사 낙찰 ${esc(w.title)} <span style="color:${C.muted}">(${esc([w.agency, day(w.date), w.amount ? won(w.amount) : ""].filter(Boolean).join(", "))})</span>${x.wins > 1 ? ` <span style="color:${C.muted}">외 ${x.wins - 1}건</span>` : ""}`;
}
const plainWhy = (t: string) => `<span style="color:${C.blue700};font-weight:700">${esc(t)}</span>`;

/** 사이트 카드(.card) 모양 묶음: 둥근 네모 번호, 제목, 건수, 설명, 공고 줄 */
function card(id: string, no: number, title: string, n: number, sub: string, body: string) {
  return `<tr><td style="padding:12px 0 0">
<table ${T} id="${id}" width="100%" style="background:${C.white};border:1px solid ${C.line};border-radius:18px">
<tr><td style="padding:20px 22px 4px">
<table ${T}><tr>
<td style="width:26px;height:26px;background:${n ? C.ink : C.ink50};color:${n ? C.white : C.muted};border-radius:7px;font-size:12px;font-weight:800;text-align:center;vertical-align:middle">${String(no).padStart(2, "0")}</td>
<td style="padding-left:10px;font-size:17px;font-weight:800;color:${C.ink};letter-spacing:-0.02em">${esc(title)}</td>
<td style="padding-left:8px">${badge(`${n}건`, n ? C.blue700 : C.muted, n ? C.blue50 : C.ink50, n ? C.blue100 : C.line)}</td>
</tr></table>
${sub ? `<p style="margin:8px 0 0;font-size:12px;line-height:1.6;color:${C.muted}">${esc(sub)}</p>` : ""}
</td></tr>
<tr><td style="padding:0 22px 14px">${body}</td></tr>
</table></td></tr>`;
}

const more = (n: number, max: number, href: string) => (n > max
  ? `<table ${T} width="100%" style="margin-top:4px"><tr><td align="center" style="padding:10px;border:1px solid ${C.line};border-radius:10px"><a href="${href}" style="color:${C.blue600};text-decoration:none;font-size:13px;font-weight:700">나머지 ${n - max}건 사이트에서 보기</a></td></tr></table>`
  : "");
const none = (t: string) => `<p style="margin:8px 0 6px;padding:14px;border-radius:10px;background:${C.paper};font-size:13px;line-height:1.6;color:${C.sub}">${esc(t)}</p>`;
/** 목록 max건까지 (마지막 줄은 밑줄 없이) */
function list<T>(items: T[], max: number, draw: (x: T, last: boolean) => string) {
  const shown = items.slice(0, max);
  return `<table ${T} width="100%">${shown.map((x, i) => draw(x, i === shown.length - 1)).join("")}</table>`;
}

export function mailSubject(m: MailMatch, now = new Date()): string {
  const d = new Date(now.getTime() + 9 * 3600_000);
  const soon = mailBids(m).filter((b) => { const n = dDays(b.closeAt, now); return n !== null && n <= 3; }).length;
  return `[비드매트릭스] ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 맞춤 공고 ${m.total}건${soon ? ` · 3일 내 마감 ${soon}건` : ""}`;
}

/** 묶음 설명 (메일 HTML·텍스트 공통) */
function subs(c: MailCtx) {
  const p = c.prefs;
  return {
    similar: "귀사가 최근 5년 나라장터에서 낙찰받은 공고와 비슷한 새 공고를 관련도 높은 순으로 골랐습니다.",
    keywords: p.keywords.filter((k) => !k.startsWith("-")).length ? `등록한 키워드 ${p.keywords.join(", ")}` : "",
    industries: p.industries.length ? `${p.industries.join(", ")}${p.regions.length ? " · 지역 제한 없는 공고" : " · 전국"}` : "",
    regions: p.regions.length ? `${p.regions.join(", ")} 업체만 참가할 수 있는 지역 제한 공고(공동주택은 단지 소재지)${p.industries.length ? ` · ${p.industries.join(", ")}` : ""}` : "",
  };
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];

/** 금액 구간 */
const BANDS: [string, number, number][] = [
  ["5천만원 미만", 0, 5e7], ["5천만~1억원", 5e7, 1e8], ["1억~5억원", 1e8, 5e8], ["5억~10억원", 5e8, 1e9], ["10억원 이상", 1e9, Infinity],
];

/** 주목할 공고: 낙찰 유사 관련도·분석 값·마감 임박으로 고른 3건 */
function spotlight(m: MailMatch, now: Date): { bid: MailBid; why: string }[] {
  const sim = new Map(m.similar.map((x) => [x.bid.key, x]));
  const kw = new Map(m.keywords.flatMap((k) => k.bids.map((b) => [b.key, k.keyword] as const)));
  const pool = shownBids(m);
  const score = (b: MailBid) => {
    const s = sim.get(b.key);
    const n = dDays(b.closeAt, now) ?? 99;
    return (s ? 50 + s.score / 2 : 0) + (kw.has(b.key) ? 30 : 0) + (b.insight?.prior ? 20 : 0) + (b.insight?.bidders ? 10 : 0) + (n >= 2 && n <= 7 ? 8 : 0) + (b.amount ? 4 : 0);
  };
  return pool.filter((b) => (dDays(b.closeAt, now) ?? 0) >= 1).sort((a, b) => score(b) - score(a) || byClose(a, b)).slice(0, 3).map((b) => {
    const s = sim.get(b.key);
    return { bid: b, why: s ? `귀사 낙찰 공고와 관련도 ${s.score}` : kw.has(b.key) ? `관심 키워드 "${kw.get(b.key)}"` : `관심 업종 ${b.category}` };
  });
}

/** 주목할 공고 카드: 기초금액·직전 낙찰·예상 참가·마감 네 칸 + 기초금액 대비 직전 낙찰 막대 */
function spotCard(x: { bid: MailBid; why: string }, i: number, c: MailCtx) {
  const b = x.bid, ins = b.insight;
  const cell = (k: string, v: string, s = "") => `<td width="50%" valign="top" style="padding:10px 12px;border:1px solid ${C.line};background:${C.white}">
<div style="font-size:11px;color:${C.muted}">${esc(k)}</div><div style="margin-top:3px;font-size:14px;font-weight:800;color:${C.ink};line-height:1.35;word-break:break-all">${v}</div>${s ? `<div style="margin-top:2px;font-size:11px;color:${C.muted}">${s}</div>` : ""}</td>`;
  const n = dDays(b.closeAt, c.now);
  const bid = ins?.bidders;
  const grid = `<table ${T} width="100%" style="margin-top:12px;border-collapse:collapse"><tr>
${cell("기초금액", b.amount ? esc(won(b.amount)) : `<span style="font-weight:600;color:${C.faint}">공고문 참조</span>`, b.lowerLimit ? `낙찰하한율 ${pct(b.lowerLimit)}` : "")}
${cell(ins?.prior?.label ?? "직전 낙찰", ins?.prior ? esc(won(ins.prior.amount)) : `<span style="font-weight:600;color:${C.faint}">기록 없음</span>`, ins?.prior ? esc([ins.prior.rate ? pct(ins.prior.rate) : "", ins.prior.winner ?? "", ins.prior.date ? day(ins.prior.date) : ""].filter(Boolean).join(" · ")) : "")}
</tr><tr>
${cell("예상 참가 업체", bid ? `보통 ${bid[1]}곳` : `<span style="font-weight:600;color:${C.faint}">자료 부족</span>`, bid && bid[0] !== bid[2] ? `${bid[0]}~${bid[2]}곳 범위${ins?.level ? ` · 경쟁 ${esc(ins.level)}` : ""}` : ins?.level ? `경쟁 ${esc(ins.level)}` : "")}
${cell("입찰 마감", `<span style="color:${n !== null && n <= 3 ? C.coral : C.ink}">${n === null ? "" : n <= 0 ? "오늘마감" : `D-${n}`}</span>`, esc(closeAtText(b.closeAt)))}
</tr></table>`;
  // 기초금액 대비 직전 낙찰금액 막대 (두 값이 다 있을 때)
  const cmp = b.amount && ins?.prior?.amount ? (() => {
    const max = Math.max(b.amount, ins.prior!.amount);
    const ratio = Math.round((ins.prior!.amount / b.amount) * 1000) / 10;
    return `<table ${T} width="100%" style="margin-top:10px">${hbar("이번 기초금액", b.amount, max, C.ink, "", { labelW: 92, h: 8 })}${hbar(ins.prior!.label.replace(/^같은 단지 /, ""), ins.prior!.amount, max, C.blue400, "", { labelW: 92, h: 8 })}</table>
<div style="margin-top:4px;font-size:11px;color:${C.muted}">직전 낙찰금액은 이번 기초금액의 <b style="color:${C.ink}">${ratio.toLocaleString("ko-KR")}%</b> 수준입니다.</div>`;
  })() : "";
  return `<tr><td style="padding:${i ? 12 : 4}px 0 0">
<table ${T} width="100%" style="background:${C.paper};border-radius:14px"><tr><td style="padding:16px 16px 16px">
<table ${T} width="100%"><tr><td style="font-size:22px;font-weight:800;color:${C.blue};line-height:1;width:34px" valign="top">${String(i + 1).padStart(2, "0")}</td>
<td valign="top"><div style="line-height:20px">${srcBadge(b.src)} ${badge(b.category, C.sub, C.white, C.line)} ${badge(x.why, C.blue700, C.blue50, C.blue100)}</div>
<a href="${c.site}${b.path}" style="display:block;margin-top:6px;color:${C.ink};text-decoration:none;font-weight:800;font-size:16px;line-height:1.45;letter-spacing:-0.01em">${esc(b.title)}</a>
<div style="margin-top:3px;font-size:12px;color:${C.sub}">${esc(b.agency)}</div></td></tr></table>
${grid}${cmp}
<table ${T} width="100%" style="margin-top:12px"><tr><td align="right"><a href="${c.site}${b.path}" style="font-size:12px;font-weight:700;color:${C.blue600};text-decoration:none">공고 상세와 입찰점수 예측 보기 &rsaquo;</a></td></tr></table>
</td></tr></table></td></tr>`;
}

export function mailHtml(m: MailMatch, c: MailCtx): string {
  const now = c.now ?? new Date();
  const max = c.max ?? MAIL_SECTION_MAX;
  const k = new Date(now.getTime() + 9 * 3600_000);
  const dateText = `${k.getUTCFullYear()}.${String(k.getUTCMonth() + 1).padStart(2, "0")}.${String(k.getUTCDate()).padStart(2, "0")} (${WEEK[k.getUTCDay()]})`;
  const who = [c.company, c.name ? `${c.name}님` : ""].filter(Boolean).join(" ") || "회원님";
  const t = subs(c);
  const all = mailBids(m);
  const kwN = m.keywords.reduce((a, x) => a + x.bids.length, 0);
  const dd = (b: MailBid) => dDays(b.closeAt, now) ?? 99;
  const soon = all.filter((b) => dd(b) <= 3).length;
  const withAmt = all.filter((b) => b.amount > 0);
  const amtSum = withAmt.reduce((a, b) => a + b.amount, 0);
  const withPrior = all.filter((b) => b.insight?.prior).length;

  // 1) 남색 요약: 핵심 숫자 네 칸 + 묶음별 건수 막대
  // 이름 줄과 숫자 줄을 따로 두어, 좁은 화면에서 이름이 두 줄이 되어도 숫자는 한 줄에 맞춘다
  const KPI: [string, number, boolean][] = [["맞춤 공고", m.total, true], ["3일 내 마감", soon, false], ["낙찰 유사", m.similar.length, false], ["직전 낙찰 있음", withPrior, false]];
  const kcell = (i: number, body: string, pad: string, valign: string) => `<td width="25%" valign="${valign}" style="padding:${pad};${i ? "border-left:1px solid #1B3672;" : ""}">${body}</td>`;
  const kpis = `<table ${T} width="100%" style="margin-top:18px;border-top:1px solid #1B3672;border-bottom:1px solid #1B3672"><tr>
${KPI.map(([l], i) => kcell(i, `<div style="font-size:11px;line-height:15px;color:#97A1B7">${esc(l)}</div>`, i ? "12px 8px 0" : "12px 8px 0 0", "top")).join("")}
</tr><tr>
${KPI.map(([, v, hot], i) => kcell(i, `<div style="font-size:22px;line-height:28px;font-weight:800;color:${hot ? C.gold : C.white};letter-spacing:-0.02em;white-space:nowrap">${nf(v)}<span style="font-size:12px;font-weight:600;color:#97A1B7"> 건</span></div>`, i ? "4px 8px 12px" : "4px 8px 12px 0", "bottom")).join("")}
</tr></table>`;
  const S = [
    { id: "s1", title: "오늘 게시", n: m.today.length },
    { id: "s2", title: "낙찰 유사", n: m.similar.length },
    { id: "s3", title: "관심 키워드", n: kwN },
    { id: "s4", title: "관심 업종", n: m.industries.length },
    { id: "s5", title: "관심 지역", n: m.regions.length },
    { id: "s6", title: "D-1 마감", n: m.due1.length },
    { id: "s7", title: "D-7 마감", n: m.due7.length },
  ];
  const smax = Math.max(1, ...S.map((x) => x.n));
  const secBars = `<table ${T} width="100%" style="margin-top:14px">${S.map((x, i) => hbar(`${String(i + 1).padStart(2, "0")} ${x.title}`, x.n, smax, i >= 5 ? C.gold : C.sky, `${x.n}건`, { dark: true, href: c.summaryOnly ? undefined : `#${x.id}`, labelW: 92 })).join("")}</table>`;
  const summary = `<td style="background:${C.ink};border-radius:20px;padding:26px 22px 20px">
<div style="font-size:13px;font-weight:600;color:#97A1B7">${esc(who)}께 드리는 영업일 입찰 브리핑</div>
<div style="margin-top:6px;font-size:24px;font-weight:800;letter-spacing:-0.03em;color:${C.white};line-height:1.35">오늘의 맞춤 공고 <span style="color:${C.gold}">${nf(m.total)}건</span></div>
<div style="margin-top:8px;font-size:13px;line-height:1.7;color:#CAD2E1">나라장터·공동주택·누리장터·국방전자조달 공고를 귀사의 낙찰 기록과 관심 조건으로 골라, 공고마다 직전 낙찰과 예상 경쟁을 함께 정리했습니다.</div>
${kpis}
${secBars}
</td>`;
  if (c.summaryOnly) return `<table ${T} width="100%" style="font-family:${FONT};color:${C.ink};word-break:keep-all;border-collapse:separate"><tr>${summary}</tr></table>`;

  // 2) 오늘의 공고 분석: 시장 대비 비중, 출처 비중, 마감 일정, 업종·금액 구간
  const freshAll = c.fresh ? MAIL_SOURCES.reduce((a, s) => a + (c.fresh![s] ?? 0), 0) : 0;
  const newMine = new Set([...m.similar.map((x) => x.bid.key), ...m.keywords.flatMap((x) => x.bids.map((b) => b.key)), ...m.industries.map((b) => b.key), ...m.regions.map((b) => b.key)]).size;
  const bySrc = MAIL_SOURCES.map((s) => ({ s, n: all.filter((b) => b.src === s).length }));
  const legend = bySrc.map((x) => `<span style="display:inline-block;padding:8px 12px 0 0;font-size:11px;color:${C.sub};white-space:nowrap"><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${SRC_COLOR[x.s]};vertical-align:middle"></span> ${SOURCE_LABEL[x.s]} <b style="color:${C.ink}">${x.n}</b></span>`).join("");
  const dueCols = [
    ...[1, 2, 3, 4, 5, 6, 7].map((d) => ({ label: `D-${d}`, n: all.filter((b) => dd(b) === d).length, hot: d <= 3 })),
    { label: "8~14일", n: all.filter((b) => dd(b) >= 8 && dd(b) <= 14).length },
    { label: "15일+", n: all.filter((b) => dd(b) >= 15 && dd(b) < 99).length },
  ];
  const cats = [...all.reduce((mp, b) => mp.set(b.category, (mp.get(b.category) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const catTop = cats.slice(0, 5);
  const catRest = cats.slice(5).reduce((a, x) => a + x[1], 0);
  const cmax = Math.max(1, ...catTop.map((x) => x[1]), catRest);
  const bands = BANDS.map(([l, lo, hi]) => [l, withAmt.filter((b) => b.amount >= lo && b.amount < hi).length] as const);
  const bmax = Math.max(1, ...bands.map((x) => x[1]));
  const analysis = `<tr><td style="padding:12px 0 0">
<table ${T} width="100%" style="background:${C.white};border:1px solid ${C.line};border-radius:18px"><tr><td style="padding:20px 22px">
<div style="font-size:17px;font-weight:800;color:${C.ink};letter-spacing:-0.02em">오늘의 공고 분석</div>
<p style="margin:6px 0 0;font-size:12px;line-height:1.6;color:${C.muted}">이 메일에 실린 공고 ${nf(m.total)}건의 출처·마감 일정·업종·규모입니다.</p>
${freshAll ? `<table ${T} width="100%" style="margin-top:14px"><tr><td style="padding:12px 14px;background:${C.paper};border-radius:10px;font-size:13px;line-height:1.6;color:${C.sub}">지난 메일 이후 네 곳에 새로 올라온 공고 <b style="color:${C.ink}">${nf(freshAll)}건</b> 중 귀사 조건에 맞는 공고는 <b style="color:${C.blue700}">${nf(newMine)}건</b>${freshAll ? ` <span style="color:${C.muted}">(${(Math.round((newMine / freshAll) * 1000) / 10).toLocaleString("ko-KR")}%)</span>` : ""}입니다.</td></tr></table>` : ""}
${sp(18)}${h3("출처별 공고")}${sp(8)}${stack(bySrc.map((x) => ({ n: x.n, color: SRC_COLOR[x.s] })))}
<div>${legend}</div>
${sp(22)}${h3("마감 일정", "남은 날 기준 건수")}${sp(10)}${columns(dueCols)}
${sp(22)}${h3("업종")}${sp(4)}<table ${T} width="100%">${catTop.map(([l, n]) => hbar(l, n, cmax, C.ink, `${n}건`)).join("")}${catRest ? hbar("그 밖의 업종", catRest, cmax, C.line2, `${catRest}건`) : ""}</table>
${withAmt.length ? `${sp(18)}${h3("기초금액 구간", `금액이 공개된 ${nf(withAmt.length)}건`)}${sp(4)}<table ${T} width="100%">${bands.map(([l, n]) => hbar(l, n, bmax, C.blue, `${n}건`)).join("")}</table>
<table ${T} width="100%" style="margin-top:10px"><tr><td style="font-size:12px;color:${C.muted}">기초금액 합계</td><td align="right" style="font-size:14px;font-weight:800;color:${C.ink}">${esc(won(amtSum))}</td></tr></table>` : ""}
</td></tr></table></td></tr>`;

  // 3) 주목할 공고 3건
  const spots = spotlight(m, now);
  const spotSec = spots.length ? `<tr><td style="padding:12px 0 0">
<table ${T} width="100%" style="background:${C.white};border:1px solid ${C.line};border-radius:18px"><tr><td style="padding:20px 22px 20px">
<div style="font-size:17px;font-weight:800;color:${C.ink};letter-spacing:-0.02em">먼저 볼 공고 ${spots.length}건</div>
<p style="margin:6px 0 4px;font-size:12px;line-height:1.6;color:${C.muted}">귀사 낙찰 기록·관심 조건과 가깝고 준비할 시간이 남은 공고를 직전 낙찰금액과 예상 경쟁으로 정리했습니다.</p>
<table ${T} width="100%">${spots.map((x, i) => spotCard(x, i, c)).join("")}</table>
</td></tr></table></td></tr>` : "";

  // 4) 일곱 묶음
  const sections: string[] = [];
  sections.push(card("s1", 1, "오늘 올라온 공고", m.today.length, "낙찰 유사·관심 키워드·관심 업종·관심 지역 공고 중 오늘 게시된 공고입니다. 아래 묶음에도 함께 실립니다.",
    m.today.length ? list(m.today, max, (d, l) => row(d.bid, c, plainWhy(d.why), l)) + more(m.today.length, max, `${c.site}/bids`) : none("오늘 게시된 공고는 아직 없습니다. 어제 오후 이후 게시된 공고는 아래 묶음에 있습니다.")));
  sections.push(card("s2", 2, "낙찰받은 공고와 비슷한 공고", m.similar.length, t.similar,
    m.similar.length ? list(m.similar, max, (x, l) => row(x.bid, c, similarWhy(x), l)) + more(m.similar.length, max, `${c.site}/analysis/mine`)
      : none(c.hasWins === false ? "나라장터 낙찰 기록이 없어 비교할 공고가 없습니다." : "오늘은 비슷한 새 공고가 없습니다.")));
  sections.push(card("s3", 3, "관심 키워드 공고", kwN, t.keywords || "등록한 관심 키워드가 없습니다.",
    kwN ? m.keywords.map((x) => `<p style="margin:14px 0 0;font-size:13px;font-weight:800;color:${C.ink}">${badge(x.keyword, C.blue700, C.blue50, C.blue100)} <span style="color:${C.muted};font-weight:600">${x.bids.length}건</span></p>`
      + list(x.bids, max, (b, l) => row(b, c, "", l)) + more(x.bids.length, max, `${c.site}/bids?q=${encodeURIComponent(x.keyword)}`)).join("")
      : none(t.keywords ? "오늘은 키워드에 맞는 새 공고가 없습니다." : "마이페이지 맞춤 공고 메일에서 키워드를 등록할 수 있습니다.")));
  sections.push(card("s4", 4, "관심 업종 공고", m.industries.length, t.industries || "선택한 관심 업종이 없습니다.",
    m.industries.length ? list(m.industries, max, (b, l) => row(b, c, "", l)) + more(m.industries.length, max, `${c.site}/bids`)
      : none(t.industries ? "오늘은 관심 업종의 새 공고가 없습니다." : "마이페이지 맞춤 공고 메일에서 업종을 고를 수 있습니다.")));
  sections.push(card("s5", 5, "관심 지역 공고", m.regions.length, t.regions || "선택한 관심 지역이 없습니다 (전국).",
    m.regions.length ? list(m.regions, max, (b, l) => row(b, c, "", l)) + more(m.regions.length, max, `${c.site}/bids`)
      : none(t.regions ? "오늘은 관심 지역의 새 지역 제한 공고가 없습니다." : "마이페이지 맞춤 공고 메일에서 지역을 고르면 그 지역 업체만 참가할 수 있는 공고를 따로 모아 드립니다.")));
  const dueSub = "낙찰 유사·관심 키워드 공고 중 마감이 다가온 공고입니다. 지난 메일에서 본 공고도 다시 알려 드립니다.";
  sections.push(card("s6", 6, "D-1 마감 공고", m.due1.length, dueSub, m.due1.length ? list(m.due1, max, (d, l) => row(d.bid, c, plainWhy(d.why), l)) + more(m.due1.length, max, `${c.site}/bids`) : none("내일 마감하는 공고가 없습니다.")));
  sections.push(card("s7", 7, "D-7 마감 공고", m.due7.length, dueSub, m.due7.length ? list(m.due7, max, (d, l) => row(d.bid, c, plainWhy(d.why), l)) + more(m.due7.length, max, `${c.site}/bids`) : none("7일 뒤 마감하는 공고가 없습니다.")));

  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>비드매트릭스 맞춤 공고</title></head>
<body style="margin:0;padding:0;background:${C.paper};font-family:${FONT};color:${C.ink};-webkit-text-size-adjust:100%;word-break:keep-all">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(`맞춤 공고 ${m.total}건 · 3일 내 마감 ${soon}건 · 낙찰 유사 ${m.similar.length}건${spots[0] ? ` · 먼저 볼 공고: ${spots[0].bid.title}` : ""}`)}</div>
<table ${T} width="100%" style="background:${C.paper}"><tr><td align="center" style="padding:24px 10px 32px">
<table ${T} width="100%" style="max-width:640px">
<tr><td style="padding:0 4px 14px"><table ${T} width="100%"><tr>
<td><a href="${c.site}/" style="text-decoration:none">${logo()}</a></td>
<td align="right" style="font-size:12px;color:${C.muted};white-space:nowrap">${esc(dateText)}</td>
</tr></table></td></tr>
<tr>${summary}</tr>
${spotSec}
${analysis}
${sections.join("\n")}
<tr><td style="padding:20px 0 0" align="center">
<a href="${c.site}/account/mail" style="display:inline-block;background:${C.ink};color:${C.white};text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:999px">관심 조건 바꾸기</a>
<a href="${c.site}/bids" style="display:inline-block;margin-left:6px;background:${C.white};color:${C.ink};text-decoration:none;font-weight:700;font-size:14px;padding:11px 21px;border-radius:999px;border:1px solid ${C.line2}">공고 검색</a>
</td></tr>
<tr><td style="padding:22px 6px 0;font-size:11px;line-height:1.8;color:${C.muted}" align="center">
직전 낙찰·예상 참가 업체 수는 과거 낙찰 결과로 본 참고 값입니다. 참가 자격과 제출 서류는 공고문 원문으로 확인해 주세요.<br>
이 메일은 맞춤 공고 메일 수신에 동의하신 회원께 보냅니다. 더 받지 않으려면 <a href="${c.unsub}" style="color:${C.sub}">수신 거부</a>를 눌러 주세요.<br>
<span style="color:${C.faint}">비드매트릭스 · 입찰공고 낙찰정보 빅데이터 분석 정보</span>
</td></tr>
</table></td></tr></table></body></html>`;
}

export function mailText(m: MailMatch, c: MailCtx): string {
  const now = c.now ?? new Date();
  const all = mailBids(m);
  const soon = all.filter((b) => (dDays(b.closeAt, now) ?? 99) <= 3).length;
  const lines: string[] = [`오늘의 맞춤 공고 ${m.total}건 · 3일 내 마감 ${soon}건 · 낙찰 유사 ${m.similar.length}건`, ""];
  const ins = (b: MailBid) => {
    const i = b.insight;
    const p = [i?.prior ? `${i.prior.label} ${won(i.prior.amount)}${i.prior.rate ? ` (${pct(i.prior.rate)})` : ""}` : "", i?.bidders ? `예상 참가 ${i.bidders[0]}~${i.bidders[2]}곳` : "", i?.level ? `경쟁 ${i.level}` : ""].filter(Boolean);
    return p.length ? `  ${p.join(" · ")}` : "";
  };
  const line = (b: MailBid) => {
    lines.push(`- [${SOURCE_LABEL[b.src]}] ${b.title} / ${b.agency}${b.amount ? ` / ${won(b.amount)}` : ""} / 마감 ${closeLabel(b.closeAt, c.now)}`);
    const x = ins(b);
    if (x) lines.push(x);
    lines.push(`  ${c.site}${b.path}`);
  };
  const rest = (n: number) => { if (n > MAIL_SECTION_MAX) lines.push(`  외 ${n - MAIL_SECTION_MAX}건은 사이트에서 확인해 주세요.`); lines.push(""); };
  const spots = spotlight(m, now);
  if (spots.length) {
    lines.push(`먼저 볼 공고 ${spots.length}건`);
    for (const s of spots) { line(s.bid); lines.push(`  ${s.why}`); }
    lines.push("");
  }
  lines.push(`1. 오늘 올라온 공고 ${m.today.length}건`);
  for (const d of m.today.slice(0, MAIL_SECTION_MAX)) { line(d.bid); lines.push(`  ${d.why}`); }
  rest(m.today.length);
  lines.push(`2. 낙찰받은 공고와 비슷한 공고 ${m.similar.length}건 (관련도 높은 순)`);
  for (const x of m.similar.slice(0, MAIL_SECTION_MAX)) { line(x.bid); lines.push(`  관련도 ${x.score} · 귀사 낙찰: ${x.win.title} (${x.win.agency}, ${day(x.win.date)})`); }
  rest(m.similar.length);
  lines.push(`3. 관심 키워드 공고 ${m.keywords.reduce((a, k) => a + k.bids.length, 0)}건`);
  for (const k of m.keywords) { lines.push(`"${k.keyword}" ${k.bids.length}건`); k.bids.slice(0, MAIL_SECTION_MAX).forEach(line); rest(k.bids.length); }
  if (!m.keywords.length) lines.push("");
  lines.push(`4. 관심 업종 공고 ${m.industries.length}건`);
  m.industries.slice(0, MAIL_SECTION_MAX).forEach(line);
  rest(m.industries.length);
  lines.push(`5. 관심 지역 공고 ${m.regions.length}건`);
  m.regions.slice(0, MAIL_SECTION_MAX).forEach(line);
  rest(m.regions.length);
  for (const [no, t, l] of [[6, "D-1 마감 공고", m.due1], [7, "D-7 마감 공고", m.due7]] as [number, string, DueBid[]][]) {
    lines.push(`${no}. ${t} ${l.length}건`);
    for (const d of l.slice(0, MAIL_SECTION_MAX)) { line(d.bid); lines.push(`  ${d.why}`); }
    rest(l.length);
  }
  lines.push(`관심 조건 바꾸기: ${c.site}/account/mail`, `수신 거부: ${c.unsub}`);
  return lines.join("\n");
}
