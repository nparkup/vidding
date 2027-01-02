/**
 * 스마트로페이 정기결제(빌링, SS-Pay) 직접 연동 (사용자 결정 2026-12-30: PG는 스마트로만, 포트원 없이).
 * 설명서: https://manual.smartropay.co.kr/billModule.do (빌링키 발급·빌링 결제·빌링키 삭제), /cancelModule.do (취소)
 *
 * Worker 비밀값 (저장소 Secrets → corp-worker.yml)
 * - SMARTRO_MID          : 상점 ID (정기결제 MID)
 * - SMARTRO_MERCHANT_KEY : 상점키 (앞 32자가 AES-256 키)
 * - SMARTRO_SSP_MALL_ID  : 결제 MALL ID (SspMallId)
 * - SMARTRO_TEST=1       : 테스트(STG) 서버·결제창을 쓴다. 운영 MID로 바꾸면 지운다
 * - SMARTRO_CANCEL_PWD   : (선택) 가맹점 관리자에서 정한 취소 비밀번호. 잘못된 결제 자동 취소에 쓴다
 *
 * 암호화: 요청 본문 {EncData: Base64(AES-256-CBC(JSON, 상점키 앞 32자, IV 0×16, PKCS5)), Mid}. 검증값은 Base64(SHA-256(…)).
 */

import { safeError } from "../../src/lib/safeError";

export interface SmartroEnv {
  SMARTRO_MID?: string;
  SMARTRO_MERCHANT_KEY?: string;
  SMARTRO_SSP_MALL_ID?: string;
  SMARTRO_TEST?: string;
  SMARTRO_CANCEL_PWD?: string;
  METRICS?: import("./metrics").MetricsNs;
}

export const smartroReady = (env: SmartroEnv) => !!(env.SMARTRO_MID && env.SMARTRO_MERCHANT_KEY && (env.SMARTRO_MERCHANT_KEY ?? "").length >= 32 && env.SMARTRO_SSP_MALL_ID);
export const smartroTest = (env: SmartroEnv) => env.SMARTRO_TEST === "1";

/** 결제창 스크립트 도메인 (PC·휴대폰), 승인 API 도메인 */
export const smartroHosts = (env: SmartroEnv) => smartroTest(env)
  ? { pc: "https://tpay.smartropay.co.kr", mobile: "https://tmpay.smartropay.co.kr", api: "https://tapproval.smartropay.co.kr", mode: "STG" as const }
  : { pc: "https://pay.smartropay.co.kr", mobile: "https://mpay.smartropay.co.kr", api: "https://approval.smartropay.co.kr", mode: "REAL" as const };

/** 성공 결과 코드: 빌링키 발급·카드 승인 3001, 빌링키 삭제 PD00, 카드 취소 2001 */
export const OK_ISSUE = "3001";
export const OK_PAY = "3001";
export const OK_DELETE = "PD00";
export const OK_CANCEL = ["2001", "2002"];

const te = new TextEncoder();
const td = new TextDecoder();
const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256b64(s: string): Promise<string> {
  return b64(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s))));
}

async function aesKey(env: SmartroEnv, use: "encrypt" | "decrypt") {
  return crypto.subtle.importKey("raw", te.encode((env.SMARTRO_MERCHANT_KEY ?? "").slice(0, 32)), { name: "AES-CBC" }, false, [use]);
}
const IV = new Uint8Array(16);

export async function aesEncrypt(env: SmartroEnv, text: string): Promise<string> {
  return b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: IV }, await aesKey(env, "encrypt"), te.encode(text))));
}
export async function aesDecrypt(env: SmartroEnv, data: string): Promise<string> {
  return td.decode(await crypto.subtle.decrypt({ name: "AES-CBC", iv: IV }, await aesKey(env, "decrypt"), unb64(data)));
}

/** 한국 시각 yyyyMMddHHmmss */
export function ediDate(now = Date.now()): string {
  return new Date(now + 9 * 3600_000).toISOString().replace(/[-T:]/g, "").slice(0, 14);
}

type O = Record<string, unknown>;

/** 승인 API 한 번을 기다리는 시간 */
export const CALL_TIMEOUT_MS = 30_000;

/** 승인 API 호출 (JSON 본문 암호화). 응답은 JSON 그대로 */
async function call(env: SmartroEnv, path: string, param: O): Promise<{ ok: boolean; status: number; body: O }> {
  const { api } = smartroHosts(env);
  try {
    const r = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ EncData: await aesEncrypt(env, JSON.stringify(param)), Mid: env.SMARTRO_MID }),
      // 답이 늦으면 끊고 '결과 모름'으로 둔다 (회원별 결제 잠금 SUB_LOCK_MS 보다 짧아야 한다)
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS), redirect: "error",
    });
    return { ok: r.ok, status: r.status, body: (await r.json().catch(() => ({}))) as O };
  } catch (e) {
    return { ok: false, status: 0, body: { ResultMsg: safeError(e, "카드사 응답을 받지 못했습니다.") } };
  }
}

/**
 * 빌링키 발급 결제창(SmartroPAY 플러그인) 폼 값. ReturnUrl 은 이 중계 서버(POST 로 결과를 받는다)
 */
export async function issueForm(env: SmartroEnv, o: { moid: string; mallUserId: string; returnUrl: string; stopUrl: string; goodsName: string; buyerName?: string; buyerTel?: string }) {
  const edi = ediDate();
  const h = smartroHosts(env);
  return {
    mode: h.mode, scriptPc: `${h.pc}/asset/js/SmartroPAY-1.0.min.js?version=${edi.slice(0, 8)}`, scriptMobile: `${h.mobile}/asset/js/SmartroPAY-1.0.min.js?version=${edi.slice(0, 8)}`,
    fields: {
      PayMethod: "CARD", Mid: env.SMARTRO_MID ?? "", Moid: o.moid, MallUserId: o.mallUserId, ReturnUrl: o.returnUrl, StopUrl: o.stopUrl,
      VerifyValue: await sha256b64(`${edi}${env.SMARTRO_MID}${o.moid}SMARTRO!@#`), SspMallId: env.SMARTRO_SSP_MALL_ID ?? "", EdiDate: edi,
      GoodsName: o.goodsName.slice(0, 20), EncodingType: "utf8",
      ...(o.buyerName ? { BuyerName: o.buyerName.slice(0, 20) } : {}),
      ...(o.buyerTel ? { BuyerTel: o.buyerTel.replace(/[^0-9]/g, "").slice(0, 14) } : {}),
    },
  };
}

/** 발급 결과(ReturnUrl POST) 확인: 빌링키를 풀고 위·변조 검증값을 맞춘다 */
export async function readIssueResult(env: SmartroEnv, f: Record<string, string>): Promise<{ ok: boolean; billKey?: string; card?: string; moid: string; mallUserId: string; code: string; msg: string; why?: string }> {
  const moid = f.Moid ?? "", mallUserId = f.MallUserId ?? "", code = f.ResultCode ?? "", msg = (f.ResultMsg ?? "").slice(0, 100);
  if (code !== OK_ISSUE) return { ok: false, moid, mallUserId, code, msg, why: msg || `결과 코드 ${code}` };
  if (f.Mid !== env.SMARTRO_MID) return { ok: false, moid, mallUserId, code, msg, why: "다른 상점의 결과" };
  let billKey = "";
  try { billKey = await aesDecrypt(env, f.BillTokenKey ?? ""); } catch { return { ok: false, moid, mallUserId, code, msg, why: "빌링키 복호화 실패" }; }
  const want = await sha256b64(`${f.Mid}${billKey}${f.DisplayCardNo ?? ""}${code}SMARTRO!@#`);
  if (!billKey || want !== f.VerifyValue) return { ok: false, moid, mallUserId, code, msg, why: "검증값 불일치" };
  const name = (f.IssuerCardNm || f.AcquCardNm || "카드").replace(/[<>]/g, "").slice(0, 12);
  const last = (f.DisplayCardNo ?? "").replace(/[^0-9]/g, "").slice(-4);
  return { ok: true, billKey, card: `${name}${last.length === 4 ? ` 끝자리 ${last}` : ""}`, moid, mallUserId, code, msg };
}

export interface PayResult { ok: boolean; tid?: string; authDate?: string; authCode?: string; card?: string; code: string; msg: string; unknown?: boolean; /** 승인 응답에 검증값이 없었다 (승인은 맞지만 기록에 남긴다) */ noVerify?: boolean }

/** 부가세 포함 금액을 과세(공급가액)·부가세로 나눈다 (부가세 절사). 예: 29,000원 → 26,364 + 2,636 */
export function vatSplit(amt: number): { TaxAmt: string; VatAmt: string } {
  const vat = Math.floor(amt / 11);
  return { TaxAmt: String(amt - vat), VatAmt: String(vat) };
}

/** 빌링 결제(카드 승인). unknown = 통신 오류로 결과를 모름 (다시 청구하기 전에 확인 필요) */
export async function payBill(env: SmartroEnv, o: { billKey: string; moid: string; amt: number; goodsName: string; mallUserId: string; buyerName: string; buyerTel: string; buyerEmail: string }): Promise<PayResult> {
  const amt = String(Math.round(o.amt));
  const r = await call(env, "/payment/approval/approvalUnionBill.do", {
    Mid: env.SMARTRO_MID, BillTokenKey: o.billKey, Moid: o.moid, EdiDate: ediDate(),
    BuyerName: o.buyerName.slice(0, 20) || "회원", BuyerTel: o.buyerTel.replace(/[^0-9]/g, "").slice(0, 14) || "0000000000", BuyerEmail: o.buyerEmail.slice(0, 60),
    CardQuota: "00", CardPoint: "0", GoodsCnt: "1", GoodsName: o.goodsName.slice(0, 20), Amt: amt,
    // 우리 MID 는 부가세 직접 계산 가맹점: 빈 값이면 [1614] 거래금액 합계오류. 설명서 식 VatAmt = floor(Amt - Amt/1.1) = floor(Amt/11), TaxAmt = Amt - VatAmt
    ...vatSplit(Math.round(o.amt)), TaxFreeAmt: "0", SvcAmt: "",
    MallUserId: o.mallUserId, VerifyValue: await sha256b64(`${o.billKey}${env.SMARTRO_MID}${amt}`),
  });
  const b = r.body;
  const code = String(b.ResultCode ?? ""), msg = String(b.ResultMsg ?? "").replace(/[<>]/g, "").slice(0, 100);
  // 응답 코드를 못 받으면(통신 오류·읽을 수 없는 응답) 승인됐는지 알 수 없다
  if (!code) return { ok: false, code, msg: msg || `통신 오류 ${r.status}`, unknown: true };
  if (code !== OK_PAY) return { ok: false, code, msg: msg || `결과 코드 ${code}` };
  const authDate = String(b.AuthDate ?? ""), authCode = String(b.AuthCode ?? "");
  const tid = String(b.Tid ?? "").slice(0, 40);
  if (!tid) return { ok: false, code, msg: "승인 응답에 거래번호가 없습니다.", unknown: true };
  let vv = String(b.VerifyValue ?? "");
  try { vv = decodeURIComponent(vv); } catch { /* 그대로 */ }
  vv = vv.trim().replace(/ /g, "+");
  const want = await sha256b64(`${env.SMARTRO_MID}${authDate}${authCode}${amt}${o.billKey}`);
  // 승인은 났는데 검증값이 다르면 결제를 믿지 않고 바로 취소한다
  if (vv && vv !== want) {
    const undone = (await cancelPay(env, tid, o.amt, "검증값 불일치 자동 취소")).ok;
    return undone ? { ok: false, code, tid, msg: "결제 검증값이 맞지 않아 취소했습니다." } : { ok: false, code, tid, msg: "결제 검증값이 맞지 않는데 자동 취소를 마치지 못했습니다.", unknown: true };
  }
  return { ok: true, tid, ...(vv ? {} : { noVerify: true }), authDate, authCode, card: String(b.AppCardName ?? ""), code, msg };
}

/** 빌링키 삭제 */
export async function deleteBill(env: SmartroEnv, billKey: string | undefined, mallUserId: string): Promise<boolean> {
  if (!billKey || !smartroReady(env)) return false;
  const r = await call(env, "/payment/approval/ssbdel.do", {
    ServiceType: "CD", Mid: env.SMARTRO_MID, BillTokenKey: billKey, SspMallId: env.SMARTRO_SSP_MALL_ID, MallUserId: mallUserId,
    VerifyValue: await sha256b64(`${env.SMARTRO_MID}${env.SMARTRO_SSP_MALL_ID}${billKey}`),
  });
  return String(r.body.ResultCode ?? "") === OK_DELETE;
}

/**
 * 결제 전체 취소. 취소 비밀번호를 정했으면 함께 보낸다. unknown = 답을 못 받아 취소됐는지 모름.
 * 전체 취소만 하고 차수는 늘 1이라 같은 거래를 두 번 보내도 스마트로가 두 번째를 거절한다
 */
export async function cancelPay(env: SmartroEnv, tid: string, amt: number, reason: string): Promise<{ ok: boolean; code: string; msg: string; unknown?: boolean }> {
  if (!tid) return { ok: false, code: "", msg: "거래번호가 없습니다." };
  const a = String(Math.round(amt));
  const r = await call(env, "/payment/approval/cancel.do", {
    Tid: tid, Mid: env.SMARTRO_MID, CancelAmt: a, CancelPwd: env.SMARTRO_CANCEL_PWD ?? "", CancelMsg: reason.slice(0, 50), CancelSeq: "1", PartialCancelCode: "0",
    HashData: await sha256b64(`${tid}${env.SMARTRO_MERCHANT_KEY}${a}0`),
  });
  const code = String(r.body.ResultCode ?? ""), msg = String(r.body.ResultMsg ?? "").replace(/[<>]/g, "").slice(0, 100);
  return { ok: OK_CANCEL.includes(code), code, msg: msg || (code ? `결과 코드 ${code}` : `통신 오류 ${r.status}`), ...(code ? {} : { unknown: true }) };
}
