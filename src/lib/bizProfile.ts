/**
 * 마이페이지 사업자정보설정에 저장하는 점수 계산 값 (사용자 요청 2026-12-01).
 * 회원 기록 members/{회원 ID}.json 의 biz 에 두고(worker ?account=biz), 입찰점수 예측이 기업 조회 뒤 이 값으로 덮어 쓴다.
 * 업력·종업원 수는 공공데이터 자동 값과 다르게 고친 경우에만 저장한다 (null 이면 매번 자동 값을 쓴다: 업력이 해마다 늘어나도록).
 * 제안서 준비 수준은 공고마다 달라 저장하지 않는다. React를 쓰지 않는다.
 */
import { CREDIT_GRADES } from "./evalscore";

export interface BizProfile {
  years: number | null;
  employees: number | null;
  techStaff: number | null;
  /** 직접 추가 실적 (억원, 입력한 글자 그대로) */
  perfEok: string;
  creditGrade: string | null;
  smallFirm: boolean | null;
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
  };
}
