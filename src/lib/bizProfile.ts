/**
 * 마이페이지 사업자정보설정에 저장하는 점수 계산 값 (사용자 요청 2026-12-01).
 * 회원 기록 members/{회원 ID}.json 의 biz 에 두고(worker ?account=biz), 입찰점수 예측이 기업 조회 뒤 이 값으로 덮어 쓴다.
 * 업력·종업원 수는 공공데이터 자동 값과 다르게 고친 경우에만 저장한다 (null 이면 매번 자동 값을 쓴다: 업력이 해마다 늘어나도록).
 * 제안서 준비 수준은 공고마다 달라 저장하지 않는다. React를 쓰지 않는다.
 */
import { CREDIT_GRADES } from "./evalscore";
import { TRUST_ITEMS } from "./trustscore";
import type { PatentEntry } from "./patents";
import { cleanCorpEdit, type CorpEdit } from "./corpEdit";
export * from "./corpEdit";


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


/**
 * 예전 화면은 업력 7년·종업원 25명·기술인력 4명·신용평가등급 BBB0 을 예시 값으로 미리 채워 두었고,
 * 고객이 그대로 저장하면 이 값이 실제 회사 값처럼 남았다 (2026-12-28 비비디그라운드 사례).
 * 기술인력 4명과 BBB0 이 함께 있고 업력·종업원 수도 비었거나 예시 값이면 예시 값을 저장한 것으로 보고 네 칸을 비운다.
 */
export function withoutSampleValues(p: BizProfile): BizProfile {
  const sample = p.techStaff === 4 && p.creditGrade === "BBB0" && (p.years === null || p.years === 7) && (p.employees === null || p.employees === 25);
  return sample ? { ...p, years: null, employees: null, techStaff: null, creditGrade: null } : p;
}
