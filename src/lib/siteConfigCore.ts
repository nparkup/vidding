/**
 * 사이트 설정의 모양과 기본값, 다듬기 규칙. 화면(src/lib/siteConfig.ts)과 중계 서버(worker/corp-lookup)가 같이 쓴다. React를 쓰지 않는다.
 */
import { PLANS } from "./plans";
import { TRIAL_ANALYSIS, TRIAL_LIMIT } from "./trialLimit";

/** 무료 체험 기본 건수를 바꿀 때 올린다. 관리자가 예전 기본값(3건)으로 저장해 둔 설정도 새 기본값(5건)을 따르게 한다 */
const TRIAL_REV = 2;

export interface SiteConfig {
  banner: { on: boolean; text: string; link: string; linkLabel: string; tone: "info" | "warn"; from: string; to: string };
  /** 월간 이용권 금액(VAT 포함)과 한 달 공고 예측·입찰 분석 건수 */
  pricing: { lite: number; standard: number; liteQuota: number; standardQuota: number; liteAnalysis: number; standardAnalysis: number };
  /** 무료 체험 공고 예측 건수 (누적) */
  trialLimit: number;
  /** 무료 체험 입찰 분석 건수 (누적) */
  trialAnalysis: number;
  /** 무료 체험 건수 기본값이 바뀐 판. 이보다 앞서 저장된 설정의 체험 건수는 버리고 새 기본값을 쓴다 (2 = 5건, 2026-12-30) */
  trialRev?: number;
  /** mybox: 내 공고 보관함. signupOpen: 신규 회원가입(이메일·간편) 받기 — 꺼져 있으면 서버가 가입을 거절하고 가입 화면은 안내만 보인다 (기본 꺼짐, 사용자 지시 2026-12-13) */
  features: { mybox: boolean; signupOpen: boolean };
  updatedAt?: string;
}

/** 관리자가 아직 아무것도 정하지 않았을 때의 값 (코드에 적힌 요금·체험 건수) */
export const DEFAULT_CONFIG: SiteConfig = {
  banner: { on: false, text: "", link: "", linkLabel: "", tone: "info", from: "", to: "" },
  pricing: {
    lite: PLANS[0].price, standard: PLANS[1].price,
    liteQuota: PLANS[0].quota ?? 50, standardQuota: PLANS[1].quota ?? 100,
    liteAnalysis: PLANS[0].analysis, standardAnalysis: PLANS[1].analysis,
  },
  trialLimit: TRIAL_LIMIT,
  trialAnalysis: TRIAL_ANALYSIS,
  trialRev: TRIAL_REV,
  features: { mybox: false, signupOpen: false },
};


/** 들어온 값을 안전한 범위로 다듬는다 */
export function normalizeConfig(raw: unknown): SiteConfig {
  const r = (raw ?? {}) as Partial<SiteConfig>;
  const d = DEFAULT_CONFIG;
  const num = (v: unknown, def: number, min: number, max: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : def; };
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const b = (r.banner ?? {}) as Partial<SiteConfig["banner"]>;
  const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const link = str(b.link, 300);
  // 입찰 분석 건수가 생기기 전(2026-12-02)에 저장된 설정은 공고 예측 건수도 새 기본값(라이트 50·스탠다드 100)을 쓴다
  const fresh = !!r.pricing && "liteAnalysis" in r.pricing;
  const trialFresh = Number(r.trialRev) >= TRIAL_REV;
  return {
    banner: {
      on: b.on === true, text: str(b.text, 200), link: /^(https:\/\/|\/)/.test(link) ? link : "", linkLabel: str(b.linkLabel, 30),
      tone: b.tone === "warn" ? "warn" : "info", from: date(b.from), to: date(b.to),
    },
    // 예전 모양(monthly·annualMonthly)으로 저장된 값은 버리고 기본값을 쓴다. 없앤 무제한 금액(unlimited)은 읽지 않는다
    pricing: {
      lite: num(r.pricing?.lite, d.pricing.lite, 1000, 10_000_000),
      standard: num(r.pricing?.standard, d.pricing.standard, 1000, 10_000_000),
      liteQuota: fresh ? num(r.pricing?.liteQuota, d.pricing.liteQuota, 1, 100_000) : d.pricing.liteQuota,
      standardQuota: fresh ? num(r.pricing?.standardQuota, d.pricing.standardQuota, 1, 100_000) : d.pricing.standardQuota,
      liteAnalysis: num(r.pricing?.liteAnalysis, d.pricing.liteAnalysis, 1, 100_000),
      standardAnalysis: num(r.pricing?.standardAnalysis, d.pricing.standardAnalysis, 1, 100_000),
    },
    // 체험 건수를 5건으로 올리기(2026-12-30) 전에 저장된 설정은 새 기본값을 쓰고, 그 뒤 관리자가 저장한 값은 그대로 따른다
    trialLimit: trialFresh ? num(r.trialLimit, d.trialLimit, 0, 50) : d.trialLimit,
    trialAnalysis: trialFresh ? num(r.trialAnalysis, d.trialAnalysis, 0, 50) : d.trialAnalysis,
    trialRev: TRIAL_REV,
    features: { mybox: r.features?.mybox === true, signupOpen: r.features?.signupOpen === true },
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : undefined,
  };
}
