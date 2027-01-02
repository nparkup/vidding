/**
 * 중계 서버가 바로 보내는 메일: 이메일 확인, 비밀번호 재설정, 계정 보안 안내 (2027-01-02).
 *
 * - 맞춤 공고 메일(GitHub Actions scripts/mail)과 같은 SMTP 계정을 쓴다. 저장소 Secrets SMTP_HOST·SMTP_PORT·SMTP_USER·SMTP_PASS·MAIL_FROM 을
 *   corp-worker.yml 이 Worker 비밀값으로 넣는다. SMTP_HOST 가 없으면 보내지 않는다 (mailReady)
 * - 암호화된 연결로만 보낸다: 465 는 처음부터 TLS, 그 밖의 포트는 STARTTLS 로 바꾼 뒤에만 로그인한다
 * - 남의 주소로 메일을 쏟아붓지 못하게 받는 주소마다 1시간 3통(보안 안내는 따로 10통), 전체 하루 300통까지 (맞춤 공고 메일 몫을 남겨 둔다)
 * - 메일 주소·내용·인증 링크는 기록에 남기지 않는다. 실패하면 관리자 접속기록에 mail-fail 로 까닭만 남긴다 (alerts.yml 이 알림)
 */
import type { AdminBucket } from "./admin";
import { metricsStub, type MetricsNs } from "./metrics";
import { takeDaily, takeTry } from "./security";

export interface MailEnv {
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  /** 예: 비드매트릭스 <help@…>. 없으면 SMTP_USER */
  MAIL_FROM?: string;
  SITE_URL?: string;
  METRICS?: MetricsNs;
}
export interface MailBody { subject: string; lines: string[]; cta?: { href: string; label: string }; foot?: string }

export const mailReady = (env: MailEnv) => !!(env.SMTP_HOST && (env.MAIL_FROM || env.SMTP_USER));

const te = new TextEncoder();
const b64 = (s: string) => { const u = te.encode(s); let r = ""; for (let i = 0; i < u.length; i += 0x8000) r += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(r); };
const fold = (s: string) => s.replace(/(.{76})/g, "$1\r\n");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** 머리말·SMTP 명령에 넣어도 되는 주소만 (줄바꿈·꺾쇠·공백이 있으면 명령을 끼워 넣을 수 있다) */
const ADDR = /^[^\s@<>"(),:;\\\u0000-\u001f]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]{2,}$/;
const word = (s: string) => `=?UTF-8?B?${b64(s.replace(/[\r\n]/g, " "))}?=`;

/** "이름 <주소>" 또는 주소 */
export function parseFrom(v: string): { name: string; addr: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^<>]+)>\s*$/.exec(v);
  return m ? { name: m[1].trim(), addr: m[2].trim() } : { name: "", addr: v.trim() };
}

export function mailHtml(m: MailBody): string {
  return `<!doctype html><html lang="ko"><body style="margin:0;background:#F6F5F1;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#0E1B2C"><div style="max-width:560px;margin:0 auto;padding:32px 16px"><div style="background:#fff;border:1px solid #E3E8EF;border-radius:16px;padding:28px"><p style="font-size:18px;font-weight:800;margin:0">비드매트릭스</p><p style="font-size:16px;font-weight:700;margin:18px 0 0">${esc(m.subject)}</p>${m.lines.map((l) => `<p style="font-size:14px;line-height:1.7;margin:10px 0 0">${esc(l)}</p>`).join("")}${m.cta ? `<p style="margin:22px 0 0"><a href="${esc(m.cta.href)}" style="display:inline-block;background:#0E1B2C;color:#fff;text-decoration:none;border-radius:10px;padding:12px 20px;font-size:14px;font-weight:700">${esc(m.cta.label)}</a></p>` : ""}</div><p style="font-size:12px;color:#8A94A6;line-height:1.6;margin:16px 4px 0">${esc(m.foot ?? "회원 계정 보안을 위한 안내 메일로, 맞춤 공고 메일 수신 여부와 관계없이 발송됩니다.")}</p></div></body></html>`;
}

/** RFC 5322 글 하나 (한글은 모두 base64) */
export function mimeOf(from: { name: string; addr: string }, to: string, m: MailBody, id: string): string {
  const text = [...m.lines, ...(m.cta ? ["", `${m.cta.label}: ${m.cta.href}`] : [])].join("\n");
  const b = `bm-${id}`;
  const part = (type: string, body: string) => [`--${b}`, `Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: base64", "", fold(b64(body))];
  return [
    `From: ${from.name ? `${word(from.name)} ` : ""}<${from.addr}>`, `To: <${to}>`, `Subject: ${word(`[비드매트릭스] ${m.subject}`)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${id}@${from.addr.split("@")[1]}>`, "MIME-Version: 1.0", "Auto-Submitted: auto-generated",
    `Content-Type: multipart/alternative; boundary="${b}"`, "",
    ...part("text/plain", text), ...part("text/html", mailHtml(m)), `--${b}--`, "",
  ].join("\r\n");
}

/** SMTP 대화. 실패하면 단계와 응답 번호만 담은 오류 (주소·서버 글은 담지 않는다) */
async function smtpSend(env: MailEnv, from: string, to: string, data: string): Promise<void> {
  const { connect } = await import("cloudflare:sockets");
  const port = Number(env.SMTP_PORT || 587);
  let sock = connect({ hostname: env.SMTP_HOST!.trim(), port }, { secureTransport: port === 465 ? "on" : "starttls", allowHalfOpen: false });
  let rd = sock.readable.getReader();
  let wr = sock.writable.getWriter();
  const td = new TextDecoder();
  let buf = "";
  const reply = async (step: string, want: number): Promise<string> => {
    for (;;) {
      // 여러 줄 응답은 "250-…" 이 이어지다 "250 …" 으로 끝난다
      const m = /^(?:\d{3}-[^\r\n]*\r?\n)*(\d{3})(?: [^\r\n]*)?\r?\n/.exec(buf);
      if (m) {
        const all = m[0];
        buf = buf.slice(all.length);
        if (Math.floor(Number(m[1]) / 100) !== want) throw new Error(`${step} ${m[1]}`);
        return all;
      }
      if (buf.length > 20_000) throw new Error(`${step} 응답이 너무 김`);
      const { done, value } = await rd.read();
      if (done) throw new Error(`${step} 연결 끊김`);
      buf += td.decode(value, { stream: true });
    }
  };
  const cmd = async (step: string, line: string, want = 2) => { await wr.write(te.encode(`${line}\r\n`)); return reply(step, want); };
  const host = from.split("@")[1];
  try {
    await reply("연결", 2);
    await cmd("인사", `EHLO ${host}`);
    if (port !== 465) {
      await cmd("암호화", "STARTTLS");
      // 암호화 전에 미리 끼워 넣은 응답은 버린다
      buf = "";
      rd.releaseLock();
      wr.releaseLock();
      sock = sock.startTls();
      rd = sock.readable.getReader();
      wr = sock.writable.getWriter();
      await cmd("인사", `EHLO ${host}`);
    }
    if (env.SMTP_USER) await cmd("로그인", `AUTH PLAIN ${b64(`\u0000${env.SMTP_USER}\u0000${env.SMTP_PASS ?? ""}`)}`);
    await cmd("보내는 주소", `MAIL FROM:<${from}>`);
    await cmd("받는 주소", `RCPT TO:<${to}>`);
    await cmd("본문 시작", "DATA", 3);
    await cmd("본문", `${data.replace(/^\./gm, "..")}\r\n.`);
    await cmd("끝", "QUIT").catch(() => "");
  } finally { await sock.close().catch(() => undefined); }
}

const log = (env: MailEnv, action: string, detail: string) => env.METRICS
  ? metricsStub(env.METRICS).fetch("https://metrics/rec", { method: "POST", body: JSON.stringify({ audit: [{ ts: Date.now(), action, detail: detail.slice(0, 200), ip: "", who: "시스템" }] }) }).then(() => undefined, () => undefined)
  : Promise.resolve();

const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");

/** 한 통 보낸다. off = 설정 없음·잘못된 주소, limit = 너무 많이 보냄, fail = 보내지 못함 */
export async function sendMail(env: MailEnv, bucket: AdminBucket, to: string, m: MailBody, kind: "link" | "notice" = "link"): Promise<"ok" | "off" | "limit" | "fail"> {
  if (!mailReady(env)) return "off";
  const from = parseFrom(env.MAIL_FROM || env.SMTP_USER || "");
  if (!ADDR.test(to) || !ADDR.test(from.addr)) return "off";
  if (!(await takeTry(env.METRICS, bucket, `mail:${kind}:${(await sha(to.toLowerCase())).slice(0, 32)}`, kind === "link" ? 3 : 10, 3600_000))) return "limit";
  if ((await takeDaily(env.METRICS, "mail:auth", 300)) === false) { await log(env, "mail-fail", "하루 발송 한도 300통"); return "limit"; }
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, "0")).join("");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([smtpSend(env, from.addr, to, mimeOf(from, to, m, id)), new Promise((_, no) => { timer = setTimeout(() => no(new Error("시간 초과")), 20_000); })]);
    return "ok";
  } catch (e) {
    await log(env, "mail-fail", String((e as Error).message ?? "").replace(/[^\w가-힣 .-]/g, "").slice(0, 80));
    return "fail";
  } finally { clearTimeout(timer); }
}
