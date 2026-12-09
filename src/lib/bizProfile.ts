/**
 * 마이페이지 사업자정보설정에 저장하는 점수 계산 값 (사용자 요청 2026-12-01).
 * 회원 기록 members/{회원 ID}.json 의 biz 에 두고(worker ?account=biz), 입찰점수 예측이 기업 조회 뒤 이 값으로 덮어 쓴다.
 * 업력·종업원 수는 공공데이터 자동 값과 다르게 고친 경우에만 저장한다 (null 이면 매번 자동 값을 쓴다: 업력이 해마다 늘어나도록).
 * 제안서 준비 수준은 공고마다 달라 저장하지 않는다. React를 쓰지 않는다.
 */
import { CREDIT_GRADES } from "./evalscore";
import { TRUST_ITEMS } from "./trustscore";
import type { PatentEntry } from "./patents";
import type { CorpLookup } from "./corpLookup";

/**
 * 사업자 정보 직접 수정 (사용자 요청 2026-12-08): 기업 조회 결과(기업명·대표·사업자 상태·본사 소재지·나라장터 참여 분야·등록 업종)를
 * 고객이 고친 값. 저장할 때 조회 값과 다른 칸만 남기고, 다시 조회해도 이 값이 조회 값보다 우선한다(applyCorpEdit).
 */
export interface CorpEdit {
  corpName?: string;
  ceoName?: string;
  /** 계속사업자 / 휴업자 / 폐업자 */
  state?: string;
  /** 본사 소재지 (시·도 시·군·구) */
  region?: string;
  divisions?: string[];
  /** 나라장터 등록 업종 (업종코드를 모르면 code 빈 값) */
  industries?: { name: string; code: string }[];
}

export const CORP_STATES = ["계속사업자", "휴업자", "폐업자"] as const;

export interface BizProfile {
  years: number | null;
  employees: number | null;
  techStaff: number | null;
  /** 직접 추가 실적 (억원, 입력한 글자 그대로) */
  perfEok: string;
  creditGrade: string | null;
  smallFirm: boolean | null;
  /**
   * 특허 (사용자 요청 2026-12-07): 저장할 때 특허청 등록원부로 조회한 목록(최근 등록 200건까지)과 조회 시각.
   * 자동 조회가 안 될 때(한도·오류) 입찰점수 예측이 이 목록을 쓴다. 조회하지 못했으면 비어 있다
   */
  patents?: PatentEntry[];
  patentCheckedAt?: string;
  /** 고객이 뺀 특허 등록번호 (공고에 인정되지 않는 건) */
  patentOff?: string[];
  /** 조회에 없는 특허 (건, 직접 입력) */
  patentExtra?: number;
  /** 사업자 정보 직접 수정 값 (조회 값과 다른 칸만) */
  corpEdit?: CorpEdit;
  /**
   * 신뢰도 가감점(신인도) 해당 항목 (사용자 요청 2026-12-09). trustscore TRUST_ITEMS id.
   * 저장한 적이 없으면 undefined (예측은 공공데이터 자동 확인값만 쓴다), 저장했으면 빈 목록도 '해당 없음'으로 쓴다
   */
  trustItems?: string[];
  savedAt?: string;
}

const num = (v: unknown, max: number) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 10) / 10 : null;
};

/** 저장 전에 값 정리 (서버·화면 공용) */
export function cleanBizProfile(b: Record<string, unknown>): BizProfile {
  const g = String(b.creditGrade ?? "");
  const perf = String(b.perfEok ?? "").trim().slice(0, 12);
  return {
    years: num(b.years, 200),
    employees: num(b.employees, 1_000_000),
    techStaff: num(b.techStaff, 100_000),
    perfEok: perf && Number.isFinite(Number(perf)) && Number(perf) >= 0 ? perf : "",
    creditGrade: g === "없음" || (CREDIT_GRADES as readonly string[]).includes(g) ? g : null,
    smallFirm: typeof b.smallFirm === "boolean" ? b.smallFirm : null,
    ...cleanPatents(b),
    ...(Array.isArray(b.trustItems) ? { trustItems: cleanTrustItems(b.trustItems) } : {}),
    ...(() => { const e = cleanCorpEdit(b.corpEdit); return e ? { corpEdit: e } : {}; })(),
  };
}

/** 신뢰도 가감점 항목 정리: 아는 id 만, 같은 묶음(여성기업 존속기간 등)은 앞의 하나만 */
export function cleanTrustItems(v: unknown[]): string[] {
  const out: string[] = [];
  const groups = new Set<string>();
  for (const x of v) {
    const t = TRUST_ITEMS.find((i) => i.id === x);
    if (!t || out.includes(t.id)) continue;
    if (t.exclusive) { if (groups.has(t.exclusive)) continue; groups.add(t.exclusive); }
    out.push(t.id);
  }
  return out;
}

const str = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** 특허 칸 정리: 목록 200건·뺀 번호 200개까지, 날짜는 YYYY-MM-DD 만 */
function cleanPatents(b: Record<string, unknown>): Pick<BizProfile, "patents" | "patentCheckedAt" | "patentOff" | "patentExtra"> {
  const seen = new Set<string>();
  const patents: PatentEntry[] = (Array.isArray(b.patents) ? b.patents : []).flatMap((x: unknown) => {
    const r = (x ?? {}) as Record<string, unknown>;
    const no = str(r.no, 30);
    if (!no || seen.has(no)) return [];
    seen.add(no);
    const regDate = str(r.regDate, 10);
    const appNo = str(r.appNo, 30);
    return [{
      no, title: str(r.title, 160),
      ...(/^\d{4}-\d{2}-\d{2}$/.test(regDate) ? { regDate } : {}),
      ...(appNo ? { appNo } : {}),
      type: r.type === "실용신안" ? "실용신안" as const : "특허" as const,
    }];
  }).slice(0, 200);
  const at = str(b.patentCheckedAt, 40);
  const off = (Array.isArray(b.patentOff) ? b.patentOff : []).map((x: unknown) => str(x, 30)).filter((x) => x && seen.has(x)).slice(0, 200);
  const extra = num(b.patentExtra, 10_000);
  return {
    ...(patents.length ? { patents } : {}),
    ...(at && !Number.isNaN(Date.parse(at)) ? { patentCheckedAt: at } : {}),
    ...(off.length ? { patentOff: [...new Set(off)] } : {}),
    ...(extra ? { patentExtra: Math.round(extra) } : {}),
  };
}

const list = (v: unknown, n: number, len: number) =>
  [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, len)).filter(Boolean))].slice(0, n);

/** 사업자 정보 직접 수정 값 정리. 남는 칸이 없으면 undefined */
export function cleanCorpEdit(v: unknown): CorpEdit | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const e: CorpEdit = {};
  const corpName = str(r.corpName, 100);
  const ceoName = str(r.ceoName, 60);
  const state = str(r.state, 10);
  const region = str(r.region, 80);
  if (corpName) e.corpName = corpName;
  if (ceoName) e.ceoName = ceoName;
  if ((CORP_STATES as readonly string[]).includes(state)) e.state = state;
  if (region) e.region = region;
  if (Array.isArray(r.divisions)) e.divisions = list(r.divisions, 20, 30);
  if (Array.isArray(r.industries)) {
    const seen = new Set<string>();
    e.industries = (r.industries as unknown[]).flatMap((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const name = str(o.name, 120);
      const code = str(o.code, 10).replace(/\D/g, "");
      const k = code || name;
      if (!k || seen.has(k)) return [];
      seen.add(k);
      return [{ name, code }];
    }).slice(0, 200);
  }
  return Object.keys(e).length ? e : undefined;
}

/** 조회 결과 중 유효한(기한 안 지난) 나라장터 등록 업종 */
export function validIndustries(c: CorpLookup | null | undefined, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  return (c?.nara?.industries ?? []).filter((i) => !i.expiresAt || i.expiresAt >= today);
}

/** 고객이 고친 사업자 정보를 조회 결과 위에 덮어 쓴다 (원본은 바꾸지 않는다, 여러 번 불러도 같다) */
export function applyCorpEdit(c: CorpLookup, e: CorpEdit | null | undefined): CorpLookup {
  if (!e || !Object.keys(e).length) return c;
  const out: CorpLookup = { ...c, errors: { ...c.errors } };
  if (e.corpName) out.corpName = e.corpName;
  if (e.ceoName) out.ceoName = e.ceoName;
  if (e.state) out.nts = { taxType: "", ...c.nts, state: e.state, registered: true };
  const naraEdit = e.region !== undefined || e.divisions || e.industries;
  if (c.nara || naraEdit) {
    const n = c.nara ?? { corpName: out.corpName ?? "", bizDivisions: [], industries: [] };
    const nara = { ...n, bizDivisions: [...n.bizDivisions], industries: [...n.industries] };
    if (e.corpName) nara.corpName = e.corpName;
    if (e.ceoName) nara.ceoName = e.ceoName;
    // 소재지를 고치면 조회한 상세 주소는 맞지 않으므로 고친 소재지로 바꾼다
    if (e.region) { nara.region = e.region; nara.address = e.region; }
    if (e.divisions) nara.bizDivisions = e.divisions;
    if (e.industries) {
      const old = n.industries;
      nara.industries = e.industries.map((i) => {
        const o = old.find((x) => (i.code ? x.code === i.code : x.name === i.name));
        return o ? { ...o, name: i.name || o.name } : { name: i.name, code: i.code, representative: false };
      });
    }
    out.nara = nara;
    if (naraEdit) delete out.errors.nara;
  }
  return out;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");

/** 고친 칸 이름 (화면 '수정됨' 표시용): corpName·ceoName·state·region·divisions·industries */
export function editedKeys(e: CorpEdit | null | undefined): Set<string> {
  return new Set(Object.keys(e ?? {}));
}

/** 화면 입력 값 중 조회 값과 다른 칸만 남긴다. 조회하지 못했으면(c 없음) 입력한 칸 모두 */
export function diffCorpEdit(c: CorpLookup | null, v: Required<CorpEdit>): CorpEdit | undefined {
  const e: CorpEdit = {};
  const t = (s: string) => s.trim();
  if (t(v.corpName) && t(v.corpName) !== (c?.corpName ?? "")) e.corpName = t(v.corpName);
  if (t(v.ceoName) && t(v.ceoName) !== (c?.ceoName ?? "")) e.ceoName = t(v.ceoName);
  if (v.state && v.state !== (c?.nts?.state ?? "")) e.state = v.state;
  if (t(v.region) && t(v.region) !== (c?.nara?.region ?? "")) e.region = t(v.region);
  if (!sameList(v.divisions, c?.nara?.bizDivisions ?? [])) e.divisions = v.divisions;
  const key = (i: { name: string; code: string }) => i.code || i.name;
  if (!sameList(v.industries.map(key), validIndustries(c).map(key))) e.industries = v.industries;
  return cleanCorpEdit(e);
}
