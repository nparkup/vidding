/**
 * 정적 사이트(GitHub Pages)용 기업 정보 중계 서버 (Cloudflare Worker).
 * 서비스키는 Worker 비밀값 DATA_GO_KR_SERVICE_KEY 에만 두고, 브라우저는 GET /?bizno=0000000000 만 부른다.
 * 허용한 사이트 주소(ALLOWED_ORIGINS)에서 온 요청에만 CORS를 열고, 같은 번호는 12시간 동안 캐시해 호출 한도를 아낀다.
 *
 * 유사 실적 조회 (src/lib/perfLookup.ts):
 * - GET /?perf=용역&bizno=..&from=YYYYMMDD&to=YYYYMMDD : 그 기간(최대 15주)의 낙찰 건. 지난 기간은 바뀌지 않아 30일 캐시한다
 * - GET /?ntce=공고번호,공고번호&biz=용역 : 공고번호별 세부품명·중분류 (30일 캐시)
 *
 * 낙찰 저장소 (R2 버킷 bidmate-awards, scripts/awards/collect.ts 가 매일 채운다):
 * - GET /?find=경로 : 낙찰 공고 찾기 색인 파일 (R2 idx/find/, src/lib/awards/find.ts). 찾기 계산은 브라우저가 한다
 * - GET /?corps=기업명 : 기업명 앞부분(법인 형태 글자 빼고)으로 낙찰·개찰 상위 업체 후보를 찾는다 (src/lib/awards/corps.ts, 1시간 캐시)
 * - GET /?awards=사업자번호&biz=용역 : 그 업체의 최근 3년 낙찰을 공고 분류와 함께. 조달청 API를 부르지 않는다 (6시간 캐시)
 * - GET /?awardmeta=1 : 저장소 수집 범위·완료 여부
 *
 * 백업 (backup.ts): 매일 0시 10분 회원·결제 자료를 bidmate-backup 버킷에, 탈퇴 회원 결제 기록 5년 보존·정리.
 * 보안 (security.ts): IP별 요청 제한(RL_AUTH·RL_AI·RL_API), Claude 하루 상한, 모든 응답 보안 헤더, 관리자 2단계 인증.
 *
 * 매월 정기결제 (subscription.ts·smartro.ts): 스마트로 카드 등록 결제창이 결과를 POST ?smartro-return=1 로 보낸다. 결제는 매일 0시 10분 cron.
 * 회원 로그인 (account.ts): ?account=동작. 가입·로그인·마이페이지·이용권 공고 예측 건수 차감·내 서류함.
 * 관리자 화면 (admin.ts): ?admin=동작. 로그인 뒤 서명 토큰으로 회원·결제·사용량·지표를 읽고 쓴다.
 * 운영 지표 (metrics.ts): 요청마다 경로·상태·처리 시간과 바깥 API 호출 수를 Durable Object Metrics에 날짜별로 더한다. ?pv= 는 페이지 조회.
 *
 * 실시간 이용자 수 (src/lib/presence.ts, 메인 상단 현황 줄):
 * - GET /?presence=브라우저ID : 사이트를 연 브라우저가 1분마다 부른다. 최근 PRESENCE_WINDOW_MS 안에 부른 브라우저 수를 돌려준다.
 *   Durable Object(Presence) 하나가 메모리에만 들고 있다 (저장소에 쓰지 않는다). ID 없이 부르면 세기만 한다.
 *
 * 공고 배점표 AI 판독 (src/lib/nara/aiSheet.ts):
 * - GET /?aisheet=공고번호-차수 : 사이트가 빌드 때 만든 /ai-input/{공고}.json 본문을 Claude로 읽어 검증한 배점표를 돌려준다.
 *   결과는 R2 ai-sheets/v{버전}/{공고}-{본문 해시}.json 에 두어 같은 공고는 한 번만 부른다. 키는 Worker 비밀값 ANTHROPIC_API_KEY.
 *   빌드가 첨부를 다 읽지 못한 공고(/attachments/{공고}.json 에 read 가 없음)는 여기서 첨부를 모두 받아 읽는다
 *   (src/lib/nara/liveSheet.ts, 같은 파일명은 하나만, 나라장터 주소만). 결과는 R2 ai-sheets/v{버전}/{공고}-live-{첨부 해시}.json
 * - GET /?opening=공고번호&biz=업무 : 낙찰 한 건의 개찰 참가 업체 전체 순위·투찰금액과 복수예비가격 (src/lib/awards/opening.ts, 하루 캐시).
 * 기업 특허 (src/lib/patents.ts, 평가점수 예측의 특허 항목):
 * - GET /?patents=사업자번호 : 특허청 등록원부 사업자 권리목록(공공데이터포털, 서비스키 DATA_GO_KR_SERVICE_KEY)으로 지금 살아 있는 특허권.
 *   실패하고 KIPRIS_API_KEY 가 있으면 KIPRIS Plus(출원인 법인 → 등록공보)로 한 번 더 찾는다 (월 호출 수를 patents/usage-YYYYMM.json 에 세어 상한 안에서).
 *   결과는 R2 patents/v2/{사업자번호}.json 에 30일 둔다
 * - GET /?relate=공고번호-차수 : 사이트의 /award-analysis/{공고}.json 에 있는 '같은 사업인지 애매한 후보'와 '핵심어로 찾은 다른 기관 낙찰'을 Claude로 확인한다
 *   (src/lib/awards/relate.ts). 결과는 R2 ai-relate/v{버전}/{공고}-{후보 해시}.json
 */
import { handleMailing } from "./mailing";
import { chargeDueSubs, handleSmartroReturn, SubBusy, sweepSubs } from "./subscription";
import { reconcile } from "./payops";
import { AWARDS_CRON, PAGES_CRON, dispatchCollect, dispatchRank } from "./dispatch";
import { lookupCompany, normalizeBizno, validBizno } from "../../src/lib/corpLookup";
import { lookupBid } from "../../src/lib/nara/bidLookup";
import { MAX_QUOTA, readOverride } from "../../src/lib/usagePeriod";
import { fetchNtceClasses, fetchWins, perfBizOf } from "../../src/lib/perfLookup";
import { readAwards, type R2BucketLike } from "../../src/lib/awards/read";
import { searchCorps } from "../../src/lib/awards/corps";
import { fetchOpening } from "../../src/lib/awards/opening";
import Anthropic from "@anthropic-ai/sdk";
import { RELATE_VERSION, relateAll, relateHash, type RelateResult } from "../../src/lib/awards/relate";
import { forecast, type AwardAnalysis } from "../../src/lib/awards/analysis";
import { LIKELY_CHECK_VERSION, checkLikelyWithAI, cleanLikelyList, likelyCheckHash, likelyCheckNames, likelyEvidence, sameProjectBids, type LikelyCheckResult, type LikelySubject } from "../../src/lib/awards/likelyCheck";
import { AI_SHEET_VERSION, readAiInput, type AiInput, type AiSheetResult } from "../../src/lib/nara/aiSheet";
import { downloadTexts, liveKey, readSheetLive, type LiveDocs } from "../../src/lib/nara/liveSheet";
import { SHEET_VERIFY_VERSION, cleanVerifySheet, verifyHash, verifySheetWithAI, type VerifyBid } from "../../src/lib/nara/sheetVerify";
import { sheetIssues } from "../../src/lib/sheetCheck";
import { excerpt, hasTableSignal } from "../../src/lib/nara/aiSheet";
import { rankFiles } from "../../src/lib/nara/attachText";
import { fetchPatents, fetchPatentsRgst, type PatentLookup } from "../../src/lib/patents";
import { handleAdmin, readSiteConfig } from "./admin";
import { matchRule, readIpRules } from "./ipblock";
import { TRAP_PATH, botBlocked, floodMinute, headerSign, reportBot, syncZone, trapSprung } from "./botguard";
import { GATE_PATH, handleGate } from "./access";
import { setHasher } from "./hasher";
import { purgeLinks } from "./links";
import { pruneLoginLog } from "./loginlog";
import { handleAccount, handleOAuthCallback, memberOfToken, memberId, processDueWithdrawals, sweepMemberCombos, tokenOf } from "./account";
import { purgeOAuth } from "./oauth";
import { safeError } from "../../src/lib/safeError";
import { badQuery } from "./routes";
import { metricsStub, patchFetch, takePending, truncIp, type MetricsNs, type RecBody } from "./metrics";
export { Metrics } from "./metrics";
export { Hasher } from "./hasher";
import { purgeRetained, exportAudit, runBackup, type BBucket } from "./backup";
import { netKey, overLimit, readBodyCapped, sameText, takeAiBudget, takeDaily, takeTry, withSecurityHeaders, type RateLimiter, jobKey } from "./security";
import { keyringOf, readSealState, sealBucket, sealExisting, type Keyring } from "./sealed";
import { purgePredictions, type PredBucket } from "./predsave";
import { industryCandidates, industryName } from "../../src/lib/industryCodes";
import { PERF_CHECK_VERSION, checkPerfWithAI, cleanPerfInput, perfCheckHash, type PerfCheckInput } from "../../src/lib/perfCheck";
import { REQ_CHECK_VERSION, checkReqWithAI, cleanReqInput, reqCheckHash, type ReqCheckInput } from "../../src/lib/reqCheck";

interface Env {
  DATA_GO_KR_SERVICE_KEY: string;
  /** 수집 워크플로를 제시간에 깨우는 GitHub 토큰 (Actions 읽기·쓰기, dispatch.ts) */
  ACTIONS_DISPATCH_TOKEN?: string;
  /** 낙찰 저장소 (wrangler.toml r2_buckets). 없으면 ?awards 는 ready:false */
  AWARDS?: R2BucketLike & {
    put(key: string, value: string, opts?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
    delete(key: string): Promise<unknown>;
    list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string; size?: number }[]; truncated: boolean; cursor?: string }>;
  };
  /** 운영 지표 (wrangler.toml durable_objects, metrics.ts). 없으면 기록하지 않는다 */
  METRICS?: MetricsNs;
  /** 공고 배점표 AI 판독용 Anthropic API 키 (Worker 비밀값). 없으면 ?aisheet 는 503 */
  ANTHROPIC_API_KEY?: string;
  /** AI 판독 모델 (기본 claude-haiku-5-5) */
  AI_SHEET_MODEL?: string;
  /** AI 판독 입력을 읽어 올 사이트 주소, 예: https://nparkup.github.io/vidding */
  SITE_URL?: string;
  /** 그 자리에서 첨부를 받을 때 허용하는 호스트 (쉼표 구분, 기본 www.g2b.go.kr) */
  ATTACH_HOSTS?: string;
  /** 기업 특허 조회 (KIPRIS Plus Open API 인증키, ?patents=). 없으면 status off */
  KIPRIS_API_KEY?: string;
  /** 특허 조회 월 호출 상한 (기본 950, KIPRIS Plus 무료 월 1,000회 안) */
  KIPRIS_MONTHLY_LIMIT?: string;
  /** 쉼표로 구분한 허용 Origin, 예: https://nparkup.github.io,http://localhost:3000 */
  ALLOWED_ORIGINS?: string;
  /** 관리자 화면(/admin) 아이디·비밀번호 (Worker 비밀값, 저장소 Secrets ADMIN_ID·ADMIN_PASSWORD 에서). 없으면 관리자 로그인은 503 */
  ADMIN_ID?: string;
  ADMIN_PASSWORD?: string;
  /** 회원 로그인 토큰 서명 키 (선택, 16자 이상). 없으면 R2 config/auth-key.json 에 만들어 둔 무작위 키를 쓴다 */
  MEMBER_SECRET?: string;
  /** Turnstile 비밀 키 (선택, 저장소 Secrets TURNSTILE_SECRET). 있으면 가입·로그인에서 로봇 확인 (security.ts) */
  TURNSTILE_SECRET?: string;
  /** 스마트로 정기결제(빌링) 직접 연동 (저장소 Secrets SMARTRO_*, smartro.ts). 상점 ID·상점키·SSP 몰 ID, 테스트 MID 면 SMARTRO_TEST=1 */
  SMARTRO_MID?: string;
  SMARTRO_MERCHANT_KEY?: string;
  SMARTRO_SSP_MALL_ID?: string;
  SMARTRO_TEST?: string;
  SMARTRO_CANCEL_PWD?: string;
  SMARTRO_TESTERS?: string;
  /** 실시간 이용자 수 (wrangler.toml durable_objects). 없으면 ?presence 는 503 */
  /** 회원·결제 자료 백업 버킷 (wrangler.toml, bidmate-backup). 없으면 백업하지 않는다 */
  BACKUP?: BBucket;
  /** 백업 암호화 키 (Worker 비밀값, 선택). 없으면 암호화하지 않고 비공개 버킷에만 둔다 */
  BACKUP_KEY?: string;
  /** 회원 개인정보 암호화 키 (Worker 비밀값, sealed.ts). 바꿀 때는 예전 키를 MEMBER_KEY_OLD 에 둔다 */
  MEMBER_KEY?: string;
  MEMBER_KEY_OLD?: string;
  /** sealedEnv 가 채운다: 감싸지 않은 원래 버킷과 키 묶음 */
  AWARDS_RAW?: Env["AWARDS"];
  SEAL_RING?: Keyring;
  /** 요청 제한 (wrangler.toml [[ratelimits]], IP마다 1분). 없으면 막지 않는다 */
  RL_AUTH?: RateLimiter;
  RL_AI?: RateLimiter;
  RL_API?: RateLimiter;
  /** 배점표 판독·같은 사업 판정이 하루에 Claude를 새로 부르는 상한 (기본 1500) */
  AI_DAILY_LIMIT?: string;
  /** 로그인 회원 한 명이 하루에 쓸 수 있는 회원 전용 조회 수 (기본 2000, memberGate) */
  MEMBER_DAILY_LIMIT?: string;
  /** 로그인 회원 한 명이 하루에 새로 부를 수 있는 Claude 판단 수 (기본 300). 한 계정이 전체 상한을 다 쓰지 못하게 */
  AI_MEMBER_DAILY?: string;
  /** 비회원이 하루에 새로 부를 수 있는 공공데이터포털 조회 수 (모두 합쳐, 기본 20000). 회원 몫의 호출 한도를 남겨 둔다 */
  ANON_DATA_DAILY?: string;
  /** Cloudflare 존 방화벽 토큰 (선택, 비밀값). 있으면 자동 차단 IP를 사이트 앞단에서도 막는다 (botguard.ts) */
  CF_FIREWALL_TOKEN?: string;
  /** 로그인 쿠키 도메인 (wrangler.toml). 있으면 workers.dev 주소를 닫는다 */
  COOKIE_SITE?: string;
  PRESENCE?: { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request | string): Promise<Response> } };
}

/** 이 시간 안에 신호를 보낸 브라우저를 '지금 보고 있는 이용자'로 센다. 화면은 1분마다 신호를 보낸다 */
const PRESENCE_WINDOW_MS = 150_000;

/** 지금 사이트를 열어 둔 브라우저 수. 한 인스턴스가 메모리에만 들고 있다 (아무도 없으면 지워져도 0이라 상관없다) */
export class Presence {
  private seen = new Map<string, number>();
  async fetch(req: Request): Promise<Response> {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const now = Date.now();
    if (id) this.seen.set(id, now);
    for (const [k, t] of this.seen) if (now - t > PRESENCE_WINDOW_MS) this.seen.delete(k);
    return new Response(JSON.stringify({ count: this.seen.size }), { headers: { "Content-Type": "application/json" } });
  }
}

const CACHE_SECONDS = 12 * 3600;
/** wrangler.toml crons 의 매시간 암호화 이어 하기 */
const HOURLY_CRON = "25 * * * *";

patchFetch();

/** 회원 자료 경로를 암호화해 읽고 쓰는 버킷으로 바꾼 env (sealed.ts). 원래 버킷은 AWARDS_RAW 로 남긴다 */
/**
 * Claude 판단을 새로 부르기 전 관문: IP별 분당 한도(RL_AI), 회원별 하루 한도, 전체 하루 상한.
 * 캐시에 있는 판단은 여기를 거치지 않는다 (같은 공고를 여러 번 다시 계산해도 캐시 응답은 막지 않아, 한도에 걸려 규칙 판정으로 바뀌는 일이 없게)
 */
async function aiBudget(req: Request, env: Env): Promise<boolean> {
  const ip = netKey(req.headers.get("CF-Connecting-IP") ?? "");
  if (ip && (await overLimit(env.RL_AI, `ai:${ip}`))) return false;
  const rec = await memberOfReq(req, env);
  if (rec && (await takeDaily(env.METRICS, `ai:${memberId(rec)}`, Number(env.AI_MEMBER_DAILY) > 0 ? Number(env.AI_MEMBER_DAILY) : 300)) === false) return false;
  return takeAiBudget(env.METRICS, env.AWARDS, env.AI_DAILY_LIMIT);
}

/**
 * Claude 판단을 화면 응답과 떼어 끝까지 돌리고 저장한다: 화면이 기다리다 끊어도(시간 초과·다시 계산) 판단은 캐시에 남아
 * 다음 요청은 같은 답을 받는다. 일시 오류(status error)는 저장하지 않는다
 */
async function runAndCache<T extends { status: string }>(env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, key: string, fn: () => Promise<T>): Promise<T> {
  const run = (async () => {
    const result = await fn();
    if (result.status !== "error" && env.AWARDS) await env.AWARDS.put(key, JSON.stringify(result), { httpMetadata: { contentType: "application/json" } });
    return result;
  })();
  ctx.waitUntil(run.catch(() => undefined));
  return run;
}

/** 회원 정보 암호화 키를 쓴 지 1년이 지났는지 (sealed.ts kidSince). 알림이 되풀이되지 않게 30일에 한 번만 true */
async function keyOldOnce(env: Env): Promise<boolean> {
  if (!env.AWARDS_RAW || !env.SEAL_RING?.current || !env.AWARDS) return false;
  const st = await readSealState(env.AWARDS_RAW as unknown as Parameters<typeof readSealState>[0], env.SEAL_RING).catch(() => null);
  if (!st?.since || Date.now() - Date.parse(st.since) < 365 * 86400_000) return false;
  return takeTry(env.METRICS, env.AWARDS as never, "key-old", 1, 30 * 86400_000);
}

async function sealedEnv(env: Env): Promise<Env> {
  setHasher((env as { HASHER?: unknown }).HASHER);
  if (!env.AWARDS) return env;
  const ring = await keyringOf(env);
  return { ...env, AWARDS: sealBucket(env.AWARDS, ring), AWARDS_RAW: env.AWARDS, SEAL_RING: ring };
}

/** 배점표 해석 확인이 쓰는 공고 본문 (R2): 즉석 판독이나 지난 확인이 첨부에서 읽어 둔 것 */
const verifyTextKey = (id: string) => `ai-text/v${AI_SHEET_VERSION}/${id}.json`;

/**
 * 배점표 해석 확인에 쓸 공고 본문: 사이트가 만든 판독 입력(/ai-input) > R2 에 둔 본문 > 사이트 첨부 목록(/attachments)의 첨부를 받아 읽은 본문.
 * 본문은 사이트 파일과 허용된 첨부 주소에서만 읽는다 (브라우저가 보낸 글은 쓰지 않는다)
 */
async function verifyText(env: Env, id: string, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<{ hash: string; text: string; bid?: { title?: string; contractMethod?: string; agency?: string } } | undefined> {
  const site = (env.SITE_URL ?? "").replace(/\/$/, "");
  const r = await fetch(`${site}/ai-input/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
  const input = r.ok ? ((await r.json().catch(() => undefined)) as (AiInput & { none?: boolean }) | undefined) : undefined;
  if (input && !input.none && input.text) return { hash: input.hash, text: input.text, bid: input.bid };
  const d = await fetch(`${site}/attachments/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
  const docs = d.ok ? ((await d.json().catch(() => undefined)) as LiveDocs | undefined) : undefined;
  const bid = docs?.bid ? { title: docs.bid.title, contractMethod: docs.bid.contractMethod, agency: docs.bid.agency } : undefined;
  const kept = await env.AWARDS?.get(verifyTextKey(id));
  if (kept) {
    const k = JSON.parse(new TextDecoder().decode(await kept.arrayBuffer())) as { hash: string; text: string };
    if (k.text) return { ...k, bid };
  }
  if (!docs?.files?.length) return undefined;
  const hosts = (env.ATTACH_HOSTS ?? "www.g2b.go.kr").split(",").map((h) => h.trim());
  const allowUrl = (u: string) => { try { const x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") && hosts.includes(x.hostname); } catch { return false; } };
  const files = rankFiles(docs.files).filter((f) => allowUrl(f.url));
  if (!files.length) return undefined;
  const { got } = await downloadTexts(files, 25_000);
  const named = got.filter((g): g is { name: string; text: string } => !!g && !!g.text.trim()).map((g) => `=== 파일: ${g.name} ===\n${g.text}`).join("\n");
  if (!named || !hasTableSignal(named)) return undefined;
  const text = excerpt(named);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  const hash = `t${(h >>> 0).toString(36)}${text.length.toString(36)}`;
  // 받지 못한 첨부가 있으면 두지 않는다 (다음에 다시 받는다)
  if (env.AWARDS && got.every((g, i) => g || files[i].kind === "사전규격")) ctx.waitUntil(env.AWARDS.put(verifyTextKey(id), JSON.stringify({ hash, text }), { httpMetadata: { contentType: "application/json" } }));
  return { hash, text, bid };
}

export default {
  /**
   * 요청 본문은 한도까지만 읽는다 (readBodyCapped).
   * 요청마다 경로·상태·처리 시간과 그 사이 바깥 호출(공공데이터포털·Anthropic)을 지표 저장소(Metrics)에 남긴다
   */
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const t0 = Date.now();
    let res: Response;
    let err = "";
    try {
      let r = req;
      let tooBig = false;
      if (req.method === "POST") {
        const body = await readBodyCapped(req);
        tooBig = body === null;
        if (body) r = new Request(req.url, { method: "POST", headers: req.headers, body: body as unknown as BodyInit });
      }
      res = tooBig
        ? new Response(JSON.stringify({ error: "입력이 너무 깁니다." }), { status: 413, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } })
        : await handle(r, await sealedEnv(env), ctx);
    } catch (e) {
      err = (e as Error).message ?? String(e);
      res = new Response(JSON.stringify({ error: "중계 서버 오류" }), { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (env.METRICS && req.method !== "OPTIONS" && keepLog(res.status)) ctx.waitUntil(flushMetrics(req, res, Date.now() - t0, err, env.METRICS).catch(() => undefined));
    return withSecurityHeaders(res);
  },
  /**
   * 매일 0시 10분(한국, wrangler.toml crons): 남은 평문 회원 자료 암호화, 매월 정기결제 청구, 마지막 이용일이 지난 회원 탈퇴 예약 처리,
   * 마감 3개월이 지난 입찰점수 예측 저장 결과 삭제, 백업.
   * 매시 25분: 암호화가 덜 끝났을 때만(키를 새로 넣었거나 바꾼 직후) 이어서 암호화한다. 같은 사람 찾기 색인 채우기(identity.ts).
   */
  async scheduled(ev: { cron?: string }, env0: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    // 2시간마다 공고·낙찰 수집을 GitHub Actions 수동 실행으로 깨운다 (dispatch.ts)
    if (ev.cron === AWARDS_CRON || ev.cron === PAGES_CRON) {
      ctx.waitUntil(dispatchCollect(ev.cron, env0.ACTIONS_DISPATCH_TOKEN).then((m) => console.log(m), () => undefined));
      return;
    }
    // 매일 0시 10분: 개찰 순위·참가업체 전체 수집을 깨운다 (dispatch.ts)
    if (ev.cron !== HOURLY_CRON) ctx.waitUntil(dispatchRank(env0.ACTIONS_DISPATCH_TOKEN).then((m) => console.log(`개찰 순위: ${m}`), () => undefined));
    if (!env0.AWARDS) return;
    const raw = env0.AWARDS;
    const env = await sealedEnv(env0);
    const ring = env.SEAL_RING!;
    const bucket = env.AWARDS!;
    const sealRaw = raw as unknown as Parameters<typeof sealExisting>[0];
    if (ev.cron === HOURLY_CRON) {
      // 기한이 지난 자동 차단을 Cloudflare 존에서 빼고, 넣지 못한 것을 다시 넣는다 (botguard.ts)
      ctx.waitUntil(syncZone(env.METRICS, env).catch(() => undefined));
      // 같은 사람 찾기 색인(identity.ts)을 예전 회원까지 100명씩 채운다
      ctx.waitUntil(sweepMemberCombos(env, bucket as unknown as Parameters<typeof sweepMemberCombos>[1]).then((r) => { if (r.added) console.log(`같은 사람 색인 ${r.seen}명 확인, ${r.added}개 추가`); }, () => undefined));
      if (!ring.current) return;
      ctx.waitUntil((async () => {
        const st = await readSealState(sealRaw, ring).catch(() => null);
        if (!st?.done) await sealExisting(sealRaw, ring).catch(() => undefined);
      })());
      return;
    }
    ctx.waitUntil((async () => {
      if (ring.current && !(await readSealState(sealRaw, ring).catch(() => null))?.done) await sealExisting(sealRaw, ring).catch(() => undefined);
      // 결제일이 된 매월 정기결제 청구·해지한 정기결제 끝내기 (subscription.ts). 탈퇴 처리보다 먼저(탈퇴 회원은 청구하지 않고 끝낸다)
      await chargeDueSubs(bucket as unknown as Parameters<typeof chargeDueSubs>[0], env).then((r) => { if (r.charged || r.failed || r.ended) console.log(`정기결제 ${r.charged}건 결제, ${r.failed}건 실패, ${r.ended}건 해지 끝`); }, () => undefined);
      await processDueWithdrawals(bucket, undefined, env.METRICS).catch(() => 0);
      await pruneLoginLog(env.METRICS).catch(() => undefined);
      // 지우지 못한 빌링키 다시 지우기, 주문·결제 내역·정기결제 대조 (payops.ts)
      const payBucket = bucket as unknown as Parameters<typeof reconcile>[0];
      await sweepSubs(payBucket, env).catch(() => undefined);
      await reconcile(payBucket, env).catch((e) => console.log(`결제 대조 실패: ${(e as Error).message}`));
      // 쓰지 않고 남은 간편 로그인 임시 값 (oauth.ts)
      await purgeOAuth(bucket as unknown as Parameters<typeof purgeOAuth>[0]).catch(() => 0);
      // 쓰지 않고 남은 메일 링크 (links.ts)
      await purgeLinks(bucket as unknown as Parameters<typeof purgeLinks>[0]).catch(() => 0);
      // 입찰점수 예측 저장 결과 중 마감일 기준 3개월이 지난 것을 지운다 (predsave.ts)
      await purgePredictions(raw as unknown as PredBucket).catch(() => undefined);
      // 회원·결제 자료를 별도 버킷에 백업 (backup.ts). 암호화된 파일은 암호화된 그대로 복사한다. 보존 기간이 지난 기록 정리는 매달 1일
      await runBackup(raw as unknown as BBucket, env.BACKUP, env.BACKUP_KEY).catch(() => undefined);
      // 어제 관리자 접속기록 사본 (backup.ts exportAudit)
      const ns = env.METRICS;
      if (ns) await exportAudit(async (from, to) => ((await (await metricsStub(ns).fetch(`https://metrics/audit?from=${from}&to=${to}&limit=10000`)).json()) as { rows: unknown[] }).rows, env.BACKUP as unknown as BBucket, env.BACKUP_KEY).catch(() => "");
      if (new Date(Date.now() + 9 * 3600e3).getUTCDate() === 1) await purgeRetained(bucket as unknown as BBucket).catch(() => 0);
    })());
  },
};

/** 로그인한 회원만 쓰는 조회 (memberGate). ?awardmeta 만 있는 요청(메인 누적 숫자)은 공개 */
const MEMBER_ONLY = ["awards", "find", "patents", "perf", "ntce", "aisheet", "relate", "likelycheck", "perfcheck", "reqcheck", "sheetverify"];

/**
 * 막은 요청(429·차단 IP 403)은 5초에 한 번만 지표에 남긴다: 요청을 쏟아부어 지표 저장소의 하루 쓰기 한도를 바닥내지 못하게.
 * 알림(alerts.yml)의 '요청 제한 100번 넘음'은 10분 남짓 이어진 공격이면 그대로 울린다
 */
let blockedLogAt = 0;
function keepLog(status: number): boolean {
  if (status !== 429 && status !== 403 && status !== 413) return true;
  if (Date.now() - blockedLogAt < 5000) return false;
  blockedLogAt = Date.now();
  return true;
}

/** 비회원이 공공데이터포털을 새로 부르는 조회의 하루 합계 한도. 넘었으면 true */
async function anonDataOver(req: Request, env: Env): Promise<boolean> {
  if (await memberOfReq(req, env)) return false;
  return (await takeDaily(env.METRICS, "data:anon", Number(env.ANON_DATA_DAILY) > 0 ? Number(env.ANON_DATA_DAILY) : 20_000)) === false;
}
const ANON_OVER = "오늘 비회원 조회 한도를 모두 썼습니다. 로그인하면 계속 이용할 수 있습니다.";

const IP_BLOCKED = { error: "이 곳에서는 사이트에 접속할 수 없습니다.", code: "ip-blocked", blocked: true };

/** 요청의 로그인 회원 (토큰·쿠키, 정지 회원 제외). 없으면 null. 같은 요청에서 두 번 읽지 않게 기억한다 */
const memberMemo = new WeakMap<Request, Promise<Record<string, unknown> | null>>();
function memberOfReq(req: Request, env: Env): Promise<Record<string, unknown> | null> {
  let p = memberMemo.get(req);
  if (!p) {
    const token = tokenOf(req);
    p = token && env.AWARDS
      ? memberOfToken(token, env as never, env.AWARDS as never).then((r) => (r && r.status !== "suspended" ? r : null)).catch(() => null)
      : Promise.resolve(null);
    memberMemo.set(req, p);
  }
  return p;
}

/** 회원 전용 조회 확인. 통과면 null, 아니면 돌려줄 응답 내용 */
async function memberGate(req: Request, env: Env): Promise<{ status: number; body: Record<string, unknown> } | null> {
  const rec = await memberOfReq(req, env);
  if (!rec) return { status: 401, body: { error: "로그인한 회원만 이용할 수 있습니다.", code: "login-required", status: "login-required" } };
  if (!env.METRICS) return null;
  const limit = Number(env.MEMBER_DAILY_LIMIT) > 0 ? Number(env.MEMBER_DAILY_LIMIT) : 2000;
  try {
    const r = await metricsStub(env.METRICS).fetch("https://metrics/take", { method: "POST", body: JSON.stringify({ key: memberId(rec), limit }) });
    const j = (await r.json()) as { ok?: boolean };
    if (j.ok === false) return { status: 429, body: { error: "오늘 조회 한도를 모두 썼습니다. 내일 다시 이용해 주세요.", code: "member-daily", status: "error", reason: "오늘 조회 한도를 모두 썼습니다." } };
  } catch { /* 지표 저장소가 안 되면 막지 않는다 */ }
  return null;
}

async function handle(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
  {
    const origin = req.headers.get("Origin") ?? "";
    const allowed = (env.ALLOWED_ORIGINS ?? "https://bidmatrix.co.kr").split(",").map((s) => s.trim()).filter(Boolean);
    const cors: Record<string, string> = allowed.includes(origin)
      ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Credentials": "true", Vary: "Origin" }
      : {};
    // 응답이 Origin 에 따라 달라지므로 Origin 이 없는 요청(주소창에서 직접 연 경우)에도 Vary 를 붙인다.
    // 없으면 브라우저가 CORS 헤더 없는 캐시를 사이트 요청에 다시 써서 간편 로그인 버튼 목록 같은 조회가 막힌다
    cors.Vary = "Origin";
    const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...cors, ...extra } });

    {
      // 암호화하지 않은 http 요청은 다른 주소로 넘기지 않고 거절한다 (넘겨 주면 처음 보낸 쿠키·토큰이 평문으로 나간 것을 알 수 없다, ASVS 4.1.2)
      const u = new URL(req.url);
      if (u.protocol === "http:" && env.COOKIE_SITE && u.hostname.endsWith(`.${env.COOKIE_SITE}`)) return json({ error: "https 주소로 접속해 주세요." }, 403, { "Cache-Control": "no-store" });
      if (!["GET", "HEAD", "POST", "OPTIONS"].includes(req.method)) return json({ error: "지원하지 않는 방식입니다." }, 405, { Allow: "GET, POST, OPTIONS" });
      if (req.method !== "OPTIONS" && badQuery(u)) return json({ error: "올바른 요청이 아닙니다." }, 400, { "Cache-Control": "no-store" });
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Max-Age": "86400" } });
    {
      // 예전 주소(*.workers.dev)는 Cloudflare 보안 규칙(봇 차단·요청 한도)이 걸리지 않는 뒷문이라 닫는다. 사이트는 api.bidmatrix.co.kr 만 쓴다.
      // 결제 알림·예전 메일의 수신 거부 링크는 계속 받는다. 사용자 도메인을 정하지 않은 환경(COOKIE_SITE 없음)에서는 막지 않는다
      const host = new URL(req.url).hostname;
      const sp = new URL(req.url).searchParams;
      if (env.COOKIE_SITE && host.endsWith(".workers.dev") && !sp.has("smartro-return") && !sp.has("mailoff")) {
        return json({ error: "이 주소는 더 이상 쓰지 않습니다.", code: "moved" }, 403, { "Cache-Control": "no-store" });
      }
    }
    {
      // 접속 차단 IP (ipblock.ts, 관리자 화면에서 정함). 관리자·결제 알림·메일 작업은 막지 않는다
      const q = new URL(req.url).searchParams;
      const exempt = q.has("admin") || q.has("adminlogin") || q.has("members") || q.has("smartro-return") || q.has("mailing") || q.has("mailoff");
      if (!exempt) {
        const hit = matchRule(req.headers.get("CF-Connecting-IP") ?? "", await readIpRules(env.AWARDS).catch(() => []));
        if (hit) return json(IP_BLOCKED, 403, { "Cache-Control": "no-store" });
        // 정체를 숨긴 로봇 자동 차단 (botguard.ts). 로그인한 회원은 세지도 막지도 않는다
        const path = new URL(req.url).pathname;
        if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
        if (env.METRICS) {
          const auto = q.get("ipcheck") === "auto" && !!cors["Access-Control-Allow-Origin"];
          const sign = headerSign(req);
          const why = path === TRAP_PATH ? (sign !== "search" && trapSprung(req) ? "trap" : null) : auto ? "auto" : sign === "search" ? null : sign;
          if ((await botBlocked(req, env.METRICS, ctx)) && !(await memberOfReq(req, env))) return json(IP_BLOCKED, 403, { "Cache-Control": "no-store" });
          if (why && !(await memberOfReq(req, env)) && (await reportBot(req, env.METRICS, why, env, ctx))) return json(IP_BLOCKED, 403, { "Cache-Control": "no-store" });
        }
        if (path === TRAP_PATH) return json({ error: "찾을 수 없습니다." }, 404, { "Cache-Control": "no-store" });
        if (q.has("ipcheck")) return json({ blocked: false }, 200, { "Cache-Control": "no-store" });
      }
    }
    {
      // 요청 제한 (IP마다 1분, IPv6 는 /64 마다): 로그인류 10번, 배점표 판독·같은 사업 판정 30번(캐시 포함), 그 밖의 조회 120번 (wrangler.toml [[ratelimits]])
      // 회원 기능·관리자 화면·방문 신호도 종류마다 따로 120번까지 센다
      const ip = netKey(req.headers.get("CF-Connecting-IP") ?? "");
      const q = new URL(req.url).searchParams;
      const act = q.get("account") ?? q.get("admin") ?? "";
      const auth = (q.has("account") && ["login", "login-code", "reset-start", "reset", "mail-verify", "mail-send", "otp-start", "otp-on", "otp-off", "signup", "password", "withdraw", "bizno", "oauth-start", "oauth-redeem", "oauth-signup"].includes(act)) || (q.has("admin") && act === "login") || q.has("adminlogin");
      const ai = q.has("aisheet") || q.has("relate") || q.has("likelycheck") || q.has("perfcheck") || q.has("reqcheck") || q.has("sheetverify");
      const api = !auth && !ai && !q.has("account") && !q.has("admin") && !q.has("members") && !q.has("pv") && !q.has("config") && !q.has("presence") && !q.has("ipcheck");
      // Claude 판단 요청은 캐시 응답까지 RL_AI 로 세면 다시 계산 몇 번에 한도에 걸려 결과가 바뀌므로, 여기서는 일반 조회 한도로 세고 새 판단만 aiBudget 에서 RL_AI 로 센다
      const rl = auth ? env.RL_AUTH : env.RL_API;
      const oauthBack = new URL(req.url).pathname.startsWith("/oauth/");
      const kind = auth ? "auth" : ai ? "aiq" : q.has("find") ? "find" : oauthBack ? "oauth" : api ? "api" : q.has("account") ? "acct" : q.has("admin") || q.has("members") ? "admin" : "site";
      // 낙찰 공고 찾기는 한 번 찾을 때 파일 여러 개를 받으므로 다른 조회와 따로 센다
      if (ip && rl && (await overLimit(rl, `${kind}:${ip}`))) {
        // 회원·관리자·로그인 시도가 아닌 조회를 10분 넘게 계속 쏟아붓는 곳은 IP를 막는다 (botguard.ts)
        if (["api", "find", "aiq"].includes(kind) && floodMinute(ip) && !(await memberOfReq(req, env))) ctx.waitUntil(reportBot(req, env.METRICS, "flood", env, ctx));
        return json({ error: "요청이 너무 많습니다. 1분 뒤에 다시 시도해 주세요.", code: "rate-limit" }, 429, { "Retry-After": "60", "Cache-Control": "no-store" });
      }
    }
    {
      // 회원 전용 조회 (2026-12 무단 수집 방어): 업체별 낙찰 이력·업체 검색 통계·낙찰 공고 찾기 색인·특허·실적·판독/판정 요청은
      // 로그인한 회원만 쓴다. 회원마다 하루 한도가 있어, 봇이 사람처럼 꾸며도 회원 한 명 몫 이상은 가져가지 못한다
      const q = new URL(req.url).searchParams;
      const gated = MEMBER_ONLY.some((k) => q.has(k)) && !(q.has("awardmeta") && !q.has("awards"));
      if (gated) {
        // 맞춤 공고 메일 작업(scripts/mail/daily.ts)은 회원 로그인이 없으므로 작업 키로 낙찰 기록만 읽는다
        const mailJob = q.has("awards") && req.headers.has("X-Mail-Key") && sameText(await jobKey(env, "mail"), req.headers.get("X-Mail-Key") ?? "");
        const g = mailJob ? null : await memberGate(req, env);
        if (g) return json(g.body, g.status, { "Cache-Control": "no-store" });
      } else if (q.has("corps") || (q.has("bizno") && !q.has("perf"))) {
        // 비회원 업체 검색·사업자번호 조회는 가입 화면에서 쓰므로 열어 두되, 로그인류와 같은 좁은 한도로 센다
        const ip = netKey(req.headers.get("CF-Connecting-IP") ?? "");
        if (ip && !(await memberOfReq(req, env)) && (await overLimit(env.RL_AUTH, `anon:${ip}`))) {
          return json({ error: "요청이 너무 많습니다. 1분 뒤에 다시 시도해 주세요.", code: "rate-limit" }, 429, { "Retry-After": "60", "Cache-Control": "no-store" });
        }
      }
    }
    {
      const sp0 = new URL(req.url).searchParams;
      if (sp0.has("admin") || sp0.has("adminlogin") || sp0.has("members")) {
        if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        return handleAdmin(req, env, json, ctx);
      }
      // Cloudflare Access 로그인을 마치고 오는 주소 (access.ts)
      if (new URL(req.url).pathname === GATE_PATH) return handleGate(req, env);
      if (/^\/oauth\/(naver|kakao|google)$/.test(new URL(req.url).pathname)) {
        // 간편 로그인 제공자가 돌려보내는 주소 (account.ts handleOAuthCallback). 브라우저 이동이라 Origin 이 없다
        return handleOAuthCallback(req, env);
      }
      if (sp0.has("smartro-return")) {
        // 스마트로 카드 등록 결제창이 결과를 보내는 주소 (subscription.ts). 브라우저 이동이라 Origin 이 결제창 주소다.
        // 본문은 상점키로 빌링키를 풀고 스마트로 검증값·우리 발급 번호와 맞춰 본 뒤에만 쓴다
        return handleSmartroReturn(req, env);
      }
      if (sp0.has("account")) {
        // 회원 로그인 (account.ts)
        if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        // 같은 회원의 결제를 처리하는 중이면 잠시 뒤 다시 하도록 안내
        return handleAccount(req, env, json, ctx).catch((e) => { if (e instanceof SubBusy) return json({ error: e.message, code: "busy" }, 409, { "Cache-Control": "no-store" }); throw e; });
      }
      if (sp0.has("mailing") || sp0.has("mailoff")) {
        // 맞춤 공고 메일: 받을 회원 목록(메일 작업 키 필요)·수신 거부 링크 (mailing.ts). 메일 링크라 Origin 검사는 하지 않는다
        return handleMailing(req, env, json);
      }
      if (sp0.has("likelycheck")) {
        // 참가 예상 기업 확인 (src/lib/awards/likelyCheck.ts). 사이트에서 온 요청만 받는다
        if (!cors["Access-Control-Allow-Origin"] && (origin || req.method !== "GET")) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        if (req.method !== "GET" && req.method !== "POST") return json({ error: "지원하지 않는 방식입니다." }, 405);
        if (!env.ANTHROPIC_API_KEY || !env.SITE_URL) return json({ status: "off", ok: [], no: [] }, 503);
        try {
          let subject: LikelySubject | undefined;
          let corps: { name: string; ranked?: string[]; same?: boolean; bids?: string[]; rates?: number[] }[] = [];
          let kinds: Record<string, string> | undefined;
          let key = "";
          if (req.method === "GET") {
            // 나라장터: 후보는 사이트의 분석 파일에서만 읽는다
            const id = sp0.get("likelycheck") ?? "";
            if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
            const r = await fetch(`${env.SITE_URL.replace(/\/$/, "")}/award-analysis/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
            if (!r.ok) return json({ status: "none", ok: [], no: [] });
            const a = (await r.json()) as AwardAnalysis | null;
            const names = a?.subject ? likelyCheckNames(a) : [];
            if (!a || !names.length) return json({ status: "none", ok: [], no: [] });
            // 계약 방법·낙찰하한율은 화면이 알려 준다 (판단 참고값, 길이·범위를 자르고 캐시 열쇠에 넣는다)
            const method = (sp0.get("method") ?? "").replace(/[^가-힣A-Za-z0-9 ·()]/g, "").slice(0, 40);
            const fl = Number(sp0.get("floor"));
            const floor = fl >= 50 && fl <= 100 ? fl : undefined;
            const fc = forecast({ ...a, likelyOk: undefined }, { contractMethod: method });
            const ref = (/협상|종합/.test(method) ? fc.rival ?? fc.winRate : fc.suggestRate ?? fc.winRate)?.value;
            subject = { ...a.subject!, method: method || undefined, floor, refRate: ref && ref > 50 && ref <= 110 ? ref : undefined };
            corps = names.map((n) => ({ ...n, bids: sameProjectBids(a, n.name) }));
            kinds = a.neighbors?.kinds;
            key = `ai-likely/v${LIKELY_CHECK_VERSION}/${id}-${likelyCheckHash(names.map((n) => n.name), `${method}|${floor ?? ""}`)}.json`;
          } else {
            // 누리장터·국방전자조달: 분석 파일이 없어 화면이 개찰 기록으로 만든 후보를 받는다 (길이·개수를 자르고, 같은 입력만 같은 캐시를 쓴다)
            const body = (await req.text()).slice(0, 20000);
            let raw: unknown;
            try { raw = JSON.parse(body); } catch { return json({ error: "잘못된 요청입니다." }, 400); }
            const list = cleanLikelyList(raw);
            if (!list) return json({ status: "none", ok: [], no: [] });
            subject = list.subject;
            corps = list.corps;
            key = `ai-likely/v${LIKELY_CHECK_VERSION}/list-${likelyCheckHash(corps.map((c) => c.name), JSON.stringify(list))}-${likelyCheckHash([subject.title, subject.agency], String(body.length))}.json`;
          }
          const hit = await env.AWARDS?.get(key);
          if (hit) return json(JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())), 200, { "X-Cache": "HIT" });
          if (!(await aiBudget(req, env))) return json({ status: "error", ok: [], no: [], reason: "오늘 판정 한도에 다다랐습니다." }, 429);
          // 업체별 판단까지 20~40초 걸린다: 화면이 기다리다 떠나도 끝까지 판단해 저장하도록 waitUntil 에 건다
          const run = (async (): Promise<LikelyCheckResult> => {
            const ev = await likelyEvidence(env.AWARDS, kinds, corps, subject?.title ?? "");
            const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY!, maxRetries: 2, timeout: 90_000 });
            const result = await checkLikelyWithAI(client, subject, ev, env.AI_SHEET_MODEL || undefined);
            if (result.status !== "error" && env.AWARDS) await env.AWARDS.put(key, JSON.stringify(result), { httpMetadata: { contentType: "application/json" } });
            return result;
          })();
          ctx.waitUntil(run.catch(() => undefined));
          return json(await run);
        } catch (e) {
          return json({ status: "error", ok: [], no: [], reason: safeError(e) }, 502);
        }
      }
      if (sp0.has("sheetverify")) {
        // 배점표 해석 확인 (src/lib/nara/sheetVerify.ts): 화면이 쓰는 원문 평가표를 공고 본문과 맞춰 본다. 사이트에서 온 POST 만 받는다
        if (!cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
        const id = sp0.get("sheetverify") ?? "";
        if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
        if (!env.ANTHROPIC_API_KEY || !env.SITE_URL) return json({ status: "off" }, 503);
        try {
          const body = (await req.text()).slice(0, 60000);
          let raw: { sheet?: unknown; bid?: { title?: unknown; contractMethod?: unknown; agency?: unknown } };
          try { raw = JSON.parse(body); } catch { return json({ error: "잘못된 요청입니다." }, 400); }
          const sheet = cleanVerifySheet(raw.sheet);
          if (!sheet) return json({ status: "none", reason: "확인할 평가표 없음" });
          const src = await verifyText(env, id, ctx);
          if (!src) return json({ status: "none", reason: "확인할 본문 없음" });
          const key = `ai-verify/v${SHEET_VERIFY_VERSION}/${id}-${verifyHash(src.hash, sheet)}.json`;
          const hit = await env.AWARDS?.get(key);
          if (hit) return json(JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())), 200, { "X-Cache": "HIT" });
          if (!(await aiBudget(req, env))) return json({ status: "error", reason: "오늘 확인 한도에 다다랐습니다." }, 429);
          const t = (v: unknown, n: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
          const bid: VerifyBid = { title: src.bid?.title || t(raw.bid?.title, 150), contractMethod: src.bid?.contractMethod || t(raw.bid?.contractMethod, 30) || undefined, agency: src.bid?.agency || t(raw.bid?.agency, 60) || undefined };
          const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
          return json(await runAndCache(env, ctx, key, () => verifySheetWithAI(client, { bid, text: src.text, sheet, issues: sheetIssues(sheet) }, env.AI_SHEET_MODEL || undefined)));
        } catch (e) {
          return json({ status: "error", reason: safeError(e) }, 502);
        }
      }
      if (sp0.has("perfcheck") || sp0.has("reqcheck")) {
        // 유사 실적 인정 판정 (src/lib/perfCheck.ts)·참가자격 요건 판정 (src/lib/reqCheck.ts). 사이트에서 온 POST 만 받는다
        if (!cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        if (req.method !== "POST") return json({ error: "POST만 지원합니다." }, 405);
        if (!env.ANTHROPIC_API_KEY) return json({ status: "off" }, 503);
        const perf = sp0.has("perfcheck");
        try {
          const body = (await req.text()).slice(0, 40000);
          let raw: unknown;
          try { raw = JSON.parse(body); } catch { return json({ error: "잘못된 요청입니다." }, 400); }
          const input = perf ? cleanPerfInput(raw) : cleanReqInput(raw);
          if (!input) return json({ status: "none" });
          const key = perf ? `ai-perf/v${PERF_CHECK_VERSION}/${perfCheckHash(input as PerfCheckInput)}.json` : `ai-req/v${REQ_CHECK_VERSION}/${reqCheckHash(input as ReqCheckInput)}.json`;
          const hit = await env.AWARDS?.get(key);
          if (hit) return json(JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())), 200, { "X-Cache": "HIT" });
          if (!(await aiBudget(req, env))) return json({ status: "error", reason: "오늘 판정 한도에 다다랐습니다." }, 429);
          const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
          return json(await runAndCache<{ status: string }>(env, ctx, key, (): Promise<{ status: string }> => (perf
            ? checkPerfWithAI(client, input as PerfCheckInput, env.AI_SHEET_MODEL || undefined)
            : checkReqWithAI(client, input as ReqCheckInput, industryCandidates((input as ReqCheckInput).reqs.map((r) => r.quote).join(" ")), env.AI_SHEET_MODEL || undefined))));
        } catch (e) {
          return json({ status: "error", reason: safeError(e) }, 502);
        }
      }
      if (sp0.has("pv")) {
        // 페이지 조회 (src/components/PageBeacon.tsx). 경로·유입 사이트만 받고, 순 방문은 그날만 쓰는 해시로 센다
        if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
        if (env.METRICS) ctx.waitUntil(recordPageView(req, env.METRICS).catch(() => undefined));
        return new Response(null, { status: 204, headers: cors });
      }
    }
    // 예전 비밀번호 없는 가입 주소(?signup)는 없앴다: 남의 사업자번호를 먼저 등록해 둘 수 있었다. 가입은 ?account=signup 만
    if (req.method !== "GET") return json({ error: "GET만 지원합니다." }, 405);
    if (origin && !cors["Access-Control-Allow-Origin"]) return json({ error: "허용되지 않은 사이트입니다." }, 403);
    const sp = new URL(req.url).searchParams;
    if (sp.has("presence")) {
      if (!env.PRESENCE) return json({ error: "off" }, 503);
      const id = sp.get("presence") ?? "";
      if (id && !/^[a-z0-9]{8,40}$/.test(id)) return json({ error: "잘못된 ID" }, 400);
      const stub = env.PRESENCE.get(env.PRESENCE.idFromName("site"));
      const r = await stub.fetch(`https://presence/?id=${id}`);
      return json(await r.json(), 200, { "Cache-Control": "no-store" });
    }
    if (sp.has("health")) {
      // 이상 접근·장애 알림용 최근 1시간 숫자 (.github/workflows/alerts.yml 이 매시 부른다). 숫자만 돌려주고, 관리자 비밀번호에서 만든 키가 있어야 한다
      const want = await jobKey(env, "health");
      if (!sameText(want, req.headers.get("X-Health-Key") ?? "")) return json({ error: "권한이 없습니다." }, 403);
      if (!env.METRICS) return json({ error: "off" }, 503);
      const since = Date.now() - 3600_000;
      const stub = metricsStub(env.METRICS);
      const logs = ((await (await stub.fetch("https://metrics/logs?limit=1000")).json()) as { rows: { ts: number; route: string; status: number }[] }).rows.filter((r) => r.ts >= since);
      const auditAll = ((await (await stub.fetch("https://metrics/audit")).json()) as { rows: { ts: number; action: string }[] }).rows;
      const audit = auditAll.filter((r) => r.ts >= since);
      // 결제 기록은 3시간: 알림 작업(GitHub 예약 실행)이 한두 번 늦거나 빠져도 놓치지 않게
      const pay = (...k: string[]) => auditAll.filter((r) => r.ts >= Date.now() - 3 * 3600_000 && k.includes(r.action)).length;
      return json({
        since: new Date(since).toISOString(),
        requests: logs.length,
        errors5xx: logs.filter((r) => r.status >= 500).length,
        rateLimited: logs.filter((r) => r.status === 429).length,
        memberLoginFail: logs.filter((r) => r.route === "account:login" && r.status === 401).length,
        adminLoginFail: audit.filter((r) => r.action === "login-fail").length,
        adminLocked: audit.filter((r) => r.action === "login-locked").length,
        adminLogin: audit.filter((r) => r.action === "login").length,
        payUnknown: pay("pay-unknown"), payBad: pay("pay-bad-result"), payCheck: pay("pay-check"),
        payFail: pay("pay-fail", "pay-card-fail"), payCards: pay("pay-card"), payRefund: pay("pay-refund"), payCodeFail: pay("pay-code-fail"),
        mailFail: pay("mail-fail"), keyOld: (await keyOldOnce(env)) ? 1 : 0,
      }, 200, { "Cache-Control": "no-store" });
    }
    if (sp.has("config")) {
      // 사이트 설정 (공개 값만: 공지 띠·요금·무료 체험 건수·기능). 관리자 화면에서 바꾸면 1~2분 안에 반영된다
      const c = await readSiteConfig(env.AWARDS);
      return json(c, 200, { "Cache-Control": "public, max-age=60" });
    }
    if (sp.has("trial")) {
      // 무료 체험 사용 공고 (src/lib/trial.ts): 사업자번호마다 처음 분석한 공고를 체험 건수까지만 남긴다. 저장 값은 공고 키와 시각뿐
      const bizno = sp.get("trial") ?? "";
      let TRIAL_LIMIT = (await readSiteConfig(env.AWARDS)).trialLimit;
      const keys = (sp.get("bids") ?? "").split(",").filter((k) => /^(nara|apt|nuri|d2b):[A-Za-z0-9._-]{1,60}$/.test(k)).slice(0, 6);
      if (!/^\d{10}$/.test(bizno) || !validBizno(bizno)) return json({ error: "잘못된 사업자번호" }, 400);
      if (!env.AWARDS) return json({ error: "off" }, 503);
      const key = `trial/${bizno}.json`;
      // 관리자가 이용 정지한 사업자번호는 새 공고를 더하지 않는다
      const mem = await env.AWARDS.get(`members/${bizno}.json`);
      let suspended = false;
      let adminAcc = false;
      let member = false;
      if (mem) {
        try {
          const m = JSON.parse(new TextDecoder().decode(await mem.arrayBuffer())) as { status?: string; limit?: unknown; auth?: unknown };
          suspended = m.status === "suspended";
          member = !!m.auth;
          // 관리자가 정한 회원별 개별 한도 (null = 무제한)
          const o = readOverride(m.limit);
          if (o) TRIAL_LIMIT = o.quota === null ? MAX_QUOTA : o.quota;
          if (o?.admin) adminAcc = true;
        } catch { /* 무시 */ }
      }
      // 비밀번호를 정한 회원의 사업자번호는 로그인 없이 체험 기록을 늘리지 않는다 (남이 대신 소진하지 못하게. 회원은 ?account=use 로 센다)
      const hit = await env.AWARDS.get(key);
      let used: { k: string; t: number }[] = [];
      let salt = "";
      if (hit) {
        try {
          const j = JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())) as { used?: typeof used; s?: string };
          used = j.used ?? [];
          salt = j.s ?? "";
        } catch { used = []; }
      }
      const before = used.length;
      const now = Date.now();
      if (!suspended && !adminAcc && !member) for (const k of keys) if (used.length < TRIAL_LIMIT && !used.some((e) => e.k === k)) used.push({ k, t: now });
      if (!/^[0-9a-f]{32}$/.test(salt)) salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join("");
      if (used.length !== before) await env.AWARDS.put(key, JSON.stringify({ used, s: salt }), { httpMetadata: { contentType: "application/json" } });
      // 이 브라우저가 보낸 공고만 그대로 돌려주고, 나머지는 건수만 알 수 있게 가린다 (사업자번호만으로 남의 분석 공고를 볼 수 없게)
      const mine = new Set(keys);
      const shown = await Promise.all(used.map(async (e) => {
        if (mine.has(e.k)) return e;
        const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${e.k}`));
        return { k: `x:${Array.from(new Uint8Array(h).slice(0, 8), (x) => x.toString(16).padStart(2, "0")).join("")}`, t: e.t, title: "다른 기기에서 분석한 공고" };
      }));
      // 회원의 사업자번호면 그 회원으로 로그인했을 때만 이용 정지·개별 한도·사용 시각을 준다 (사업자번호는 공개된 값이라 누구나 넣을 수 있다)
      if (member && String((await memberOfReq(req, env))?.bizno ?? "") !== bizno) return json({ used: used.filter((e) => mine.has(e.k)).map((e) => ({ k: e.k, t: e.t })), limit: (await readSiteConfig(env.AWARDS)).trialLimit }, 200, { "Cache-Control": "no-store" });
      return json({ used: shown, limit: TRIAL_LIMIT, ...(suspended ? { suspended: true } : {}) }, 200, { "Cache-Control": "no-store" });
    }
    if (sp.has("find")) {
      // 낙찰 공고 찾기 (src/lib/awards/find.ts): R2 idx/find/ 파일을 그대로 넘긴다. 찾기 계산은 브라우저가 한다
      const p = sp.get("find") ?? "";
      if (!/^(meta\.json|d\/20\d{2}-\d{2}\/\d{1,3}\.json\.gz|p\/[on]\/\d{4}\.bin\.gz|n\/(\d{2}|xx)\/\d{2}\.json\.gz)$/.test(p)) return json({ error: "올바른 요청이 아닙니다." }, 400);
      const obj = env.AWARDS ? await env.AWARDS.get(`idx/find/${p}`) : null;
      if (!obj) return json({ error: "자료가 없습니다.", ready: false }, 404, { "Cache-Control": "public, max-age=300" });
      return new Response(obj.body, { headers: { "Content-Type": p === "meta.json" ? "application/json; charset=utf-8" : "application/octet-stream", "Cache-Control": `private, max-age=${p === "meta.json" ? 600 : 3600}`, ...cors } });
    }
    if (sp.has("corps")) {
      try {
        const r = await searchCorps(env.AWARDS, (sp.get("corps") ?? "").slice(0, 40));
        if (!(await memberOfReq(req, env))) {
          // 비회원(가입 화면)은 이름·사업자번호 후보 10곳만. 낙찰 건수·순위 같은 통계는 회원에게만 준다
          const hits = (r.hits ?? []).slice(0, 10).map((h) => ({ bizno: h.bizno, name: h.name, formerNames: h.formerNames, region: h.region }));
          return json({ ...r, hits, limited: true }, r.error ? 400 : 200, { "Cache-Control": "private, max-age=600" });
        }
        return json(r, r.error ? 400 : 200, { "Cache-Control": "private, max-age=3600" });
      } catch (e) {
        return json({ error: safeError(e), ready: false, hits: [] }, 400);
      }
    }
    if (sp.has("awards") || sp.has("awardmeta")) {
      try {
        const r = await readAwards(env.AWARDS, sp.get("awards") ?? "", sp.get("biz") ?? "");
        return json(r, 200, { "Cache-Control": sp.has("awards") ? "private, max-age=3600" : "public, max-age=3600" });
      } catch (e) {
        return json({ error: safeError(e), ready: false }, 400);
      }
    }
    if (sp.has("aisheet")) {
      const id = sp.get("aisheet") ?? "";
      if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
      if (!env.ANTHROPIC_API_KEY || !env.SITE_URL) return json({ status: "off" }, 503);
      try {
        // 본문은 사이트가 만든 파일에서만 읽는다 (브라우저가 보낸 글은 쓰지 않는다)
        const site = env.SITE_URL.replace(/\/$/, "");
        const r = await fetch(`${site}/ai-input/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
        const input = r.ok ? ((await r.json()) as AiInput & { none?: boolean }) : undefined;
        if (!input || input.none || !input.text || input.v !== AI_SHEET_VERSION) {
          // 빌드가 첨부를 다 읽지 못한 공고는 여기서 첨부를 모두 받아 읽는다 (첨부 목록은 사이트 파일에서만)
          const d = await fetch(`${site}/attachments/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
          if (!d.ok) return json({ status: "none", reason: "판독할 본문 없음" });
          const docs = (await d.json()) as LiveDocs;
          if (docs.read || !docs.files?.length) return json({ status: "none", reason: "첨부를 모두 읽었으나 배점표 없음" });
          const lkey = `ai-sheets/v${AI_SHEET_VERSION}/${id}-live-${liveKey(docs)}.json`;
          const lhit = await env.AWARDS?.get(lkey);
          if (lhit) return json(JSON.parse(new TextDecoder().decode(await lhit.arrayBuffer())), 200, { "X-Cache": "HIT" });
          if (!(await aiBudget(req, env))) return json({ status: "error", reason: "오늘 배점표 판독 한도에 다다랐습니다. 내일 다시 시도해 주세요." }, 429);
          const hosts = (env.ATTACH_HOSTS ?? "www.g2b.go.kr").split(",").map((h) => h.trim());
          const allowUrl = (u: string) => { try { const x = new URL(u); return (x.protocol === "https:" || x.protocol === "http:") && hosts.includes(x.hostname); } catch { return false; } };
          const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
          // 화면이 기다리다 끊어도 끝까지 읽고 저장한다 (다음 요청은 같은 판독 결과를 받는다)
          const run = (async () => {
            const { text: liveText, ...live } = await readSheetLive(client, docs, { id, model: env.AI_SHEET_MODEL || undefined, allowUrl });
            // 읽은 본문은 배점표 해석 확인(?sheetverify)이 다시 받지 않도록 R2 에 둔다 (화면에는 보내지 않는다)
            if (liveText && env.AWARDS) await env.AWARDS.put(verifyTextKey(id), JSON.stringify({ hash: live.hash, text: liveText }), { httpMetadata: { contentType: "application/json" } });
            // 일시 오류, 받지 못한 첨부, 공고 정보가 없는 예전 사이트 파일이면 캐시하지 않는다 (다음에 고를 때 다시 읽는다)
            if (live.status !== "error" && !live.failed.length && docs.bid && env.AWARDS) await env.AWARDS.put(lkey, JSON.stringify(live), { httpMetadata: { contentType: "application/json" } });
            return live;
          })();
          ctx.waitUntil(run.catch(() => undefined));
          return json(await run);
        }
        const key = `ai-sheets/v${AI_SHEET_VERSION}/${id}-${input.hash}.json`;
        const hit = await env.AWARDS?.get(key);
        if (hit) return json(JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())), 200, { "X-Cache": "HIT" });
        if (!(await aiBudget(req, env))) return json({ status: "error", reason: "오늘 배점표 판독 한도에 다다랐습니다. 내일 다시 시도해 주세요." }, 429);
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 120_000 });
        // 일시 오류는 캐시하지 않는다. 표 없음·검증 탈락은 다시 불러도 같으므로 캐시해 비용을 막는다
        return json(await runAndCache<AiSheetResult>(env, ctx, key, () => readAiInput(client, input, env.AI_SHEET_MODEL || undefined)));
      } catch (e) {
        return json({ status: "error", reason: safeError(e) }, 502);
      }
    }
    if (sp.has("relate")) {
      const id = sp.get("relate") ?? "";
      if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
      if (!env.ANTHROPIC_API_KEY || !env.SITE_URL) return json({ status: "off", same: [] }, 503);
      try {
        // 후보는 사이트가 빌드 때 만든 낙찰 결과 분석 파일에서만 읽는다 (브라우저가 보낸 글은 쓰지 않는다)
        const r = await fetch(`${env.SITE_URL.replace(/\/$/, "")}/award-analysis/${encodeURIComponent(id)}.json`, { cf: { cacheTtl: 600 } } as RequestInit);
        if (!r.ok) return json({ status: "none", same: [] });
        const a = (await r.json()) as AwardAnalysis | null;
        if ((!a?.maybe?.length && !a?.related?.rows?.length) || !a.subject) return json({ status: "none", same: [] });
        const key = `ai-relate/v${RELATE_VERSION}/${id}-${relateHash(a)}.json`;
        const hit = await env.AWARDS?.get(key);
        if (hit) return json(JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())), 200, { "X-Cache": "HIT" });
        if (!(await aiBudget(req, env))) return json({ status: "error", same: [], reason: "오늘 판정 한도에 다다랐습니다." }, 429);
        const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
        return json(await runAndCache<RelateResult>(env, ctx, key, () => relateAll(client, a, env.AI_SHEET_MODEL || undefined)));
      } catch (e) {
        return json({ status: "error", same: [], reason: safeError(e) }, 502);
      }
    }
    if (sp.has("patents")) {
      const no = normalizeBizno(sp.get("patents") ?? "");
      if (!validBizno(no)) return json({ error: "올바른 사업자등록번호가 아닙니다." }, 400);
      return json(...(await patents(env, no, ctx)));
    }
    if (!env.DATA_GO_KR_SERVICE_KEY) return json({ error: "중계 서버에 공공데이터포털 인증키가 없습니다." }, 503);

    const cache0 = (caches as unknown as { default: Cache }).default;
    /** make 가 돌려준 ttl(초)만큼 캐시한다. 0이면 캐시하지 않는다 (일부 실패한 결과가 남지 않게) */
    const cached = async (key: string, make: () => Promise<{ body: unknown; ttl: number }>) => {
      const k = new Request(`https://corp-lookup.cache/${encodeURIComponent(key)}`);
      const hit = await cache0.match(k);
      if (hit) return json(await hit.json(), 200, { "X-Cache": "HIT" });
      if (await anonDataOver(req, env)) return json({ error: ANON_OVER, code: "anon-daily" }, 429, { "Cache-Control": "no-store" });
      const { body, ttl } = await make();
      if (ttl > 0) ctx.waitUntil(cache0.put(k, new Response(JSON.stringify(body), { headers: { "Cache-Control": `max-age=${ttl}` } })));
      return json(body);
    };

    try {
      if (sp.has("perf")) {
        const no = normalizeBizno(sp.get("bizno") ?? "");
        if (!validBizno(no)) return json({ error: "올바른 사업자등록번호가 아닙니다." }, 400);
        const biz = perfBizOf(sp.get("perf") ?? "");
        const from = sp.get("from") ?? "";
        const to = sp.get("to") ?? "";
        // 끝 날짜가 일주일 넘게 지난 기간은 낙찰 결과가 더 바뀌지 않는다
        const settled = Date.parse(`${to.slice(0, 4)}-${to.slice(4, 6)}-${to.slice(6, 8)}T00:00:00+09:00`) < Date.now() - 7 * 86400e3;
        return await cached(`perf/${no}/${biz}/${from}-${to}`, async () => {
          const r = await fetchWins(env.DATA_GO_KR_SERVICE_KEY, no, biz, from, to);
          return { body: r, ttl: r.failed ? 0 : settled ? 30 * 86400 : 6 * 3600 };
        });
      }
      if (sp.has("opening")) {
        const no = (sp.get("opening") ?? "").trim();
        if (!/^[A-Za-z0-9-]{6,30}$/.test(no)) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
        const biz = ["공사", "용역", "물품", "외자"].includes(sp.get("biz") ?? "") ? sp.get("biz")! : "";
        return await cached(`opening/${no}/${biz}`, async () => {
          const r = await fetchOpening(env.DATA_GO_KR_SERVICE_KEY, no, biz);
          return { body: r, ttl: r.error ? 0 : 86400 };
        });
      }
      if (sp.has("bidinfo")) {
        // 마감·취소되어 사이트 공고 목록에 없는 나라장터 공고 상세 (공고번호·차수로 바로 조회)
        const no = (sp.get("bidinfo") ?? "").trim().toUpperCase();
        const ord = (sp.get("ord") ?? "").trim();
        if (!/^[A-Z0-9]{8,20}$/.test(no) || (ord && !/^\d{1,3}$/.test(ord))) return json({ error: "올바른 공고번호가 아닙니다." }, 400);
        return await cached(`bidinfo/${no}/${ord}`, async () => {
          const r = await lookupBid(env.DATA_GO_KR_SERVICE_KEY, no, ord || undefined);
          if (!r) return { body: { error: "나라장터에서 이 공고를 찾지 못했습니다." }, ttl: 3600 };
          // 마감된 공고는 더 바뀌지 않으니 하루, 아직 마감 전이면 정정이 붙을 수 있어 1시간
          if (r.partial) return { body: r, ttl: 0 };
          return { body: r, ttl: new Date(r.bid.closeAt).getTime() < Date.now() ? 86400 : 3600 };
        });
      }
      if (sp.has("ntce")) {
        const biz = perfBizOf(sp.get("biz") ?? "");
        const nos = (sp.get("ntce") ?? "").split(",").map((s) => s.trim()).filter(Boolean).sort();
        return await cached(`ntce/${biz}/${nos.join(",")}`, async () => {
          const r = await fetchNtceClasses(env.DATA_GO_KR_SERVICE_KEY, biz, nos);
          // 공사는 분류가 비어 오는 경우가 많다: 다 채워졌으면 30일, 아니면 하루만 둔다. 조회가 실패한 공고가 섞였으면 캐시하지 않는다
          if (r.some((c) => c.failed)) return { body: r, ttl: 0 };
          return { body: r, ttl: r.every((c) => c.clsfcNo || c.midNm || c.mainWork) ? 30 * 86400 : 86400 };
        });
      }
    } catch (e) {
      return json({ error: safeError(e) }, 400);
    }

    const no = normalizeBizno(sp.get("bizno") ?? "");
    const cacheKey = new Request(`https://corp-lookup.cache/${no}`);
    const cache = (caches as unknown as { default: Cache }).default;
    const hit = await cache.match(cacheKey);
    if (hit) return json(await hit.json(), 200, { "X-Cache": "HIT" });
    if (await anonDataOver(req, env)) return json({ error: ANON_OVER, code: "anon-daily" }, 429, { "Cache-Control": "no-store" });

    try {
      const data = await lookupCompany(no, env.DATA_GO_KR_SERVICE_KEY);
      // 이름이 빈 옛 업종코드는 조달청 업종 표의 이름을 붙인다 (화면에 '업종코드 6906' 대신 업종명)
      for (const i of data.nara?.industries ?? []) if (!i.name && i.code) i.name = industryName(i.code) ?? "";
      // 출처 중 하나라도 실패했으면 캐시하지 않는다 (일시 장애가 12시간 남지 않게)
      // 활용신청 전인 자료(등록되지 않은 서비스키)는 다시 불러도 같으니 캐시를 막지 않는다
      if (!Object.values(data.errors).some((m) => !/등록되지 않은 서비스키/.test(m))) {
        ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { "Cache-Control": `max-age=${CACHE_SECONDS}` } })));
      }
      return json(data);
    } catch (e) {
      return json({ error: safeError(e) }, 400);
    }
  }
}

/** 요청 이름 (지표용) */
function routeOf(req: Request): string {
  const sp = new URL(req.url).searchParams;
  if (sp.has("admin") || sp.has("adminlogin") || sp.has("members")) return `admin:${(sp.get("admin") ?? (sp.has("adminlogin") ? "login" : "members")).slice(0, 20)}`;
  if (sp.has("account")) return `account:${(sp.get("account") ?? "").slice(0, 20)}`;
  for (const k of ["ipcheck", "health", "mailing", "mailoff", "pv", "config", "signup", "trial", "awards", "awardmeta", "corps", "find", "aisheet", "relate", "perfcheck", "reqcheck", "patents", "perf", "ntce", "opening", "presence", "bizno"]) if (sp.has(k)) return k;
  return "other";
}

/** 요청 하나의 지표를 Metrics에 보낸다. 사업자번호를 넣은 조회는 회원 사용량(seen)에 더한다 */
async function flushMetrics(req: Request, res: Response, ms: number, err: string, ns: MetricsNs) {
  const route = routeOf(req);
  const sp = new URL(req.url).searchParams;
  const hits = await takePending();
  const cls = `${Math.floor(res.status / 100)}xx`;
  hits.push({ kind: "req", key: route }, { kind: "status", key: `${route}:${cls}` }, { kind: "ms", key: route, n: ms });
  const bizno = ["bizno", "awards", "trial", "patents"].map((k) => sp.get(k) ?? "").map((v) => v.replace(/\D/g, "")).find((v) => v.length === 10);
  const cf = (req as unknown as { cf?: { country?: string } }).cf;
  const body: RecBody = {
    hits,
    seen: bizno && route !== "admin:members" && !req.headers.has("X-Mail-Key") ? [bizno] : [],
    // 페이지 조회 신호는 요청 기록에 남기지 않는다 (너무 많다)
    logs: route === "pv" && res.status < 500 ? [] : [{ ts: Date.now(), route, status: res.status, ms, ip: truncIp(req.headers.get("CF-Connecting-IP") ?? ""), country: cf?.country ?? "", msg: err }],
  };
  await metricsStub(ns).fetch("https://metrics/rec", { method: "POST", body: JSON.stringify(body) });
}

/** 페이지 조회 한 번: 경로, 유입 사이트(호스트만), 나라, 휴대폰 여부, 그날 처음 본 브라우저인지 */
async function recordPageView(req: Request, ns: MetricsNs) {
  const sp = new URL(req.url).searchParams;
  const path = (sp.get("p") ?? "/").replace(/[?#].*$/, "").slice(0, 80);
  if (!/^\/[\w\-./]*$/.test(path)) return;
  let ref = "";
  try { ref = new URL(sp.get("r") ?? "").hostname.replace(/^www\./, ""); } catch { ref = ""; }
  const ua = req.headers.get("User-Agent") ?? "";
  if (/bot|crawl|spider|slurp|headless|lighthouse/i.test(ua)) return;
  const cf = (req as unknown as { cf?: { country?: string } }).cf;
  const stub = metricsStub(ns);
  const { salt } = (await (await stub.fetch("https://metrics/salt")).json()) as { salt: string };
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${req.headers.get("CF-Connecting-IP") ?? ""}|${ua}`));
  const uv = Array.from(new Uint8Array(raw).slice(0, 8)).map((x) => x.toString(16).padStart(2, "0")).join("");
  const hits = [
    { kind: "pv", key: path },
    { kind: "ref", key: ref || "(직접·북마크)" },
    { kind: "country", key: cf?.country ?? "??" },
    { kind: "device", key: /Mobi|Android|iPhone|iPad/i.test(ua) ? "휴대폰·태블릿" : "PC" },
  ];
  await stub.fetch("https://metrics/rec", { method: "POST", body: JSON.stringify({ hits, uv }) });
}

const PATENT_TTL_MS = 30 * 86400e3;

/**
 * 기업 특허 조회. 같은 사업자번호는 30일 동안 R2 결과를 쓴다 (특허 등록은 자주 바뀌지 않고, KIPRIS Plus 무료 호출은 월 1,000회).
 * 이번 달 호출 수가 상한에 가까우면 부르지 않고 status limit 을 돌려준다 (화면은 직접 입력으로 계산).
 */
async function patents(env: Env, no: string, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<[PatentLookup, number, Record<string, string>?]> {
  const off = (status: PatentLookup["status"], reason: string): PatentLookup => ({ bizno: no, status, applicants: [], items: [], total: 0, checkedAt: new Date().toISOString(), reason });
  const bucket = env.AWARDS;
  const key = `patents/v2/${no}.json`;
  if (bucket) {
    const hit = await bucket.get(key);
    if (hit) {
      try {
        const v = JSON.parse(new TextDecoder().decode(await hit.arrayBuffer())) as PatentLookup;
        if (Date.now() - Date.parse(v.checkedAt) < PATENT_TTL_MS) return [v, 200, { "X-Cache": "HIT" }];
      } catch { /* 새로 조회 */ }
    }
  }
  let result: PatentLookup = off("off", "특허 조회 인증키가 아직 없습니다");
  // 1) 특허청 등록원부 (공공데이터포털 키)
  if (env.DATA_GO_KR_SERVICE_KEY) {
    try {
      result = await fetchPatentsRgst(env.DATA_GO_KR_SERVICE_KEY, no);
    } catch (e) {
      const msg = (e as Error).message.slice(0, 160);
      result = off(/등록되지 않은|SERVICE_KEY/.test(msg) ? "off" : "error", safeError(e));
    }
  }
  // 2) KIPRIS Plus (키가 있을 때만, 등록원부가 실패했을 때)
  if (result.status !== "ok" && result.status !== "none" && env.KIPRIS_API_KEY) {
    const month = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7).replace("-", "");
    const ukey = `patents/usage-${month}.json`;
    let used = 0;
    if (bucket) {
      const u = await bucket.get(ukey);
      if (u) { try { used = Number((JSON.parse(new TextDecoder().decode(await u.arrayBuffer())) as { calls?: number }).calls) || 0; } catch { used = 0; } }
    }
    const limit = Number(env.KIPRIS_MONTHLY_LIMIT) || 950;
    if (used + 4 > limit) result = off("limit", "이번 달 특허 조회 한도에 다다랐습니다");
    else {
      let calls = 0;
      const counted: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => { calls++; return fetch(input as RequestInfo, init); }) as typeof fetch;
      try {
        result = await fetchPatents(env.KIPRIS_API_KEY, no, counted);
      } catch (e) {
        result = off("error", safeError(e));
      }
      if (bucket) ctx.waitUntil(bucket.put(ukey, JSON.stringify({ calls: used + calls }), { httpMetadata: { contentType: "application/json" } }));
    }
  }
  if (bucket && (result.status === "ok" || result.status === "none")) ctx.waitUntil(bucket.put(key, JSON.stringify(result), { httpMetadata: { contentType: "application/json" } }));
  return [result, 200, { "Cache-Control": "no-store" }];
}
