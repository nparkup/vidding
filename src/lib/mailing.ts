/**
 * 회원 맞춤 공고 메일 (영업일 아침, .github/workflows/mail.yml → scripts/mail/daily.ts).
 *
 * 회원이 마이페이지 '맞춤 공고 메일'에 등록한 관심 키워드·관심 업종(·관심 지역)에 맞는 새 공고만 보낸다.
 * 첨부파일을 읽지 않고, 공고 API 값(공고명·업종 분류·세부품명·투찰가능업종·참가가능지역)만으로 규칙 판정한다.
 * 나라장터·공동주택(K-apt)·누리장터 세 곳 공고를 같은 모양(MailBid)으로 바꿔 한 번에 맞춘다.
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

export type MailSource = "g2b" | "apt" | "nuri";
export const SOURCE_LABEL: Record<MailSource, string> = { g2b: "나라장터", apt: "공동주택", nuri: "누리장터" };

/** 메일 한 통에 싣는 공고 상한 (키워드·업종 묶음마다) */
export const MAIL_SECTION_MAX = 30;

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
  };
}

export interface MailMatch {
  /** 키워드마다 맞는 새 공고 */
  keywords: { keyword: string; bids: MailBid[] }[];
  /** 관심 업종(·지역)에 맞는 새 공고 (키워드로 이미 실은 공고는 뺀다) */
  industries: MailBid[];
  /** 메일에 실린 서로 다른 공고 수 */
  total: number;
}

const inRegions = (b: MailBid, regions: Region[]) => !regions.length || !b.regions.length || b.regions.some((r) => regions.includes(r));
const byClose = (a: MailBid, b: MailBid) => +new Date(a.closeAt) - +new Date(b.closeAt);

/**
 * 새 공고 중 회원 설정에 맞는 것.
 * - 키워드: 공고명·세부품명·투찰가능업종에 키워드의 낱말이 모두 들어 있으면 (keywords.ts 와 같은 규칙, "-단어"는 제외어). 지역은 보지 않는다
 * - 업종: 공고의 업종 분류가 관심 업종 중 하나. 관심 지역을 골랐으면 지역 제한 없는 공고와 그 지역 참가 공고만
 * 마감이 지났거나 오늘 안에 마감하는 공고는 뺀다.
 */
export function matchMail(fresh: MailBid[], prefs: MailPrefs, now = new Date()): MailMatch {
  const { include, exclude } = splitKeywords(prefs.keywords);
  const limit = now.getTime() + 3600_000;
  const pool = fresh.filter((b) => new Date(b.closeAt).getTime() > limit && !exclude.some((w) => b.text.includes(w)));
  const used = new Set<string>();
  const keywords = include.map((keyword) => {
    const words = keyword.split(/\s+/).map(norm).filter(Boolean);
    const bids = words.length ? pool.filter((b) => words.every((w) => b.text.includes(w))).sort(byClose) : [];
    bids.forEach((b) => used.add(b.key));
    return { keyword, bids };
  }).filter((k) => k.bids.length);
  const cats = new Set<string>(prefs.industries);
  const industries = cats.size ? pool.filter((b) => cats.has(b.category) && inRegions(b, prefs.regions) && !used.has(b.key)).sort(byClose) : [];
  industries.forEach((b) => used.add(b.key));
  return { keywords, industries, total: used.size };
}

/* ---------------- 메일 본문 ---------------- */

const C = { ink: "#0E1B2C", sub: "#4A5B73", line: "#E3E8EF", mint: "#0FA37F", coral: "#E0614A", paper: "#F6F5F1" };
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

export interface MailCtx {
  site: string;
  name: string;
  company: string;
  /** 수신 거부 주소 (로그인 없이 한 번에) */
  unsub: string;
  now?: Date;
  /** 업종 묶음 머리말에 보일 관심 업종·지역 */
  prefs: MailPrefs;
}

function row(b: MailBid, c: MailCtx) {
  const close = closeLabel(b.closeAt, c.now);
  const soon = /오늘마감|D-[1-3] /.test(close);
  const meta = [SOURCE_LABEL[b.src], b.agency, b.category, b.amount ? won(b.amount) : "", b.regions.length ? `${b.regions.join("·")} 참가` : "지역 제한 없음"].filter(Boolean).map(esc).join(" · ");
  return `<tr><td style="padding:10px 0;border-bottom:1px solid ${C.line}">
<a href="${c.site}${b.path}" style="color:${C.ink};text-decoration:none;font-weight:700;font-size:14px;line-height:1.5">${esc(b.title)}</a>
<div style="font-size:12px;color:${C.sub};margin-top:3px;line-height:1.5">${meta}</div>
<div style="font-size:12px;margin-top:2px;color:${soon ? C.coral : C.sub};font-weight:${soon ? 700 : 400}">마감 ${esc(close)}</div></td></tr>`;
}

function section(title: string, sub: string, bids: MailBid[], c: MailCtx, more: string) {
  const shown = bids.slice(0, MAIL_SECTION_MAX);
  return `<h2 style="font-size:15px;margin:22px 0 2px">${esc(title)} <span style="color:${C.mint}">${bids.length}건</span></h2>
${sub ? `<p style="margin:0;font-size:12px;color:${C.sub}">${esc(sub)}</p>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${shown.map((b) => row(b, c)).join("")}</table>
${bids.length > shown.length ? `<p style="margin:8px 0 0;font-size:13px"><a href="${more}" style="color:${C.mint}">외 ${bids.length - shown.length}건 사이트에서 보기</a></p>` : ""}`;
}

export function mailSubject(m: MailMatch, now = new Date()): string {
  const d = new Date(now.getTime() + 9 * 3600_000);
  return `[비드매트릭스] ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 맞춤 공고 ${m.total}건`;
}

export function mailHtml(m: MailMatch, c: MailCtx): string {
  const who = [c.company, c.name ? `${c.name}님` : ""].filter(Boolean).join(" ");
  const parts: string[] = [];
  for (const k of m.keywords) parts.push(section(`관심 키워드 "${k.keyword}"`, "", k.bids, c, `${c.site}/bids?q=${encodeURIComponent(k.keyword)}`));
  if (m.industries.length) {
    const sub = `${c.prefs.industries.join(", ")}${c.prefs.regions.length ? ` · ${c.prefs.regions.join(", ")}` : " · 전국"}`;
    parts.push(section("관심 업종 새 공고", sub, m.industries, c, `${c.site}/bids`));
  }
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>맞춤 공고</title></head>
<body style="margin:0;background:${C.paper};font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:${C.ink}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.paper};padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#fff;border:1px solid ${C.line};border-radius:16px;overflow:hidden">
<tr><td style="background:${C.ink};padding:18px 24px;color:#fff;font-size:18px;font-weight:800">비드<span style="color:#5EE0B8">매트릭스</span></td></tr>
<tr><td style="padding:22px 24px">
<p style="margin:0;font-size:15px;font-weight:700">${esc(who || "회원님")}, 관심 조건에 맞는 새 공고 ${m.total}건입니다.</p>
<p style="margin:6px 0 0;font-size:13px;color:${C.sub};line-height:1.6">지난 메일 이후 새로 올라온 나라장터·공동주택·누리장터 공고 중 등록하신 관심 키워드·관심 업종에 맞는 공고만 모았습니다.</p>
${parts.join("")}
<p style="margin:22px 0 0"><a href="${c.site}/account/mail" style="display:inline-block;background:${C.mint};color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:10px 18px;border-radius:10px">관심 조건 바꾸기</a></p>
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid ${C.line};font-size:12px;color:${C.sub};line-height:1.7">
공고 정보는 공공데이터 API 값으로 고른 것으로, 참가 자격과 제출 서류는 공고문 원문으로 확인해 주세요.<br>
이 메일은 맞춤 공고 메일 수신에 동의하신 회원께 보냅니다. 더 받지 않으려면 <a href="${c.unsub}" style="color:${C.sub}">수신 거부</a>를 눌러 주세요.</td></tr>
</table></td></tr></table></body></html>`;
}

export function mailText(m: MailMatch, c: MailCtx): string {
  const lines: string[] = [`관심 조건에 맞는 새 공고 ${m.total}건입니다.`, ""];
  const put = (t: string, bids: MailBid[]) => {
    lines.push(`■ ${t} ${bids.length}건`);
    for (const b of bids.slice(0, MAIL_SECTION_MAX)) lines.push(`- [${SOURCE_LABEL[b.src]}] ${b.title} / ${b.agency} / 마감 ${closeLabel(b.closeAt, c.now)}`, `  ${c.site}${b.path}`);
    if (bids.length > MAIL_SECTION_MAX) lines.push(`  외 ${bids.length - MAIL_SECTION_MAX}건은 사이트에서 확인해 주세요.`);
    lines.push("");
  };
  for (const k of m.keywords) put(`관심 키워드 "${k.keyword}"`, k.bids);
  if (m.industries.length) put("관심 업종 새 공고", m.industries);
  lines.push(`관심 조건 바꾸기: ${c.site}/account/mail`, `수신 거부: ${c.unsub}`);
  return lines.join("\n");
}
