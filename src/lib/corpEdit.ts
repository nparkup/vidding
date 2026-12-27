/**
 * 사업자 정보 직접 수정 (사용자 요청 2026-12-08, 2026-12-10 전 항목으로 확대).
 * 기업 조회 결과(국세청·나라장터·금융위원회·부정당제재·공공구매 확인서)의 모든 칸을 고객이 고친 값.
 * 저장할 때 조회 값과 다른 칸만 남기고(diffCorpEdit), 다시 조회해도 이 값이 조회 값보다 우선한다(applyCorpEdit).
 * 입찰점수 예측은 고친 값으로 참가자격(지역·업종·제재·확인서·직접생산), 업력·종업원 수·자기자본비율, 신뢰도 가감점을 계산한다.
 * React를 쓰지 않는다 (화면·중계 서버 공용).
 */
import type { CertRecord, CorpLookup, FinanceYear, Sanction } from "./corpLookup";

export interface EditIndustry { name: string; code: string; rep?: boolean }
export interface EditFinance { year: string; basis: string; sales?: number; operatingProfit?: number; netIncome?: number; debtRatio?: number }
export interface EditSanction { agency: string; begin?: string; end?: string; reason?: string }
/** 확인서: has=false 면 없음 */
export interface EditCert { has: boolean; validTo?: string }
export interface EditDirect { itemNo: string; validTo?: string }

export interface CorpEdit {
  corpName?: string;
  ceoName?: string;
  /** 계속사업자 / 휴업자 / 폐업자 */
  state?: string;
  /** 과세 유형 (부가가치세 일반과세자 등) */
  taxType?: string;
  /** 본사 소재지 (시·도 시·군·구) */
  region?: string;
  /** 상세 주소 */
  address?: string;
  /** 개업일 YYYY-MM-DD */
  openedAt?: string;
  employees?: number;
  /** 제조 / 공급 등 */
  manufacturer?: string;
  /** 나라장터 등록일 */
  registeredAt?: string;
  divisions?: string[];
  /** 나라장터 등록 업종 (업종코드를 모르면 code 빈 값, rep 대표 업종) */
  industries?: EditIndustry[];
  /** 금융위원회 기업 기본정보 */
  establishedAt?: string;
  crno?: string;
  /** 기업 구분 (유가증권·코스닥·기타 등) */
  market?: string;
  smallBusiness?: boolean;
  finance?: EditFinance[];
  /** 부정당제재 이력 (빈 목록 = 이력 없음) */
  sanctions?: EditSanction[];
  disabledCert?: EditCert;
  womenCert?: EditCert;
  /** 직접생산확인증명 (세부품명번호 10자리) */
  directProduction?: EditDirect[];
}

export const CORP_STATES = ["계속사업자", "휴업자", "폐업자"] as const;
export const EDIT_KEYS = [
  "corpName", "ceoName", "state", "taxType", "region", "address", "openedAt", "employees", "manufacturer", "registeredAt",
  "divisions", "industries", "establishedAt", "crno", "market", "smallBusiness", "finance", "sanctions", "disabledCert", "womenCert", "directProduction",
] as const satisfies readonly (keyof CorpEdit)[];

/** 화면 입력 값: 모든 칸이 있는 모양 (빈 값은 "" 또는 null) */
export interface CorpEditValues {
  corpName: string; ceoName: string; state: string; taxType: string; region: string; address: string;
  openedAt: string; employees: number | null; manufacturer: string; registeredAt: string;
  divisions: string[]; industries: EditIndustry[];
  establishedAt: string; crno: string; market: string; smallBusiness: boolean | null;
  finance: EditFinance[]; sanctions: EditSanction[];
  disabledCert: EditCert | null; womenCert: EditCert | null; directProduction: EditDirect[];
}

const str = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const date = (v: unknown) => { const d = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ""; };
const int = (v: unknown, min: number, max: number) => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};
const list = (v: unknown, n: number, len: number) =>
  [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, len)).filter(Boolean))].slice(0, n);
const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map((x) => (x ?? {}) as Record<string, unknown>) : []);
const cert = (v: unknown): EditCert | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  if (typeof r.has !== "boolean") return undefined;
  const to = date(r.validTo);
  return r.has ? { has: true, ...(to ? { validTo: to } : {}) } : { has: false };
};

/** 저장 전에 값 정리 (서버·화면 공용). 남는 칸이 없으면 undefined */
export function cleanCorpEdit(v: unknown): CorpEdit | undefined {
  if (!v || typeof v !== "object") return undefined;
  const r = v as Record<string, unknown>;
  const e: CorpEdit = {};
  const text: [keyof CorpEdit, number][] = [["corpName", 100], ["ceoName", 60], ["taxType", 40], ["region", 80], ["address", 200], ["manufacturer", 20], ["crno", 20], ["market", 30]];
  for (const [k, n] of text) { const s = str(r[k], n); if (s) (e as Record<string, unknown>)[k] = k === "crno" ? s.replace(/\D/g, "") || undefined : s; }
  if (!e.crno) delete e.crno;
  const state = str(r.state, 10);
  if ((CORP_STATES as readonly string[]).includes(state)) e.state = state;
  for (const k of ["openedAt", "registeredAt", "establishedAt"] as const) { const d = date(r[k]); if (d) e[k] = d; }
  const emp = int(r.employees, 0, 10_000_000);
  if (emp !== undefined) e.employees = Math.round(emp);
  if (typeof r.smallBusiness === "boolean") e.smallBusiness = r.smallBusiness;
  if (Array.isArray(r.divisions)) e.divisions = list(r.divisions, 20, 30);
  if (Array.isArray(r.industries)) {
    const seen = new Set<string>();
    e.industries = arr(r.industries).flatMap((o) => {
      const name = str(o.name, 120);
      const code = str(o.code, 10).replace(/\D/g, "");
      const k = code || name;
      if (!k || seen.has(k)) return [];
      seen.add(k);
      return [{ name, code, ...(o.rep === true ? { rep: true } : {}) }];
    }).slice(0, 200);
  }
  if (Array.isArray(r.finance)) {
    const seen = new Set<string>();
    e.finance = arr(r.finance).flatMap((o) => {
      const year = str(o.year, 4);
      if (!/^\d{4}$/.test(year) || seen.has(year)) return [];
      seen.add(year);
      const f: EditFinance = { year, basis: str(o.basis, 10) || "별도" };
      for (const k of ["sales", "operatingProfit", "netIncome"] as const) { const n = int(o[k], -1e15, 1e15); if (n !== undefined) f[k] = Math.round(n); }
      const d = int(o.debtRatio, 0, 1_000_000);
      if (d !== undefined) f.debtRatio = Math.round(d * 10) / 10;
      return [f];
    }).sort((a, b) => b.year.localeCompare(a.year)).slice(0, 10);
  }
  if (Array.isArray(r.sanctions)) {
    e.sanctions = arr(r.sanctions).flatMap((o) => {
      const agency = str(o.agency, 80);
      const begin = date(o.begin), end = date(o.end);
      if (!agency && !begin && !end) return [];
      const reason = str(o.reason, 200);
      return [{ agency, ...(begin ? { begin } : {}), ...(end ? { end } : {}), ...(reason ? { reason } : {}) }];
    }).slice(0, 30);
  }
  const dc = cert(r.disabledCert); if (dc) e.disabledCert = dc;
  const wc = cert(r.womenCert); if (wc) e.womenCert = wc;
  if (Array.isArray(r.directProduction)) {
    const seen = new Set<string>();
    e.directProduction = arr(r.directProduction).flatMap((o) => {
      const itemNo = str(o.itemNo, 12).replace(/\D/g, "");
      if (!itemNo || seen.has(itemNo)) return [];
      seen.add(itemNo);
      const to = date(o.validTo);
      return [{ itemNo, ...(to ? { validTo: to } : {}) }];
    }).slice(0, 300);
  }
  return Object.keys(e).length ? e : undefined;
}

const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** 조회 결과 중 유효한(기한 안 지난) 나라장터 등록 업종 */
export function validIndustries(c: CorpLookup | null | undefined, now = new Date()) {
  const t = today(now);
  return (c?.nara?.industries ?? []).filter((i) => !i.expiresAt || i.expiresAt >= t);
}

/** 화면 입력 칸의 처음 값: 조회 결과(고친 값을 덮어 쓴 것)에서 */
export function corpEditValues(c: CorpLookup | null, fallbackName = ""): CorpEditValues {
  const n = c?.nara, f = c?.fsc;
  const certOf = (x: CertRecord | null | undefined): EditCert | null =>
    x === undefined ? null : x === null ? { has: false } : { has: true, ...(x.validTo ? { validTo: x.validTo } : {}) };
  return {
    corpName: c?.corpName ?? fallbackName,
    ceoName: c?.ceoName ?? "",
    state: c?.nts?.state ?? "",
    taxType: c?.nts?.taxType ?? "",
    region: n?.region ?? "",
    address: n?.address ?? "",
    openedAt: (n?.openedAt ?? c?.openedAt ?? "").slice(0, 10),
    employees: n?.employees ?? c?.employees ?? null,
    manufacturer: n?.manufacturer ?? "",
    registeredAt: (n?.registeredAt ?? "").slice(0, 10),
    divisions: [...(n?.bizDivisions ?? [])],
    industries: validIndustries(c).map((i) => ({ name: i.name, code: i.code, ...(i.representative ? { rep: true } : {}) })),
    establishedAt: (f?.establishedAt ?? "").slice(0, 10),
    crno: f?.crno ?? "",
    market: f?.market ?? "",
    smallBusiness: f?.smallBusiness ?? null,
    finance: (c?.finance ?? []).map((x) => ({
      year: x.year, basis: x.basis,
      ...(x.sales !== undefined ? { sales: x.sales } : {}),
      ...(x.operatingProfit !== undefined ? { operatingProfit: x.operatingProfit } : {}),
      ...(x.netIncome !== undefined ? { netIncome: x.netIncome } : {}),
      ...(x.debtRatio !== undefined ? { debtRatio: x.debtRatio } : {}),
    })),
    sanctions: (c?.sanctions ?? []).map((x) => ({ agency: x.agency, ...(x.begin ? { begin: x.begin } : {}), ...(x.end ? { end: x.end } : {}), ...(x.reason ? { reason: x.reason } : {}) })),
    disabledCert: certOf(c?.certs?.disabled),
    womenCert: certOf(c?.certs?.women),
    directProduction: (c?.directProduction ?? []).map((d) => ({ itemNo: d.itemNo, ...(d.validTo ? { validTo: d.validTo } : {}) })),
  };
}

/** 정리한 뒤 비교 (빈 칸·순서 차이로 '고침'이 되지 않게) */
const norm = (k: keyof CorpEdit, v: unknown) => JSON.stringify(cleanCorpEdit({ [k]: v })?.[k] ?? null);

/** 화면 입력 값 중 조회 값과 다른 칸만 남긴다. 조회하지 못했으면(c 없음) 입력한 칸 모두 */
export function diffCorpEdit(c: CorpLookup | null, v: CorpEditValues): CorpEdit | undefined {
  const base = corpEditValues(c);
  const e: Record<string, unknown> = {};
  for (const k of EDIT_KEYS) {
    const now = (v as unknown as Record<string, unknown>)[k];
    if (now === null || now === "") continue; // 비운 칸은 조회 값을 쓴다
    if (norm(k, now) !== norm(k, (base as unknown as Record<string, unknown>)[k])) e[k] = now;
  }
  return cleanCorpEdit(e);
}

/** 고친 칸 이름 (화면 '수정됨' 표시용) */
export function editedKeys(e: CorpEdit | null | undefined): Set<string> {
  return new Set(Object.keys(e ?? {}));
}

const toCert = (x: EditCert, now: Date) => (x.has ? { ...(x.validTo ? { validTo: x.validTo } : {}), valid: !x.validTo || x.validTo >= today(now) } : null);

/** 고객이 고친 사업자 정보를 조회 결과 위에 덮어 쓴다 (원본은 바꾸지 않는다, 여러 번 불러도 같다) */
export function applyCorpEdit(c: CorpLookup, e: CorpEdit | null | undefined, now = new Date()): CorpLookup {
  if (!e || !Object.keys(e).length) return c;
  const out: CorpLookup = { ...c, errors: { ...c.errors } };
  if (e.corpName) out.corpName = e.corpName;
  if (e.ceoName) out.ceoName = e.ceoName;
  if (e.openedAt) out.openedAt = e.openedAt;
  if (e.employees !== undefined) out.employees = e.employees;
  if (e.state || e.taxType) {
    out.nts = { taxType: "", state: "", ...c.nts, ...(e.state ? { state: e.state } : {}), ...(e.taxType ? { taxType: e.taxType } : {}), registered: true };
    if (e.state && e.state !== "폐업자") delete out.nts.closedAt;
    delete out.errors.nts;
  }
  const naraKeys = ["region", "address", "openedAt", "employees", "manufacturer", "registeredAt", "divisions", "industries"] as const;
  const naraEdit = naraKeys.some((k) => e[k] !== undefined);
  if (c.nara || naraEdit) {
    const n = c.nara ?? { corpName: out.corpName ?? "", bizDivisions: [], industries: [] };
    const nara = { ...n, bizDivisions: [...n.bizDivisions], industries: [...n.industries] };
    if (e.corpName) nara.corpName = e.corpName;
    if (e.ceoName) nara.ceoName = e.ceoName;
    if (e.region) {
      nara.region = e.region;
      // 소재지만 고치면 조회한 상세 주소는 맞지 않으므로 고친 소재지로 바꾼다
      if (!e.address) nara.address = e.region;
    }
    if (e.address) nara.address = e.address;
    if (e.openedAt) nara.openedAt = e.openedAt;
    if (e.employees !== undefined) nara.employees = e.employees;
    if (e.manufacturer) nara.manufacturer = e.manufacturer;
    if (e.registeredAt) nara.registeredAt = e.registeredAt;
    if (e.divisions) nara.bizDivisions = e.divisions;
    if (e.industries) {
      const old = n.industries;
      const anyRep = e.industries.some((i) => i.rep);
      nara.industries = e.industries.map((i) => {
        const o = old.find((x) => (i.code ? x.code === i.code : x.name === i.name));
        const representative = anyRep ? !!i.rep : !!o?.representative;
        return o ? { ...o, name: i.name || o.name, representative } : { name: i.name, code: i.code, representative };
      });
      // 고객이 업종을 직접 넣었으면 업종 조회 실패는 더 이상 문제가 아니다
      delete nara.industryError;
      delete out.errors.naraIndustry;
    }
    out.nara = nara;
    if (naraEdit) delete out.errors.nara;
  }
  if (e.establishedAt || e.crno || e.market || e.smallBusiness !== undefined) {
    const f = c.fsc ?? { crno: "", corpName: out.corpName ?? "" };
    out.fsc = {
      ...f,
      ...(e.establishedAt ? { establishedAt: e.establishedAt } : {}),
      ...(e.crno ? { crno: e.crno } : {}),
      ...(e.market ? { market: e.market } : {}),
      ...(e.smallBusiness !== undefined ? { smallBusiness: e.smallBusiness } : {}),
    };
    delete out.errors.fsc;
  }
  if (e.finance) {
    out.finance = e.finance.map((x): FinanceYear => {
      const o = c.finance.find((y) => y.year === x.year);
      const f: FinanceYear = { ...(o ?? {}), year: x.year, basis: x.basis, sales: x.sales, operatingProfit: x.operatingProfit, netIncome: x.netIncome, debtRatio: x.debtRatio };
      // 부채비율을 고치면 자기자본비율(자본/자산)도 맞춘다: 자본 100 기준 비율로 둔다
      if (x.debtRatio !== undefined && x.debtRatio !== o?.debtRatio) Object.assign(f, { equity: 100, liabilities: x.debtRatio, assets: 100 + x.debtRatio });
      return f;
    });
    if (out.finance.length && !out.fsc) out.fsc = { crno: "", corpName: out.corpName ?? "" };
    delete out.errors.finance;
  }
  if (e.sanctions) {
    const t = today(now);
    out.sanctions = e.sanctions.map((x): Sanction => ({
      agency: x.agency, begin: x.begin, end: x.end, reason: x.reason, state: "제재",
      // 기간을 하나도 적지 않은 줄은 이력으로만 보여 주고 참가 제한으로 보지 않는다
      active: (!!x.begin || !!x.end) && (!x.begin || x.begin <= t) && (!x.end || x.end >= t),
      upcoming: !!x.begin && x.begin > t,
    }));
    delete out.errors.sanction;
  }
  if (e.disabledCert || e.womenCert) {
    out.certs = { ...c.certs };
    if (e.disabledCert) { out.certs.disabled = toCert(e.disabledCert, now); delete out.errors.disabledCert; }
    if (e.womenCert) { out.certs.women = toCert(e.womenCert, now); delete out.errors.womenCert; }
  }
  if (e.directProduction) out.directProduction = e.directProduction.map((d) => ({ itemNo: d.itemNo, validTo: d.validTo, valid: !d.validTo || d.validTo >= today(now) }));
  return out;
}
