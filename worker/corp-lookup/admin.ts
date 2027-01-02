/**
 * 관리자 화면(/admin) API. 모든 요청은 ?admin=동작 이고, 로그인(login)만 빼고 Authorization: Bearer 토큰이 있어야 한다.
 *
 * - POST login                : 1단계 아이디·비밀번호 → 확인표 + 2단계 인증(등록 전이면 등록 화면), 2단계 { ticket, code } → 12시간 서명 토큰. 관리자 아이디가 아닌 아이디로 IP마다 15분에 5번 틀리면 15분 잠금(관리자 아이디 시도는 잠금 없음)
 * - POST download            : CSV 내려받기 기록 (감사 기록만)
 * - GET/POST backup           : 회원·결제 자료 백업 목록·지금 백업·복구 시험 (backup.ts)
 * - GET/POST totp             : 관리자 2단계 인증 상태·설정·켜기·끄기 (security.ts)
 * - GET  members              : 가입자 전부 + 무료 체험 사용 공고 + 결제 요약 + 마지막 조회 시각
 * 회원을 가리키는 bizno= 값은 회원 ID (account.ts memberId: 첫 회원은 사업자번호, 같은 번호로 더 가입한 회원은 '사업자번호-8자리').
 * 무료 체험(trial/{회원 ID})도 회원마다 따로다.
 * - POST member&bizno=        : 가입 정보 고치기 (회사명·담당자·연락처·이메일·업종·지역·규모·키워드·메일 수신·상태·메모)
 * - POST member-create        : 회원 직접 등록 (가입과 같은 항목 + 비밀번호(비우면 임시 비밀번호 발급) + 이용권 + 이용 한도)
 * - POST member-delete&bizno= : 탈퇴 처리 (가입 정보·결제 기록 삭제, 무료 체험 사용 기록은 남긴다)
 * - POST withdraw-cancel&bizno= : 회원의 탈퇴 예약 취소
 * - POST trial-reset&bizno=[&kind=predict|analysis] : 무료 체험 사용 기록 초기화 (kind 없으면 공고 예측·입찰 분석 둘 다)
 * - POST member-limit&bizno=  : 회원별 개별 이용 한도 { quota: 숫자 | null(무제한), analysis?: 숫자 | null, memo } 또는 { reset: true } (요금제 기본 한도로)
 * - POST usage-reset&bizno=   : 유료 이용권 이번 기간 공고 예측·입찰 분석 사용 기록 초기화
 * - POST password-temp&bizno= : 임시 비밀번호 발급 (회원 로그인, account.ts). 화면에 한 번만 보여 주고 저장하지 않는다
 * - GET  member-usage&bizno=  : 이용내역 (공고 예측·입찰 분석 기간별·무료 체험 기록, 저장된 예측 결과 목록)
 * - POST member-usage&bizno=  : 이용내역 한 줄 추가·고치기·지우기 { kind: predict|analysis, scope: trial|YYYY-MM-DD, op: add|edit|remove, k, title?, f?, t? }
 * - POST pred-delete&bizno=   : 저장된 입찰점수 예측 결과 하나 지우기 { k }
 * - GET/POST ipblock          : 접속 차단 IP 목록 (ipblock.ts) { rules: [{ ip, memo }] } 전체 저장
 * - GET bots / POST bots { ip } : 자동 차단한 로봇 IP 목록 / 차단 풀기 (botguard.ts)
 * - GET  billing&bizno=       : 결제 기록 / POST billing&bizno= : 결제 기록 저장 (결제 대행사 연동 전이라 손으로 적는다)
 * - GET  hits&days=&kinds=    : 날짜별 집계 (요청·API·페이지 조회 등, metrics.ts)
 * - GET  logs[&errors=1]      : 최근 요청 기록
 * - GET  audit                : 관리자 로그인·변경 기록
 * - GET  apiusage&days=        : 공공데이터포털 호출(중계 서버 + 빌드·수집), Anthropic 호출·토큰 (ops.ts)
 * - GET  storage[&fresh=1]     : R2 저장 용량
 * - GET  actions               : GitHub Actions 최근 실행
 * - GET  opsconfig / POST opsconfig : API 일일 한도·환율 (관리자만 보는 값, R2 config/admin.json)
 * - GET  settings / POST settings : 사이트 설정 (공지 띠·요금·무료 체험 건수·기능). 사이트는 공개 주소 ?config=1 로 읽는다
 *
 * R2 저장 위치: members/{사업자번호}.json, trial/{사업자번호}.json, billing/{사업자번호}.json
 */
import { metricsStub, type AuditRow, type MetricsNs } from "./metrics";
import { actions, apiUsage, storage } from "./ops";
import { listBackups, runBackup, verifyBackup, type BBucket } from "./backup";
import { readSealState, sealExisting, type Keyring } from "./sealed";
import { keepAutoPays, listPayments, reconcile, refundPayment, resolvePayment } from "./payops";
import { cancelSub, SubBusy, withSubLock } from "./subscription";
import type { SmartroEnv } from "./smartro";
import { accessOn, accessPassed } from "./access";
import { dropLoginLog, listLoginLog } from "./loginlog";
import { adminFail, adminFailClear, adminLocked, clearTry, newTotpSecret, readTotp, takeTry, totpStep, writeTotp, type AdminTotp } from "./security";
import { IPBLOCK_MAX, matchRule, readIpRules, writeIpRules } from "./ipblock";
import { ADMIN_IDLE_MS, ADMIN_MID, endAllMemberSessions, endMemberSessions, endSession, openSession, sessionAlive } from "./sessions";
import { botRows, freeBot, syncZone, ipKeyOf } from "./botguard";
import { USAGE_DIR, USE_KEY, uniqUse, type UseEntry } from "./account";
import type { UsageKind } from "../../src/lib/usagePeriod";
import { adminMember, cancelWithdraw, createMemberByAdmin, finishWithdraw, indexMember, issueTempPassword, processDueWithdrawals, moveEmail, normEmail, memberLimit, memberId, MEMBER_ID, type MemberAuth } from "./account";
import { limitOf, MAX_QUOTA } from "../../src/lib/usagePeriod";
import { DEFAULT_CONFIG, normalizeConfig, type SiteConfig } from "../../src/lib/siteConfigCore";
import { safeError } from "../../src/lib/safeError";

/** 사이트 설정 (R2 config/site.json). 한 인스턴스 안에서 1분 동안 다시 읽지 않는다 */
let cfgCache: { at: number; v: SiteConfig } | null = null;
/** 입찰 분석 개별 한도 값: undefined = 요금제 기본, null = 무제한, false = 잘못된 값 */
function analysisLimit(v: unknown): number | null | undefined | false {
  if (v === undefined || v === "") return undefined;
  if (v === null) return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= MAX_QUOTA ? n : false;
}

export async function readSiteConfig(bucket: AdminBucket | undefined): Promise<SiteConfig> {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache.v;
  let v = DEFAULT_CONFIG;
  if (bucket) {
    const o = await bucket.get("config/site.json");
    if (o) { try { v = normalizeConfig(JSON.parse(new TextDecoder().decode(await o.arrayBuffer()))); } catch { /* 기본값 */ } }
  }
  cfgCache = { at: Date.now(), v };
  return v;
}

export interface AdminBucket {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: string, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string; size?: number }[]; truncated: boolean; cursor?: string }>;
}

export interface AdminEnv extends Omit<SmartroEnv, "METRICS"> {
  AWARDS?: AdminBucket;
  /** 회원 토큰 서명 비밀값(선택, account.ts signKey). 같은 사람 찾기 색인 서명도 같은 키 */
  MEMBER_SECRET?: string;
  ADMIN_ID?: string;
  ADMIN_PASSWORD?: string;
  METRICS?: MetricsNs;
  /** 사이트 도메인 (account.ts cookieMode 와 같은 값) */
  COOKIE_SITE?: string;
  /** 관리자 기능 앞의 Cloudflare 로그인 (access.ts) */
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  CF_FIREWALL_TOKEN?: string;
  /** GitHub Actions 상태 조회용 (선택, 읽기 전용 토큰). 없으면 공개 API */
  GITHUB_TOKEN?: string;
  BACKUP?: BBucket;
  BACKUP_KEY?: string;
  /** 기본 nparkup/vidding */
  GITHUB_REPO?: string;
  /** 암호화로 감싸지 않은 원래 버킷과 키 묶음 (index.ts sealedEnv). 백업은 암호화된 그대로 복사한다 */
  AWARDS_RAW?: AdminBucket;
  SEAL_RING?: Keyring;
}

/**
 * 관리자 토큰을 로그인한 브라우저에 묶는 쿠키 (HttpOnly 라 화면 스크립트가 읽지 못한다).
 * 토큰 서명에 이 값의 해시가 들어가, 토큰 글자만 훔쳐서는 다른 곳에서 쓸 수 없다. 화면·서버가 같은 사이트일 때만 쓴다
 */
const ADMIN_COOKIE = "__Host-bm_a";
const adminMarkOf = (req: Request | undefined) => new RegExp(`(?:^|;\\s*)${ADMIN_COOKIE}=([0-9a-f]{48})(?:;|$)`).exec(req?.headers.get("Cookie") ?? "")?.[1] ?? "";
/** 화면(Origin)과 이 서버가 둘 다 COOKIE_SITE 아래인지 */
function sameSiteReq(req: Request, env: AdminEnv): boolean {
  const site = (env.COOKIE_SITE ?? "").trim().toLowerCase();
  if (!site) return false;
  const under = (h: string) => h === site || h.endsWith(`.${site}`);
  try { return under(new URL(req.headers.get("Origin") ?? "").hostname) && under(new URL(req.url).hostname); } catch { return false; }
}

/** 관리자 로그인 유지 시간 */
const ADMIN_SESSION_MS = 12 * 3600_000;

type Json = (body: unknown, status?: number, extra?: Record<string, string>) => Response;

const readJson = async (bucket: AdminBucket, key: string) => {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as Record<string, unknown>; } catch { return null; }
};
const putJson = (bucket: AdminBucket, key: string, v: unknown) => bucket.put(key, JSON.stringify(v), { httpMetadata: { contentType: "application/json" } });

export async function handleAdmin(req: Request, env: AdminEnv, json: Json, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  const sp = new URL(req.url).searchParams;
  // 예전 화면 주소(?adminlogin, ?members)도 받는다
  const action = sp.get("admin") ?? (sp.has("adminlogin") ? "login" : sp.has("delete") ? "member-delete" : "members");
  const noStore = { "Cache-Control": "no-store" };
  // 접속기록은 접속지를 알아볼 수 있어야 해서 전체 IP를 남긴다 (안전성 확보조치 기준 접속기록, ISMS-P 2.9.4)
  const ip = req.headers.get("CF-Connecting-IP") ?? "";
  const audit = (action2: string, detail: string) => {
    if (!env.METRICS) return;
    const row: AuditRow = { ts: Date.now(), action: action2, detail, ip, who: /^login-(fail|locked)$/.test(action2) ? "" : env.ADMIN_ID };
    ctx.waitUntil(metricsStub(env.METRICS).fetch("https://metrics/rec", { method: "POST", body: JSON.stringify({ audit: [row] }) }).catch(() => undefined));
  };
  if (!env.AWARDS) return json({ error: "off" }, 503);
  if (!env.ADMIN_ID || !env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 10) return json({ error: "관리자 계정이 아직 설정되지 않았습니다." }, 503);
  const bucket = env.AWARDS;
  const raw = env.AWARDS_RAW ?? bucket;

  // Cloudflare 로그인(access.ts)을 거치지 않은 브라우저는 로그인 시도부터 받지 않는다. gate = 화면이 먼저 물어보는 것
  const passed = await accessPassed(req, env);
  if (action === "gate") return json({ on: accessOn(env), passed }, 200, noStore);
  if (!passed) return json({ error: "Cloudflare 로그인을 먼저 해 주세요.", code: "gate" }, 401, noStore);

  if (action === "login") {
    // 로그인은 두 단계다 (사용자 요청 2026-12-28).
    // 1단계 { id, password } → 맞으면 5분짜리 확인표(ticket)와 다음 단계: 2단계 인증이 켜져 있으면 "code", 아직 등록 전이면 "setup"(새 인증 키·QR 주소)
    // 2단계 { ticket, code } → 인증 앱 6자리가 맞으면 12시간 토큰. 등록 단계였으면 이때 2단계 인증이 켜진다
    if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
    const fullIp = req.headers.get("CF-Connecting-IP") ?? "";
    let b: { id?: unknown; password?: unknown; code?: unknown; ticket?: unknown } = {};
    try { b = (await req.json()) as typeof b; } catch { /* 빈 입력 */ }
    const slow = () => new Promise((r) => setTimeout(r, 1000)); // 대입 시도를 느리게
    const issue = async (totp: AdminTotp | null, how: string) => {
      await adminFailClear(bucket, fullIp);
      audit("login", how);
      // 관리자가 로그인한 곳은 로봇 자동 차단에서 30일 동안 뺀다 (botguard.ts)
      if (env.METRICS && fullIp) ctx.waitUntil(freeBot(env.METRICS, ipKeyOf(req), "admin").catch(() => undefined));
      const exp = Date.now() + ADMIN_SESSION_MS;
      const mark = sameSiteReq(req, env) ? hex(crypto.getRandomValues(new Uint8Array(24)).buffer) : "";
      const cookie: Record<string, string> = mark ? { "Set-Cookie": `${ADMIN_COOKIE}=${mark}; Path=/; Max-Age=${ADMIN_SESSION_MS / 1000}; Secure; HttpOnly; SameSite=Strict` } : {};
      return json({ token: await openAdmin(exp, env, totp, mark, req), exp }, 200, { ...noStore, ...cookie });
    };
    /** 인증 앱 코드 확인. 한 번 쓴 코드는 다시 받지 않는다 (엿본 코드를 30초 안에 다시 쓰지 못하게) */
    const codeOk = async (totp: AdminTotp, code: string): Promise<"ok" | "bad" | "used"> => {
      const step = await totpStep(totp.secret, code);
      if (step === null) return "bad";
      return (await takeTry(env.METRICS, bucket, `totp-used:${step}`, 1, 5 * 60_000)) ? "ok" : "used";
    };
    const USED = "이미 쓴 인증 코드입니다. 인증 앱에 다음 숫자가 나오면 넣어 주세요.";

    if (typeof b.ticket === "string" && b.ticket) {
      const totp = await readTotp(bucket, true);
      const kind = await checkTicket(b.ticket, env, totp);
      if (!kind) return json({ error: "확인 시간이 지났습니다. 아이디와 비밀번호부터 다시 넣어 주세요.", restart: true }, 401, noStore);
      // 확인표 하나로 5번까지, 모두 합쳐 1시간에 50번까지만 확인한다 (비밀번호를 알아낸 사람이 6자리를 대입하지 못하게).
      // 아이디·비밀번호 단계에는 잠금이 없다 (사용자 결정 2026-12-07)
      if (!(await takeTry(env.METRICS, bucket, `2fa:${b.ticket.slice(-64)}`, 5, TICKET_MS))) {
        audit("login-fail", "인증 코드 5번 틀림, 처음부터");
        return json({ error: "인증 코드를 여러 번 틀렸습니다. 아이디와 비밀번호부터 다시 넣어 주세요.", restart: true }, 401, noStore);
      }
      if (!(await takeTry(env.METRICS, bucket, "2fa:all", 50, 3600_000))) {
        audit("login-locked", "인증 코드 시도가 너무 많음");
        return json({ error: "인증 코드 시도가 너무 많아 잠시 막았습니다. 1시간 뒤에 다시 시도해 주세요." }, 429, noStore);
      }
      const ok = totp ? await codeOk(totp, String(b.code ?? "")) : "bad";
      if (ok === "used") return json({ error: USED }, 401, noStore);
      if (!totp || ok !== "ok") {
        audit("login-fail", kind === "setup" ? "인증 앱 등록 코드 틀림" : "인증 코드 틀림");
        await slow();
        return json({ error: "인증 코드가 맞지 않습니다. 인증 앱에 지금 나온 6자리를 넣어 주세요." }, 401, noStore);
      }
      if (kind === "setup") {
        const next = { ...totp, on: true, at: new Date().toISOString() };
        await writeTotp(bucket, next);
        audit("totp-on", "2단계 인증 켬 (로그인 중 등록)");
        return issue(next, "로그인 (2단계 인증 등록)");
      }
      return issue(totp, "로그인 (2단계 인증)");
    }

    const idOk = await sameSecret(String(b.id ?? ""), env.ADMIN_ID);
    // 관리자 아이디로 시도할 때는 실패 잠금을 쓰지 않는다(사용자 요청 2026-12-07). 다른 아이디로 틀리면 IP마다 15분에 5번 잠금
    if (!idOk && (await adminLocked(bucket, fullIp))) {
      audit("login-locked", "잠금 중 시도");
      return json({ error: "로그인을 여러 번 실패해 15분 동안 이 곳에서 로그인할 수 없습니다." }, 429, noStore);
    }
    const pwOk = await sameSecret(String(b.password ?? ""), env.ADMIN_PASSWORD);
    if (!idOk || !pwOk) {
      if (!idOk) await adminFail(bucket, fullIp);
      audit("login-fail", !idOk ? "아이디 틀림" : "비밀번호 틀림");
      await slow();
      return json({ error: "아이디 또는 비밀번호가 맞지 않습니다." }, 401, noStore);
    }
    let totp = await readTotp(bucket, true);
    // 예전 화면처럼 세 칸을 한 번에 보내도 받는다
    if (totp?.on && b.code) {
      if (!(await takeTry(env.METRICS, bucket, "2fa:all", 50, 3600_000))) return json({ error: "인증 코드 시도가 너무 많아 잠시 막았습니다. 1시간 뒤에 다시 시도해 주세요." }, 429, noStore);
      if ((await codeOk(totp, String(b.code))) === "ok") return issue(totp, "로그인 (2단계 인증)");
    }
    if (totp?.on) {
      audit("login-step", "비밀번호 확인, 인증 코드 기다림");
      return json({ step: "code", ticket: await signTicket("code", env, totp) }, 200, noStore);
    }
    // 아직 2단계 인증을 등록하지 않았다: 새 키를 만들어 등록 화면을 보여 준다 (등록을 마쳐야 들어갈 수 있다)
    totp = { secret: newTotpSecret(), on: false, at: new Date().toISOString() };
    await writeTotp(bucket, totp);
    audit("login-step", "비밀번호 확인, 인증 앱 등록 기다림");
    return json({ step: "setup", ticket: await signTicket("setup", env, totp), ...totpSetup(totp.secret, env) }, 200, noStore);
  }
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (action === "logout") {
    // 서버 세션을 끊어 남은 토큰도 쓸 수 없게 한다
    if (await checkAdmin(token, env, bucket, req)) {
      await endSession(env.METRICS, ADMIN_MID, await adminSid(token));
      audit("logout", "로그아웃");
    }
    return json({ status: "ok" }, 200, { ...noStore, "Set-Cookie": `${ADMIN_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict` });
  }
  if (!(await checkAdmin(token, env, bucket, req))) return json({ error: "로그인이 필요합니다." }, 401, noStore);

  const bizno = sp.get("bizno") ?? sp.get("delete") ?? "";
  const needBizno = () => MEMBER_ID.test(bizno);
  const post = req.method === "POST";

  /** 2단계 인증 켜기·끄기 코드. 로그인과 같이 한 번 쓴 코드는 다시 받지 않는다 */
  const freshCode = async (secret: string, code: string) => {
    const step = await totpStep(secret, code);
    return step !== null && takeTry(env.METRICS, bucket, `totp-used:${step}`, 1, 5 * 60_000);
  };

  switch (action) {
    case "members": {
      if (post) break;
      const all = await listMembers(bucket, env, await readSiteConfig(bucket));
      audit("members-view", `회원 목록 조회 ${all.members.length}명`);
      return json(all, 200, noStore);
    }
    case "member": {
      if (!post || !needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      if (!cur) return json({ error: "가입 정보가 없습니다." }, 404);
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const next: Record<string, unknown> = { ...cur, ...cleanMember(b), bizno: cur.bizno ?? bizno.slice(0, 10), updatedAt: new Date().toISOString() };
      if (!next.company || !next.name) return json({ error: "회사명과 담당자 이름은 비울 수 없습니다." }, 400);
      if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(next.email))) return json({ error: "이메일 주소를 확인해 주세요." }, 400);
      // 로그인하는 회원이면 이메일을 바꿀 때 로그인 이메일도 같이 바꾼다
      const auth = cur.auth as MemberAuth | undefined;
      if (auth && next.email && normEmail(String(next.email)) !== auth.email) {
        if (!(await moveEmail(bucket, bizno, auth.email, String(next.email)))) return json({ error: "이 이메일은 다른 회원이 로그인에 쓰고 있습니다." }, 409);
        next.auth = { ...auth, email: normEmail(String(next.email)) };
      }
      await putJson(bucket, `members/${bizno}.json`, next);
      await indexMember(env, bucket, bizno, next);
      if (next.status === "suspended") await endMemberSessions(env.METRICS, bizno);
      audit("member-edit", `${bizno}${cur.status !== next.status ? ` 상태 ${next.status === "suspended" ? "이용 정지" : "정상"}` : ""}`);
      return json({ status: "ok", member: adminMember(next) }, 200, noStore);
    }
    case "member-create": {
      if (!post) break;
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      // 이용 한도·이용권은 저장 전에 먼저 확인한다
      const lb = (b.limit ?? {}) as Record<string, unknown>;
      let limit: Record<string, unknown> | undefined;
      const at = new Date().toISOString();
      if (lb.mode === "admin") limit = { quota: null, admin: true, memo: s(lb.memo, 200) || undefined, at };
      else if (lb.mode === "unlimited") limit = { quota: null, memo: s(lb.memo, 200) || undefined, at };
      else if (lb.mode === "num") {
        const q = Math.round(Number(lb.quota));
        if (!(Number.isFinite(q) && q >= 0 && q <= MAX_QUOTA)) return json({ error: `한도는 0 ~ ${MAX_QUOTA.toLocaleString()}건 사이로 정해 주세요.` }, 400);
        const a = analysisLimit(lb.analysis);
        if (a === false) return json({ error: `입찰 분석 한도는 0 ~ ${MAX_QUOTA.toLocaleString()}건 사이로 정해 주세요.` }, 400);
        limit = { quota: q, ...(a !== undefined ? { analysis: a } : {}), memo: s(lb.memo, 200) || undefined, at };
      }
      let bill: Billing | null = null;
      if (b.billing && typeof b.billing === "object" && (b.billing as Record<string, unknown>).plan) {
        const r = cleanBilling({ ...(b.billing as Record<string, unknown>), status: "active", payments: [] });
        if ("error" in r) return json(r, 400);
        if (!r.plan) return json({ error: "이용권을 확인해 주세요." }, 400);
        bill = r;
      }
      const made = await createMemberByAdmin(bucket, b);
      if ("error" in made) return json({ error: made.error }, made.status, noStore);
      const rec = made.rec;
      const no = memberId(rec);
      if (limit) { rec.limit = limit; await putJson(bucket, `members/${no}.json`, rec); }
      if (bill) await putJson(bucket, `billing/${no}.json`, { ...bill, updatedAt: at });
      await indexMember(env, bucket, no, rec);
      const cfg = await readSiteConfig(bucket);
      const t = await readJson(bucket, `trial/${no}.json`);
      const trial = (t?.used as unknown[]) ?? [];
      const quota = await memberLimit(bucket, rec, bill as unknown as Record<string, unknown> | null, cfg, trialCount(t));
      audit("member-create", `${no}${bill ? ` ${bill.plan}` : ""}${limit?.admin ? " 관리자 계정" : ""}`);
      return json({ status: "ok", member: { ...adminMember(rec), trial, billing: bill, quota, seen: null }, ...(made.temp ? { temp: made.temp } : {}) }, 200, noStore);
    }
    case "password-temp": {
      if (!post || !needBizno()) break;
      const r = await issueTempPassword(bucket, bizno);
      if ("error" in r) return json(r, 400, noStore);
      await endMemberSessions(env.METRICS, bizno);
      audit("password-temp", bizno);
      return json({ status: "ok", ...r }, 200, noStore);
    }
    case "login-log": {
      // 회원 한 명의 최근 로그인 성공·실패 (loginlog.ts)
      if (post || !needBizno()) break;
      audit("usage-view", `${bizno} 로그인 기록 조회`);
      return json({ rows: await listLoginLog(env.METRICS, bizno, 100) }, 200, noStore);
    }
    case "member-otp-off": {
      // 휴대폰과 복구 코드를 모두 잃은 회원의 2단계 인증 끄기. 본인인지 확인한 뒤에만 쓴다
      if (!post || !needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      const auth = cur?.auth as MemberAuth | undefined;
      if (!cur || !auth?.otp?.on) return json({ error: "2단계 인증이 켜져 있지 않습니다." }, 400, noStore);
      const { otp: _o, ...rest } = auth;
      void _o;
      const next = { ...cur, auth: rest };
      await putJson(bucket, `members/${bizno}.json`, next);
      await endMemberSessions(env.METRICS, bizno);
      audit("member-otp-off", bizno);
      return json({ status: "ok", member: adminMember(next) }, 200, noStore);
    }
    case "sessions-end": {
      // 회원 한 명(bizno) 또는 회원 전체(all: true)를 모든 기기에서 로그아웃시킨다. 가입 정보·비밀번호는 그대로
      if (!post) break;
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { /* 빈 입력 */ }
      if (b.all !== true && !needBizno()) break;
      const n = b.all === true ? await endAllMemberSessions(env.METRICS) : await endMemberSessions(env.METRICS, bizno);
      audit("sessions-end", `${b.all === true ? "회원 전체" : bizno} 로그인 ${n}개`);
      return json({ status: "ok", n }, 200, noStore);
    }
    case "member-delete": {
      if (!post || !needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { /* 사유 없음 */ }
      try { await cancelSub(bucket, env, bizno, true); } catch (e) { if (e instanceof SubBusy) return json({ error: e.message }, 409, noStore); }
      const done = cur ? await finishWithdraw(bucket, cur, "admin", s(b.reason, 200) || undefined) : null;
      await endMemberSessions(env.METRICS, bizno);
      await dropLoginLog(env.METRICS, bizno).catch(() => undefined);
      audit("member-delete", bizno);
      return json({ status: "deleted", withdrawn: done }, 200, noStore);
    }
    case "withdraw-cancel": {
      if (!post || !needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      if (!cur) return json({ error: "가입 정보가 없습니다." }, 404);
      const next = await cancelWithdraw(bucket, cur);
      audit("withdraw-cancel", bizno);
      return json({ status: "ok", member: adminMember(next) }, 200, noStore);
    }
    case "trial-reset": {
      if (!post || !needBizno()) break;
      // kind=predict 면 입찰점수 예측 이용내역만, kind=analysis 면 입찰 분석 이용내역만 지운다
      const kind = sp.get("kind");
      if (kind !== "analysis") await bucket.delete(`trial/${bizno}.json`);
      if (kind !== "predict") await bucket.delete(`trial-a/${bizno}.json`);
      audit("trial-reset", kind === "predict" || kind === "analysis" ? `${bizno} ${kind}` : bizno);
      return json({ status: "ok" }, 200, noStore);
    }
    case "member-limit": {
      // 회원별 개별 이용 한도. { quota: 숫자 | null(무제한) , memo } 저장, { reset: true } 면 요금제 기본 한도로 되돌린다
      if (!post || !needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      if (!cur) return json({ error: "가입 정보가 없습니다." }, 404);
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const next: Record<string, unknown> = { ...cur };
      if (b.reset === true) delete next.limit;
      else if (b.admin === true) next.limit = { quota: null, admin: true, memo: s(b.memo, 200) || undefined, at: new Date().toISOString() };
      else {
        const q = b.quota === null ? null : Math.round(Number(b.quota));
        if (q !== null && !(Number.isFinite(q) && q >= 0 && q <= MAX_QUOTA)) return json({ error: `한도는 0 ~ ${MAX_QUOTA.toLocaleString()}건 사이로 정해 주세요.` }, 400);
        // analysis: 입찰 분석 개별 한도 (숫자 | null 무제한, 없으면 요금제 기본)
        const a = q === null ? undefined : analysisLimit(b.analysis);
        if (a === false) return json({ error: `입찰 분석 한도는 0 ~ ${MAX_QUOTA.toLocaleString()}건 사이로 정해 주세요.` }, 400);
        next.limit = { quota: q, ...(a !== undefined ? { analysis: a } : {}), memo: s(b.memo, 200) || undefined, at: new Date().toISOString() };
      }
      await putJson(bucket, `members/${bizno}.json`, next);
      const cfg = await readSiteConfig(bucket);
      const bill = await readJson(bucket, `billing/${bizno}.json`);
      const t = await readJson(bucket, `trial/${bizno}.json`);
      const quota = await memberLimit(bucket, next, bill, cfg, trialCount(t));
      const nl = next.limit as { quota: number | null; analysis?: number | null } | undefined;
      audit("member-limit", `${bizno} ${b.reset === true ? "기본 한도" : b.admin === true ? "관리자 계정" : nl && nl.quota === null ? "무제한" : `${nl?.quota}건${nl?.analysis !== undefined ? ` · 입찰 분석 ${nl.analysis === null ? "무제한" : `${nl.analysis}건`}` : ""}`}`);
      return json({ status: "ok", member: adminMember(next), quota }, 200, noStore);
    }
    case "usage-reset": {
      // 유료 이용권 이번 기간 공고 예측·입찰 분석 사용 기록을 지운다 (무료 체험은 trial-reset)
      if (!post || !needBizno()) break;
      const cfg = await readSiteConfig(bucket);
      const bill = await readJson(bucket, `billing/${bizno}.json`);
      const lim = limitOf(bill as Parameters<typeof limitOf>[0], cfg.pricing, cfg.trialLimit, null);
      if (lim.tier === "trial" || !lim.period) return json({ error: "이용 중인 이용권이 없습니다." }, 400);
      await bucket.delete(`usage/${bizno}/${lim.period.from}.json`);
      await bucket.delete(`usage-a/${bizno}/${lim.period.from}.json`);
      audit("usage-reset", `${bizno} ${lim.period.from}`);
      return json({ status: "ok" }, 200, noStore);
    }
    case "member-usage": {
      // 관리자 이용내역 관리: 공고 예측(usage/·trial/)과 입찰 분석(usage-a/·trial-a/) 사용 기록, 저장된 예측 결과(pred/m/)
      if (!needBizno()) break;
      const cur = await readJson(bucket, `members/${bizno}.json`);
      if (!cur) return json({ error: "가입 정보가 없습니다." }, 404);
      if (!post) {
        const cfg = await readSiteConfig(bucket);
        const bill = await readJson(bucket, `billing/${bizno}.json`);
        const lim = limitOf(bill as Parameters<typeof limitOf>[0], cfg.pricing, cfg.trialLimit, null);
        const read = async (kind: UsageKind) => {
          const dir = USAGE_DIR[kind];
          const keys: string[] = [];
          let cursor: string | undefined;
          do {
            const r = await bucket.list({ prefix: `${dir.paid}/${bizno}/`, cursor, limit: 1000 });
            for (const o of r.objects) if (/\/\d{4}-\d{2}-\d{2}\.json$/.test(o.key)) keys.push(o.key);
            cursor = r.truncated ? r.cursor : undefined;
          } while (cursor);
          keys.sort().reverse();
          const periods = await Promise.all(keys.slice(0, 36).map(async (k) => ({ from: k.slice(-15, -5), used: uniqUse(((await readJson(bucket, k))?.used as UseEntry[]) ?? []).map(viewUse) })));
          const t = await readJson(bucket, `${dir.trial}/${bizno}.json`);
          return { periods, trial: uniqUse((t?.used as UseEntry[]) ?? []).map(viewUse) };
        };
        const preds: { k: string; savedAt?: string; exp?: string }[] = [];
        let cursor: string | undefined;
        const pb = raw as unknown as { list(o: { prefix: string; cursor?: string; limit?: number; include?: string[] }): Promise<{ objects: { key: string; uploaded?: Date; customMetadata?: Record<string, string> }[]; truncated: boolean; cursor?: string }> };
        do {
          const r = await pb.list({ prefix: `pred/m/${bizno}/`, cursor, limit: 1000, include: ["customMetadata"] });
          for (const o of r.objects) {
            const m = o.key.match(/^pred\/m\/[^/]+\/(nara|apt|nuri|d2b)\/(.+)\.json\.gz$/);
            if (m) preds.push({ k: `${m[1]}:${m[2]}`, savedAt: o.uploaded ? new Date(o.uploaded).toISOString() : undefined, exp: o.customMetadata?.exp });
          }
          cursor = r.truncated && preds.length < 3000 ? r.cursor : undefined;
        } while (cursor);
        preds.sort((a, z) => (z.savedAt ?? "").localeCompare(a.savedAt ?? ""));
        const [predict, analysis] = await Promise.all([read("predict"), read("analysis")]);
        audit("usage-view", `${bizno} 이용내역 조회`);
        return json({ predict, analysis, preds, current: lim.tier !== "trial" && lim.period ? lim.period.from : null }, 200, noStore);
      }
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const kind: UsageKind = b.kind === "analysis" ? "analysis" : "predict";
      const scope = s(b.scope, 10);
      if (scope !== "trial" && !DATE.test(scope)) return json({ error: "기간을 확인해 주세요." }, 400);
      const k = s(b.k, 80);
      if (!USE_KEY[kind].test(k)) return json({ error: kind === "predict" ? "공고 키는 nara:공고번호, apt:입찰번호, nuri:공고번호, d2b:공고번호 형식입니다." : "입찰 분석 키는 agency:기관코드, bid:공고번호.기관코드, corp:사업자번호 형식입니다." }, 400);
      const dir = USAGE_DIR[kind];
      const key = scope === "trial" ? `${dir.trial}/${bizno}.json` : `${dir.paid}/${bizno}/${scope}.json`;
      const file = (await readJson(bucket, key)) ?? {};
      const list = uniqUse(((file.used as UseEntry[]) ?? []).filter(Boolean));
      const i = list.findIndex((e) => e.k === k);
      const op = b.op === "remove" ? "remove" : b.op === "edit" ? "edit" : "add";
      const t = b.t !== undefined && Number.isFinite(Date.parse(String(b.t))) ? Date.parse(String(b.t)) : undefined;
      if (op === "add") {
        if (i >= 0) return json({ error: "이미 들어 있는 항목입니다." }, 409);
        list.push({ k, t: t ?? Date.now(), ...(s(b.title, 120) ? { title: s(b.title, 120) } : {}), ...(b.f === true ? { f: 1 as const } : {}) });
      } else {
        if (i < 0) return json({ error: "해당 기록을 찾지 못했습니다." }, 404);
        if (op === "remove") list.splice(i, 1);
        else {
          const e = { ...list[i] };
          if ("title" in b) { const tt = s(b.title, 120); if (tt) e.title = tt; else delete e.title; }
          if ("f" in b) { if (b.f === true) e.f = 1; else delete e.f; }
          if (t !== undefined) e.t = t;
          list[i] = e;
        }
      }
      list.sort((a, z) => a.t - z.t);
      if (!list.length && Object.keys(file).every((x) => x === "used")) await bucket.delete(key);
      else await putJson(bucket, key, { ...file, used: list });
      audit("member-usage", `${bizno} ${kind === "predict" ? "공고 예측" : "입찰 분석"} ${scope === "trial" ? "무료 체험" : scope} ${op === "add" ? "추가" : op === "remove" ? "삭제" : "수정"} ${k}`);
      return json({ status: "ok", used: list.map(viewUse) }, 200, noStore);
    }
    case "pred-delete": {
      if (!post || !needBizno()) break;
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const m = s(b.k, 80).match(/^(nara|apt|nuri|d2b):([A-Za-z0-9._-]{1,60})$/);
      if (!m) return json({ error: "잘못된 공고 키" }, 400);
      await raw.delete(`pred/m/${bizno}/${m[1]}/${m[2]}.json.gz`);
      audit("pred-delete", `${bizno} ${m[0]}`);
      return json({ status: "ok" }, 200, noStore);
    }
    case "ipblock": {
      const fullIp = req.headers.get("CF-Connecting-IP") ?? "";
      if (!post) {
        const rules = await readIpRules(bucket, true);
        return json({ rules, myIp: fullIp, mine: matchRule(fullIp, rules)?.ip ?? null, max: IPBLOCK_MAX }, 200, noStore);
      }
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const before = await readIpRules(bucket, true);
      const r = await writeIpRules(bucket, b.rules);
      if (r.bad.length) return json({ error: `IP 형식을 확인해 주세요: ${r.bad.slice(0, 5).join(", ")}` }, 400, noStore);
      const added = r.rules.filter((x) => !before.some((y) => y.ip === x.ip)).map((x) => x.ip);
      const removed = before.filter((x) => !r.rules.some((y) => y.ip === x.ip)).map((x) => x.ip);
      audit("ipblock", `차단 ${r.rules.length}개${added.length ? ` · 추가 ${added.slice(0, 5).join(" ")}` : ""}${removed.length ? ` · 해제 ${removed.slice(0, 5).join(" ")}` : ""}`);
      return json({ status: "ok", rules: r.rules, myIp: fullIp, mine: matchRule(fullIp, r.rules)?.ip ?? null, max: IPBLOCK_MAX }, 200, noStore);
    }
    case "bots": {
      // 자동 차단한 로봇 IP (botguard.ts). GET 목록, POST { ip } 차단 풀기
      if (!env.METRICS) return json({ error: "off" }, 503, noStore);
      if (post) {
        let b: Record<string, unknown> = {};
        try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
        const target = s(b.ip, 60);
        if (!(await botRows(env.METRICS)).some((r) => r.ip === target)) return json({ error: "목록에 없는 IP입니다." }, 404, noStore);
        await freeBot(env.METRICS, target);
        await syncZone(env.METRICS, env).catch(() => undefined);
        audit("bot-free", `로봇 자동 차단 해제 ${target}`);
      }
      return json({ rows: await botRows(env.METRICS), zone: !!env.CF_FIREWALL_TOKEN, now: Date.now() }, 200, noStore);
    }
    case "billing": {
      if (!needBizno()) break;
      if (!post) {
        audit("billing-view", `${bizno} 결제 기록 조회`);
        return json({ billing: (await readJson(bucket, `billing/${bizno}.json`)) ?? null }, 200, noStore);
      }
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const rec = cleanBilling(b);
      if ("error" in rec) return json(rec, 400);
      try {
        await withSubLock(bucket, env, bizno, async () => {
          const cur = await readJson(bucket, `billing/${bizno}.json`);
          rec.payments = keepAutoPays(rec.payments, cur?.payments);
          await putJson(bucket, `billing/${bizno}.json`, { ...rec, ...(cur?.auto ? { auto: true } : {}), updatedAt: new Date().toISOString() });
        });
      } catch (e) { if (e instanceof SubBusy) return json({ error: e.message }, 409, noStore); throw e; }
      audit("billing", `${bizno} ${rec.plan || "-"} ${rec.status}`);
      return json({ status: "ok", billing: rec }, 200, noStore);
    }
    case "payments": {
      // 자동결제 처리 내역 (payops.ts). GET 목록, POST { step: "resolve" | "refund" | "check", id, … , code }
      if (!post) {
        audit("billing-view", "자동결제 처리 내역 조회");
        return json(await listPayments(bucket, env), 200, noStore);
      }
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      if (b.step === "check") {
        const r = await reconcile(bucket, env);
        return json({ status: "ok", check: r }, 200, noStore);
      }
      if (b.step !== "resolve" && b.step !== "refund") break;
      const reason = s(b.reason, 50);
      if (b.step === "refund" && reason.length < 2) return json({ error: "취소 사유를 적어 주세요." }, 400, noStore);
      if (b.step === "resolve" && typeof b.paid !== "boolean") return json({ error: "확인한 결과를 골라 주세요." }, 400, noStore);
      // 돈이 움직이는 처리는 로그인돼 있어도 인증 앱 코드를 한 번 더 확인한다 (열어 둔 화면이나 훔친 로그인으로 환불하지 못하게)
      const totp = await readTotp(bucket, true);
      if (!totp?.on) return json({ error: "관리자 2단계 인증을 켠 뒤에 처리할 수 있습니다." }, 403, noStore);
      if (!(await takeTry(env.METRICS, bucket, "2fa:pay", 5, 15 * 60_000))) return json({ error: "인증 코드를 여러 번 틀렸습니다. 15분 뒤에 다시 시도해 주세요." }, 429, noStore);
      if (!(await freshCode(totp.secret, String(b.code ?? "")))) {
        audit("pay-code-fail", `${s(b.id, 40)} 인증 코드 틀림`);
        return json({ error: "인증 코드가 맞지 않거나 이미 쓴 코드입니다. 다음 숫자가 나오면 넣어 주세요." }, 400, noStore);
      }
      await clearTry(env.METRICS, bucket, "2fa:pay").catch(() => undefined);
      const r = await (b.step === "refund"
        ? refundPayment(bucket, env, s(b.id, 40), Number(b.amount), reason, env.ADMIN_ID)
        : resolvePayment(bucket, env, s(b.id, 40), b.paid as boolean, s(b.tid, 40), env.ADMIN_ID)
      ).catch((e) => { if (e instanceof SubBusy) return { ok: false as const, error: e.message }; throw e; });
      if (!r.ok) return json({ error: r.error }, 409, noStore);
      return json({ ...(await listPayments(bucket, env)), status: "ok" }, 200, noStore);
    }
    case "totp": {
      // 관리자 2단계 인증 (security.ts). GET 상태, POST { step: "setup" | "enable" | "disable", code }
      const cur = await readTotp(bucket, true);
      if (!post) return json({ on: !!cur?.on, pending: !!cur && !cur.on }, 200, noStore);
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      if (b.step === "setup") {
        if (cur?.on) return json({ error: "이미 켜져 있습니다. 끈 뒤 다시 설정해 주세요." }, 400, noStore);
        const secret = newTotpSecret();
        await writeTotp(bucket, { secret, on: false, at: new Date().toISOString() });
        return json(totpSetup(secret, env), 200, noStore);
      }
      if (b.step === "enable") {
        if (!cur || cur.on) return json({ error: "먼저 새 인증 키를 만들어 주세요." }, 400, noStore);
        if (!(await freshCode(cur.secret, String(b.code ?? "")))) return json({ error: "인증 코드가 맞지 않거나 이미 쓴 코드입니다. 인증 앱의 지금 숫자를 넣어 주세요." }, 400, noStore);
        const next = { ...cur, on: true, at: new Date().toISOString() };
        await writeTotp(bucket, next);
        audit("totp-on", "2단계 인증 켬");
        // 서명 키가 바뀌어 기존 토큰(다른 기기 포함)은 모두 풀린다. 이 화면은 새 토큰으로 이어 간다
        const exp = Date.now() + ADMIN_SESSION_MS;
        return json({ on: true, token: await openAdmin(exp, env, next, adminMarkOf(req), req), exp }, 200, noStore);
      }
      if (b.step === "disable") {
        if (cur?.on && !(await takeTry(env.METRICS, bucket, "2fa:off", 5, 15 * 60_000))) return json({ error: "인증 코드를 여러 번 틀렸습니다. 15분 뒤에 다시 시도해 주세요." }, 429, noStore);
        if (cur?.on && !(await freshCode(cur.secret, String(b.code ?? "")))) return json({ error: "인증 코드가 맞지 않거나 이미 쓴 코드입니다. 다음 숫자가 나오면 넣어 주세요." }, 400, noStore);
        await writeTotp(bucket, null);
        audit("totp-off", "2단계 인증 끔");
        const exp = Date.now() + ADMIN_SESSION_MS;
        return json({ on: false, token: await openAdmin(exp, env, null, adminMarkOf(req), req), exp }, 200, noStore);
      }
      break;
    }
    case "backup": {
      // 회원·결제 자료 백업 (backup.ts). GET 목록, POST { step: "run" } 지금 백업, { step: "verify" } 복구 시험(덮어쓰지 않음)
      if (!post) {
        const seal = env.SEAL_RING ? { on: !!env.SEAL_RING.current, state: await readSealState(raw, env.SEAL_RING) } : { on: false, state: null };
        return json({ ...(await listBackups(env.BACKUP)), encrypted: !!env.BACKUP_KEY, seal }, 200, noStore);
      }
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      if (b.step === "run") {
        const r = await runBackup(raw as unknown as BBucket, env.BACKUP, env.BACKUP_KEY);
        audit("backup", "error" in r ? `실패: ${r.error}` : `${r.key} ${r.bytes}바이트`);
        return json(r, "error" in r ? 503 : 200, noStore);
      }
      if (b.step === "verify") {
        const r = await verifyBackup(raw as unknown as BBucket, env.BACKUP, env.BACKUP_KEY);
        audit("backup-verify", r.ok ? `${(r as { file: string }).file} 확인` : `실패: ${(r as { reason: string }).reason}`);
        return json(r, 200, noStore);
      }
      if (b.step === "seal") {
        // 회원 개인정보 암호화 (sealed.ts): 남은 평문·예전 키 파일을 지금 키로 다시 쓴다
        if (!env.SEAL_RING?.current) return json({ error: "암호화 키(MEMBER_KEY)가 아직 없습니다. 저장소 Secrets에 넣고 중계 서버를 다시 배포해 주세요." }, 503, noStore);
        const r = await sealExisting(raw as unknown as Parameters<typeof sealExisting>[0], env.SEAL_RING, { max: 500 });
        audit("seal", `암호화 ${r.sealed} · 남은 평문 ${r.plain} · 예전 키 ${r.otherKey}`);
        return json(r, 200, noStore);
      }
      break;
    }
    case "download": {
      // 관리자 화면이 CSV를 내려받을 때 남기는 기록 (파일은 화면에서 만든다)
      if (!post) break;
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { /* 빈 입력 */ }
      audit("download", `${s(b.what, 80) || "CSV"} ${Math.max(0, Math.round(Number(b.rows) || 0))}명`);
      return json({ status: "ok" }, 200, noStore);
    }
    case "settings": {
      if (!post) return json({ config: await readSiteConfig(bucket), defaults: DEFAULT_CONFIG }, 200, noStore);
      let b: unknown;
      try { b = await req.json(); } catch { return json({ error: "잘못된 요청" }, 400); }
      const prev = await readSiteConfig(bucket);
      const next = { ...normalizeConfig(b), updatedAt: new Date().toISOString() };
      await putJson(bucket, "config/site.json", next);
      cfgCache = { at: Date.now(), v: next };
      const changed = (["banner", "pricing", "trialLimit", "features"] as const).filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
      audit("settings", changed.length ? `바뀐 항목: ${changed.join(", ")}` : "변경 없음");
      return json({ status: "ok", config: next }, 200, noStore);
    }
    case "apiusage": {
      if (post) break;
      const days = Math.min(60, Math.max(1, Number(sp.get("days") || 30)));
      return json(await apiUsage(bucket, env.METRICS, days), 200, noStore);
    }
    case "storage": {
      if (post) break;
      return json(await storage(bucket, sp.get("fresh") === "1"), 200, noStore);
    }
    case "actions": {
      if (post) break;
      try { return json(await actions(env.GITHUB_REPO || "nparkup/vidding", env.GITHUB_TOKEN), 200, noStore); } catch (e) { return json({ error: safeError(e) }, 502, noStore); }
    }
    case "opsconfig": {
      if (!post) return json({ ops: (await readJson(bucket, "config/admin.json")) ?? {} }, 200, noStore);
      let b: Record<string, unknown> = {};
      try { b = (await req.json()) as Record<string, unknown>; } catch { return json({ error: "잘못된 요청" }, 400); }
      const quotas: Record<string, number> = {};
      for (const [k, v] of Object.entries((b.quotas ?? {}) as Record<string, unknown>).slice(0, 100)) {
        const n = Math.round(Number(v));
        if (/^[\w.-]{1,80}$/.test(k) && n > 0 && n < 1e9) quotas[k] = n;
      }
      const rate = Math.round(Number(b.krwPerUsd));
      const ops = { quotas, krwPerUsd: rate > 100 && rate < 10000 ? rate : 1400, updatedAt: new Date().toISOString() };
      await putJson(bucket, "config/admin.json", ops);
      audit("opsconfig", `API 한도 ${Object.keys(quotas).length}개, 환율 ${ops.krwPerUsd}`);
      return json({ status: "ok", ops }, 200, noStore);
    }
    case "hits":
    case "logs":
    case "audit": {
      if (post && action === "audit") {
        // 접속기록 정기 점검을 마쳤다는 기록 (ISMS-P 2.9.5). 점검한 날과 의견이 접속기록에 함께 남는다
        let b: Record<string, unknown> = {};
        try { b = (await req.json()) as Record<string, unknown>; } catch { /* 의견 없음 */ }
        audit("log-review", s(b.note, 200) || "이상 없음");
        return json({ status: "ok" }, 200, noStore);
      }
      if (post) break;
      if (!env.METRICS) return json({ error: "지표 저장소가 아직 없습니다." }, 503);
      const q = new URLSearchParams();
      for (const k of ["days", "kinds", "limit", "errors", "from", "to"]) { const v = sp.get(k); if (v) q.set(k, v); }
      const r = await metricsStub(env.METRICS).fetch(`https://metrics/${action}?${q}`);
      return json(await r.json(), r.status, noStore);
    }
  }
  return json({ error: "지원하지 않는 요청입니다." }, 400);
}

const s = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
/** 관리자 화면에 보내는 사용 기록 한 줄 (다른 회원 표시 m 은 뺀다) */
const viewUse = (e: UseEntry) => ({ k: e.k, t: e.t, ...(e.title ? { title: e.title } : {}), ...(e.f ? { f: 1 } : {}) });
const list = (v: unknown, max: number) => (Array.isArray(v) ? v.map((x) => s(x, 60)).filter(Boolean).slice(0, max) : undefined);

/** 관리자가 고칠 수 있는 가입 정보만 골라 다듬는다 (사업자번호·가입일은 못 바꾼다) */
function cleanMember(b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const str: [string, number][] = [["company", 100], ["name", 40], ["email", 120], ["phone", 30], ["size", 40], ["keywords", 200], ["plan", 20], ["memo", 1000]];
  for (const [k, max] of str) if (k in b) out[k] = s(b[k], max);
  for (const [k, max] of [["licenses", 40], ["regions", 20]] as [string, number][]) { const l = list(b[k], max); if (l) out[k] = l; }
  if ("agreeMail" in b) out.agreeMail = b.agreeMail === true;
  if ("status" in b) out.status = b.status === "suspended" ? "suspended" : "active";
  return out;
}

export interface Payment { id: string; date: string; kind: "pay" | "refund"; amount: number; method: string; memo: string }
export interface Billing {
  /** 이용권 (lite·standard). unlimited·monthly·annual은 예전 요금제로 남은 기록 */
  plan: "" | "lite" | "standard" | "unlimited" | "monthly" | "annual";
  status: "none" | "active" | "cancelled" | "expired" | "refunded";
  start: string;
  end: string;
  memo: string;
  payments: Payment[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function cleanBilling(b: Record<string, unknown>): Billing | { error: string } {
  const plan = (["lite", "standard", "unlimited", "monthly", "annual"] as const).find((x) => x === b.plan) ?? "";
  const status = (["none", "active", "cancelled", "expired", "refunded"] as const).find((x) => x === b.status) ?? "none";
  const start = s(b.start, 10);
  const end = s(b.end, 10);
  if ((start && !DATE.test(start)) || (end && !DATE.test(end))) return { error: "날짜는 YYYY-MM-DD 로 적어 주세요." };
  if (start && end && end < start) return { error: "종료일이 시작일보다 빠릅니다." };
  const raw = Array.isArray(b.payments) ? b.payments.slice(0, 200) : [];
  const payments: Payment[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    const date = s(p?.date, 10);
    const amount = Math.round(Number(p?.amount));
    if (!DATE.test(date) || !Number.isFinite(amount) || amount < 0 || amount > 100_000_000) return { error: "결제 내역의 날짜·금액을 확인해 주세요." };
    payments.push({ id: s(p.id, 40) || crypto.randomUUID(), date, kind: p.kind === "refund" ? "refund" : "pay", amount, method: s(p.method, 30), memo: s(p.memo, 200) });
  }
  payments.sort((a, z) => a.date.localeCompare(z.date));
  return { plan, status, start, end, memo: s(b.memo, 1000), payments };
}

/** 가입자 목록: members/ 전부와 사업자번호별 무료 체험 사용 공고(trial/), 결제 기록(billing/), 마지막 조회(Metrics seen) */
async function listMembers(bucket: AdminBucket, env: AdminEnv, cfg: SiteConfig) {
  // 마지막 이용일이 지난 탈퇴 예약은 목록을 만들기 전에 처리한다 (매일 예약 작업이 놓친 경우)
  await processDueWithdrawals(bucket).catch(() => 0);
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "members/", cursor, limit: 1000 });
    keys.push(...r.objects.map((o) => o.key));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && keys.length < 5000);
  // 결제 기록이 있는 번호만 읽는다
  const billed = new Set<string>();
  cursor = undefined;
  do {
    const r = await bucket.list({ prefix: "billing/", cursor, limit: 1000 });
    for (const o of r.objects) billed.add(o.key.slice(8).replace(/\.json$/, ""));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && billed.size < 5000);
  let seen: Record<string, { last: number; n: number }> = {};
  if (env.METRICS) {
    try {
      const r = (await (await metricsStub(env.METRICS).fetch("https://metrics/seen")).json()) as { rows: { bizno: string; last: number; n: number }[] };
      seen = Object.fromEntries(r.rows.map((x) => [x.bizno, { last: x.last, n: x.n }]));
    } catch { /* 지표가 없으면 비워 둔다 */ }
  }
  const out: unknown[] = [];
  for (let i = 0; i < keys.length; i += 20) {
    const part = await Promise.all(keys.slice(i, i + 20).map(async (k) => {
      const m = await readJson(bucket, k);
      if (!m) return null;
      const no = String(m.bizno);
      const id = memberId(m);
      const [t, bill] = await Promise.all([readJson(bucket, `trial/${id}.json`), billed.has(id) ? readJson(bucket, `billing/${id}.json`) : null]);
      const trial = (t?.used as unknown[]) ?? [];
      const quota = await memberLimit(bucket, m, bill, cfg, trialCount(t));
      return { ...adminMember(m), trial, billing: bill, quota, seen: seen[no] ?? null };
    }));
    out.push(...part.filter(Boolean));
  }
  // 탈퇴한 회원 기록 (최근 순)
  const wkeys: string[] = [];
  cursor = undefined;
  do {
    const r = await bucket.list({ prefix: "withdraw/done/", cursor, limit: 1000 });
    wkeys.push(...r.objects.map((o) => o.key));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && wkeys.length < 5000);
  const withdrawn: Record<string, unknown>[] = [];
  for (let i = 0; i < wkeys.length; i += 20) {
    const part = await Promise.all(wkeys.slice(i, i + 20).map((k) => readJson(bucket, k)));
    withdrawn.push(...(part.filter(Boolean) as Record<string, unknown>[]));
  }
  withdrawn.sort((a, b) => String(b.at ?? "").localeCompare(String(a.at ?? "")));
  return { members: out, withdrawn, limit: cfg.trialLimit, pricing: cfg.pricing, at: new Date().toISOString() };
}

/** 무료 체험 사용 건수 (같은 공고는 한 번) */
function trialCount(t: Record<string, unknown> | null): number {
  const used = (t?.used as { k?: string; f?: number }[] | undefined) ?? [];
  // f = 건수에 세지 않고 기록만 한 사용 (account.ts use)
  return new Set(used.filter((e) => !e.f).map((e) => e.k)).size;
}

/** 관리자 비밀번호 비교: 해시끼리 끝까지 비교해 응답 시간으로 맞힌 글자 수를 알 수 없게 한다 */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const h = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = a.length ? 0 : 1;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

/** 관리자 토큰 서명 키: 아이디·비밀번호(와 켜져 있으면 2단계 인증 키)에서 만든다. 비밀번호를 바꾸거나 2단계 인증을 켜고 끄면 이전 토큰은 모두 무효가 된다 */
async function adminKey(env: AdminEnv, totp: AdminTotp | null | undefined) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`bidmate-admin:${env.ADMIN_ID}:${env.ADMIN_PASSWORD}${totp?.on ? `:${totp.secret}` : ""}`));
  return crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
async function signAdmin(exp: number, env: AdminEnv, totp: AdminTotp | null | undefined, mark: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await adminKey(env, totp), new TextEncoder().encode(`admin.${exp}${mark ? `.${mark}` : ""}`));
  return `${exp}.${hex(sig)}`;
}
/** 인증 앱 등록 정보 (설정 키와 QR 코드에 넣을 otpauth 주소) */
function totpSetup(secret: string, env: AdminEnv) {
  const label = encodeURIComponent(`비드매트릭스 관리자:${env.ADMIN_ID}`);
  return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent("비드매트릭스")}&digits=6&period=30` };
}

/** 비밀번호까지 맞힌 뒤 2단계 화면에서 쓰는 5분짜리 확인표. 그때의 인증 키로 서명해 키가 바뀌면(새 등록·끄기) 함께 무효가 된다 */
const TICKET_MS = 5 * 60_000;
async function ticketSig(kind: "code" | "setup", exp: number, env: AdminEnv, totp: AdminTotp) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`bidmate-admin-2fa:${env.ADMIN_ID}:${env.ADMIN_PASSWORD}:${totp.secret}`));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`2fa.${kind}.${exp}`)));
}
async function signTicket(kind: "code" | "setup", env: AdminEnv, totp: AdminTotp): Promise<string> {
  const exp = Date.now() + TICKET_MS;
  return `${kind}.${exp}.${await ticketSig(kind, exp, env, totp)}`;
}
/** 확인표가 맞으면 단계 이름. 등록 확인표는 아직 켜지 않은 키에서만, 인증 확인표는 켜진 키에서만 통한다 */
async function checkTicket(ticket: string, env: AdminEnv, totp: AdminTotp | null): Promise<"code" | "setup" | null> {
  const m = /^(code|setup)\.(\d{10,16})\.([0-9a-f]{64})$/.exec(ticket);
  if (!m || !totp || Number(m[2]) < Date.now()) return null;
  const kind = m[1] as "code" | "setup";
  if ((kind === "code") !== totp.on) return null;
  return (await sameSecret(m[3], await ticketSig(kind, Number(m[2]), env, totp))) ? kind : null;
}
/** 관리자 로그인의 세션 번호 (토큰의 해시). 로그아웃하면 서버에서 끊는다 (sessions.ts) */
const adminSid = async (token: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`bidmate-admin-sid:${token}`))).slice(0, 32);
async function openAdmin(exp: number, env: AdminEnv, totp: AdminTotp | null, mark: string, req: Request): Promise<string> {
  const token = await signAdmin(exp, env, totp, mark);
  await openSession(env.METRICS, ADMIN_MID, await adminSid(token), req, exp - Date.now(), ADMIN_IDLE_MS);
  return token;
}
export async function checkAdmin(token: string, env: AdminEnv, bucket: AdminBucket | undefined, req: Request): Promise<boolean> {
  const m = /^(\d{10,16})\.([0-9a-f]{64})$/.exec(token);
  if (!m || Number(m[1]) < Date.now()) return false;
  if (!(await accessPassed(req, env))) return false;
  const mark = adminMarkOf(req);
  // 사이트에서 온 요청은 로그인한 브라우저의 쿠키가 꼭 있어야 한다
  if (!mark && sameSiteReq(req, env)) return false;
  const totp = bucket ? await readTotp(bucket) : null;
  if (!(await sameSecret(token, await signAdmin(Number(m[1]), env, totp, mark)))) return false;
  return sessionAlive(env.METRICS, ADMIN_MID, await adminSid(token));
}
