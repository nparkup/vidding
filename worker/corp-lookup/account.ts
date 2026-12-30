/**
 * 회원 로그인 API (src/lib/account.ts). 모든 요청은 ?account=동작 이고, signup·login 을 빼면 Authorization: Bearer 회원 토큰이 있어야 한다.
 *
 * - POST signup   : 회원가입 (가입 정보 + 비밀번호) → 토큰. 같은 사업자번호로 여러 명이 가입할 수 있다(회원마다 회원 ID). 이미 로그인에 쓰는 이메일만 받지 않는다
 * - POST login    : 이메일(또는 사업자번호) + 비밀번호 → 30일 토큰. 사업자번호 로그인은 그 번호의 회원이 한 명일 때만
 * - GET  me       : 가입 정보, 이용권, 이번 기간 공고 예측 사용 건수 (무료 체험이면 체험 사용 공고)
 * - POST me       : 담당자·연락처·이메일·맞춤 조건·메일 수신 고치기
 * - POST password : 비밀번호 바꾸기 (다른 기기의 로그인은 모두 풀린다) → 새 토큰
 * - GET  ping     : 화면을 쓰고 있다는 신호 (서버 쪽 미사용 만료를 미룬다)
 * - GET  sessions : 지금 로그인된 기기 목록. POST sessions { id | others: true, password } 로 하나 또는 이 기기를 뺀 전부를 끊는다 (sessions.ts)
 * - POST use      : 공고 예측 1건 사용 { k: "nara:공고ID" | "apt:입찰번호" | "nuri:공고번호-차수", title }. 유료면 이용권 월 건수에서, 아니면 무료 체험에서 뺀다.
 *                   이미 쓴 공고는 다시 빼지 않는다
 * - GET  mybox / POST mybox : 내 서류함 (담은 공고 목록)
 * - GET  pred&k= / POST pred : 입찰점수 예측 결과 저장·불러오기 (predsave.ts)
 * - POST biz      : 마이페이지 사업자정보설정. 점수 계산에 쓰는 값(src/lib/bizProfile.ts, 특허 목록 포함)을 회원 기록 biz 에 저장 (GET me 의 member.biz 로 돌려준다)
 * - GET  history  : 마이페이지 내역. 이용권(구매) 기록과 결제·환불 내역, 지난 기간별 공고 예측 사용 공고, 무료 체험 사용 공고
 * - POST withdraw : 회원 탈퇴 { password, mode: "now" | "scheduled", reason }. 남은 이용권이 있으면 scheduled 로
 *                   이용권 마지막 날까지 쓰고 다음 날 지울 수 있다(다음 결제 없음). now 는 바로 지우고 남은 기간은 환불하지 않는다
 * - POST withdraw-cancel : 탈퇴 예약 취소
 * - oauth-providers·oauth-start·oauth-redeem·oauth-signup·oauth-unlink : 간편 로그인(네이버·카카오·구글, oauth.ts). 제공자 복귀 주소는 {worker}/oauth/{제공자} (handleOAuthCallback)
 * - GET  checkout : 이용권 구매 화면 자료. 결제 준비 여부(포트원 키), 지금 이용권, 이용권별 금액과 결제하면 바뀔 이용 기간(src/lib/purchase.ts)
 * - POST checkout : 주문 만들기 { plan } → 주문 번호(포트원 paymentId)·금액·주문명·상점 아이디·채널 키. 금액은 서버의 페이지 설정 값으로 정한다 (orders/{주문 번호}.json)
 * - POST confirm  : 결제 확인 { paymentId }. 포트원 결제 단건 조회로 '결제 완료(PAID)'이고 금액이 주문 금액과 같을 때만
 *                   결제 기록(billing/)을 이용 중으로 바꾸고 결제 내역에 적는다. 같은 주문을 다시 보내면 처리된 결과를 돌려준다
 * - POST sub-start {plan, amount, agree, mode} → 포트원 카드 등록창 값(발급 번호·고객 ID). POST sub {billingKey} → 빌링키 확인 후 정기결제 시작(첫 달 청구) 또는 카드 교체.
 *   POST sub-cancel·sub-resume·sub-plan {plan} : 해지(다음 결제부터)·해지 되돌리기·다음 결제부터 이용권 변경. 매월 청구는 예약 작업 (subscription.ts)
 *   한 달씩 직접 구매(checkout POST·confirm)는 예전 주문 처리를 위해 남겨 두었고 화면은 정기결제만 쓴다 (사용자 결정 2026-12-30)
 *   결제대행사(나이스페이먼츠·NHN KCP 등)는 포트원 관리자 콘솔의 채널로 고른다. 대행사를 바꿔도 코드는 그대로이고 채널 키만 바꾼다
 *
 * 비밀번호는 PBKDF2-SHA256(10만 번, 사업자번호마다 다른 16바이트 salt)으로 만든 값만 저장한다. 원문은 어디에도 남기지 않는다.
 * 토큰 서명 키는 Worker 비밀값 MEMBER_SECRET, 없으면 처음 쓸 때 R2 config/auth-key.json 에 무작위로 만들어 둔다 (R2는 공개되지 않는다).
 *
 * 회원 ID: 한 사업자번호의 첫 회원(예전 회원 모두)은 사업자번호 그대로, 같은 번호로 더 가입한 회원은 '사업자번호-8자리'(memberId).
 * 아래 {회원 ID} 파일은 회원마다 따로다. 무료 체험(trial/)도 회원 ID마다 체험 건수(기본 5건, 2026-12-30) (사용자 결정 2026-11-30).
 * 첫 회원의 trial/{사업자번호}.json 은 로그인 없이 쓰는 ?trial= 과 같은 파일.
 *
 * R2 저장 위치
 * - members/{회원 ID}.json          : 가입 정보(id, bizno) + auth { email, pw: { i, s, h }, ver, setAt, lastLogin, temp }
 * - auth/email/{이메일 해시}.json    : 로그인 이메일 → { id: 회원 ID, bizno } (예전 색인은 bizno 만)
 * - auth/fail/{해시}.json          : 비밀번호 시도 횟수 (회원마다 15분에 5번 넘으면 15분 잠금). 평소에는 Metrics 저장소가 세고, 안 될 때만 여기에 센다
 * - billing/{회원 ID}.json          : 결제 기록 (이용권은 회원 ID마다)
 * - usage/{회원 ID}/{기간 시작일}.json : 유료 이용권 공고 예측 사용 공고
 * - trial/{회원 ID}.json            : 무료 체험 사용 공고
 * - usage-a/{회원 ID}/{기간 시작일}.json, trial-a/{회원 ID}.json : 입찰 분석 조회(기관·공고·낙찰 업체) 사용 기록 (이용권 한 달·무료 체험 누적)
 * - mybox/{회원 ID}.json            : 내 서류함
 * - pred/m/{회원 ID}/…, pred/c/…     : 입찰점수 예측 저장 결과 (predsave.ts, 마감일 기준 3개월 보관)
 * - withdraw/pending/{회원 ID}.json : 탈퇴 예약 (on = 마지막 이용일). 매일 0시 10분(한국) 예약 작업과 로그인·관리자 목록이 지난 예약을 처리한다
 * - withdraw/done/{회원 ID}.json    : 탈퇴한 회원 기록 (회사명·사업자번호·탈퇴 방식·날짜만. 담당자·연락처·이메일은 남기지 않는다). 5년 뒤 지운다
 * - orders/{주문 번호}.json       : 온라인 결제 주문 (회원 ID, 이용권, 금액, 상태 ready·done·failed, 승인 결과)
 * - retain/billing/{삭제일}-{사업자번호}-{시각}.json : 탈퇴한 회원의 결제 기록 (전자상거래법 5년 보존, backup.ts purgeRetained 가 지운다)
 */
import { normalizeBizno, validBizno } from "../../src/lib/corpLookup";
import { kstToday, limitOf, passLastDay, type BillingLike, type LimitInfo, type UsageKind, type WithdrawInfo } from "../../src/lib/usagePeriod";
import { checkAdmin, readSiteConfig, type AdminBucket } from "./admin";
import { TRIAL_LIMIT_ENABLED } from "../../src/lib/trialLimit";
import { clearTry, overLimit, sameText, takeDaily, takeTry, turnstileCheck, type RateLimiter } from "./security";
import type { MetricsNs } from "./metrics";
import { endMemberSessions, endSession, listSessions, MEMBER_IDLE_MS, openSession, sessionAlive } from "./sessions";
import { weakPassword } from "./pwcheck";
import { BILLING_RETAIN_YEARS, PRIVACY_VERSION } from "../../src/lib/privacy";
import { TERMS_VERSION } from "../../src/lib/terms";
import { pwProblem } from "../../src/lib/password";
import { cleanBizProfile } from "../../src/lib/bizProfile";
import { assessKey } from "../../src/lib/awards/assessShard";
import { cleanIndustries, cleanRegions } from "../../src/lib/mailPrefs";
import { BUY_PLANS, ORDER_ID, isBuyPlan, purchasePlan, type BuyPlanId } from "../../src/lib/purchase";
import { createOrder, orderKey, orderView, payReady, settleOrder, settlePending, type PayEnv } from "./payments";
import { cancelSub, finishIssue, readSub, resumeSub, setNextPlan, startIssue, subView } from "./subscription";
import { planName } from "../../src/lib/plans";
import { deleteMemberPredictions, handlePred, PRED_MAX_BYTES, type PredBucket } from "./predsave";
import {
  authorizeUrl, bindHash, callbackUrl, codeKey, deleteSocialIndex, enabledProviders, fetchProfile, isProvider, kakaoUnlink, oauthCookie, oauthCookieOf, PROVIDER_NAME, randomId,
  ONE_ONLY, otherLinked, redirect, safeBack, safeNext, sameBrowser, socialKey, socialOf, socialView, stateKey, validId, type OAuthCode, type OAuthEnv, type OAuthState, type SocialProfile,
} from "./oauth";
import { addVerified, indexCombos, matchMembers, sweepCombos, type ComboSign } from "./identity";

export interface AccountEnv extends PayEnv, OAuthEnv {
  /**
   * 로그인 쿠키를 쓰는 사이트 도메인 (예: bidmatrix.co.kr). 화면 주소(Origin)와 이 서버 주소가 둘 다 이 도메인 아래일 때만
   * 토큰을 HttpOnly 쿠키(__Host-bm_s)로 주고 응답 본문에는 싣지 않는다. 아니면(github.io ↔ workers.dev) 예전처럼 본문 토큰
   */
  COOKIE_SITE?: string;
  AWARDS?: AdminBucket;
  /** 비밀번호 시도·회원별 하루 저장 한도 (security.ts takeTry·takeDaily) */
  METRICS?: MetricsNs;
  /** 회원별 분당 저장 한도 */
  RL_API?: RateLimiter;
  MEMBER_SECRET?: string;
  /** Turnstile 비밀 키 (선택). 있으면 가입·로그인에서 로봇 확인 */
  TURNSTILE_SECRET?: string;
  /** 관리자 토큰 확인용 (admin.ts checkAdmin) */
  ADMIN_ID?: string;
  ADMIN_PASSWORD?: string;
  /* 포트원 결제 키 PORTONE_* 는 PayEnv (payments.ts) */
}

type Json = (body: unknown, status?: number, extra?: Record<string, string>) => Response;

export interface PwHash { i: number; s: string; h: string }
/** pw 가 없으면 간편 로그인(네이버·카카오·구글)으로만 가입한 회원 (oauth.ts) */
export interface MemberAuth { email: string; pw?: PwHash; ver: number; setAt: string; lastLogin?: string; temp?: boolean; /** 임시 비밀번호로 로그인할 수 있는 마지막 시각 */ tempUntil?: string; /** 60일 비밀번호 변경 안내에서 '연장'을 누른 시각 (이때부터 다시 60일) */ pwLater?: string }
type Rec = Record<string, unknown> & { id?: string; bizno?: string; email?: string; status?: string; auth?: MemberAuth };

/** 회원 ID 모양: 사업자번호 10자리, 같은 번호의 두 번째 회원부터는 뒤에 -8자리 */
export const MEMBER_ID = /^\d{10}(?:-[0-9a-f]{8})?$/;
/** 회원 ID (예전 회원은 id 가 없어 사업자번호) */
export const memberId = (rec: { id?: unknown; bizno?: unknown }) => String(rec.id || rec.bizno || "");
/** 이메일 색인이 가리키는 회원 ID */
/** 관리자 설정 features.signupOpen 이 꺼져 있을 때 (기존 회원 로그인·관리자 직접 등록은 그대로) */
const SIGNUP_CLOSED = "지금은 신규 회원가입을 받지 않습니다. 이미 가입하신 분은 로그인해 주세요.";
const idOfIndex = (x: { id?: string; bizno?: string } | null) => String(x?.id || x?.bizno || "");

/** 같은 사업자번호로 가입한 회원 파일 (첫 회원 + 더 가입한 회원) */
export async function membersOfBizno(bucket: AdminBucket, bizno: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: `members/${bizno}`, cursor, limit: 1000 });
    for (const o of r.objects) if (new RegExp(`^members/${bizno}(?:-[0-9a-f]{8})?\\.json$`).test(o.key)) keys.push(o.key);
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && keys.length < 1000);
  return keys;
}

/** 새 회원 ID: 그 사업자번호로 처음이면 사업자번호, 아니면 비어 있는 '사업자번호-8자리' */
/**
 * 사업자등록번호 변경 (사용자 요청 2026-12-02): 유료 이용권을 이용 중인 회원만, 한국 날짜 기준 한 달에 한 번.
 * 회원 ID·파일 위치는 그대로 두고 회원 기록의 bizno 만 바꾼다. 바꾼 회원은 bizmove/{새 번호}.json 에 회원 ID를 남겨
 * 새 번호로도 로그인되게 한다 (예전 번호로는 더 이상 로그인되지 않는다).
 */
export const kstMonth = (d = new Date()) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 7);
export interface BiznoChange { from: string; to: string; at: string }
export const biznoLogOf = (rec: Record<string, unknown>) => (Array.isArray(rec.biznoLog) ? (rec.biznoLog as BiznoChange[]) : []);
/** 이번 달(한국 날짜)에 이미 바꿨는지 */
export const biznoChangedThisMonth = (rec: Record<string, unknown>) => biznoLogOf(rec).some((c) => kstMonth(new Date(c.at)) === kstMonth());
/** 다음 달 1일 (YYYY-MM-01) */
export const nextMonthStart = () => { const [y, m] = kstMonth().split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };

/** 사업자번호로 로그인할 수 있는 회원 ID (지금 기록의 bizno 가 그 번호인 회원만) */
async function loginIdsOfBizno(bucket: AdminBucket, bizno: string): Promise<string[]> {
  const moved = (await readJson<{ ids?: string[] }>(bucket, `bizmove/${bizno}.json`))?.ids ?? [];
  const ids = [...(await membersOfBizno(bucket, bizno)).map((k) => k.slice(8, -5)), ...moved.filter((x) => MEMBER_ID.test(x))];
  const out: string[] = [];
  for (const id of [...new Set(ids)]) {
    const r = await readJson<Rec>(bucket, `members/${id}.json`);
    if (r && String(r.bizno ?? "") === bizno) out.push(id);
  }
  return out;
}

async function newMemberId(bucket: AdminBucket, bizno: string): Promise<string> {
  if (!(await bucket.get(`members/${bizno}.json`))) return bizno;
  for (;;) {
    const id = `${bizno}-${hex(crypto.getRandomValues(new Uint8Array(4)))}`;
    if (!(await bucket.get(`members/${id}.json`))) return id;
  }
}

/** 간편 로그인을 시작한 브라우저가 아닐 때 (oauth.ts sameBrowser) */
const OTHER_BROWSER = "다른 창이나 다른 브라우저에서 시작한 간편 로그인입니다. 이 브라우저에서 처음부터 다시 시도해 주세요.";
const SESSION_MS = 30 * 86400_000;
/** 임시 비밀번호(관리자 발급·관리자 등록)를 쓸 수 있는 기간 */
export const TEMP_PW_DAYS = 7;
const tempUntil = () => new Date(Date.now() + TEMP_PW_DAYS * 86400_000).toISOString();
const PBKDF2_ITER = 100_000;
const MAX_FAIL = 5;
const LOCK_MS = 15 * 60_000;
const noStore = { "Cache-Control": "no-store" };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * 새 회원의 토큰 판 번호. 1부터 시작하지 않고 가입 시각(2024년부터 초, 9자리)으로 정한다:
 * 탈퇴한 뒤 같은 사업자번호로 다른 사람이 가입하면 회원 ID가 같아, 예전 회원의 남은 토큰(30일)이 새 회원 것으로 통하는 일을 막는다
 */
const newVer = () => Math.floor((Date.now() - Date.UTC(2024, 0, 1)) / 1000);

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const sha = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

/** 사정율 표본 샤드(R2 assess/xx.json) 메모: 같은 인스턴스에서 10분 동안 다시 읽지 않는다 */
const assessMemo = new Map<string, { at: number; data: Record<string, unknown> }>();

const readJson = async <T = Rec>(bucket: AdminBucket, key: string): Promise<T | null> => {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as T; } catch { return null; }
};
const putJson = (bucket: AdminBucket, key: string, v: unknown) => bucket.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });

export const normEmail = (e: string) => e.trim().toLowerCase();
export const emailKey = async (email: string) => `auth/email/${await sha(`bidmate-email:${normEmail(email)}`)}.json`;

export async function hashPassword(pw: string, iter = PBKDF2_ITER, salt?: Uint8Array): Promise<PwHash> {
  const s = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: s, iterations: iter }, key, 256);
  return { i: iter, s: hex(s), h: hex(bits) };
}

/** 비밀번호 확인이 필요한 동작(탈퇴·사업자번호 변경): 간편 가입으로 비밀번호가 없는 회원은 로그인 토큰으로 갈음한다 */
async function pwOk(rec: Rec, pw: string): Promise<boolean> {
  return rec.auth?.pw ? checkPassword(pw, rec.auth.pw) : !!rec.auth;
}

async function checkPassword(pw: string, h: PwHash): Promise<boolean> {
  const x = await hashPassword(pw, h.i, unhex(h.s));
  return same(x.h, h.h);
}

const same = sameText;

/** 없는 아이디로 로그인해도 비밀번호 계산을 똑같이 해서 응답 시간으로 가입 여부를 알 수 없게 한다 */
const DUMMY_PW: PwHash = { i: PBKDF2_ITER, s: "00".repeat(16), h: "00".repeat(32) };

/** 토큰 서명 키 */
let keyCache: CryptoKey | null = null;
async function signKey(env: AccountEnv, bucket: AdminBucket): Promise<CryptoKey> {
  if (keyCache) return keyCache;
  let secret = env.MEMBER_SECRET && env.MEMBER_SECRET.length >= 16 ? env.MEMBER_SECRET : "";
  if (!secret) {
    const cur = await readJson<{ key?: string }>(bucket, "config/auth-key.json");
    secret = cur?.key ?? "";
    if (!/^[0-9a-f]{64}$/.test(secret)) {
      secret = hex(crypto.getRandomValues(new Uint8Array(32)));
      await putJson(bucket, "config/auth-key.json", { key: secret, createdAt: new Date().toISOString() });
    }
  }
  keyCache = await crypto.subtle.importKey("raw", enc.encode(`bidmate-member:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return keyCache;
}

/** 맞춤 공고 메일 수신 거부 링크 서명 (mailing.ts). 로그인 없이 그 회원의 수신 동의만 끌 수 있다 */
export async function mailOffSig(env: AccountEnv, bucket: AdminBucket, id: string): Promise<string> {
  return hex(await crypto.subtle.sign("HMAC", await signKey(env, bucket), enc.encode(`mailoff.${id}`))).slice(0, 32);
}

/** 같은 사람 찾기 색인(identity.ts) 파일 이름 서명. 토큰 서명 키를 같이 쓴다 */
export const comboSigner = (env: { MEMBER_SECRET?: string }, bucket: AdminBucket): ComboSign =>
  async (t: string) => hex(await crypto.subtle.sign("HMAC", await signKey(env as AccountEnv, bucket), enc.encode(`combo.${t}`)));
/** 회원 한 명의 이름·연락처·이메일 조합을 색인에 적는다 (실패해도 가입·수정은 그대로) */
export const indexMember = (env: { MEMBER_SECRET?: string }, bucket: AdminBucket, id: string, rec: Rec) =>
  indexCombos(bucket, comboSigner(env, bucket), id, rec).catch(() => 0);
/** 매시 예약 작업: 예전 회원까지 조금씩 색인에 채운다 */
export const sweepMemberCombos = (env: { MEMBER_SECRET?: string }, bucket: AdminBucket) =>
  sweepCombos(bucket, comboSigner(env, bucket), (key) => readJson(bucket, key));

/** 새 로그인: 서버 세션 목록에 적고 그 번호가 든 토큰을 만든다. 이 브라우저가 쓰던 예전 로그인은 끊는다 */
async function sign(env: AccountEnv, bucket: AdminBucket, id: string, ver: number, req: Request) {
  const old = await parseToken(tokenOf(req), env, bucket);
  if (old) await endSession(env.METRICS, old.id, old.sid);
  const exp = Date.now() + SESSION_MS;
  const sid = hex(crypto.getRandomValues(new Uint8Array(16)));
  await openSession(env.METRICS, id, sid, req, SESSION_MS, MEMBER_IDLE_MS);
  const body = `m2.${id}.${exp}.${ver}.${sid}`;
  const sig = hex(await crypto.subtle.sign("HMAC", await signKey(env, bucket), enc.encode(body)));
  return { token: `${body}.${sig}`, exp };
}

/** 서명과 기한이 맞는 토큰의 내용. 서버에서 끊은 로그인인지는 여기서 보지 않는다 */
async function parseToken(token: string, env: AccountEnv, bucket: AdminBucket): Promise<{ id: string; ver: number; sid: string } | null> {
  const m = /^(m2\.(\d{10}(?:-[0-9a-f]{8})?)\.(\d{10,16})\.(\d{1,9})\.([0-9a-f]{32}))\.([0-9a-f]{64})$/.exec(token);
  if (!m || Number(m[3]) < Date.now()) return null;
  const sig = hex(await crypto.subtle.sign("HMAC", await signKey(env, bucket), enc.encode(m[1])));
  return same(sig, m[6]) ? { id: m[2], ver: Number(m[4]), sid: m[5] } : null;
}

/** 토큰이 맞으면 그 회원 가입 정보 (로그아웃했거나, 비밀번호를 바꿨거나, 탈퇴·이용 정지했으면 null) */
export async function memberOfToken(token: string, env: AccountEnv, bucket: AdminBucket): Promise<Rec | null> {
  const t = await parseToken(token, env, bucket);
  if (!t) return null;
  const [rec, alive] = await Promise.all([readJson(bucket, `members/${t.id}.json`), sessionAlive(env.METRICS, t.id, t.sid)]);
  if (!alive || !rec?.auth || rec.auth.ver !== t.ver || rec.status === "suspended") return null;
  if (await finishIfDue(bucket, rec)) return null;
  return rec;
}

/** 탈퇴 예약 마지막 이용일이 지났으면 지금 탈퇴 처리한다. 처리했으면 true */
export async function finishIfDue(bucket: AdminBucket, rec: Rec | null, today = kstToday()): Promise<boolean> {
  const w = rec?.withdraw as WithdrawInfo | undefined;
  if (!rec || w?.mode !== "scheduled" || !w.on || today <= w.on) return false;
  await finishWithdraw(bucket, rec, "scheduled", w.reason, w.requestedAt);
  return true;
}

/**
 * 탈퇴 처리: 가입 정보·로그인 계정·서류함·결제 기록을 지운다. 무료 체험 사용 기록(trial/)은 남긴다(다시 가입해도 체험 건수가 새로 생기지 않게).
 * withdraw/done/ 에는 회사명·사업자번호·방식·날짜만 남긴다.
 */
export async function finishWithdraw(bucket: AdminBucket, rec: Rec, mode: "now" | "scheduled" | "admin", reason?: string, requestedAt?: string) {
  const bizno = String(rec.bizno);
  const id = memberId(rec);
  const billing = await readJson<BillingLike>(bucket, `billing/${id}.json`);
  const today = kstToday();
  const last = passLastDay(billing, today);
  const done = {
    id, bizno, company: String(rec.company ?? ""), mode, at: new Date().toISOString(), requestedAt: requestedAt ?? new Date().toISOString(),
    joinedAt: rec.joinedAt ?? null, plan: billing?.plan || null,
    passEnd: mode === "scheduled" ? ((rec.withdraw as WithdrawInfo | undefined)?.on ?? last) : last,
    // 바로 탈퇴했는데 이용권 기간이 남아 있었으면 그 마지막 날 (환불 없음)
    forfeit: mode !== "scheduled" && last && last >= today ? last : null,
    reason: reason || undefined,
  };
  const deleteAfter = new Date(Date.now() + BILLING_RETAIN_YEARS * 365.25 * 86400e3).toISOString();
  await putJson(bucket, `withdraw/done/${id}.json`, { ...done, deleteAfter });
  // 결제 기록은 전자상거래법상 5년 보존: 회원 정보와 떼어 retain/billing/ 으로 옮기고 5년 뒤 지운다 (backup.ts purgeRetained)
  if (billing) {
    await putJson(bucket, `retain/billing/${deleteAfter.slice(0, 10).replace(/-/g, "")}-${id}-${Date.now()}.json`, {
      id, bizno, company: done.company, withdrawnAt: done.at, deleteAfter, reason: "전자상거래법 대금결제 기록 5년 보존", billing,
    });
  }
  await deleteAccountData(bucket, rec, id);
  await bucket.delete(`members/${id}.json`);
  await bucket.delete(`billing/${id}.json`);
  await bucket.delete(`withdraw/pending/${id}.json`);
  return done;
}

/** 매일 예약 작업: 마지막 이용일이 지난 탈퇴 예약을 처리한다 */
export async function processDueWithdrawals(bucket: AdminBucket, today = kstToday()): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "withdraw/pending/", cursor, limit: 1000 });
    for (const o of r.objects) {
      const p = await readJson<{ id?: string; bizno?: string; on?: string }>(bucket, o.key);
      const pid = idOfIndex(p);
      if (!pid || !p?.on || today <= p.on) continue;
      const rec = await readJson(bucket, `members/${pid}.json`);
      if (!rec) { await bucket.delete(o.key); continue; }
      if (await finishIfDue(bucket, rec, today)) n++;
      else if (!(rec.withdraw as WithdrawInfo | undefined)) await bucket.delete(o.key);
    }
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return n;
}

/** 탈퇴 예약 취소 (회원 또는 관리자) */
export async function cancelWithdraw(bucket: AdminBucket, rec: Rec): Promise<Rec> {
  const next: Rec = { ...rec };
  delete next.withdraw;
  await putJson(bucket, `members/${memberId(rec)}.json`, next);
  await bucket.delete(`withdraw/pending/${memberId(rec)}.json`);
  return next;
}

/** 비밀번호 변경 안내 주기 (사용자 요청 2026-12-28: 60일이 지나면 변경 또는 연장을 고르게 한다) */
export const PW_AGE_DAYS = 60;
/** 비밀번호를 정한(바꾼) 지 60일이 지났고 연장한 지도 60일이 지났으면 true. 간편 가입으로 비밀번호가 없는 회원과 임시 비밀번호는 제외 */
export function pwDue(rec: Rec, now = Date.now()): boolean {
  const a = rec.auth as MemberAuth | undefined;
  if (!a?.pw || a.temp) return false;
  const t = (v?: string) => { const n = v ? Date.parse(v) : NaN; return Number.isFinite(n) ? n : 0; };
  const base = Math.max(t(a.setAt) || t(String(rec.joinedAt ?? "")), t(a.pwLater));
  return !!base && now - base >= PW_AGE_DAYS * 86_400_000;
}

/** 화면에 돌려줄 가입 정보 (비밀번호 해시·관리 메모는 빼고) */
export function publicMember(rec: Rec) {
  const { auth, memo: _memo, social: _social, limit, ...rest } = rec;
  void _memo; void _social;
  // 이용 한도에 붙은 관리자 메모도 회원에게 보내지 않는다
  const { memo: _limitMemo, ...lim } = (limit ?? {}) as Record<string, unknown>;
  void _limitMemo;
  return { ...rest, ...(limit ? { limit: lim } : {}), id: memberId(rec), social: socialView(rec), login: auth ? { email: auth.email, lastLogin: auth.lastLogin ?? null, temp: !!auth.temp, ...(auth.tempUntil ? { tempUntil: auth.tempUntil } : {}), hasPassword: !!auth.pw, ...(auth.pw ? { pwAt: auth.setAt } : {}), ...(pwDue(rec) ? { pwDue: true } : {}) } : null };
}

/** 관리자 화면용: 비밀번호 해시만 빼고 로그인 여부를 붙인다 */
export function adminMember(rec: Rec) {
  const { auth, social: _social, ...rest } = rec;
  void _social;
  return { ...rest, id: memberId(rec), social: socialView(rec), login: auth ? { email: auth.email, setAt: auth.setAt, lastLogin: auth.lastLogin ?? null, temp: !!auth.temp, ...(auth.tempUntil ? { tempUntil: auth.tempUntil } : {}), hasPassword: !!auth.pw } : null };
}

/** 로그인 이메일 색인을 옮긴다. 다른 회원이 쓰는 이메일이면 false */
export async function moveEmail(bucket: AdminBucket, id: string, from: string | undefined, to: string): Promise<boolean> {
  const nk = await emailKey(to);
  const owner = idOfIndex(await readJson<{ id?: string; bizno?: string }>(bucket, nk));
  if (owner && owner !== id) {
    // 탈퇴 등으로 주인이 없어진 색인은 새로 쓴다
    const still = await readJson(bucket, `members/${owner}.json`);
    if (still?.auth && normEmail(still.auth.email) === normEmail(to)) return false;
  }
  await putJson(bucket, nk, { id, bizno: id.slice(0, 10) });
  if (from && normEmail(from) !== normEmail(to)) {
    const ok = await emailKey(from);
    const cur = await readJson<{ id?: string; bizno?: string }>(bucket, ok);
    if (idOfIndex(cur) === id) await bucket.delete(ok);
  }
  return true;
}

/** 관리자 화면: 임시 비밀번호 발급 (회원이 로그인하면 바꾸라고 안내한다). 다른 기기 로그인은 풀린다 */
export async function issueTempPassword(bucket: AdminBucket, id: string): Promise<{ temp: string } | { error: string }> {
  const rec = await readJson(bucket, `members/${id}.json`);
  if (!rec) return { error: "가입 정보가 없습니다." };
  const email = rec.auth?.email ?? String(rec.email ?? "");
  if (!EMAIL.test(email)) return { error: "회원 이메일이 없어 로그인 계정을 만들 수 없습니다. 이메일부터 저장해 주세요." };
  const temp = makeTempPassword();
  if (!(await moveEmail(bucket, id, rec.auth?.email, email))) return { error: "이 이메일은 다른 회원이 로그인에 쓰고 있습니다." };
  rec.auth = { email: normEmail(email), pw: await hashPassword(temp), ver: rec.auth ? rec.auth.ver + 1 : newVer(), setAt: new Date().toISOString(), lastLogin: rec.auth?.lastLogin, temp: true, tempUntil: tempUntil() };
  await putJson(bucket, `members/${id}.json`, rec);
  return { temp };
}

/** 임시 비밀번호: 헷갈리는 글자(0·O·1·l·I)를 뺀 영문+숫자+특수문자 10자 */
export function makeTempPassword(): string {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789!@#$%*?";
  let temp = "";
  while (pwProblem(temp)) temp = Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) => abc[x % abc.length]).join("");
  return temp;
}

/**
 * 관리자 화면: 회원 직접 등록. 회원가입과 같은 항목(회사명·사업자등록번호·담당자·연락처·이메일·맞춤 조건)을 받고
 * 로그인 계정도 같이 만든다. 비밀번호를 비워 두면 임시 비밀번호를 만들어 한 번만 돌려준다(저장은 해시만).
 * mustChange 면 회원이 로그인했을 때 비밀번호를 바꾸라고 안내한다(임시 비밀번호는 늘 안내).
 */
export async function createMemberByAdmin(bucket: AdminBucket, body: Record<string, unknown>): Promise<{ rec: Rec; temp?: string } | { error: string; status: number }> {
  const bizno = normalizeBizno(s(body.bizno, 20));
  if (!validBizno(bizno)) return { error: "올바른 사업자등록번호가 아닙니다. 숫자 10자리를 다시 확인해 주세요.", status: 400 };
  const email = normEmail(s(body.email, 120));
  if (!EMAIL.test(email)) return { error: "이메일 주소를 확인해 주세요. 로그인 아이디로 씁니다.", status: 400 };
  const m: Rec = {
    company: s(body.company, 100), bizno, name: s(body.name, 40), email, phone: s(body.phone, 30),
    licenses: list(body.licenses, 40), regions: list(body.regions, 20), size: s(body.size, 40), keywords: s(body.keywords, 200),
    agreePrivacy: body.agreePrivacy === true, agreeMail: body.agreeMail === true, plan: s(body.plan, 20),
    status: body.status === "suspended" ? "suspended" : "active", memo: s(body.memo, 1000),
  };
  if (!m.company || !m.name || !m.phone) return { error: "사업자명, 담당자 이름, 연락처를 입력해 주세요.", status: 400 };
  let pw = String(body.password ?? "");
  let temp: string | undefined;
  if (!pw) pw = temp = makeTempPassword();
  const bad = pwProblem(pw) || (temp ? "" : await weakPassword(pw, { email, bizno, phone: s(body.phone, 30) }));
  if (bad) return { error: bad, status: 400 };
  // 같은 사업자번호로 이미 회원이 있으면 새 회원 ID로 따로 만든다
  const id = await newMemberId(bucket, bizno);
  const key = `members/${id}.json`;
  if (!(await moveEmail(bucket, id, undefined, email))) return { error: "이 이메일은 다른 회원이 로그인에 쓰고 있습니다.", status: 409 };
  const now = new Date().toISOString();
  const rec: Rec = { ...(id !== bizno ? { id } : {}), ...m, joinedAt: now, createdBy: "admin", auth: { email, pw: await hashPassword(pw), ver: newVer(), setAt: now, temp: !!temp || body.mustChange === true, ...(temp || body.mustChange === true ? { tempUntil: tempUntil() } : {}) } };
  await putJson(bucket, key, rec);
  return { rec, temp };
}

/** 탈퇴: 로그인 색인·서류함도 지운다 */
export async function deleteAccountData(bucket: AdminBucket, rec: Rec | null, id: string) {
  if (rec?.auth?.email) {
    const k = await emailKey(rec.auth.email);
    const cur = await readJson<{ id?: string; bizno?: string }>(bucket, k);
    if (idOfIndex(cur) === id) await bucket.delete(k);
  }
  await deleteSocialIndex(bucket, rec ?? {}, id).catch(() => undefined);
  await bucket.delete(`mybox/${id}.json`);
  await bucket.delete(`bizcorp/${id}.json`);
  await deleteMemberPredictions(bucket as unknown as PredBucket, id).catch(() => undefined);
  // 이용내역: 같은 사업자번호로 나중에 가입한 사람에게 예전 회원의 기록이 보이지 않게 지운다. 주문 원본(orders/)은 결제 기록이라 남기고 회원별 색인만 지운다
  for (const p of [`usage/${id}/`, `usage-a/${id}/`, `orders-m/${id}/`]) {
    let cursor: string | undefined;
    do {
      const r = await bucket.list({ prefix: p, cursor, limit: 1000 });
      for (const o of r.objects) await bucket.delete(o.key);
      cursor = r.truncated ? r.cursor : undefined;
    } while (cursor);
  }
  // 무료 체험은 중복 사용을 막으려고 공고 번호만 남기고 공고명은 뺀다
  for (const k of [`trial/${id}.json`, `trial-a/${id}.json`]) {
    const t = await readJson<{ used?: UseEntry[] } & Record<string, unknown>>(bucket, k);
    if (t?.used?.length) await putJson(bucket, k, { ...t, used: t.used.map(({ title: _t, ...e }) => { void _t; return e; }) });
  }
  // 번호를 바꾼 회원의 로그인 색인
  for (const c of biznoLogOf(rec ?? {})) {
    const k = `bizmove/${c.to}.json`;
    const ids = (await readJson<{ ids?: string[] }>(bucket, k))?.ids;
    if (!ids?.includes(id)) continue;
    const left = ids.filter((x) => x !== id);
    if (left.length) await putJson(bucket, k, { ids: left }); else await bucket.delete(k);
  }
}

/**
 * 이번 기간 사용 현황. 한도는 요금제 기본 한도, 관리자가 정한 회원별 개별 한도(rec.limit)가 있으면 그 값.
 * used = 이 회원이 분석한 공고만, count = 한도에 세는 건수, all = 파일에 저장된 전부.
 * 유료 이용권·무료 체험 모두 회원 ID마다 따로 센다.
 */
/** 사용 기록 위치: 공고 예측은 usage/·trial/, 입찰 분석은 usage-a/·trial-a/ */
export const USAGE_DIR: Record<UsageKind, { paid: string; trial: string }> = { predict: { paid: "usage", trial: "trial" }, analysis: { paid: "usage-a", trial: "trial-a" } };
/** 세는 항목 키: 공고 예측은 공고, 입찰 분석은 기관(agency:)·공고(bid:)·낙찰 업체(corp:) */
export const USE_KEY: Record<UsageKind, RegExp> = { predict: /^(nara|apt|nuri|d2b):[A-Za-z0-9._-]{1,60}$/, analysis: /^(agency|bid|corp):[A-Za-z0-9._-]{1,60}$/ };

async function usageOf(bucket: AdminBucket, rec: Rec, kind: UsageKind = "predict") {
  const id = memberId(rec);
  const dir = USAGE_DIR[kind];
  const [billing, cfg] = await Promise.all([readJson(bucket, `billing/${id}.json`), readSiteConfig(bucket)]);
  const lim = limitOf(billing as Parameters<typeof limitOf>[0], cfg.pricing, kind === "analysis" ? cfg.trialAnalysis : cfg.trialLimit, rec.limit, undefined, kind);
  if (lim.tier !== "trial" && lim.period) {
    const period = lim.period;
    const u = await readJson<{ used?: UseEntry[] }>(bucket, `${dir.paid}/${id}/${period.from}.json`);
    const all = uniqUse(u?.used ?? []);
    return { mode: "paid" as const, kind, plan: lim.tier, quota: lim.quota, base: lim.base, custom: lim.custom, admin: !!lim.admin, period, end: String(billing?.end ?? ""), used: all, count: charged(all), all, key: `${dir.paid}/${id}/${period.from}.json`, rest: {} as Record<string, unknown> };
  }
  const t = await readJson<{ used?: UseEntry[] } & Record<string, unknown>>(bucket, `${dir.trial}/${id}.json`);
  const all = uniqUse(t?.used ?? []);
  const used = all.map(({ m: _m, ...e }) => { void _m; return e; });
  const { used: _u, ...rest } = t ?? {};
  void _u;
  return { mode: "trial" as const, kind, quota: lim.quota, base: lim.base, custom: lim.custom, admin: !!lim.admin, used, count: charged(used), all, key: `${dir.trial}/${id}.json`, rest };
}
/** f = 건수에서 빼지 않고 기록만 남긴 사용 (무료 체험 제한을 꺼 둔 기간, 관리자 계정·관리자 로그인 브라우저) */
export interface UseEntry { k: string; t: number; title?: string; m?: string; f?: 1 }
/** 한도에 세는 건수 (기록만 남긴 f 는 빼고) */
const charged = (list: UseEntry[]) => list.filter((e) => !e.f).length;
/** 같은 항목은 처음 기록 하나만 (예전 저장 오류로 1건이 두 번 들어간 파일 정리) */
export function uniqUse<T extends { k: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((e) => (e && typeof e.k === "string" && !seen.has(e.k) ? (seen.add(e.k), true) : false));
}
/** 화면에 돌려줄 사용 현황 (저장 위치·다른 회원 기록은 빼고) */
const usageView = (u: Awaited<ReturnType<typeof usageOf>>) => {
  const { key: _k, all: _a, rest: _r, ...v } = u;
  void _k; void _a; void _r;
  return v;
};

const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => s(x, 60)).filter(Boolean).slice(0, max) : []);

/** 30분 안에 이용권을 켠 온라인 결제 (가장 최근 하나) */
async function recentDone(bucket: AdminBucket, mid: string) {
  const r = await bucket.list({ prefix: `orders-m/${mid}/`, limit: 1000 });
  const ids = r.objects.map((o) => o.key.split("/").pop() ?? "").sort().reverse().slice(0, 3);
  for (const id of ids) {
    const o = await readJson<Record<string, unknown>>(bucket, orderKey(id));
    if (o?.status === "done" && Date.now() - Date.parse(String(o.at ?? "")) < 30 * 60_000) return { plan: String(o.plan), at: String(o.at), end: String(o.end ?? "") };
  }
  return null;
}

/** 로그인 쿠키 이름. __Host- 는 Secure·Path=/·Domain 없음이 강제돼 이 서버 주소에만 붙는다 */
export const SESSION_COOKIE = "__Host-bm_s";
const underSite = (host: string, site: string) => host === site || host.endsWith(`.${site}`);
/** 화면과 이 서버가 같은 사이트(COOKIE_SITE)일 때만 쿠키 로그인 */
export function cookieMode(req: Request, env: { COOKIE_SITE?: string }): boolean {
  const site = (env.COOKIE_SITE ?? "").trim().toLowerCase();
  if (!site) return false;
  let origin = "";
  try { origin = new URL(req.headers.get("Origin") ?? "").hostname; } catch { return false; }
  return underSite(new URL(req.url).hostname, site) && underSite(origin, site);
}
/** 요청의 회원 토큰: Authorization 헤더, 없으면 로그인 쿠키 */
export function tokenOf(req: Request): string {
  const h = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (h) return h;
  const m = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(req.headers.get("Cookie") ?? "");
  return m ? decodeURIComponent(m[1]) : "";
}
/**
 * 로그인 쿠키는 만료 시각 없는 세션 쿠키로 둔다: 브라우저를 모두 닫으면 사라져 로그아웃된다 (사용자 요청 2026-12-28).
 * 토큰 자체의 30일 만료는 서버가 따로 검사한다. maxAge 0 = 지우기.
 */
const sessionCookie = (token: string, maxAge: number) => `${SESSION_COOKIE}=${token}; Path=/;${maxAge > 0 ? "" : " Max-Age=0;"} Secure; HttpOnly; SameSite=Lax`;

export async function handleAccount(req: Request, env: AccountEnv, json0: Json): Promise<Response> {
  // 로그인·로그아웃이 쿠키를 정하면 그 응답에 Set-Cookie 를 붙인다
  let setCookie = "";
  const json: Json = (b, status, extra = {}) => json0(b, status, setCookie ? { ...extra, "Set-Cookie": setCookie } : extra);
  const useCookie = cookieMode(req, env);
  const sp = new URL(req.url).searchParams;
  const action = sp.get("account") ?? "";
  if (!env.AWARDS) return json({ error: "회원 저장소가 아직 없습니다." }, 503);
  const bucket = env.AWARDS;
  const post = req.method === "POST";
  let body: Record<string, unknown> = {};
  let rawSize = 0;
  if (post) {
    const raw = await req.text();
    rawSize = raw.length;
    // 입찰점수 예측 결과 저장(pred)은 공고 자료를, 사업자정보설정(biz)은 특허 목록(200건까지)을 함께 받아 한도가 크다
    if (raw.length > (action === "pred" ? PRED_MAX_BYTES : action === "biz" || action === "bizcorp" ? 256_000 : 64_000)) return json({ error: "입력이 너무 깁니다." }, 413);
    try { body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}; } catch { return json({ error: "잘못된 요청" }, 400); }
  }
  const nowIso = () => new Date().toISOString();
  // 신규 가입: 관리자 설정 '신규 회원가입 받기'가 켜져 있거나, 관리자 화면에 로그인한 브라우저의 시험 가입(/apply/test, adminToken)일 때만
  const signupAllowed = async () =>
    (await readSiteConfig(bucket)).features.signupOpen
    || (typeof body.adminToken === "string" && body.adminToken.length < 200 && await checkAdmin(body.adminToken, env, bucket, req));

  // 비밀번호 대입 막기: 회원마다 15분에 5번까지. 확인하기 전에 한 번을 먼저 쓰고 맞으면 지운다 (동시에 몰아 보내도 5번).
  // 입력한 글자가 아니라 찾아낸 회원 ID로 세므로 이메일·사업자번호를 바꿔 쓰거나 띄어쓰기·줄표를 넣어도 횟수가 새로 시작되지 않는다
  const tryPw = (who: string) => takeTry(env.METRICS, bucket, `pw:${who}`, MAX_FAIL, LOCK_MS);
  const pwDone = (who: string) => clearTry(env.METRICS, bucket, `pw:${who}`).catch(() => undefined);
  const LOCK_MSG = "비밀번호를 여러 번 틀려 15분 동안 로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.";
  const LOCK_PW = "비밀번호를 여러 번 틀려 15분 동안 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.";
  const issue = async (rec: Rec) => {
    const t = await sign(env, bucket, memberId(rec), rec.auth!.ver, req);
    // 같은 사이트면 토큰은 HttpOnly 쿠키로만 (화면 스크립트가 읽을 수 없다)
    if (useCookie) {
      setCookie = sessionCookie(t.token, Math.floor(SESSION_MS / 1000));
      return { token: "", exp: t.exp, cookie: true, member: publicMember(rec) };
    }
    return { ...t, member: publicMember(rec) };
  };

  if (action === "logout") {
    // 서버 세션을 끊고(훔친 토큰이 있어도 더 쓸 수 없다) 쿠키를 지운다 (본문 토큰 방식은 화면이 지운다)
    const t = await parseToken(tokenOf(req), env, bucket);
    if (t) await endSession(env.METRICS, t.id, t.sid);
    setCookie = sessionCookie("", 0);
    return json({ status: "ok" }, 200, noStore);
  }

  /** 로그인한 뒤에도 비밀번호를 한 번 더 확인하는 동작. 통과하면 null, 아니면 돌려줄 응답. 비밀번호가 없는 간편 가입 회원은 통과 */
  const confirmPw = async (rec: Rec): Promise<Response | null> => {
    if (!rec.auth?.pw) return null;
    const who = memberId(rec);
    if (!body.password) return json({ error: "지금 비밀번호를 입력해 주세요.", code: "need-password" }, 400, noStore);
    if (!(await tryPw(who))) return json({ error: LOCK_PW }, 429, noStore);
    if (!(await pwOk(rec, String(body.password)))) {
      await new Promise((r) => setTimeout(r, 800));
      return json({ error: "비밀번호가 맞지 않습니다." }, 400, noStore);
    }
    await pwDone(who);
    return null;
  };

  // 간편 로그인 (oauth.ts): 다른 기기 로그인 정보(토큰)는 그대로 쓰고, 연결 정보는 회원 기록 social 에 둔다
  /** 회원 기록에 간편 로그인 연결 (이미 다른 회원이 쓰는 제공자 계정이면 오류 문구) */
  const linkSocial = async (rec: Rec, mid: string, prof: SocialProfile): Promise<string> => {
    const sk = await socialKey(prof.p, prof.sub);
    const owner = (await readJson<{ id?: string }>(bucket, sk))?.id ?? "";
    if (owner && owner !== mid && (await readJson(bucket, `members/${owner}.json`))) return `이 ${PROVIDER_NAME[prof.p]} 계정은 이미 다른 회원에 연결되어 있습니다.`;
    const cur = socialOf(rec)[prof.p];
    if (cur && cur.sub !== prof.sub) return `이미 다른 ${PROVIDER_NAME[prof.p]} 계정이 연결되어 있습니다. 마이페이지에서 연결을 해제한 뒤 다시 연결해 주세요.`;
    const has = otherLinked(rec, prof.p);
    if (has) return ONE_ONLY(has);
    rec.social = { ...socialOf(rec), [prof.p]: { sub: prof.sub, at: nowIso(), ...(prof.email ? { email: normEmail(prof.email) } : {}) } };
    addVerified(rec, prof.email, prof.phone);
    await putJson(bucket, sk, { id: mid });
    await indexMember(env, bucket, mid, rec);
    return "";
  };

  if (action === "oauth-providers") return json({ providers: enabledProviders(env) }, 200, { "Cache-Control": "max-age=300" });
  if (action === "oauth-start") {
    if (!post) return json({ error: "POST만 지원합니다." }, 405);
    const p = body.p;
    if (!isProvider(p) || !enabledProviders(env).includes(p)) return json({ error: "지금은 이 간편 로그인을 쓸 수 없습니다." }, 400, noStore);
    const mode = body.mode === "link" ? "link" : "login";
    let id: string | undefined;
    if (mode === "link") {
      const r = await memberOfToken(tokenOf(req), env, bucket);
      if (!r) return json({ error: "로그인이 필요합니다." }, 401, noStore);
      const has = otherLinked(r, p);
      if (has) return json({ error: ONE_ONLY(has), code: "one-only" }, 409, noStore);
      const no = await confirmPw(r);
      if (no) return no;
      id = memberId(r);
    }
    const state = randomId();
    const st: OAuthState = { p, mode, ...(id ? { id } : {}), back: safeBack(env, body.back), next: safeNext(body.next), exp: Date.now() + 10 * 60_000 };
    if (useCookie) {
      // 시작한 브라우저 표시 (oauth.ts sameBrowser)
      const mark = oauthCookieOf(req) || randomId();
      st.b = await bindHash(mark);
      setCookie = oauthCookie(mark);
    }
    await putJson(bucket, stateKey(state), st);
    return json({ url: authorizeUrl(env, p, callbackUrl(req, p), state, body.consent === true && mode === "login") }, 200, noStore);
  }
  if (action === "oauth-redeem") {
    if (!post) return json({ error: "POST만 지원합니다." }, 405);
    if (!validId(body.code)) return json({ error: "간편 로그인 정보가 없습니다. 다시 시도해 주세요." }, 400, noStore);
    const c = await readJson<OAuthCode>(bucket, codeKey(body.code));
    if (!c || c.exp < Date.now()) return json({ error: "간편 로그인 시간이 지났습니다. 다시 시도해 주세요.", code: "expired" }, 400, noStore);
    if (!(await sameBrowser(req, env, c.b))) return json({ error: OTHER_BROWSER, code: "expired" }, 400, noStore);
    if (c.kind === "session") {
      await bucket.delete(codeKey(body.code));
      let rec = await readJson(bucket, `members/${c.id}.json`);
      if (await finishIfDue(bucket, rec)) rec = null;
      if (!rec?.auth) return json({ error: "가입 정보가 없습니다. 다시 시도해 주세요." }, 404, noStore);
      if (rec.status === "suspended") return json({ error: "이용이 정지된 계정입니다. 고객센터로 문의해 주세요." }, 403, noStore);
      rec.auth.lastLogin = nowIso();
      await putJson(bucket, `members/${c.id}.json`, rec);
      return json({ status: "ok", ...(await issue(rec)) }, 200, noStore);
    }
    const prof = { provider: c.p, email: c.email, name: c.name, phone: c.phone };
    // 처음 오는 계정: 이름+휴대폰, 이름+이메일, 휴대폰+이메일 중 하나가 맞는 회원이 한 명이면 그 계정에 자동 연결하고 로그인한다 (identity.ts, 사용자 요청 2026-12-30)
    const readLive = async (id: string) => {
      let r = await readJson(bucket, `members/${id}.json`);
      if (await finishIfDue(bucket, r)) r = null;
      return r?.auth ? r : null;
    };
    const hits = await matchMembers(bucket, comboSigner(env, bucket), { names: [c.name], phones: [c.phone], emails: [c.email] }, readLive).catch(() => []);
    if (hits.length === 1 && hits[0].sure) {
      const hid = hits[0].id;
      const rec = await readLive(hid);
      if (rec?.status === "suspended") return json({ error: "이용이 정지된 계정입니다. 고객센터로 문의해 주세요." }, 403, noStore);
      // 간편 로그인은 하나만: 같은 사람의 계정에 이미 다른 제공자가 연결돼 있으면 새로 만들거나 더 연결하지 않고 그것으로 로그인하라고 안내한다
      // (제공자가 확인한 이메일·휴대폰이 맞은 경우라 제공자 이름만 알려 준다. 이메일 등 다른 정보는 보이지 않는다)
      const has = rec ? otherLinked(rec, c.p) : null;
      if (has) return json({ need: "other", has, provider: c.p }, 200, noStore);
      if (rec && !(await linkSocial(rec, hid, c))) {
        rec.auth!.lastLogin = nowIso();
        await putJson(bucket, `members/${hid}.json`, rec);
        await bucket.delete(codeKey(body.code));
        return json({ status: "ok", linked: c.p, ...(await issue(rec)) }, 200, noStore);
      }
    }
    if (hits.length) {
      // 맞는 회원이 여럿이거나, 회원 쪽 값이 확인되지 않았거나(비밀번호로만 가입), 같은 제공자의 다른 계정이 이미 연결돼 있으면
      // 자동으로 정하지 않는다: 그 계정으로 로그인하면서 직접 연결 (비밀번호 로그인 화면에 이 간편 로그인 코드를 붙여 연결)
      const recs = await Promise.all(hits.map((h) => readLive(h.id)));
      return json({ need: recs.some((r) => r?.auth?.pw) ? "link" : "choose", ...prof }, 200, noStore);
    }
    // 조합이 안 맞고 이메일만 같은 회원이 있으면 비밀번호로 한 번 확인받고 연결한다 (이메일만 같다고 합치지 않는다)
    const owner = c.email ? idOfIndex(await readJson<{ id?: string; bizno?: string }>(bucket, await emailKey(c.email))) : "";
    const ownerRec = owner ? await readJson(bucket, `members/${owner}.json`) : null;
    if (ownerRec?.auth && normEmail(ownerRec.auth.email) === normEmail(c.email)) return json({ need: ownerRec.auth.pw ? "link" : "taken", ...prof }, 200, noStore);
    return json({ need: "signup", ...prof }, 200, noStore);
  }
  if (action === "oauth-signup") {
    if (!post) return json({ error: "POST만 지원합니다." }, 405);
    if (!(await signupAllowed())) return json({ error: SIGNUP_CLOSED, code: "signup-closed" }, 403, noStore);
    if (!validId(body.code)) return json({ error: "간편 로그인 정보가 없습니다. 다시 시도해 주세요." }, 400, noStore);
    const c = await readJson<OAuthCode>(bucket, codeKey(body.code));
    if (!c || c.kind !== "new" || c.exp < Date.now()) return json({ error: "간편 로그인 시간이 지났습니다. 처음부터 다시 시도해 주세요.", code: "expired" }, 400, noStore);
    if (!(await sameBrowser(req, env, c.b))) return json({ error: OTHER_BROWSER, code: "expired" }, 400, noStore);
    const bizno = normalizeBizno(s(body.bizno, 20));
    if (!validBizno(bizno)) return json({ error: "올바른 사업자등록번호가 아닙니다." }, 400);
    const email = normEmail(s(body.email, 120) || c.email);
    if (!EMAIL.test(email)) return json({ error: "이메일 주소를 확인해 주세요." }, 400);
    const m = {
      company: s(body.company, 100), bizno, name: s(body.name, 40) || c.name.slice(0, 40), email, phone: s(body.phone, 30) || c.phone,
      licenses: list(body.licenses, 40), regions: list(body.regions, 20), size: s(body.size, 40), keywords: s(body.keywords, 200),
      agreePrivacy: body.agreePrivacy === true, agreeMail: body.agreeMail === true, plan: s(body.plan, 20),
    };
    if (!m.company || !m.name || !m.phone) return json({ error: "사업자명, 담당자 이름, 연락처를 입력해 주세요." }, 400);
    if (!m.agreePrivacy) return json({ error: "개인정보 수집·이용에 동의해 주세요." }, 400);
    const sk = await socialKey(c.p, c.sub);
    const linked = (await readJson<{ id?: string }>(bucket, sk))?.id ?? "";
    if (linked && (await readJson(bucket, `members/${linked}.json`))) return json({ error: `이 ${PROVIDER_NAME[c.p]} 계정으로 이미 가입되어 있습니다. 간편 로그인으로 로그인해 주세요.` }, 409, noStore);
    const mid = (await readJson(bucket, `members/${bizno}.json`)) ? await newMemberId(bucket, bizno) : bizno;
    if (!(await moveEmail(bucket, mid, undefined, email))) return json({ error: "이 이메일로 이미 가입한 회원이 있습니다. 그 계정으로 로그인한 뒤 마이페이지에서 간편 로그인을 연결해 주세요.", code: "taken" }, 409, noStore);
    const consent = { privacy: { version: PRIVACY_VERSION, at: nowIso() }, ...(body.agreeTerms === true ? { terms: { version: TERMS_VERSION, at: nowIso() } } : {}), mail: { on: m.agreeMail, at: nowIso() } };
    const rec: Rec = { ...(mid !== bizno ? { id: mid } : {}), ...m, consent, joinedAt: nowIso(), joinedVia: c.p, auth: { email, ver: newVer(), setAt: nowIso(), lastLogin: nowIso() } };
    await linkSocial(rec, mid, c);
    await putJson(bucket, `members/${mid}.json`, rec);
    await bucket.delete(codeKey(body.code));
    await indexMember(env, bucket, mid, rec);
    return json({ status: "ok", ...(await issue(rec)) }, 200, noStore);
  }

  if (action === "signup" || action === "login") {
    if (!post) return json({ error: "POST만 지원합니다." }, 405);
    // 로봇 확인 (security.ts turnstileCheck). 비밀값 TURNSTILE_SECRET 이 있을 때만. why 는 원인 확인용 (missing·Cloudflare 오류 코드)
    const why = await turnstileCheck(env.TURNSTILE_SECRET, body.turnstile, req.headers.get("CF-Connecting-IP") ?? "");
    if (why) {
      const error = why === "missing"
        ? "자동 입력 방지 확인 값이 오지 않았습니다. 버튼 위 확인란에 체크 표시가 뜬 뒤 다시 눌러 주세요. 확인란이 보이지 않으면 새로고침해 주세요."
        : why.includes("timeout-or-duplicate")
          ? "자동 입력 방지 확인 시간이 지났습니다. 확인란이 다시 체크되면 한 번 더 눌러 주세요."
          : `자동 입력 방지 확인을 마치지 못했습니다. 확인란을 다시 눌러 주세요. (사유: ${why})`;
      return json({ error, code: "turnstile", why }, 400, noStore);
    }
    if (action === "login") {
      const id = s(body.id, 120);
      const pw = String(body.password ?? "");
      if (!id || !pw) return json({ error: "이메일과 비밀번호를 입력해 주세요." }, 400);
      let mid = "";
      const digits = normalizeBizno(id);
      if (!id.includes("@") && digits.length === 10) {
        // 사업자번호로는 그 번호의 회원이 한 명일 때만 로그인한다 (여러 명이면 누구인지 알 수 없다)
        const ids = await loginIdsOfBizno(bucket, digits);
        mid = ids.length === 1 ? ids[0] : "";
      } else mid = idOfIndex(await readJson<{ id?: string; bizno?: string }>(bucket, await emailKey(id)));
      let rec = mid ? await readJson(bucket, `members/${mid}.json`) : null;
      if (await finishIfDue(bucket, rec)) rec = null;
      // 없는 아이디도 똑같이 세고 잠가서, 잠금 여부로 가입 여부를 알 수 없게 한다
      const who = rec ? mid : `none:${id.includes("@") ? normEmail(id) : digits || id.toLowerCase()}`;
      if (!(await tryPw(who))) return json({ error: LOCK_MSG }, 429, noStore);
      const pwRight = await checkPassword(pw, rec?.auth?.pw ?? DUMMY_PW);
      if (!rec?.auth?.pw || !pwRight) {
        await new Promise((r) => setTimeout(r, 800));
        // 가입 여부·가입 방법(어느 간편 로그인인지)·같은 번호 회원 수는 비밀번호를 맞히기 전에 알려 주지 않는다. 실패 문구는 모두 같다
        return json({ error: "로그인 정보가 맞지 않습니다. 사업자등록번호로 안 되면 가입한 이메일로, 네이버·카카오·구글로 가입하셨으면 간편 로그인 버튼으로 로그인해 주세요." }, 401, noStore);
      }
      if (rec.status === "suspended") return json({ error: "이용이 정지된 계정입니다. 고객센터로 문의해 주세요." }, 403, noStore);
      if (rec.auth.temp && rec.auth.tempUntil && rec.auth.tempUntil < nowIso()) {
        await pwDone(who);
        return json({ error: `임시 비밀번호를 쓸 수 있는 ${TEMP_PW_DAYS}일이 지났습니다. 고객센터로 문의하시면 새로 발급해 드립니다.`, code: "temp-expired" }, 403, noStore);
      }
      rec.auth.lastLogin = nowIso();
      // 간편 로그인 첫 로그인에서 같은 이메일 회원으로 확인된 경우: 비밀번호로 로그인하면서 그 계정을 연결한다
      if (validId(body.social)) {
        const c = await readJson<OAuthCode>(bucket, codeKey(body.social));
        if (c?.kind === "new" && c.exp > Date.now() && (await sameBrowser(req, env, c.b))) {
          const err = await linkSocial(rec, mid, c);
          if (err) return json({ error: err }, 409, noStore);
          await bucket.delete(codeKey(body.social));
        }
      }
      await putJson(bucket, `members/${mid}.json`, rec);
      await pwDone(who);
      return json(await issue(rec), 200, noStore);
    }

    const pw = String(body.password ?? "");
    const bad = pwProblem(pw);
    if (bad) return json({ error: bad }, 400);
    const bizno = normalizeBizno(s(body.bizno, 20));
    if (!validBizno(bizno)) return json({ error: "올바른 사업자등록번호가 아닙니다." }, 400);
    const email = normEmail(s(body.email, 120));
    if (!EMAIL.test(email)) return json({ error: "이메일 주소를 확인해 주세요." }, 400);
    const key = `members/${bizno}.json`;
    const cur = await readJson(bucket, key);

    // signup
    if (!(await signupAllowed())) return json({ error: SIGNUP_CLOSED, code: "signup-closed" }, 403, noStore);
    const m = {
      company: s(body.company, 100), bizno, name: s(body.name, 40), email, phone: s(body.phone, 30),
      licenses: list(body.licenses, 40), regions: list(body.regions, 20), size: s(body.size, 40), keywords: s(body.keywords, 200),
      agreePrivacy: body.agreePrivacy === true, agreeMail: body.agreeMail === true, plan: s(body.plan, 20),
    };
    if (!m.company || !m.name || !m.phone) return json({ error: "사업자명, 담당자 이름, 연락처를 입력해 주세요." }, 400);
    if (!m.agreePrivacy) return json({ error: "개인정보 수집·이용에 동의해 주세요." }, 400);
    const weak = await weakPassword(pw, m);
    if (weak) return json({ error: weak }, 400, noStore);
    // 한 회사에서 여러 명이 가입할 수 있다: 사업자번호에 이미 회원이 있으면 새 회원 ID로 따로 만든다. 로그인 이메일만 겹치지 않게 한다
    const TAKEN = "이 이메일로는 새로 가입할 수 없습니다. 이미 가입하셨다면 로그인해 주세요. 비밀번호를 잊으셨으면 고객센터로 문의해 주세요.";
    const mid = cur ? await newMemberId(bucket, bizno) : bizno;
    if (!(await moveEmail(bucket, mid, undefined, email))) return json({ error: TAKEN, code: "taken" }, 409, noStore);
    // 동의 이력: 어느 판의 개인정보처리방침에 언제 동의했는지 (선택 동의인 메일 수신도 따로)
    const consent = { privacy: { version: PRIVACY_VERSION, at: nowIso() }, ...(body.agreeTerms === true ? { terms: { version: TERMS_VERSION, at: nowIso() } } : {}), mail: { on: m.agreeMail, at: nowIso() } };
    const rec: Rec = { ...(mid !== bizno ? { id: mid } : {}), ...m, consent, joinedAt: nowIso(), auth: { email, pw: await hashPassword(pw), ver: newVer(), setAt: nowIso(), lastLogin: nowIso() } };
    await putJson(bucket, `members/${mid}.json`, rec);
    await indexMember(env, bucket, mid, rec);
    return json({ status: "ok", ...(await issue(rec)) }, 200, noStore);
  }

  const token = tokenOf(req);
  const rec = await memberOfToken(token, env, bucket);
  if (!rec) {
    // 맞지 않는 쿠키(비밀번호 변경·탈퇴)는 지운다
    if (token && !req.headers.get("Authorization")) setCookie = sessionCookie("", 0);
    return json({ error: "로그인이 필요합니다." }, 401, noStore);
  }
  const mid = memberId(rec);
  const key = `members/${mid}.json`;

  // 저장하는 요청은 회원마다 분당 120번, 하루 2,000번(예측 결과 저장은 300번)까지. 탈퇴·비밀번호 변경은 막지 않는다
  if (post && !["withdraw", "withdraw-cancel", "password"].includes(action)) {
    const over = (await overLimit(env.RL_API, `mw:${mid}`))
      || (await takeDaily(env.METRICS, action === "pred" ? `pred:${mid}` : `write:${mid}`, action === "pred" ? 300 : 2000)) === false;
    if (over) return json({ error: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.", code: "rate-limit" }, 429, noStore);
  }

  switch (action) {
    case "me": {
      if (post) {
        // 사업자명·사업자등록번호는 가입 때 정한 값으로 고정한다 (사용자 요청 2026-12-01). 다른 값을 보내면 거부한다
        const same = (k: "company" | "bizno") => !(k in body) || (k === "bizno" ? normalizeBizno(s(body.bizno, 20)) === String(rec.bizno ?? "") : s(body.company, 100) === String(rec.company ?? ""));
        if (!same("company") || !same("bizno")) return json({ error: "사업자명과 사업자등록번호는 바꿀 수 없습니다." }, 400, noStore);
        const next: Rec = { ...rec };
        for (const [k, max] of [["name", 40], ["phone", 30], ["size", 40], ["keywords", 200]] as [string, number][]) if (k in body) next[k] = s(body[k], max);
        for (const [k, max] of [["licenses", 40], ["regions", 20]] as [string, number][]) if (k in body) next[k] = list(body[k], max);
        // 맞춤 공고 메일의 관심 업종·관심 지역 (src/lib/mailPrefs.ts, 마이페이지 '맞춤 공고 메일')
        if ("industries" in body) next.industries = cleanIndustries(body.industries);
        if ("mailRegions" in body) next.mailRegions = cleanRegions(body.mailRegions);
        if ("agreeMail" in body && (body.agreeMail === true) !== (rec.agreeMail === true)) {
          next.agreeMail = body.agreeMail === true;
          // 메일 수신 동의를 바꾼 시각을 남긴다 (동의 철회 이력)
          next.consent = { ...((rec.consent as Record<string, unknown>) ?? {}), mail: { on: next.agreeMail, at: nowIso() } };
        }
        if (!next.name || !next.phone) return json({ error: "담당자 이름과 연락처는 비울 수 없습니다." }, 400);
        if ("email" in body) {
          const email = normEmail(s(body.email, 120));
          if (!EMAIL.test(email)) return json({ error: "이메일 주소를 확인해 주세요." }, 400);
          if (email !== rec.auth!.email) {
            // 로그인 이메일은 비밀번호를 한 번 더 확인하고 바꾼다 (자리를 비운 화면에서 계정을 가로채지 못하게)
            if (rec.auth!.pw && !body.password) return json({ error: "이메일을 바꾸려면 지금 비밀번호를 입력해 주세요.", code: "need-password" }, 400, noStore);
            if (rec.auth!.pw && !(await tryPw(mid))) return json({ error: LOCK_PW }, 429, noStore);
            if (!(await pwOk(rec, String(body.password ?? "")))) {
              await new Promise((r) => setTimeout(r, 800));
              return json({ error: "비밀번호가 맞지 않습니다." }, 400, noStore);
            }
            await pwDone(mid);
            if (!(await moveEmail(bucket, mid, rec.auth!.email, email))) return json({ error: "이 이메일은 다른 회원이 로그인에 쓰고 있습니다." }, 409);
            next.auth = { ...rec.auth!, email };
          }
          next.email = email;
        }
        next.updatedAt = nowIso();
        await putJson(bucket, key, next);
        await indexMember(env, bucket, mid, next);
        return json({ status: "ok", member: publicMember(next) }, 200, noStore);
      }
      const [u, ua] = await Promise.all([usageOf(bucket, rec), usageOf(bucket, rec, "analysis")]);
      const done = biznoChangedThisMonth(rec);
      const biznoChange = { paid: u.mode === "paid", usedThisMonth: done, nextFrom: done ? nextMonthStart() : null };
      const b = await readJson<Record<string, unknown>>(bucket, `billing/${mid}.json`);
      const pass = b && b.plan ? { plan: String(b.plan), status: String(b.status ?? "none"), start: String(b.start ?? ""), end: String(b.end ?? "") } : null;
      const sub = subView(await readSub(bucket, mid).catch(() => null));
      return json({ member: publicMember(rec), usage: usageView(u), usageAnalysis: usageView(ua), biznoChange, pass, sub }, 200, noStore);
    }
    case "bizno": {
      // 유료 이용권 회원만 한 달에 한 번 사업자등록번호를 바꾼다 (사업자명은 그대로)
      if (!post) break;
      if ((await usageOf(bucket, rec)).mode !== "paid") return json({ error: "사업자등록번호 변경은 이용권을 구매해 이용 중인 회원만 할 수 있습니다." }, 403, noStore);
      if (biznoChangedThisMonth(rec)) return json({ error: `사업자등록번호는 한 달에 한 번만 바꿀 수 있습니다. ${nextMonthStart()}부터 다시 바꿀 수 있습니다.` }, 429, noStore);
      if (!(await tryPw(mid))) return json({ error: LOCK_PW }, 429, noStore);
      if (!(await pwOk(rec, String(body.password ?? "")))) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: "비밀번호가 맞지 않습니다." }, 400, noStore);
      }
      await pwDone(mid);
      const to = normalizeBizno(s(body.bizno, 20));
      if (!validBizno(to)) return json({ error: "올바른 사업자등록번호가 아닙니다. 숫자 10자리를 다시 확인해 주세요." }, 400);
      const from = String(rec.bizno ?? "");
      if (to === from) return json({ error: "지금 사업자등록번호와 같습니다." }, 400);
      const at = nowIso();
      // 회원 ID는 그대로 (예전 회원은 id 가 없어 사업자번호가 곧 ID라 id 를 적어 둔다)
      const next: Rec = { ...rec, id: mid, bizno: to, biznoLog: [...biznoLogOf(rec), { from, to, at }].slice(-24), updatedAt: at };
      await putJson(bucket, key, next);
      const mk = `bizmove/${to}.json`;
      const cur = (await readJson<{ ids?: string[] }>(bucket, mk))?.ids ?? [];
      if (!cur.includes(mid)) await putJson(bucket, mk, { ids: [...cur, mid] });
      return json({ status: "ok", ...(await issue(next)) }, 200, noStore);
    }
    case "password": {
      if (!post) break;
      // 간편 가입으로 비밀번호가 없는 회원은 지금 비밀번호 없이 처음 정한다
      if (rec.auth!.pw && !(await tryPw(mid))) return json({ error: LOCK_PW }, 429, noStore);
      if (rec.auth!.pw && !(await checkPassword(String(body.current ?? ""), rec.auth!.pw))) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: "지금 비밀번호가 맞지 않습니다." }, 400, noStore);
      }
      await pwDone(mid);
      const pw = String(body.next ?? "");
      const bad = pwProblem(pw)
        || (pw === String(body.current ?? "") ? "지금 비밀번호와 다르게 정해 주세요." : "")
        || (await weakPassword(pw, { email: rec.auth!.email, bizno: String(rec.bizno ?? ""), phone: String(rec.phone ?? "") }));
      if (bad) return json({ error: bad }, 400);
      rec.auth = { ...rec.auth!, pw: await hashPassword(pw), ver: rec.auth!.ver + 1, setAt: nowIso(), temp: false };
      delete rec.auth.tempUntil;
      delete rec.auth.pwLater;
      await putJson(bucket, key, rec);
      await endMemberSessions(env.METRICS, mid);
      return json({ status: "ok", ...(await issue(rec)) }, 200, noStore);
    }
    case "ping": return json({ status: "ok" }, 200, noStore);
    case "sessions": {
      const cur = (await parseToken(token, env, bucket))?.sid ?? "";
      if (post) {
        const no = await confirmPw(rec);
        if (no) return no;
        const id = s(body.id, 12);
        if (body.others === true) await endMemberSessions(env.METRICS, mid, cur);
        else if (/^[0-9a-f]{12}$/.test(id) && !cur.startsWith(id)) await endSession(env.METRICS, mid, id);
        else return json({ error: "끊을 기기를 골라 주세요." }, 400, noStore);
      }
      // 번호는 앞 12자리만 보낸다 (고르는 데만 쓴다)
      const rows = (await listSessions(env.METRICS, mid)).map((r) => ({ id: r.sid.slice(0, 12), here: r.sid === cur, dev: r.dev, ip: r.ip, at: r.t0, last: r.last }));
      return json({ rows }, 200, noStore);
    }
    case "use": {
      if (!post) break;
      // kind: 공고 예측(기본) 또는 입찰 분석. 두 기능은 건수를 따로 센다
      const kind: UsageKind = body.kind === "analysis" ? "analysis" : "predict";
      const k = s(body.k, 70);
      if (!USE_KEY[kind].test(k)) return json({ error: kind === "analysis" ? "잘못된 조회 항목" : "잘못된 공고" }, 400);
      const u = await usageOf(bucket, rec, kind);
      const suspended = rec.status === "suspended";
      let fresh = false;
      let ok = u.used.some((e) => e.k === k);
      const entry: UseEntry = { k, t: Date.now(), title: s(body.title, 120) || undefined };
      const save = async () => {
        u.all.push(entry);
        // 유료 이용권은 used 와 all 이 같은 배열이라 한 번만 넣는다 (두 번 넣으면 1건이 2건으로 저장된다)
        if (u.used !== u.all) u.used.push({ k: entry.k, t: entry.t, title: entry.title, ...(entry.f ? { f: entry.f } : {}) });
        await putJson(bucket, u.key, { ...u.rest, used: u.all });
      };
      // 한도 없이 여는 경우에도 마이페이지 이용내역이 실제 사용과 맞도록 기록은 남기고, 건수에는 세지 않는다(f).
      // 관리자 계정(개별 한도), 관리자 화면에 로그인한 브라우저(adminToken), 무료 체험 제한을 꺼 둔 기간의 무료 체험 회원
      const free = u.admin
        || (typeof body.adminToken === "string" && body.adminToken.length < 200 && await checkAdmin(body.adminToken, env, bucket, req))
        || (u.mode === "trial" && !TRIAL_LIMIT_ENABLED);
      if (!ok && !suspended && free) {
        entry.f = 1;
        await save();
        ok = fresh = true;
      }
      if (!ok && !suspended && (u.quota === null || u.count < u.quota)) {
        await save();
        u.count++;
        ok = fresh = true;
      }
      return json({ ok, fresh, ...usageView(u), ...(suspended ? { suspended: true } : {}) }, 200, noStore);
    }
    case "withdraw": {
      if (!post) break;
      if (!(await tryPw(mid))) return json({ error: LOCK_PW }, 429, noStore);
      if (!(await pwOk(rec, String(body.password ?? "")))) {
        await new Promise((r) => setTimeout(r, 800));
        return json({ error: "비밀번호가 맞지 않습니다." }, 400, noStore);
      }
      await pwDone(mid);
      const reason = s(body.reason, 300);
      const billing = await readJson<BillingLike>(bucket, `billing/${mid}.json`);
      const last = passLastDay(billing);
      if (body.mode === "scheduled") {
        if (!last) return json({ error: "남은 이용권이 없어 예약할 수 없습니다. 바로 탈퇴를 골라 주세요." }, 400, noStore);
        const w: WithdrawInfo = { mode: "scheduled", on: last, requestedAt: nowIso(), ...(reason ? { reason } : {}) };
        const next: Rec = { ...rec, withdraw: w };
        await putJson(bucket, key, next);
        await putJson(bucket, `withdraw/pending/${mid}.json`, { id: mid, bizno: String(rec.bizno), on: last });
        // 탈퇴 예약이면 다음 정기결제는 하지 않는다 (이미 결제한 달은 끝까지 쓴다)
        await cancelSub(bucket, env, mid).catch(() => null);
        return json({ status: "scheduled", member: publicMember(next) }, 200, noStore);
      }
      if (body.mode !== "now") return json({ error: "탈퇴 방식을 골라 주세요." }, 400);
      const prev = rec.withdraw as WithdrawInfo | undefined;
      const kakao = socialOf(rec).kakao?.sub;
      // 정기결제를 끝내고 등록한 카드(빌링키)를 지운다
      await cancelSub(bucket, env, mid, true).catch(() => null);
      await finishWithdraw(bucket, rec, "now", reason || prev?.reason, prev?.requestedAt);
      await endMemberSessions(env.METRICS, mid);
      if (kakao) await kakaoUnlink(env, kakao);
      setCookie = sessionCookie("", 0);
      return json({ status: "withdrawn" }, 200, noStore);
    }
    case "oauth-unlink": {
      // 마이페이지 간편 로그인 연결 해제. 로그인할 방법이 하나도 남지 않으면 막는다
      if (!post) break;
      const p = body.p;
      const links = socialOf(rec);
      if (!isProvider(p) || !links[p]) return json({ error: "연결되어 있지 않습니다." }, 400, noStore);
      if (!rec.auth!.pw && Object.keys(links).filter(isProvider).length <= 1) return json({ error: "로그인할 방법이 없어집니다. 비밀번호를 먼저 정한 뒤 해제해 주세요.", code: "last-login" }, 400, noStore);
      const no = await confirmPw(rec);
      if (no) return no;
      const sub = links[p]!.sub;
      const k = await socialKey(p, sub);
      if ((await readJson<{ id?: string }>(bucket, k))?.id === mid) await bucket.delete(k);
      const next: Rec = { ...rec, social: Object.fromEntries(Object.entries(links).filter(([x]) => x !== p)) };
      await putJson(bucket, key, next);
      if (p === "kakao") await kakaoUnlink(env, sub);
      return json({ status: "ok", member: publicMember(next) }, 200, noStore);
    }
    case "withdraw-cancel": {
      if (!post) break;
      const next = await cancelWithdraw(bucket, rec);
      return json({ status: "ok", member: publicMember(next) }, 200, noStore);
    }
    case "guide": {
      // 첫 로그인 이용 가이드를 본 시각 (src/components/WelcomeGuide.tsx). 한 번 적으면 다른 기기에서도 다시 뜨지 않는다
      if (!post) break;
      if (rec.guideSeen) return json({ status: "ok", member: publicMember(rec) }, 200, noStore);
      const next: Rec = { ...rec, guideSeen: nowIso() };
      await putJson(bucket, key, next);
      return json({ status: "ok", member: publicMember(next) }, 200, noStore);
    }
    case "pw-later": {
      // 60일 비밀번호 변경 안내에서 '60일 연장' (src/components/PasswordAgeNotice.tsx). 지금부터 60일 뒤에 다시 묻는다
      if (!post) break;
      if (!rec.auth?.pw || rec.auth.temp) return json({ error: "연장할 비밀번호가 없습니다." }, 400, noStore);
      if (!pwDue(rec)) return json({ status: "ok", member: publicMember(rec) }, 200, noStore);
      const next: Rec = { ...rec, auth: { ...rec.auth, pwLater: nowIso() } };
      await putJson(bucket, key, next);
      return json({ status: "ok", member: publicMember(next) }, 200, noStore);
    }
    case "biz": {
      if (!post) break;
      const biz = { ...cleanBizProfile(body), savedAt: nowIso() };
      const next: Rec = { ...rec, biz, updatedAt: nowIso() };
      await putJson(bucket, key, next);
      return json({ status: "ok", member: publicMember(next) }, 200, noStore);
    }
    case "history": {
      // 마이페이지 이용권 구매내역·이용내역·입찰점수 예측 이용내역. 관리자 메모는 보내지 않는다
      // 결제는 됐는데 성공 화면에 오지 못한 주문을 먼저 확인한다
      await settlePending(bucket, env, mid).catch(() => []);
      const billing = await readJson<Record<string, unknown>>(bucket, `billing/${mid}.json`);
      const pays = Array.isArray(billing?.payments) ? (billing!.payments as Record<string, unknown>[]) : [];
      const pass = billing && billing.plan ? {
        plan: String(billing.plan), status: String(billing.status ?? "none"), start: String(billing.start ?? ""), end: String(billing.end ?? ""),
        payments: pays.map((p) => ({ date: String(p.date ?? ""), kind: p.kind === "refund" ? "refund" : "pay", amount: Number(p.amount) || 0, method: String(p.method ?? "") })),
      } : null;
      // 공고 예측(periods·trial)과 입찰 분석(analysis.periods·analysis.trial)
      const read = async (kind: UsageKind) => {
        const dir = USAGE_DIR[kind];
        const keys: string[] = [];
        let cursor: string | undefined;
        do {
          const r = await bucket.list({ prefix: `${dir.paid}/${mid}/`, cursor, limit: 1000 });
          for (const o of r.objects) if (/\/\d{4}-\d{2}-\d{2}\.json$/.test(o.key)) keys.push(o.key);
          cursor = r.truncated ? r.cursor : undefined;
        } while (cursor);
        keys.sort().reverse();
        const periods = await Promise.all(keys.slice(0, 36).map(async (k) => {
          const u = await readJson<{ used?: UseEntry[] }>(bucket, k);
          return { from: k.slice(-15, -5), used: uniqUse(u?.used ?? []).map((e) => ({ k: e.k, t: e.t, title: e.title, ...(e.f ? { f: 1 } : {}) })) };
        }));
        const t = await readJson<{ used?: UseEntry[] }>(bucket, `${dir.trial}/${mid}.json`);
        const trial = uniqUse(t?.used ?? []).map((e) => ({ k: e.k, t: e.t, title: e.title, ...(e.f ? { f: 1 } : {}) }));
        return { periods, trial };
      };
      const [p, a] = await Promise.all([read("predict"), read("analysis")]);
      const sub = subView(await readSub(bucket, mid).catch(() => null));
      return json({ pass, sub, periods: p.periods, trial: p.trial, analysis: a }, 200, noStore);
    }
    case "sub-start": {
      // 매월 정기결제 시작·카드 바꾸기: 포트원 카드 등록창에 넘길 값 (subscription.ts). mode card = 카드만 바꾸기
      if (!post) break;
      if (!payReady(env)) return json({ error: "온라인 결제를 준비하고 있습니다. 고객센터로 문의해 주세요.", code: "pg-off" }, 503, noStore);
      if (rec.status === "suspended") return json({ error: "이용이 정지된 계정은 정기결제를 시작할 수 없습니다. 고객센터로 문의해 주세요." }, 403, noStore);
      if (rec.withdraw) return json({ error: "탈퇴 예약 중에는 정기결제를 시작할 수 없습니다. 마이페이지 회원정보에서 탈퇴 예약을 취소해 주세요." }, 400, noStore);
      const mode = body.mode === "card" ? "card" : "new";
      const cur = await readSub(bucket, mid);
      const live = cur && cur.status !== "ended" && cur.billingKey;
      if (mode === "new" && live) return json({ error: "이미 정기결제를 이용하고 있습니다. 이용권 변경·해지는 마이페이지 이용권 구매내역에서 할 수 있습니다.", code: "has-sub" }, 409, noStore);
      if (mode === "card" && !live) return json({ error: "이용 중인 정기결제가 없습니다." }, 400, noStore);
      const plan = mode === "card" ? cur!.plan : body.plan;
      if (!isBuyPlan(plan)) return json({ error: "이용권을 골라 주세요." }, 400);
      if (mode === "new") {
        const cfg = await readSiteConfig(bucket);
        const price = plan === "lite" ? cfg.pricing.lite : cfg.pricing.standard;
        if (body.amount !== undefined && Number(body.amount) !== price) return json({ error: "이용권 금액이 바뀌었습니다. 화면을 새로 열어 금액을 확인해 주세요.", code: "price-changed" }, 409, noStore);
        if (body.agree !== true) return json({ error: "정기결제 이용 안내에 동의해 주세요." }, 400, noStore);
      }
      const r = await startIssue(bucket, env, mid, rec as Parameters<typeof startIssue>[3], plan, mode);
      return json({ ...r, test: env.PORTONE_TEST === "1" }, 200, noStore);
    }
    case "sub": {
      // GET: 정기결제 상태. POST { billingKey }: 카드 등록창이 돌려준 빌링키로 정기결제 시작(첫 달 결제) 또는 카드 교체
      if (!post) return json({ sub: subView(await readSub(bucket, mid)) }, 200, noStore);
      if (!env.PORTONE_API_SECRET) return json({ error: "온라인 결제를 준비하고 있습니다. 고객센터로 문의해 주세요.", code: "pg-off" }, 503, noStore);
      const billingKey = s(body.billingKey, 200);
      if (!/^[\w-]{8,200}$/.test(billingKey)) return json({ error: "카드 등록 정보가 올바르지 않습니다." }, 400);
      const r = await finishIssue(bucket, env, mid, rec as Parameters<typeof finishIssue>[3], billingKey);
      if (!r.ok) return json({ error: r.error, code: r.code }, r.code === "busy" ? 409 : 400, noStore);
      return json({ status: "ok", sub: r.sub, charged: r.charged ?? null }, 200, noStore);
    }
    case "sub-cancel": {
      // 정기결제 해지: 다음 결제부터 멈춘다. 이미 결제한 달은 끝까지 이용 (사용자 결정 2026-11-23: 일할 환불 없음)
      if (!post) break;
      const sub = await cancelSub(bucket, env, mid);
      return json({ status: "ok", sub: subView(sub) }, 200, noStore);
    }
    case "sub-resume": {
      if (!post) break;
      if (rec.withdraw) return json({ error: "탈퇴 예약 중에는 해지를 되돌릴 수 없습니다. 탈퇴 예약을 먼저 취소해 주세요." }, 400, noStore);
      const sub = await resumeSub(bucket, mid);
      if (!sub) return json({ error: "되돌릴 정기결제가 없습니다. 결제일이 지났으면 새로 시작해 주세요." }, 400, noStore);
      return json({ status: "ok", sub: subView(sub) }, 200, noStore);
    }
    case "sub-plan": {
      // 이용권 변경: 다음 결제일부터 새 이용권·금액
      if (!post) break;
      if (!isBuyPlan(body.plan)) return json({ error: "이용권을 골라 주세요." }, 400);
      const sub = await setNextPlan(bucket, mid, body.plan);
      if (!sub) return json({ error: "이용 중인 정기결제가 없습니다." }, 400, noStore);
      return json({ status: "ok", sub: subView(sub) }, 200, noStore);
    }
    case "checkout": {
      const ready = payReady(env);
      const test = ready && env.PORTONE_TEST === "1";
      // 결제는 됐는데 성공 화면에 오지 못한 주문을 먼저 확인한다 (payments.ts settlePending)
      const settled = await settlePending(bucket, env, mid).catch(() => []);
      const cfg = await readSiteConfig(bucket);
      const prices: Record<BuyPlanId, number> = { lite: cfg.pricing.lite, standard: cfg.pricing.standard };
      const billing = await readJson<BillingLike>(bucket, `billing/${mid}.json`);
      if (!post) {
        const plans = Object.fromEntries(BUY_PLANS.map((p) => [p, { price: prices[p], ...purchasePlan(billing, p, prices) }]));
        // 30분 안에 결제한 주문 (같은 이용권을 실수로 또 결제하지 않게 화면이 알린다)
        const recent = await recentDone(bucket, mid);
        const sub = subView(await readSub(bucket, mid).catch(() => null));
        return json({ ready, test, plans, sub, suspended: rec.status === "suspended", withdraw: !!rec.withdraw, settled: settled.map((r) => orderView(r.order ?? {})), recent }, 200, noStore);
      }
      if (!ready) return json({ error: "온라인 결제를 준비하고 있습니다. 고객센터로 문의해 주세요.", code: "pg-off" }, 503, noStore);
      if (rec.status === "suspended") return json({ error: "이용이 정지된 계정은 이용권을 구매할 수 없습니다. 고객센터로 문의해 주세요." }, 403, noStore);
      if (rec.withdraw) return json({ error: "탈퇴 예약 중에는 이용권을 구매할 수 없습니다. 마이페이지 회원정보에서 탈퇴 예약을 취소해 주세요." }, 400, noStore);
      if (!isBuyPlan(body.plan)) return json({ error: "이용권을 골라 주세요." }, 400);
      const plan = body.plan;
      // 화면이 본 금액과 지금 서버 금액이 다르면(관리자가 요금을 바꾼 사이) 다시 확인하게 한다
      if (body.amount !== undefined && Number(body.amount) !== prices[plan]) return json({ error: "이용권 금액이 바뀌었습니다. 화면을 새로 열어 금액을 확인해 주세요.", code: "price-changed" }, 409, noStore);
      const orderId = `bm${Date.now().toString(36)}${hex(crypto.getRandomValues(new Uint8Array(6)))}`;
      const amount = prices[plan];
      // 나이스페이먼츠 상품명 40바이트 한도 안 (한글 3바이트)
      const orderName = `${planName(plan)} 이용권 1개월`;
      await createOrder(bucket, mid, { orderId, mid, bizno: String(rec.bizno ?? ""), plan, amount, orderName, status: "ready", createdAt: nowIso() });
      return json({ orderId, amount, orderName, storeId: env.PORTONE_STORE_ID, channelKey: env.PORTONE_CHANNEL_KEY, test, customerName: String(rec.name ?? "").slice(0, 10), customerEmail: String(rec.email ?? rec.auth?.email ?? "").slice(0, 100) }, 200, noStore);
    }
    case "confirm": {
      if (!post) break;
      if (!env.PORTONE_API_SECRET) return json({ error: "온라인 결제를 준비하고 있습니다. 고객센터로 문의해 주세요.", code: "pg-off" }, 503, noStore);
      const orderId = s(body.paymentId ?? body.orderId, 64);
      if (!ORDER_ID.test(orderId)) return json({ error: "결제 정보가 올바르지 않습니다." }, 400);
      // 브라우저가 보낸 값으로는 아무것도 켜지 않는다: 포트원에 기록된 결제 상태·금액만 본다 (payments.ts settleOrder)
      const r = await settleOrder(bucket, env, orderId, mid);
      if (r.status === "done") return json({ status: "ok", order: orderView(r.order!) }, 200, noStore);
      if (r.status === "missing") return json({ error: "주문을 찾지 못했습니다. 다시 구매해 주세요." }, 404, noStore);
      if (r.status === "busy") return json({ error: "결제를 확인하고 있습니다. 잠시 뒤 마이페이지 이용권 구매내역에서 확인해 주세요.", code: "busy" }, 409, noStore);
      if (r.status === "refunded") return json({ error: `이 결제는 이용권에 적용할 수 없어 자동으로 취소(전액 환불)했습니다. 사유: ${String(r.order?.refundReason ?? r.error ?? "")}`, code: "refunded" }, 409, noStore);
      if (r.status === "refund-failed") return json({ error: "이 결제는 이용권에 적용할 수 없는데 자동 취소를 마치지 못했습니다. 고객센터로 알려 주시면 바로 환불해 드립니다.", code: "refund-failed" }, 409, noStore);
      return json({ error: "결제가 완료되지 않았습니다. 결제창에서 결제를 마치지 않았거나 취소한 경우 금액은 청구되지 않습니다.", code: "not-paid" }, 400, noStore);
    }
    case "bizcorp": {
      // 사업자정보설정의 기업 조회 결과 (사용자 요청 2026-12-08): 입찰점수 예측이 다시 조회하지 않고 이 값을 불러 쓴다.
      // 회원 기록과 따로 두어 ?account=me 응답을 가볍게 한다. 저장 시 회원의 지금 사업자번호 것만 받는다
      const k = `bizcorp/${mid}.json`;
      if (!post) {
        const saved = await readJson<{ bizno?: string }>(bucket, k);
        return json({ corp: saved && saved.bizno === String(rec.bizno) ? saved : null }, 200, noStore);
      }
      const corp = body.corp as Record<string, unknown> | undefined;
      if (!corp || typeof corp !== "object" || String(corp.bizno ?? "") !== String(rec.bizno)) return json({ error: "회원 사업자등록번호의 조회 결과가 아닙니다." }, 400, noStore);
      const out = { ...corp, savedAt: nowIso() };
      await putJson(bucket, k, out);
      return json({ status: "ok", corp: out }, 200, noStore);
    }
    case "pred": {
      // 입찰점수 예측 결과 저장·불러오기 (predsave.ts). 마감일 기준 3개월 보관
      const r = await handlePred(bucket as unknown as PredBucket, mid, post ? s(body.k, 70) : (sp.get("k") ?? ""), post, body, rawSize);
      return json(r.body, r.status, noStore);
    }
    case "assess": {
      // 공고별 사정율 표본: 로그인 회원만 (공개 파일 /award-analysis 에는 없다, src/lib/awards/assessShard.ts)
      const id = sp.get("id") ?? "";
      if (!/^[\w.-]{1,60}$/.test(id)) return json({ error: "잘못된 공고 번호" }, 400, noStore);
      const k = assessKey(id);
      let hit = assessMemo.get(k);
      if (!hit || Date.now() - hit.at > 600_000) {
        hit = { at: Date.now(), data: (await readJson<Record<string, unknown>>(bucket, k)) ?? {} };
        assessMemo.set(k, hit);
      }
      return json({ assess: hit.data[id] ?? null }, 200, noStore);
    }
    case "mybox": {
      const mk = `mybox/${mid}.json`;
      // 즐겨찾기: 마감 후 3개월이 지난 공고는 돌려주지 않고 저장할 때 지운다 (src/lib/mybox.ts favExpiresAt 와 같은 규칙)
      const keep = (x: { closeAt?: string; addedAt?: string }) => {
        const base = Date.parse(x.closeAt ?? "") || Date.parse(x.addedAt ?? "");
        if (!base) return true;
        const d = new Date(base);
        d.setUTCMonth(d.getUTCMonth() + 3);
        return d.getTime() >= Date.now();
      };
      if (!post) {
        const cur = (await readJson<{ items?: { closeAt?: string; addedAt?: string }[]; at?: number }>(bucket, mk)) ?? { items: [], at: 0 };
        return json({ ...cur, items: (cur.items ?? []).filter(keep) }, 200, noStore);
      }
      const items = Array.isArray(body.items) ? body.items.slice(0, 500) : [];
      const clean = items.map((x) => {
        const o = (x ?? {}) as Record<string, unknown>;
        const src = o.src === "apt" || o.src === "nuri" ? o.src : undefined;
        const href = s(o.href, 200);
        return { no: s(o.no, 40), id: s(o.id, 50), title: s(o.title, 300), agency: s(o.agency, 100), closeAt: s(o.closeAt, 40), openAt: s(o.openAt, 40) || undefined, label: s(o.label, 30) || undefined, memo: s(o.memo, 1000) || undefined, addedAt: s(o.addedAt, 40), ...(src ? { src } : {}), ...(/^\/[\w\-/]*\?[\w\-=&%.]*$/.test(href) ? { href } : {}) };
      }).filter((x) => x.no && x.id && keep(x));
      const out = { items: clean, at: Date.now() };
      await putJson(bucket, mk, out);
      return json({ status: "ok", at: out.at }, 200, noStore);
    }
  }
  return json({ error: "지원하지 않는 요청입니다." }, 400);
}

/** 관리자 화면 회원 목록용: 지금 요금제·적용 한도와 이번 기간 사용 건수 (무료 체험은 누적 건수). analysis = 입찰 분석 한도·사용 건수 */
export async function memberLimit(bucket: AdminBucket, rec: Rec, billing: Record<string, unknown> | null, cfg: { pricing: { liteQuota: number; standardQuota: number; liteAnalysis?: number; standardAnalysis?: number }; trialLimit: number; trialAnalysis?: number }, trialUsed: number): Promise<LimitInfo & { used: number; analysis: { base: number | null; quota: number | null; custom: boolean; used: number } }> {
  const id = memberId(rec);
  const lim = limitOf(billing as Parameters<typeof limitOf>[0], cfg.pricing, cfg.trialLimit, rec.limit);
  const la = limitOf(billing as Parameters<typeof limitOf>[0], cfg.pricing, cfg.trialAnalysis ?? cfg.trialLimit, rec.limit, undefined, "analysis");
  const paid = lim.tier !== "trial" && !!lim.period;
  const [u, a] = await Promise.all([
    paid ? readJson<{ used?: UseEntry[] }>(bucket, `usage/${id}/${lim.period!.from}.json`) : null,
    readJson<{ used?: UseEntry[] }>(bucket, paid ? `usage-a/${id}/${lim.period!.from}.json` : `trial-a/${id}.json`),
  ]);
  const analysis = { base: la.base, quota: la.quota, custom: la.custom, used: charged(uniqUse(a?.used ?? [])) };
  return { ...lim, used: paid ? charged(uniqUse(u?.used ?? [])) : trialUsed, analysis };
}

/**
 * 간편 로그인 제공자가 돌려보내는 주소 GET {worker}/oauth/{naver|kakao|google}?code&state (oauth.ts 흐름 2).
 * 결과는 사이트 화면으로 다시 보낸다: 로그인 /login?social=코드, 연결 /account?social=linked-제공자, 오류 ?social_error=문구
 */
export async function handleOAuthCallback(req: Request, env: AccountEnv): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname.split("/").pop();
  const site = safeBack(env, undefined);
  const fail = (back: string, page: string, msg: string) => redirect(`${back}${page}?social_error=${encodeURIComponent(msg)}`);
  if (!isProvider(p) || !env.AWARDS) return fail(site, "/login", "간편 로그인을 처리하지 못했습니다.");
  const bucket = env.AWARDS;
  const state = url.searchParams.get("state") ?? "";
  const st = validId(state) ? await readJson<OAuthState>(bucket, stateKey(state)) : null;
  if (st) await bucket.delete(stateKey(state));
  if (!st || st.p !== p || st.exp < Date.now()) return fail(site, "/login", "간편 로그인 시간이 지났습니다. 다시 시도해 주세요.");
  if (!(await sameBrowser(req, env, st.b))) return fail(site, "/login", OTHER_BROWSER);
  const back = safeBack(env, st.back);
  const page = st.mode === "link" ? "/account" : "/login";
  const code = url.searchParams.get("code") ?? "";
  if (!code || url.searchParams.get("error")) return fail(back, page, `${PROVIDER_NAME[p]} 로그인을 취소했습니다.`);
  let prof: SocialProfile;
  try { prof = await fetchProfile(env, p, code.slice(0, 600), callbackUrl(req, p), state); } catch (e) {
    // 제공자가 준 오류 코드(invalid_client 등)를 붙여 원인(키·설정)을 알 수 있게 한다. 비밀 값은 담기지 않는다
    const why = String((e as Error)?.message ?? "").replace(/[^\w\-. ]/g, "").slice(0, 80);
    console.log(`oauth ${p} fail: ${why}`);
    return fail(back, page, `${PROVIDER_NAME[p]}에서 회원 정보를 받지 못했습니다. 잠시 후 다시 시도해 주세요.${why ? ` (${why})` : ""}`);
  }
  const sk = await socialKey(p, prof.sub);
  const ownerId = (await readJson<{ id?: string }>(bucket, sk))?.id ?? "";
  const owner = ownerId ? await readJson(bucket, `members/${ownerId}.json`) : null;

  if (st.mode === "link") {
    const rec = st.id ? await readJson(bucket, `members/${st.id}.json`) : null;
    if (!rec?.auth || !st.id) return fail(back, page, "로그인이 풀렸습니다. 다시 로그인한 뒤 연결해 주세요.");
    if (owner && ownerId !== st.id) return fail(back, page, `이 ${PROVIDER_NAME[p]} 계정은 이미 다른 회원에 연결되어 있습니다.`);
    const cur = socialOf(rec)[p];
    if (cur && cur.sub !== prof.sub) return fail(back, page, `이미 다른 ${PROVIDER_NAME[p]} 계정이 연결되어 있습니다. 연결을 해제한 뒤 다시 연결해 주세요.`);
    const has = otherLinked(rec, p);
    if (has) return fail(back, page, ONE_ONLY(has));
    rec.social = { ...socialOf(rec), [p]: { sub: prof.sub, at: new Date().toISOString(), ...(prof.email ? { email: normEmail(prof.email) } : {}) } };
    addVerified(rec, prof.email, prof.phone);
    await putJson(bucket, sk, { id: st.id });
    await putJson(bucket, `members/${st.id}.json`, rec);
    await indexMember(env, bucket, st.id, rec);
    return redirect(`${back}/account?social=linked-${p}`);
  }

  const c = randomId();
  const exp = Date.now() + 15 * 60_000;
  const val: OAuthCode = owner?.auth ? { kind: "session", id: ownerId, p, exp } : { kind: "new", exp, ...prof };
  if (st.b) val.b = st.b;
  await putJson(bucket, codeKey(c), val);
  return redirect(`${back}/login?social=${c}${st.next ? `&next=${encodeURIComponent(st.next)}` : ""}`);
}
