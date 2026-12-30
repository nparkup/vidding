/**
 * 매월 정기결제 안내 메일 (.github/workflows/billing-mail.yml, 매일).
 * - 결제 예정 안내: 결제일 3일 전부터(결제일마다 한 번) 결제일·금액·카드·해지 방법
 * - 결제 실패 안내: 결제일 청구가 실패할 때마다 한 번, 카드 변경 방법 (세 번째 실패면 정기결제가 끝났다고)
 * 대상은 중계 서버 ?mailing=billing (작업 키), 보낸 뒤 POST 로 표시해 같은 안내를 두 번 보내지 않는다 (worker subscription.ts).
 * 거래 안내라 맞춤 공고 메일 수신 동의와 상관없이 보낸다. SMTP_HOST 가 없거나 DRY_RUN=1 이면 건수만 남긴다.
 * 공개 저장소라 실행 기록에 메일 주소·회원 ID를 남기지 않는다.
 */
import { SITE, getJson } from "./load";

const API = process.env.CORP_API_URL || "";
const MAIL_KEY = process.env.MAIL_KEY || "";
const DRY = process.env.DRY_RUN === "1" || !process.env.SMTP_HOST;

interface Target { id: string; type: "due" | "failed"; for: string; plan: string; amount: number; nextPay: string; card: string; email: string; name: string; error?: string; final?: boolean }

const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function body(t: Target): { subject: string; lines: string[]; cta: string } {
  const manage = `${SITE}/account/purchases`;
  if (t.type === "due") {
    return {
      subject: `[비드매트릭스] ${md(t.nextPay)} 이용권 정기결제 예정 안내`,
      lines: [
        `${t.name ? `${t.name}님, ` : ""}${md(t.nextPay)}에 ${t.plan} 이용권 정기결제가 예정되어 있어 알려 드립니다.`,
        `결제 예정일: ${t.nextPay}`,
        `결제 금액: ${won(t.amount)} (VAT 포함)`,
        `결제 카드: ${t.card || "등록한 카드"}`,
        "더 이용하지 않으시려면 결제일 전에 마이페이지 이용권 구매내역에서 정기결제를 해지해 주세요. 해지해도 이미 결제한 기간은 끝까지 이용하실 수 있습니다.",
        `이용권 변경·카드 변경·해지: ${manage}`,
      ],
      cta: manage,
    };
  }
  return {
    subject: t.final ? "[비드매트릭스] 이용권 정기결제가 결제 실패로 끝났습니다" : "[비드매트릭스] 이용권 정기결제 카드 결제가 되지 않았습니다",
    lines: [
      `${t.name ? `${t.name}님, ` : ""}${md(t.nextPay)} ${t.plan} 이용권 정기결제(${won(t.amount)})가 카드 결제 실패로 처리되지 않았습니다.${t.error ? ` (사유: ${t.error})` : ""}`,
      t.final
        ? "세 번 다시 시도했지만 결제되지 않아 정기결제가 끝났습니다. 계속 이용하시려면 정기결제를 새로 신청해 주세요."
        : "다음 날 다시 결제를 시도합니다. 결제가 될 때까지는 무료 체험으로 이용됩니다. 마이페이지에서 카드를 바꾸시면 바로 다시 결제되어 이용권이 이어집니다.",
      `카드 변경·정기결제 관리: ${manage}`,
    ],
    cta: t.final ? `${SITE}/checkout` : manage,
  };
}

function html(subject: string, lines: string[], cta: string, label: string) {
  return `<!doctype html><html lang="ko"><body style="margin:0;background:#F6F5F1;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#0E1B2C"><div style="max-width:560px;margin:0 auto;padding:32px 16px"><div style="background:#fff;border:1px solid #E3E8EF;border-radius:16px;padding:28px"><p style="font-size:18px;font-weight:800;margin:0">비드매트릭스</p><p style="font-size:16px;font-weight:700;margin:18px 0 0">${esc(subject.replace(/^\[비드매트릭스\] /, ""))}</p>${lines.map((l) => `<p style="font-size:14px;line-height:1.7;margin:10px 0 0">${esc(l)}</p>`).join("")}<p style="margin:22px 0 0"><a href="${esc(cta)}" style="display:inline-block;background:#0E1B2C;color:#fff;text-decoration:none;border-radius:10px;padding:12px 20px;font-size:14px;font-weight:700">${esc(label)}</a></p></div><p style="font-size:12px;color:#8A94A6;line-height:1.6;margin:16px 4px 0">이 메일은 정기결제 이용 회원에게 보내는 결제 안내로, 맞춤 공고 메일 수신 여부와 관계없이 발송됩니다. 환불·취소 정책: ${esc(`${SITE}/refund`)}</p></div></body></html>`;
}

async function main() {
  if (!API || !MAIL_KEY) throw new Error("중계 서버 주소나 메일 작업 키가 없습니다");
  const { targets } = await getJson<{ targets: Target[] }>(`${API}?mailing=billing`, { headers: { "X-Mail-Key": MAIL_KEY } });
  console.log(`정기결제 안내 대상: 결제 예정 ${targets.filter((t) => t.type === "due").length}명, 결제 실패 ${targets.filter((t) => t.type === "failed").length}명`);
  if (DRY || !targets.length) { if (DRY) console.log("SMTP 설정이 없거나 DRY_RUN 이라 보내지 않습니다"); return; }
  const nodemailer = (await import("nodemailer")).default;
  const port = Number(process.env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port, secure: port === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined });
  const from = process.env.MAIL_FROM || process.env.SMTP_USER || "";
  let sent = 0, failed = 0;
  for (const [i, t] of targets.entries()) {
    const b = body(t);
    const label = t.type === "due" ? "정기결제 관리" : t.final ? "정기결제 다시 신청" : "카드 바꾸기";
    try {
      await transport.sendMail({ from, to: t.email, subject: b.subject, html: html(b.subject, b.lines, b.cta, label), text: b.lines.join("\n\n") });
      await fetch(`${API}?mailing=billing`, { method: "POST", headers: { "X-Mail-Key": MAIL_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ id: t.id, type: t.type, for: t.for }) });
      sent++;
    } catch (e) {
      failed++;
      const x = e as { code?: string; responseCode?: number };
      console.log(`- 대상 ${i + 1}: 보내지 못함 ${[x.code, x.responseCode].filter(Boolean).join(" ") || "알 수 없는 오류"}`);
    }
  }
  console.log(`보냄 ${sent}, 실패 ${failed}`);
  if (failed && !sent) process.exit(1);
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
