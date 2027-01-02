/**
 * 회원 로그인 기록 (보안 체크리스트 93): 성공·실패, 방법, 기기 종류, IP 앞자리. Metrics Durable Object 의 mlog 표에 90일 둔다.
 * 회원은 마이페이지 '최근 로그인 기록'에서 본인 것을, 관리자는 회원 상세에서 본다. 없는 아이디로 한 시도는 회원이 없어 남기지 않는다.
 * how: pw(비밀번호) · naver · kakao · google · code(인증 코드 틀림) · recovery(복구 코드) · reset(비밀번호 재설정) · signup
 */
import { metricsStub, truncIp, type MetricsNs } from "./metrics";
import { deviceName } from "./sessions";

export interface LoginRow { ts: number; ok: number; how: string; dev: string; ip: string }
const post = async <T>(ns: MetricsNs, b: unknown) => (await (await metricsStub(ns).fetch("https://metrics/mlog", { method: "POST", body: JSON.stringify(b) })).json()) as T;

export async function addLoginLog(ns: MetricsNs | undefined, mid: string, ok: boolean, how: string, req: Request): Promise<void> {
  if (ns) await post(ns, { mid, ok, how, dev: deviceName(req.headers.get("User-Agent") ?? ""), ip: truncIp(req.headers.get("CF-Connecting-IP") ?? "") });
}
export async function listLoginLog(ns: MetricsNs | undefined, mid: string, limit: number): Promise<LoginRow[]> {
  return ns ? (await post<{ rows: LoginRow[] }>(ns, { op: "list", mid, limit })).rows : [];
}
/** 90일 지난 기록 지우기 (매일 예약 작업) */
export async function pruneLoginLog(ns: MetricsNs | undefined): Promise<void> {
  if (ns) await post(ns, { op: "prune", mid: "-" });
}
/** 탈퇴한 회원의 기록 지우기 */
export async function dropLoginLog(ns: MetricsNs | undefined, mid: string): Promise<void> {
  if (ns) await post(ns, { op: "drop", mid });
}
