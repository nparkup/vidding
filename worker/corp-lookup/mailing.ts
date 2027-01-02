/**
 * 맞춤 공고 메일 (src/lib/mailing.ts, scripts/mail/daily.ts, .github/workflows/mail.yml).
 *
 * - ?mailing=list  : 메일을 받을 회원 목록. 작업 키(X-Mail-Key, security.ts jobKey)가 있어야 답한다 (메일 작업만 부른다).
 *                    수신 동의(agreeMail)한 회원. 이메일·사업자번호(낙찰 유사 공고용)·회원명·사업자명·설정과 수신 거부 주소만 돌려준다
 * - ?mailing=billing : 매월 정기결제 결제 예정·결제 실패 안내 메일 대상 (작업 키 필요, scripts/mail/billing.ts). 수신 동의와 상관없는 거래 안내
 * - ?mailoff=회원ID.서명 : 메일 아래 '수신 거부' 링크. 열면 확인 화면, 버튼(POST)을 누르면 로그인 없이 그 회원의 수신 동의만 끈다 (동의 철회 시각을 남김)
 */
import { jobKey, sameText } from "./security";
import { billingMailTargets, markBillingMail } from "./subscription";
import { mailOffSig, memberId, MEMBER_ID, type AccountEnv } from "./account";
import type { AdminBucket } from "./admin";
import { parseKeywords } from "../../src/lib/keywords";
import { cleanIndustries, cleanRegions } from "../../src/lib/mailPrefs";

type Json = (body: unknown, status?: number, extra?: Record<string, string>) => Response;
type Rec = Record<string, unknown> & { id?: string; bizno?: string; email?: string; status?: string; auth?: { email?: string } };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const noStore = { "Cache-Control": "no-store" };

async function readJson(bucket: AdminBucket, key: string): Promise<Rec | null> {
  const o = await bucket.get(key);
  if (!o) return null;
  try { return JSON.parse(new TextDecoder().decode(await o.arrayBuffer())) as Rec; } catch { return null; }
}

export async function handleMailing(req: Request, env: AccountEnv & { ADMIN_PASSWORD?: string; MEMBER_KEY?: string }, json: Json): Promise<Response> {
  const url = new URL(req.url);
  const sp = url.searchParams;
  const bucket = env.AWARDS as unknown as AdminBucket | undefined;
  if (!bucket) return json({ error: "off" }, 503);

  if (sp.has("mailoff")) {
    const [id, sig] = (sp.get("mailoff") ?? "").split(".");
    const page = (msg: string, status = 200, form = false) => new Response(
      `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>비드매트릭스 메일 수신 거부</title></head><body style="font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#F6F5F1;color:#0E1B2C;padding:48px 16px;text-align:center"><div style="max-width:420px;margin:0 auto;background:#fff;border:1px solid #E3E8EF;border-radius:16px;padding:28px"><p style="font-size:18px;font-weight:800;margin:0">비드매트릭스</p><p style="font-size:15px;line-height:1.7;margin:16px 0 0">${msg}</p>${form ? `<form method="post" style="margin:20px 0 0"><button type="submit" style="background:#0E1B2C;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:15px;font-weight:700;cursor:pointer">수신 거부</button></form>` : ""}<p style="margin:20px 0 0"><a href="${(env as { SITE_URL?: string }).SITE_URL ?? "https://bidmatrix.co.kr"}/account/mail" style="color:#0FA37F;font-weight:700">맞춤 공고 메일 설정</a></p></div></body></html>`,
      { status, headers: { "Content-Type": "text/html; charset=utf-8", ...noStore } },
    );
    if (!id || !MEMBER_ID.test(id) || !sig || !sameText(sig, await mailOffSig(env, bucket, id))) return page("수신 거부 주소가 올바르지 않습니다. 마이페이지에서 메일 수신을 끌 수 있습니다.", 400);
    const key = `members/${id}.json`;
    const rec = await readJson(bucket, key);
    if (!rec) return page("이미 탈퇴했거나 없는 회원입니다.", 404);
    // 메일 보안 검사기가 링크를 미리 열어도 거부되지 않게, 링크(GET)는 확인 화면만 보이고 버튼(POST)으로 끈다.
    // 메일 프로그램의 한 번 누름 수신 거부(List-Unsubscribe-Post)도 POST 로 온다
    if (req.method !== "POST") return page(rec.agreeMail === true ? "맞춤 공고 메일을 더 받지 않으시려면 아래 버튼을 눌러 주세요." : "이미 맞춤 공고 메일 수신을 거부하셨습니다.", 200, rec.agreeMail === true);
    if (rec.agreeMail === true) {
      const at = new Date().toISOString();
      const next = { ...rec, agreeMail: false, consent: { ...((rec.consent as Record<string, unknown>) ?? {}), mail: { on: false, at, by: "unsubscribe-link" } }, updatedAt: at };
      await bucket.put(key, JSON.stringify(next), { httpMetadata: { contentType: "application/json" } });
    }
    return page("맞춤 공고 메일 수신을 거부했습니다. 다시 받으시려면 마이페이지 맞춤 공고 메일에서 켜 주세요.");
  }

  // ?mailing=list
  const want = await jobKey(env, "mail");
  if (!sameText(want, req.headers.get("X-Mail-Key") ?? "")) return json({ error: "권한이 없습니다." }, 403, noStore);
  // ?mailing=billing : 정기결제 안내 메일 대상(결제 예정·결제 실패). POST { id, type, for } 로 보냄 표시 (scripts/mail/billing.ts)
  if (sp.get("mailing") === "billing") {
    if (req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { id?: string; type?: string; for?: string };
      if (!b.id || !MEMBER_ID.test(b.id) || (b.type !== "due" && b.type !== "failed") || !b.for || b.for.length > 40) return json({ error: "잘못된 요청" }, 400, noStore);
      return json({ ok: await markBillingMail(bucket, env, b.id, b.type, b.for) }, 200, noStore);
    }
    return json({ targets: await billingMailTargets(bucket), at: new Date().toISOString() }, 200, noStore);
  }
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const r = await bucket.list({ prefix: "members/", cursor, limit: 1000 });
    keys.push(...r.objects.map((o) => o.key).filter((k) => k.endsWith(".json")));
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor && keys.length < 20000);
  const base = `${url.origin}${url.pathname}`;
  const out: unknown[] = [];
  let agreed = 0;
  for (let i = 0; i < keys.length; i += 25) {
    const part = await Promise.all(keys.slice(i, i + 25).map(async (k) => {
      const m = await readJson(bucket, k);
      if (!m || m.agreeMail !== true || m.status === "suspended" || m.withdraw) return null;
      const email = String(m.auth?.email || m.email || "").trim();
      if (!EMAIL.test(email)) return null;
      agreed++;
      const keywords = parseKeywords(String(m.keywords ?? ""));
      const industries = cleanIndustries(m.industries);
      const id = memberId(m);
      return {
        id, email, bizno: String(m.bizno ?? ""),
        name: String(m.name ?? ""), company: String(m.company ?? ""),
        keywords, industries, regions: cleanRegions(m.mailRegions),
        unsub: `${base}?mailoff=${id}.${await mailOffSig(env, bucket, id)}`,
      };
    }));
    out.push(...part.filter(Boolean));
  }
  return json({ members: out, agreed, total: keys.length, at: new Date().toISOString() }, 200, noStore);
}
