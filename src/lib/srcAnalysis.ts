/**
 * 입찰 분석(비드아틀라스) 화면의 출처 선택: 나라장터 · 공동주택 · 국방전자조달 · 누리장터.
 * 나라장터는 기존 화면(낙찰 R2 색인)을 그대로 쓰고, 나머지 세 출처는 빌드가 만든 낙찰·개찰 줄(SaRow)로 같은 화면을 만든다.
 * - 국방전자조달: 최근 5년 개찰 결과(상위 5위 업체·투찰금액·투찰률)와 계약. 최근 1년은 /src-analysis/d2b.json,
 *   그 전은 1년씩 /src-analysis/d2b-p{n}.json (화면이 함께 받아 합친다)
 * - 누리장터: 저장소에 쌓인 개찰 결과(상위 5위, 투찰률은 1순위 금액 ÷ 기준금액)와 계약 (/src-analysis/nuri.json)
 * - 공동주택(K-apt): 최근 3개 연도 낙찰(낙찰금액, 응찰 업체 이름·낙찰 업체는 조회한 공고만). 투찰금액·순위·예정가격은 공개되지 않는다.
 *   줄이 많아 지역별 파일(/src-analysis/apt-r{n}.json)과 요약(/src-analysis/apt.json)으로 나눈다.
 * 브라우저에서도 쓰므로 서버 전용 모듈을 쓰지 않는다. 응찰 업체 담당자 이름·전화는 저장하지 않는다.
 */

export type Src = "g2b" | "apt" | "d2b" | "nuri";
export const SOURCES: Src[] = ["g2b", "apt", "d2b", "nuri"];
export const SRC_LABEL: Record<Src, string> = { g2b: "나라장터", apt: "공동주택", d2b: "국방전자조달", nuri: "누리장터" };
export const srcOf = (v: string | null | undefined): Src => (SOURCES.includes(v as Src) ? (v as Src) : "g2b");

/** 개찰 순위 한 줄: 순위, 업체명, 사업자번호, 투찰금액, 투찰률 % */
export type SaRank = [number, string, string?, number?, number?];

/** 낙찰·개찰 한 건 */
export interface SaRow {
  /** 출처 안 고유 키 */
  id: string;
  /** 공고번호 (차수 포함) */
  no: string;
  t: string;
  /** 발주기관 (공동주택은 단지명) */
  ag: string;
  agId: string;
  /** 지역 시·도 (공동주택은 단지 지역, 국방전자조달·누리장터는 발주기관 지역 추정) */
  rg?: string;
  /** 업종 (나라장터 공고 검색과 같은 분류, 공동주택은 K-apt 분야) */
  cat: string;
  /** 개찰일·입찰 마감일 YYYY-MM-DD */
  d: string;
  /** 낙찰방법·계약방법 */
  m?: string;
  /** 낙찰금액 (국방전자조달·누리장터는 1순위 투찰금액) */
  a?: number;
  /** 1순위 투찰률 % */
  rate?: number;
  /** 참가 업체 수 */
  n?: number;
  /** 낙찰 업체 */
  w?: string;
  /** 낙찰 업체 사업자번호 (국방전자조달) */
  wb?: string;
  /** 유찰 등 낙찰이 아닌 결과 */
  fail?: string;
  /** 개찰 순위 (상위 5위) */
  rk?: SaRank[];
  /** 응찰 업체 이름 (공동주택, 조회한 공고만). 국방전자조달·누리장터는 6위 아래 참가 업체 이름 */
  en?: string[];
  /** 응찰 업체별 응찰금액 (공동주택, K-apt 공개 화면에서 모은 공고만) */
  bd?: import("./apt").AptBidLine[];
  /** 기초예비가격·예정가격 (국방전자조달, 개찰 결과 복수예비가격을 받은 공고만) */
  b?: number;
  p?: number;
  /** 계약기간 (공동주택) */
  s?: string;
  e?: string;
}

export interface SaContract {
  no: string;
  t: string;
  ag: string;
  d?: string;
  m?: string;
  corp?: string;
  a?: number;
  /** 예정가격 */
  planned?: number;
  rate?: number;
  period?: string;
  cat?: string;
}

/** 국방전자조달·누리장터 한 파일 */
export interface SaFile {
  src: Src;
  builtAt: string;
  /** 자료 기간 */
  from: string;
  to: string;
  rows: SaRow[];
  contracts: SaContract[];
  /** 나눠 둔 지난 해 줄 파일 수 ({src}-p0.json …) */
  parts?: number;
}

/** 줄을 나눠 받는 파일 수 (국방전자조달 5년: 최근 1년 + 지난 4년) */
export const SA_PARTS = 4;
/** 최근 1년 줄과 지난 해 줄 (route 와 화면 공용). i 번째 조각은 (i+1)~(i+2)년 전 */
export function splitRows(rows: SaRow[], to: string): { head: SaRow[]; parts: SaRow[][] } {
  const t = new Date(`${to}T00:00:00Z`).getTime();
  const cut = (y: number) => new Date(t - y * 365 * 864e5).toISOString().slice(0, 10);
  const head = rows.filter((r) => r.d > cut(1));
  const parts = Array.from({ length: SA_PARTS }, (_, i) => rows.filter((r) => r.d <= cut(i + 1) && (i === SA_PARTS - 1 || r.d > cut(i + 2))));
  return { head, parts };
}

/** 집계 (발주처·업종·전체 공용) */
export interface SaStats {
  n: number;
  /** 낙찰(1순위 있음) 건수 */
  won: number;
  amount: number;
  /** 1순위 투찰률 가운데값·25%·75% */
  rate?: [number, number, number];
  /** 투찰률 0.5%p 구간별 건수 [구간 시작, 건수] */
  rateBins?: [number, number][];
  /** 평균 참가 업체 수 */
  bidders?: number;
  months: [string, number, number][];
  methods: [string, number, number, number][];
  /** 낙찰 업체 [이름, 건수, 금액, 사업자번호] (건수 상위 ∪ 금액 상위) */
  winners: [string, number, number, string?][];
  /** 발주기관 [id, 이름, 건수, 금액] */
  agencies: [string, string, number, number][];
  cats: [string, number, number][];
  regions?: [string, number][];
}

/** 공동주택 요약 (/src-analysis/apt.json) */
export interface AptSaSummary {
  src: "apt";
  builtAt: string;
  from: string;
  to: string;
  total: number;
  /** 지역 파일: [지역, 파일 번호, 건수] */
  regions: [string, number, number][];
  /** 단지: [id(단지코드), 단지명, 지역, 건수, 금액] */
  agencies: [string, string, string, number, number][];
  all: SaStats;
  /** 분야별 집계 */
  cats: Record<string, SaStats>;
  /** 최근 낙찰 (최근순) */
  recent: SaRow[];
  /** 낙찰·응찰 업체 */
  corps: SaCorpLite[];
  /** 응찰 업체를 조회한 낙찰 건수 */
  withEntrants: number;
}

/** 공동주택 업체 요약 */
export interface SaCorpLite {
  name: string;
  wins: number;
  bids: number;
  amount: number;
  cats: [string, number][];
  agencies: [string, string, number][];
  regions: [string, number][];
  recent: SaRow[];
}

/** 이름 → 짧은 영문 id (조회 건수 키·주소용) */
export function shortId(s: string): string {
  let h = 2166136261;
  for (const ch of s.replace(/\s+/g, "")) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

const median = (xs: number[]) => xs[Math.floor(xs.length / 2)];
const q = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(xs.length * p))];

/** 줄 묶음 집계. topN: 업체·기관 상위 몇 곳 */
export function statsOf(rows: SaRow[], topN = 20): SaStats {
  const won = rows.filter((r) => !r.fail && (r.a || r.w));
  const amount = won.reduce((s, r) => s + (r.a ?? 0), 0);
  const rates = won.map((r) => r.rate).filter((x): x is number => !!x && x > 40 && x < 130).sort((a, b) => a - b);
  const bs = rows.map((r) => r.n ?? r.en?.length ?? 0).filter((x) => x > 0);
  const months = new Map<string, [number, number]>();
  const methods = new Map<string, [number, number, number[]]>();
  const winners = new Map<string, [number, number, string?]>();
  const agencies = new Map<string, [string, number, number]>();
  const cats = new Map<string, [number, number]>();
  const regions = new Map<string, number>();
  for (const r of rows) {
    const m = r.d.slice(0, 7);
    const mv = months.get(m) ?? [0, 0];
    mv[0]++; mv[1] += r.fail ? 0 : r.a ?? 0;
    months.set(m, mv);
    const mt = r.m || "기타";
    const me = methods.get(mt) ?? [0, 0, []];
    me[0]++; if (!r.fail && r.rate) me[2].push(r.rate);
    if (r.n || r.en?.length) me[1] += r.n ?? r.en!.length;
    methods.set(mt, me);
    if (!r.fail && r.w) {
      const k = r.wb || r.w;
      const w = winners.get(k) ?? [0, 0, r.wb];
      w[0]++; w[1] += r.a ?? 0;
      winners.set(k, w);
    }
    const ag = agencies.get(r.agId) ?? [r.ag, 0, 0];
    ag[1]++; ag[2] += r.fail ? 0 : r.a ?? 0;
    agencies.set(r.agId, ag);
    const c = cats.get(r.cat) ?? [0, 0];
    c[0]++; c[1] += r.fail ? 0 : r.a ?? 0;
    cats.set(r.cat, c);
    if (r.rg) regions.set(r.rg, (regions.get(r.rg) ?? 0) + 1);
  }
  // 업체 이름: 사업자번호로 묶은 경우 가장 최근 이름
  const nameOf = new Map<string, string>();
  for (const r of rows) if (r.w && r.wb && !nameOf.has(r.wb)) nameOf.set(r.wb, r.w);
  const wl = [...winners].map(([k, v]) => [nameOf.get(k) ?? k, v[0], v[1], v[2]] as [string, number, number, string?]);
  const byN = [...wl].sort((a, b) => b[1] - a[1] || b[2] - a[2]).slice(0, topN);
  const byA = [...wl].sort((a, b) => b[2] - a[2]).slice(0, topN);
  const wTop = [...new Map([...byN, ...byA].map((x) => [x[3] || x[0], x])).values()].sort((a, b) => b[1] - a[1] || b[2] - a[2]);
  const al = [...agencies].map(([id, v]) => [id, v[0], v[1], v[2]] as [string, string, number, number]);
  const aTop = [...new Map([...[...al].sort((a, b) => b[2] - a[2]).slice(0, topN), ...[...al].sort((a, b) => b[3] - a[3]).slice(0, topN)].map((x) => [x[0], x])).values()].sort((a, b) => b[2] - a[2]);
  const bins = new Map<number, number>();
  for (const x of rates) { const b = Math.floor(x * 2) / 2; bins.set(b, (bins.get(b) ?? 0) + 1); }
  return {
    n: rows.length,
    won: won.length,
    amount,
    rate: rates.length >= 3 ? [median(rates), q(rates, 0.25), q(rates, 0.75)] : undefined,
    rateBins: rates.length >= 3 ? [...bins].sort((a, b) => a[0] - b[0]) : undefined,
    bidders: bs.length ? Math.round((bs.reduce((s, x) => s + x, 0) / bs.length) * 10) / 10 : undefined,
    months: [...months].map(([m, v]) => [m, v[0], v[1]] as [string, number, number]).sort((a, b) => a[0].localeCompare(b[0])),
    methods: [...methods].map(([m, v]) => [m, v[0], v[2].length ? Math.round((v[2].reduce((s, x) => s + x, 0) / v[2].length) * 1000) / 1000 : 0, v[0] ? Math.round((v[1] / v[0]) * 10) / 10 : 0] as [string, number, number, number]).sort((a, b) => b[1] - a[1]),
    winners: wTop,
    agencies: aTop,
    cats: [...cats].map(([c, v]) => [c, v[0], v[1]] as [string, number, number]).sort((a, b) => b[1] - a[1]),
    regions: regions.size ? [...regions].sort((a, b) => b[1] - a[1]) : undefined,
  };
}

/** 업체 한 곳의 성향 (국방전자조달·누리장터는 상위 5위 순위, 공동주택은 응찰 업체 이름으로) */
export interface SaCorp {
  key: string;
  name: string;
  bizno?: string;
  /** 상위 순위·응찰에 든 공고 수 */
  bids: number;
  wins: number;
  amount: number;
  /** 1순위일 때 투찰률 */
  winRates: number[];
  /** 순위에 들었을 때 투찰률 */
  rates: number[];
  agencies: [string, string, number][];
  cats: [string, number][];
  /** 함께 순위에 든 업체 */
  rivals: [string, number][];
  rows: SaRow[];
}

/** 업체 이름 비교용 (법인 표기·공백 제거) */
export const corpKey = (s: string) => s.replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(합\)|합자회사|\(재\)|재단법인|\(사\)|사단법인|\s+/g, "").toLowerCase();

const namesOf = (r: SaRow): { name: string; bizno?: string; rank?: number; rate?: number }[] =>
  r.rk?.length ? r.rk.map(([rank, name, bizno, , rate]) => ({ name, bizno, rank, rate }))
    : r.en?.length ? r.en.map((name) => ({ name, rank: name === r.w ? 1 : undefined }))
      : r.w ? [{ name: r.w, bizno: r.wb, rank: 1, rate: r.rate }] : [];

/** 줄에 나온 업체 목록 (검색용): [키, 이름, 사업자번호, 등장 수] */
export function corpIndex(rows: SaRow[]): [string, string, string | undefined, number][] {
  const m = new Map<string, [string, string | undefined, number]>();
  for (const r of rows) for (const x of namesOf(r)) {
    const k = x.bizno || corpKey(x.name);
    const v = m.get(k) ?? [x.name, x.bizno, 0];
    v[2]++;
    m.set(k, v);
  }
  return [...m].map(([k, v]) => [k, v[0], v[1], v[2]] as [string, string, string | undefined, number]).sort((a, b) => b[3] - a[3]);
}

export function corpOf(rows: SaRow[], key: string): SaCorp | null {
  const mine = (x: { name: string; bizno?: string }) => (x.bizno || corpKey(x.name)) === key;
  const out: SaCorp = { key, name: "", bids: 0, wins: 0, amount: 0, winRates: [], rates: [], agencies: [], cats: [], rivals: [], rows: [] };
  const ag = new Map<string, [string, number]>(), cats = new Map<string, number>(), riv = new Map<string, number>();
  for (const r of rows) {
    const ns = namesOf(r);
    const me = ns.find(mine);
    if (!me) continue;
    out.name ||= me.name;
    out.bizno ||= me.bizno;
    out.bids++;
    out.rows.push(r);
    const win = !r.fail && (me.rank === 1 || (r.w ? mine({ name: r.w, bizno: r.wb }) : false));
    if (win) { out.wins++; out.amount += r.a ?? 0; if (me.rate) out.winRates.push(me.rate); }
    if (me.rate && me.rate > 40 && me.rate < 130) out.rates.push(me.rate);
    const a = ag.get(r.agId) ?? [r.ag, 0];
    a[1]++;
    ag.set(r.agId, a);
    cats.set(r.cat, (cats.get(r.cat) ?? 0) + 1);
    for (const o of ns) if (!mine(o)) riv.set(o.name, (riv.get(o.name) ?? 0) + 1);
  }
  if (!out.bids) return null;
  out.agencies = [...ag].map(([id, v]) => [id, v[0], v[1]] as [string, string, number]).sort((a, b) => b[2] - a[2]).slice(0, 10);
  out.cats = [...cats].sort((a, b) => b[1] - a[1]).slice(0, 8);
  out.rivals = [...riv].sort((a, b) => b[1] - a[1]).slice(0, 10);
  out.rows.sort((a, b) => b.d.localeCompare(a.d));
  return out;
}

/** 출처별 자료 범위 안내 */
export const SRC_NOTE: Record<Exclude<Src, "g2b">, string> = {
  apt: "공동주택(K-apt)은 낙찰 업체와 낙찰금액, 응찰 업체 이름만 공개합니다. 업체별 투찰금액·개찰 순위·예정가격은 공개되지 않아 투찰률·사정율 분석은 제공되지 않습니다.",
  d2b: "국방전자조달은 개찰 순위와 업체별 투찰금액·투찰률을 공개합니다. 최근 5년 개찰 결과로 분석합니다.",
  nuri: "누리장터는 개찰 순위와 업체별 투찰금액을 공개합니다. 투찰률은 1순위 투찰금액을 공고의 기준금액(없으면 배정예산)으로 나눠 계산했습니다.",
};

/* ---------- 나라장터와 같은 화면용 파일 (src/lib/nara/srcNara.ts 가 만들고 src/lib/srcFiles.ts 가 읽는다) ---------- */

/** 업체 id (주소·조회 건수 키): 법인 형태를 뺀 이름의 해시 */
export const corpId = (name: string) => shortId(corpKey(name));

/** 수요기관·업체 파일을 나누는 수 */
export const SA_SHARDS = 64;
export function saShard(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % SA_SHARDS;
}

/** 수요기관 한 곳 (/src-analysis/{src}-ag{n}.json 의 값) */
export interface SaAgencyPack {
  name: string;
  /** 지역 시·도 (공동주택은 단지 지역, 국방전자조달·누리장터는 발주기관 지역 추정) */
  rg?: string;
  /** 낙찰 줄 (나라장터 수요기관 색인 모양, src/lib/awards/analysis.ts AgencyRow) */
  rows: import("./awards/analysis").AgencyRow[];
  /** 공고번호 → 응찰 업체 이름 (공동주택) */
  en?: Record<string, string[]>;
  /** 공고번호 → 응찰 업체(en 순서)별 같은 업종 가장 최근 낙찰, 없거나 이 공고 낙찰 업체면 0 (공동주택) */
  lw?: Record<string, (import("./kapt/lastWin").LastWin | 0)[]>;
  /** 공고번호 → 응찰 업체별 응찰금액 (공동주택, K-apt 공개 화면에서 모은 공고만) */
  bd?: Record<string, import("./apt").AptBidLine[]>;
  fail?: import("./awards/fail").FailStat;
}

/** 업체 찾기 줄: [이름, id, 낙찰 건수, 순위·응찰에 든 공고 수, 사업자번호(국방전자조달)] */
export type SaCorpRow = [string, string, number, number, string];

/** 낙찰 공고 찾기 줄: [공고번호, 공고명, 발주기관, 기관 id, 개찰일, 업무, 계약방법, 낙찰금액, 투찰률, 참가 수, 낙찰 업체, 유찰 사유] */
export type SaFindRow = [string, string, string, string, string, string, string, number, number, number, string, string];
