/**
 * K-apt 공개 화면 '사업자 선정(경쟁입찰) 결과 공개' 목록·상세 HTML 읽기 (scripts/awards/aptBidders.ts 가 쓴다).
 * 공식 API(getBidEntrpsInfoSearchV3)에는 응찰 금액·계약기간이 없어 공개 화면에서 읽는다.
 * 대표자·전화·회사주소·담당자는 읽지 않는다 (공동주택 응찰 업체 담당자 이름·전화 저장 금지 규칙).
 */

/** 목록 한 줄 */
export interface AptResultRow {
  /** K-apt 입찰번호 */
  no: string;
  /** 입찰 시스템 (K-APT, KG2B전자입찰 …) */
  sys: string;
  /** 낙찰방법 (적격심사, 최저 낙찰 …) */
  how: string;
  title: string;
  /** 입찰 마감 (YYYY-MM-DD HH:mm:ss) */
  close: string;
  /** 상태 (낙찰, 유찰, 취소 …) */
  state: string;
  /** 목록의 낙찰 금액 (없으면 null) */
  amount: number | null;
  apt: string;
  /** 공고일 */
  posted: string;
}

/** 응찰 업체 한 곳: [업체명, 사업자번호, 응찰금액(가려졌거나 없으면 null), 평가점수(없으면 null), 낙찰 1/0, 낙찰무효 1/0] */
export type AptBidder = [string, string, number | null, number | null, 0 | 1, 0 | 1];

export interface AptResultDetail {
  /** 응찰 업체 (전자입찰 참여업체 표). 직접입찰·민간 시스템 공고는 비어 있을 수 있다 */
  bidders: AptBidder[];
  /** 낙찰업체만 있는 옛 형식 (계약금액 VAT 별도) */
  winnerOnly?: { name: string; bizno: string; amount: number | null; method: string };
  /** 계약기간 원문 (예 "2027-01-01 - 2027-12-31", "60 일", "약 1,825 일(예정)") */
  period?: string;
  /** 계약 시작·끝 (원문에서 날짜 두 개를 찾은 경우) */
  start?: string;
  end?: string;
  /** 계약 일수 (날짜 두 개 또는 "N 일") */
  days?: number;
  /** 입찰분류 (예 "사업자 - 용역 - 청소") */
  cls?: string;
  /** 입찰방법 (전자입찰·직접입찰) */
  way?: string;
  /** 입찰종류 (일반경쟁·제한경쟁 …) */
  kind?: string;
  /** 낙찰/유찰/취소 사유 */
  reason?: string;
  /** 개찰일시 */
  opened?: string;
  /** 주택관리업자 (회사) */
  mgr?: string;
  /** 세대수·동수 */
  hh?: number;
  dong?: number;
}

const ENT: Record<string, string> = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&#039;": "'" };
/** 태그를 지우고 공백을 하나로 */
export const text = (html: string) =>
  html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&[#a-z0-9]+;/gi, (m) => ENT[m.toLowerCase()] ?? " ").replace(/\s+/g, " ").trim();

const num = (s: string | undefined): number | null => {
  const t = (s ?? "").replace(/[^\d.]/g, "");
  if (!t || /\*/.test(s ?? "")) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/** table 안의 행 → 칸 HTML 목록 (thead·tbody 모두) */
function rowsOf(table: string): string[][] {
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<tr\b|<\/tbody>|<\/thead>|<\/table>)/gi)].map((m) =>
    [...m[1].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)(?=<td\b|<th\b|<\/tr>|$)/gi)].map((c) => c[2]),
  );
}

/** 목록 화면이 정상으로 왔는지 (결과 줄이 있거나 '입찰 정보가 존재 하지 않습니다' 빈 표). 막힘·오류 화면을 빈 달로 착각하지 않게 */
export const listLooksOk = (html: string) => /goView\(/.test(html) || /tbl_noData|입찰 정보가 존재\s*하지 않습니다/.test(html);

/** 목록 화면 HTML → 줄들 (옛 자료는 입찰번호가 짧은 숫자) */
/** 목록 한 쪽의 줄 수 (번호 형식과 관계없이 goView가 있는 줄) */
export const listRowCount = (html: string) =>
  [...(html.match(/<tbody\b[^>]*>[\s\S]*?<\/tbody>/gi) ?? []).join("").matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].filter((m) => /goView\(/.test(m[1])).length;

export function parseResultList(html: string): AptResultRow[] {
  const out: AptResultRow[] = [];
  const body = html.match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/gi) ?? [];
  for (const tb of body) {
    for (const r of tb.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      // K-apt 번호(숫자)와 민간 전자입찰 번호(kg2b_116953 같은 형식) 모두
      const no = r[1].match(/goView\(\s*'([A-Za-z0-9_-]+)'/)?.[1];
      if (!no) continue;
      const c = [...r[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => text(m[1]));
      if (c.length < 9) continue;
      out.push({ no, sys: c[1].replace(/\s+/g, ""), how: c[2], title: c[3], close: c[4], state: c[5], amount: num(c[6]), apt: c[7], posted: c[8] });
    }
  }
  return out;
}

/** 상세 화면의 <th>이름</th><td>값</td> 값 (처음 나온 것) */
function field(html: string, name: RegExp): string | undefined {
  // th·td 안에서만 찾는다 (다른 칸의 </th> 를 넘어가 앞 머리와 합쳐지지 않게)
  const re = /<th\b[^>]*>((?:(?!<\/?th\b)[\s\S])*?)<\/th>\s*<td\b[^>]*>((?:(?!<\/td>)[\s\S])*?)<\/td>/gi;
  for (const m of html.matchAll(re)) if (name.test(text(m[1]))) return text(m[2]);
  return undefined;
}

const DAY = 86_400_000;

/** 상세 화면 HTML → 응찰 업체·계약기간 등 */
export function parseResultDetail(html: string): AptResultDetail {
  // 본문 부분만 (머리·바닥의 스크립트를 피한다): '내용 start' 표시부터 첨부 파일 칸 앞까지. 표시가 없으면 전체
  const a = html.indexOf("내용 start");
  const b = html.indexOf("fileContainer", Math.max(0, a));
  const s = html.slice(Math.max(0, a), b > a ? b : undefined);
  const tables = s.match(/<table\b[\s\S]*?<\/table>/gi) ?? [];
  const d: AptResultDetail = { bidders: [] };

  for (const t of tables) {
    const rows = rowsOf(t);
    const head = rows.find((r) => r.some((c) => /응찰회사|회사명/.test(text(c))));
    if (!head) continue;
    const h = head.map((c) => text(c).replace(/\s+/g, ""));
    const at = (re: RegExp) => h.findIndex((x) => re.test(x));
    const body = rows.slice(rows.indexOf(head) + 1).filter((r) => r.length >= Math.min(h.length, 6));
    if (h.some((x) => x === "응찰회사")) {
      const iName = at(/^응찰회사$/), iBiz = at(/^사업자등록번호$/), iAmt = at(/^응찰금액$/), iScore = at(/^평가점수$/), iWin = at(/^낙찰여부$/), iBad = at(/^낙찰무효$/);
      for (const r of body) {
        const v = (i: number) => (i >= 0 ? text(r[i] ?? "") : "");
        const name = v(iName);
        if (!name) continue;
        d.bidders.push([name, v(iBiz).replace(/[^\d]/g, ""), num(v(iAmt)), num(v(iScore)), v(iWin) === "Y" ? 1 : 0, v(iBad) && v(iBad) !== "N" ? 1 : 0]);
      }
    } else if (h.some((x) => x === "회사명")) {
      const r = body[0];
      if (r) {
        const v = (re: RegExp) => { const i = at(re); return i >= 0 ? text(r[i] ?? "") : ""; };
        const name = v(/^회사명$/);
        if (name) d.winnerOnly = { name, bizno: v(/^사업자등록번호$/).replace(/[^\d]/g, ""), amount: num(v(/^계약금액/)), method: v(/^계약선정방법$/) };
      }
    }
    if (d.bidders.length || d.winnerOnly) break;
  }

  // 사유: '낙찰/유찰/취소 사유' 머리 아래 칸 (새 형식은 [구분, 사유] 두 칸)
  for (const t of tables) {
    if (!/낙찰\/유찰\/취소\s*사유/.test(text(t))) continue;
    const rows = rowsOf(t).filter((r) => !r.some((c) => /<th\b/i.test(c) || /사유/.test(text(c))));
    const last = rows.find((r) => r.length)?.map((c) => text(c)).filter(Boolean);
    if (last?.length) d.reason = last.join(" · ").slice(0, 200);
    break;
  }

  // 단지 표: 주택관리업자·세대수·동수
  for (const t of tables) {
    const rows = rowsOf(t);
    const hi = rows.findIndex((r) => r.some((c) => /세대수/.test(text(c))));
    if (hi < 0) continue;
    const h = rows[hi].map((c) => text(c).replace(/\s+/g, ""));
    const r = rows[hi + 1];
    if (!r) break;
    const v = (name: string) => { const i = h.indexOf(name); return i >= 0 ? text(r[i] ?? "") : ""; };
    d.mgr = v("주택관리업자") || undefined;
    d.hh = num(v("세대수")) ?? undefined;
    d.dong = num(v("동수")) ?? undefined;
    break;
  }

  const period = field(s, /^계약기간$/);
  if (period) {
    d.period = period.slice(0, 80);
    const ds = [...period.matchAll(/(\d{4})[-.](\d{1,2})[-.](\d{1,2})/g)].map((m) => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
    if (ds.length >= 2) {
      d.start = ds[0];
      d.end = ds[1];
      const n = Math.round((Date.parse(ds[1]) - Date.parse(ds[0])) / DAY) + 1;
      if (n > 0 && n < 365 * 20) d.days = n;
    } else {
      const n = Number(period.match(/([\d,]+)\s*일/)?.[1]?.replace(/,/g, ""));
      if (n > 0 && n < 365 * 20) d.days = n;
    }
  }
  d.cls = field(s, /^입찰분류$/)?.replace(/\s*-\s*/g, " - ");
  d.way = field(s, /^입찰방법$/);
  d.kind = field(s, /^입찰종류$/);
  const opened = field(s, /개찰일시/);
  // '입찰결과 등록일 개찰일시' 칸은 날짜 두 개(등록일, 개찰일시)
  const ts = opened?.match(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g);
  if (ts?.length) d.opened = ts[ts.length - 1];
  return d;
}
