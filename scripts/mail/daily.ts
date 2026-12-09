/**
 * 영업일 아침 맞춤 공고 메일 (.github/workflows/mail.yml).
 *
 * 1. 사이트에 배포된 공고 파일 세 개(나라장터·공동주택·누리장터)를 받아 같은 모양(src/lib/mailing.ts MailBid)으로 바꾼다
 * 2. 지난 메일 때 본 공고 목록(STATE_FILE, Actions 캐시에 보관)과 비교해 새 공고만 고른다.
 *    처음이면 최근 하루 사이 게시된 공고만
 * 3. 중계 서버 ?mailing=list 에서 메일을 받을 회원(수신 동의 + 관심 키워드·업종 등록)을 받아 회원마다 맞는 공고를 골라 SMTP로 보낸다
 *
 * 첨부파일은 읽지 않는다. 판정은 공고 API 값 규칙뿐이다.
 * SMTP_HOST 가 없으면 보내지 않고 건수만 남긴다 (DRY_RUN=1 도 같다).
 * 로그에는 이메일 주소를 남기지 않는다.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname } from "path";
import type { Bid } from "../../src/lib/types";
import type { AptBidsFile } from "../../src/lib/apt";
import type { NuriBidsFile } from "../../src/lib/nuri";
import { fromApt, fromNara, fromNuri, mailHtml, mailSubject, mailText, matchMail, type MailBid, type MailPrefs, type MailSource, type MailWin } from "../../src/lib/mailing";

const SITE = (process.env.SITE_URL || "https://nparkup.github.io/vidding").replace(/\/$/, "");
const API = process.env.CORP_API_URL || "";
const MAIL_KEY = process.env.MAIL_KEY || "";
const STATE_FILE = process.env.STATE_FILE || ".cache/mail/seen.json";
const DRY = process.env.DRY_RUN === "1" || !process.env.SMTP_HOST;
/** 새 공고로 볼 최대 게시 경과 (캐시가 오래 비었거나 파일이 잠시 비었다 돌아와도 오래된 공고를 다시 보내지 않게) */
const MAX_AGE_MS = 10 * 86400_000;

interface State { at: string; keys: Record<MailSource, string[]> }
interface Recipient extends MailPrefs { id: string; email: string; bizno?: string; name: string; company: string; unsub: string }

const mask = (e: string) => e.replace(/^(.).*?(@.).*$/, "$1***$2***");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  let last: unknown;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, init);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as T;
    } catch (e) { last = e; await sleep(3000 * (i + 1)); }
  }
  throw new Error(`${url.replace(/\?.*$/, "")}: ${(last as Error)?.message ?? last}`);
}

/** 출처마다 공고 목록. 받지 못한 출처는 null (그 출처는 이번에 보내지 않고 지난 목록을 그대로 둔다) */
async function loadBids(): Promise<Record<MailSource, MailBid[] | null>> {
  const t = Date.now();
  const one = async <T>(file: string, map: (j: T) => MailBid[]): Promise<MailBid[] | null> => {
    try {
      const list = map(await getJson<T>(`${SITE}/${file}?t=${t}`));
      if (!list.length) { console.log(`${file}: 0건이라 이번엔 건너뜀`); return null; }
      return list;
    } catch (e) { console.log(`${file}: 받지 못함 (${(e as Error).message})`); return null; }
  };
  const uniq = (l: MailBid[]) => [...new Map(l.map((b) => [b.key, b])).values()];
  // 같은 공고번호의 여러 차수는 마지막 차수(목록 뒤쪽이 아닐 수 있어 게시 시각이 늦은 쪽)로
  const latest = (l: MailBid[]) => {
    const m = new Map<string, MailBid>();
    for (const b of l) { const p = m.get(b.key); if (!p || b.postedAt > p.postedAt) m.set(b.key, b); }
    return [...m.values()];
  };
  const [g2b, apt, nuri] = await Promise.all([
    one<Bid[]>("bids-data.json", (j) => latest(j.map(fromNara))),
    one<AptBidsFile>("apt-bids-data.json", (j) => uniq(j.items.map(fromApt))),
    one<NuriBidsFile>("nuri-bids-data.json", (j) => latest(j.items.map(fromNuri))),
  ]);
  return { g2b, apt, nuri };
}

function readState(): State | null {
  if (!existsSync(STATE_FILE)) return null;
  try { return JSON.parse(readFileSync(STATE_FILE, "utf8")) as State; } catch { return null; }
}

const postedMs = (iso: string) => Date.parse(iso.length === 10 ? `${iso}T00:00:00+09:00` : iso);

function pickFresh(all: Record<MailSource, MailBid[] | null>, prev: State | null, now: number): MailBid[] {
  const out: MailBid[] = [];
  // 처음 실행: 최근 하루(공동주택은 날짜만 있어 어제 0시부터)
  const firstFrom = now - 86400_000;
  const yday = new Date(now + 9 * 3600_000 - 86400_000).toISOString().slice(0, 10);
  for (const src of ["g2b", "apt", "nuri"] as MailSource[]) {
    const list = all[src];
    if (!list) continue;
    // 지난번에 이 출처를 받지 못해 목록이 비어 있으면 처음처럼 최근 하루만
    const seen = prev?.keys[src]?.length ? new Set(prev.keys[src]) : null;
    for (const b of list) {
      const p = postedMs(b.postedAt);
      if (seen) {
        if (seen.has(b.key)) continue;
        if (Number.isFinite(p) && now - p > MAX_AGE_MS) continue;
      } else if (b.postedAt.length === 10 ? b.postedAt < yday : !(p >= firstFrom)) continue;
      out.push(b);
    }
  }
  return out;
}

async function recipients(): Promise<Recipient[]> {
  if (!API || !MAIL_KEY) throw new Error("중계 서버 주소나 메일 작업 키가 없습니다 (CORP_API_URL·ADMIN_PASSWORD)");
  const j = await getJson<{ members: Recipient[]; agreed: number; total: number }>(`${API}?mailing=list`, { headers: { "X-Mail-Key": MAIL_KEY } });
  console.log(`회원 ${j.total}명 중 수신 동의 ${j.agreed}명 (메일 주소 있는 ${j.members.length}명)`);
  return j.members;
}

/**
 * 정기·배포 뒤 실행(ONCE_A_DAY=1)은 한국 시각 영업일 7시 이후 하루 한 번만 보낸다.
 * 오늘 이미 보냈으면(지난 메일 기록이 오늘 7시 이후) 건너뛴다. 손으로 돌린 실행은 늘 보낸다
 */
function skipToday(prev: State | null, now: number): string {
  if (process.env.ONCE_A_DAY !== "1") return "";
  const k = new Date(now + 9 * 3600_000);
  const day = k.getUTCDay();
  if (day === 0 || day === 6) return "주말";
  if (k.getUTCHours() < 7) return "한국 시각 7시 전";
  const today7 = Date.parse(`${k.toISOString().slice(0, 10)}T07:00:00+09:00`);
  if (prev && Date.parse(prev.at) >= today7) return `오늘 이미 보냄 (${prev.at})`;
  return "";
}

/** 낙찰 유사 공고에 쓰는 기간: 최근 5년 낙찰 */
const WIN_YEARS = 5;

/** 회원 사업자의 나라장터 낙찰 (중계 서버 ?awards=, 낙찰 저장소 10년치). 못 받으면 null */
async function winsOf(bizno: string | undefined, now: number): Promise<MailWin[] | null> {
  if (!bizno || !/^\d{10}$/.test(bizno)) return [];
  try {
    const j = await getJson<{ ready?: boolean; wins?: { title: string; agency: string; date: string; amount: number; cls?: { clsfcNo?: string; clsfcNm?: string; lic?: string } }[] }>(`${API}?awards=${bizno}`);
    if (j.ready === false) return null;
    const from = new Date(now - WIN_YEARS * 365.25 * 86400_000).toISOString().slice(0, 10);
    return (j.wins ?? []).filter((w) => (w.date ?? "") >= from).map((w) => ({
      title: w.title, agency: w.agency, date: w.date, amount: w.amount,
      clsNo: w.cls?.clsfcNo, clsNm: w.cls?.clsfcNm, lic: w.cls?.lic,
    }));
  } catch (e) { console.log(`  낙찰 기록을 받지 못함 (${(e as Error).message})`); return null; }
}

async function main() {
  const now = Date.now();
  const skip = skipToday(readState(), now);
  if (skip) { console.log(`건너뜀: ${skip}`); return; }
  const all = await loadBids();
  for (const s of ["g2b", "apt", "nuri"] as MailSource[]) console.log(`${s}: 진행 중 공고 ${all[s]?.length ?? "받지 못함"}건`);
  if (!all.g2b && !all.apt && !all.nuri) throw new Error("공고 파일을 하나도 받지 못했습니다");
  const prev = readState();
  const fresh = pickFresh(all, prev, now);
  console.log(`지난 메일(${prev?.at ?? "없음, 최근 하루 기준"}) 이후 새 공고 ${fresh.length}건`);

  // 마감 임박 묶음은 새 공고가 아니어도 싣는다: 받은 출처의 진행 중 공고 전부
  const open = (Object.values(all).filter(Boolean) as MailBid[][]).flat();
  const list = await recipients();
  let transport: { sendMail(o: Record<string, unknown>): Promise<unknown> } | null = null;
  if (!DRY) {
    const nodemailer = (await import("nodemailer")).default;
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port, secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } else console.log("SMTP 설정이 없거나 DRY_RUN 이라 메일은 보내지 않고 건수만 셉니다");

  const from = process.env.MAIL_FROM || process.env.SMTP_USER || "";
  let sent = 0, failed = 0, empty = 0;
  for (const r of list) {
    const wins = await winsOf(r.bizno, now);
    const m = matchMail(fresh, r, wins ?? [], new Date(now), open);
    console.log(`- ${mask(r.email)}: 낙찰 ${wins?.length ?? "?"}건 기준 · 오늘 ${m.today.length} · 낙찰 유사 ${m.similar.length} · 키워드 ${m.keywords.reduce((a, k) => a + k.bids.length, 0)} · 업종 ${m.industries.length} · 지역 ${m.regions.length} · D-1 ${m.due1.length} · D-7 ${m.due7.length}`);
    if (!m.total) { empty++; continue; }
    const ctx = { site: SITE, name: r.name, company: r.company, unsub: r.unsub, now: new Date(now), prefs: r, hasWins: wins === null ? undefined : wins.length > 0 };
    if (DRY || !transport) { console.log(`- ${mask(r.email)}: ${m.total}건 (보내지 않음)`); continue; }
    try {
      await transport.sendMail({
        from, to: r.email, subject: mailSubject(m, new Date(now)), html: mailHtml(m, ctx), text: mailText(m, ctx),
        headers: { "List-Unsubscribe": `<${r.unsub}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
      });
      sent++;
      console.log(`- ${mask(r.email)}: ${m.total}건 보냄`);
    } catch (e) {
      failed++;
      console.log(`- ${mask(r.email)}: 실패 ${(e as Error).message.slice(0, 200)}`);
    }
    await sleep(1200);
  }
  console.log(`보냄 ${sent}명 · 실패 ${failed}명 · 맞는 새 공고 없음 ${empty}명`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    writeFileSync(process.env.GITHUB_STEP_SUMMARY, `### 맞춤 공고 메일\n\n- 새 공고 ${fresh.length}건\n- 대상 회원 ${list.length}명 · 보냄 ${sent} · 실패 ${failed} · 맞는 공고 없음 ${empty}${DRY ? "\n- SMTP 미설정 또는 시험 실행이라 보내지 않음" : ""}\n`, { flag: "a" });
  }
  // 모두 실패했으면(SMTP 설정 문제 등) 본 목록을 남기지 않아 다음 실행이 같은 공고를 다시 보낸다
  if (failed && !sent) throw new Error("메일을 한 통도 보내지 못했습니다. SMTP 설정을 확인해 주세요");
  // 손으로 돌린 시험 실행은 본 목록을 남기지 않는다 (다음 정기 실행이 같은 공고를 보내도록)
  if (process.env.DRY_RUN === "1") return;
  const keys = {} as Record<MailSource, string[]>;
  for (const s of ["g2b", "apt", "nuri"] as MailSource[]) keys[s] = all[s] ? all[s]!.map((b) => b.key) : prev?.keys[s] ?? [];
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify({ at: new Date(now).toISOString(), keys } satisfies State));
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
