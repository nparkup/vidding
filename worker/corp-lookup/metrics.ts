/**
 * 운영 지표 (관리자 화면 시스템 정보·API 사용량·회원 사용량).
 *
 * Durable Object(Metrics) 하나가 SQLite에 날짜별 집계만 둔다. 무료 요금제에서도 되는 SQLite 기반이다.
 * - hits(day, kind, key, n): 한국 날짜별 횟수·합계. kind 예: req(경로별 요청), status(경로:상태), ms(경로별 처리 시간 합),
 *   api(공공데이터포털 서비스/오퍼레이션 호출), apierr, ai(모델 호출), ai_in·ai_out(토큰), pv(페이지 조회), ref(유입 사이트), country, device, uv(순 방문 브라우저)
 * - uv(day, h): 그날 처음 본 브라우저인지 가리는 값. IP·브라우저 정보를 그날만 쓰는 무작위 값과 섞은 해시 앞 16자라 다른 날과 이어지지 않고, 이틀 뒤 지운다
 * - seen(bizno, last, n): 사업자번호를 넣은 조회(기업 정보·유사 실적·낙찰·무료 체험)가 마지막으로 온 때와 횟수. 회원 사용량에 쓴다
 * - log: 최근 요청 3,000건(경로·상태·처리 시간·나라·IP 앞자리). 30일 지나면 지운다
 * - audit: 관리자(개인정보취급자) 접속기록. 누가(who)·언제·어디서(전체 IP)·누구 정보로·무엇을 했는지. 접속지를 알아볼 수 있어야 해서 전체 IP를 둔다. 400일
 *
 * - bots: 자동 차단한 로봇 IP (botguard.ts). 막으려면 전체 주소가 필요해 여기만 전체 IP를 둔다. 차단이 끝나고 90일 뒤 지운다
 *
 * 그 밖의 IP는 앞 세 자리(IPv4 a.b.c.*, IPv6 앞 세 묶음)만 남긴다. 이름·연락처 같은 개인 정보는 여기에 쓰지 않는다.
 */

export interface Hit { kind: string; key: string; n?: number }
export interface LogRow { ts: number; route: string; status: number; ms: number; ip: string; country: string; msg?: string }
export interface AuditRow { ts: number; action: string; detail: string; ip: string; who?: string }
export interface RecBody {
  hits?: Hit[];
  uv?: string;
  seen?: string[];
  logs?: LogRow[];
  audit?: AuditRow[];
}

/** 한국 날짜 YYYY-MM-DD */
export const kstDay = (t = Date.now()) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);

/** IP 앞자리만 남긴다 */
export function truncIp(ip: string): string {
  if (!ip) return "";
  if (ip.includes(".")) return ip.split(".").slice(0, 3).join(".") + ".*";
  return ip.split(":").slice(0, 3).join(":") + ":*";
}

interface SqlCursor { toArray(): Record<string, unknown>[]; one(): Record<string, unknown> }
interface Sql { exec(q: string, ...args: unknown[]): SqlCursor }
interface DoState { storage: { sql: Sql } }

export class Metrics {
  private sql: Sql;
  constructor(state: DoState) {
    this.sql = state.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS hits (day TEXT, kind TEXT, key TEXT, n INTEGER, PRIMARY KEY (day, kind, key))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS uv (day TEXT, h TEXT, PRIMARY KEY (day, h))`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS seen (bizno TEXT PRIMARY KEY, last INTEGER, n INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS log (ts INTEGER, route TEXT, status INTEGER, ms INTEGER, ip TEXT, country TEXT, msg TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS log_ts ON log (ts)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS audit (ts INTEGER, action TEXT, detail TEXT, ip TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS audit_ts ON audit (ts)`);
    // 예전 표에는 who(관리자 계정) 칸이 없다
    try { this.sql.exec(`ALTER TABLE audit ADD COLUMN who TEXT DEFAULT ''`); } catch { /* 이미 있음 */ }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS tries (key TEXT PRIMARY KEY, n INTEGER, until INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bots (ip TEXT PRIMARY KEY, state TEXT, why TEXT, ua TEXT, country TEXT, org TEXT, path TEXT, first INTEGER, last INTEGER, until INTEGER, times INTEGER, hits INTEGER, cf TEXT)`);
    // 살아 있는 로그인 (sessions.ts). 끝난 줄은 바로 지우므로 지금 쓰는 로그인만 남는다
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sess (sid TEXT PRIMARY KEY, mid TEXT, t0 INTEGER, last INTEGER, exp INTEGER, idle INTEGER, dev TEXT, ip TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS sess_mid ON sess (mid)`);
    // 회원 로그인 성공·실패 (loginlog.ts). 90일
    this.sql.exec(`CREATE TABLE IF NOT EXISTS mlog (ts INTEGER, mid TEXT, ok INTEGER, how TEXT, dev TEXT, ip TEXT)`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS mlog_mid ON mlog (mid, ts)`);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });
    if (req.method === "POST" && url.pathname === "/rec") {
      this.rec((await req.json()) as RecBody);
      return out({ ok: true });
    }
    if (url.pathname === "/salt") return out({ salt: this.salt(kstDay()) });
    if (url.pathname === "/hits") {
      const days = Math.min(400, Math.max(1, Number(url.searchParams.get("days") || 30)));
      const from = kstDay(Date.now() - (days - 1) * 86400_000);
      const kinds = (url.searchParams.get("kinds") ?? "").split(",").filter((k) => /^[a-z_]{1,20}$/.test(k));
      const rows = kinds.length
        ? this.sql.exec(`SELECT day, kind, key, n FROM hits WHERE day >= ? AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY day`, from, ...kinds).toArray()
        : this.sql.exec(`SELECT day, kind, key, n FROM hits WHERE day >= ? ORDER BY day`, from).toArray();
      return out({ from, rows });
    }
    if (url.pathname === "/logs") {
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit") || 300)));
      const errors = url.searchParams.get("errors") === "1";
      const rows = this.sql.exec(`SELECT ts, route, status, ms, ip, country, msg FROM log ${errors ? "WHERE status >= 500 OR msg != ''" : ""} ORDER BY ts DESC LIMIT ?`, limit).toArray();
      return out({ rows });
    }
    if (url.pathname === "/audit") {
      const n = (k: string, d: number) => { const v = Number(url.searchParams.get(k)); return Number.isFinite(v) && v > 0 ? v : d; };
      const rows = this.sql.exec(`SELECT ts, action, detail, ip, who FROM audit WHERE ts >= ? AND ts < ? ORDER BY ts DESC LIMIT ?`, n("from", 0), n("to", Date.now() + 60_000), Math.min(10_000, n("limit", 1000))).toArray();
      const review = this.sql.exec(`SELECT ts, detail FROM audit WHERE action = 'log-review' ORDER BY ts DESC LIMIT 1`).toArray()[0] ?? null;
      return out({ rows, review });
    }
    if (req.method === "POST" && url.pathname === "/take") {
      // 회원별 하루 조회 한도 (index.ts memberGate). Durable Object 하나가 차례로 처리하므로 동시에 몰려도 정확히 센다
      const b = (await req.json()) as { key?: string; limit?: number };
      const key = String(b.key ?? "").slice(0, 80);
      const limit = Math.max(1, Number(b.limit) || 1);
      if (!key) return out({ ok: true, n: 0 });
      const day = kstDay();
      const cur = Number(this.sql.exec(`SELECT n FROM hits WHERE day = ? AND kind = 'quota' AND key = ?`, day, key).toArray()[0]?.n ?? 0);
      if (cur >= limit) {
        // 한도에 처음 걸린 때만 따로 센다 (관리자 화면에서 '한도 초과 회원'으로 본다)
        // 그 뒤로는 아무것도 쓰지 않는다: 넘은 요청을 계속 보내 저장소 하루 쓰기 한도를 바닥내지 못하게
        if (cur === limit) {
          this.sql.exec(`INSERT INTO hits (day, kind, key, n) VALUES (?, 'quota_over', ?, 1) ON CONFLICT (day, kind, key) DO UPDATE SET n = n + 1`, day, key);
          this.sql.exec(`UPDATE hits SET n = n + 1 WHERE day = ? AND kind = 'quota' AND key = ?`, day, key);
        }
        return out({ ok: false, n: cur });
      }
      this.sql.exec(`INSERT INTO hits (day, kind, key, n) VALUES (?, 'quota', ?, 1) ON CONFLICT (day, kind, key) DO UPDATE SET n = n + 1`, day, key);
      return out({ ok: true, n: cur + 1 });
    }
    if (url.pathname === "/bots") {
      // 자동 차단 (botguard.ts). all=1 이면 관리자 화면용 전체 기록
      if (url.searchParams.get("all") === "1") return out({ rows: this.sql.exec(`SELECT * FROM bots ORDER BY last DESC LIMIT 2000`).toArray() });
      return out({ ips: this.sql.exec(`SELECT ip FROM bots WHERE state = 'block' AND until > ?`, Date.now()).toArray().map((r) => String(r.ip)) });
    }
    if (req.method === "POST" && url.pathname.startsWith("/bot")) return out(this.bot(url.pathname, (await req.json()) as Record<string, unknown>));
    if (req.method === "POST" && url.pathname === "/try") {
      // 비밀번호·인증 코드 시도 횟수 (security.ts takeTry). 확인하기 '전에' 한 번을 먼저 쓰므로 동시에 여러 번 보내도 max 번까지만 확인된다
      const b = (await req.json()) as { key?: string; max?: number; ms?: number; clear?: boolean };
      const key = String(b.key ?? "").slice(0, 120);
      const now = Date.now();
      if (!key) return out({ ok: true });
      if (b.clear) { this.sql.exec(`DELETE FROM tries WHERE key = ?`, key); return out({ ok: true }); }
      const max = Math.max(1, Number(b.max) || 1);
      const until = now + Math.max(1000, Number(b.ms) || 1000);
      const cur = this.sql.exec(`SELECT n, until FROM tries WHERE key = ?`, key).toArray()[0];
      const live = !!cur && Number(cur.until) > now;
      const n = live ? Number(cur!.n) : 0;
      if (n >= max) return out({ ok: false });
      // 마지막 한 번을 쓰면 그때부터 다시 ms 동안 잠근다
      const next = n + 1;
      this.sql.exec(`INSERT INTO tries (key, n, until) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET n = excluded.n, until = excluded.until`, key, next, live && next < max ? Number(cur!.until) : until);
      if (Math.random() < 0.02) this.sql.exec(`DELETE FROM tries WHERE until < ?`, now);
      return out({ ok: true });
    }
    if (req.method === "POST" && url.pathname === "/sess") return out(this.sess((await req.json()) as Record<string, unknown>));
    if (req.method === "POST" && url.pathname === "/mlog") {
      const b = (await req.json()) as Record<string, unknown>;
      const mid = String(b.mid ?? "").slice(0, 24);
      if (!mid) return out({ rows: [] });
      if (b.op === "drop") { this.sql.exec(`DELETE FROM mlog WHERE mid = ?`, mid); return out({ ok: true }); }
      if (b.op === "prune") { this.sql.exec(`DELETE FROM mlog WHERE ts < ?`, Date.now() - 90 * 86400_000); return out({ ok: true }); }
      if (b.op === "list") return out({ rows: this.sql.exec(`SELECT ts, ok, how, dev, ip FROM mlog WHERE mid = ? ORDER BY ts DESC LIMIT ?`, mid, Math.min(200, Math.max(1, Number(b.limit) || 20))).toArray() });
      this.sql.exec(`INSERT INTO mlog (ts, mid, ok, how, dev, ip) VALUES (?, ?, ?, ?, ?, ?)`, Date.now(), mid, b.ok ? 1 : 0, String(b.how ?? "").slice(0, 12), String(b.dev ?? "").slice(0, 40), String(b.ip ?? "").slice(0, 50));
      return out({ ok: true });
    }
    if (url.pathname === "/seen") {
      return out({ rows: this.sql.exec(`SELECT bizno, last, n FROM seen`).toArray() });
    }
    return new Response("not found", { status: 404 });
  }

  /** 로그인 세션 (sessions.ts): 만들기·확인·목록·끊기 */
  private sess(b: Record<string, unknown>): Record<string, unknown> {
    const now = Date.now();
    const mid = String(b.mid ?? "").slice(0, 24);
    const sid = String(b.sid ?? "").replace(/[^0-9a-f]/g, "").slice(0, 32);
    const live = `exp > ${now} AND last + idle > ${now}`;
    const drop = (where: string, ...a: unknown[]) => {
      const n = Number(this.sql.exec(`SELECT COUNT(*) AS c FROM sess WHERE ${where}`, ...a).one().c);
      if (n) this.sql.exec(`DELETE FROM sess WHERE ${where}`, ...a);
      return { ok: true, n };
    };
    if (b.op === "end-all") return drop(`mid != 'admin'`);
    if (!mid) return { ok: false, n: 0, rows: [] };
    switch (b.op) {
      case "add": {
        if (sid.length !== 32) return { ok: false };
        this.sql.exec(`DELETE FROM sess WHERE NOT (${live})`);
        this.sql.exec(`INSERT INTO sess (sid, mid, t0, last, exp, idle, dev, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, sid, mid, now, now, Math.round(Number(b.exp) || 0), Math.round(Number(b.idle) || 0), String(b.dev ?? "").slice(0, 40), String(b.ip ?? "").slice(0, 50));
        this.sql.exec(`DELETE FROM sess WHERE mid = ? AND sid NOT IN (SELECT sid FROM sess WHERE mid = ? ORDER BY last DESC, t0 DESC, rowid DESC LIMIT ?)`, mid, mid, Math.max(1, Number(b.max) || 1));
        return { ok: true };
      }
      case "check": {
        const row = this.sql.exec(`SELECT last FROM sess WHERE sid = ? AND mid = ? AND ${live}`, sid, mid).toArray()[0];
        if (!row) return { ok: false };
        // 쓰기를 아끼려고 5분에 한 번만 고친다
        if (now - Number(row.last) > 5 * 60_000) this.sql.exec(`UPDATE sess SET last = ? WHERE sid = ?`, now, sid);
        return { ok: true };
      }
      case "list": return { rows: this.sql.exec(`SELECT sid, t0, last, dev, ip FROM sess WHERE mid = ? AND ${live} ORDER BY last DESC`, mid).toArray() };
      case "end": return sid.length >= 12 ? drop(`mid = ? AND substr(sid, 1, ?) = ?`, mid, sid.length, sid) : { ok: false, n: 0 };
      case "end-member": return drop(`mid = ? AND sid != ?`, mid, sid);
    }
    return { ok: false, n: 0 };
  }

  /** 로봇 신호 적기(/bot)·막힌 요청 수(/bot-hit)·풀어 주기(/bot-free)·존 규칙 번호(/bot-cf) */
  private bot(path: string, b: Record<string, unknown>): Record<string, unknown> {
    const now = Date.now();
    const t = (v: unknown, n: number) => String(v ?? "").slice(0, n);
    const ip = t(b.ip, 60);
    if (!ip) return { blocked: false };
    if (path === "/bot-hit") { this.sql.exec(`UPDATE bots SET hits = hits + ?, last = ? WHERE ip = ?`, Math.round(Number(b.n) || 0), now, ip); return { ok: true }; }
    if (path === "/bot-cf") { this.sql.exec(`UPDATE bots SET cf = ? WHERE ip = ?`, t(b.cf, 64), ip); return { ok: true }; }
    if (path === "/bot-free") {
      const until = now + Math.max(0, Number(b.ms) || 0);
      this.sql.exec(`INSERT INTO bots (ip, state, why, ua, country, org, path, first, last, until, times, hits, cf) VALUES (?, 'free', ?, '', '', '', '', ?, ?, ?, 0, 0, '') ON CONFLICT (ip) DO UPDATE SET state = 'free', until = excluded.until, why = CASE WHEN excluded.why = '' THEN why ELSE excluded.why END`, ip, t(b.why, 10), now, now, until);
      return { ok: true };
    }
    if (path !== "/bot") return { ok: false };
    const row = this.sql.exec(`SELECT state, until, times FROM bots WHERE ip = ?`, ip).toArray()[0];
    if (row && Number(row.until) > now) return { blocked: row.state === "block" };
    const why = t(b.why, 10);
    const need = Math.max(1, Number(b.need) || 1);
    if (need > 1) {
      const key = `bot:${why}:${ip}`;
      const cur = this.sql.exec(`SELECT n, until FROM tries WHERE key = ?`, key).toArray()[0];
      const live = !!cur && Number(cur.until) > now;
      const n = (live ? Number(cur!.n) : 0) + 1;
      if (n < need) {
        this.sql.exec(`INSERT INTO tries (key, n, until) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET n = excluded.n, until = excluded.until`, key, n, live ? Number(cur!.until) : now + 3600_000);
        return { blocked: false };
      }
      this.sql.exec(`DELETE FROM tries WHERE key = ?`, key);
    }
    const times = Number(row?.times ?? 0) + 1;
    this.sql.exec(
      `INSERT INTO bots (ip, state, why, ua, country, org, path, first, last, until, times, hits, cf) VALUES (?, 'block', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '')
       ON CONFLICT (ip) DO UPDATE SET state = 'block', why = excluded.why, ua = excluded.ua, country = excluded.country, org = excluded.org, path = excluded.path, last = excluded.last, until = excluded.until, times = excluded.times`,
      ip, why, t(b.ua, 300), t(b.country, 4), t(b.org, 80), t(b.path, 60), now, now, now + (times > 1 ? 30 : 7) * 86400_000, times);
    // 존 규칙이 남아 있는 줄은 먼저 존에서 빼야 하므로 지우지 않는다
    this.sql.exec(`DELETE FROM bots WHERE until < ? AND cf = ''`, now - 90 * 86400_000);
    return { blocked: true, fresh: true };
  }

  /** 그날만 쓰는 무작위 값 (순 방문 브라우저 해시용) */
  private salt(day: string): string {
    const r = this.sql.exec(`SELECT v FROM salt WHERE day = ?`, day).toArray()[0];
    if (r) return String(r.v);
    const v = Array.from(crypto.getRandomValues(new Uint8Array(16))).map((x) => x.toString(16).padStart(2, "0")).join("");
    this.sql.exec(`INSERT OR IGNORE INTO salt (day, v) VALUES (?, ?)`, day, v);
    this.sql.exec(`DELETE FROM salt WHERE day < ?`, kstDay(Date.now() - 2 * 86400_000));
    return v;
  }

  private rec(b: RecBody) {
    const day = kstDay();
    const add = (kind: string, key: string, n = 1) =>
      this.sql.exec(`INSERT INTO hits (day, kind, key, n) VALUES (?, ?, ?, ?) ON CONFLICT (day, kind, key) DO UPDATE SET n = n + excluded.n`, day, kind, key.slice(0, 120), n);
    for (const h of b.hits ?? []) if (h.kind && h.key) add(h.kind, h.key, Math.round(h.n ?? 1));
    if (b.uv) {
      const before = this.sql.exec(`SELECT COUNT(*) AS c FROM uv WHERE day = ? AND h = ?`, day, b.uv).one().c as number;
      if (!before) {
        this.sql.exec(`INSERT OR IGNORE INTO uv (day, h) VALUES (?, ?)`, day, b.uv);
        add("uv", "all");
      }
    }
    const now = Date.now();
    for (const s of b.seen ?? []) {
      if (/^\d{10}$/.test(s)) this.sql.exec(`INSERT INTO seen (bizno, last, n) VALUES (?, ?, 1) ON CONFLICT (bizno) DO UPDATE SET last = excluded.last, n = n + 1`, s, now);
    }
    for (const l of b.logs ?? []) {
      this.sql.exec(`INSERT INTO log (ts, route, status, ms, ip, country, msg) VALUES (?, ?, ?, ?, ?, ?, ?)`, l.ts, l.route.slice(0, 40), l.status, Math.round(l.ms), l.ip.slice(0, 50), (l.country ?? "").slice(0, 4), (l.msg ?? "").slice(0, 300));
    }
    for (const a of b.audit ?? []) {
      this.sql.exec(`INSERT INTO audit (ts, action, detail, ip, who) VALUES (?, ?, ?, ?, ?)`, a.ts, a.action.slice(0, 40), a.detail.slice(0, 300), a.ip.slice(0, 50), (a.who ?? "").slice(0, 40));
    }
    // 가끔 오래된 기록을 지운다
    if (Math.random() < 0.02) {
      this.sql.exec(`DELETE FROM uv WHERE day < ?`, kstDay(now - 2 * 86400_000));
      this.sql.exec(`DELETE FROM log WHERE ts < ?`, now - 30 * 86400_000);
      this.sql.exec(`DELETE FROM log WHERE ts < (SELECT ts FROM log ORDER BY ts DESC LIMIT 1 OFFSET 3000)`);
      this.sql.exec(`DELETE FROM audit WHERE ts < ?`, now - 400 * 86400_000);
      this.sql.exec(`DELETE FROM hits WHERE day < ?`, kstDay(now - 400 * 86400_000));
    }
  }
}

/* ---------- Worker 쪽: 요청 하나에서 모은 것을 Metrics에 보낸다 ---------- */

export interface MetricsNs { idFromName(name: string): unknown; get(id: unknown): { fetch(req: Request | string, init?: RequestInit): Promise<Response> } }

export const metricsStub = (ns: MetricsNs) => ns.get(ns.idFromName("site"));

/** 바깥 호출(공공데이터포털·Anthropic)은 전역 fetch를 감싸 센다. 동시에 처리 중인 요청끼리 섞여도 합계는 맞다 */
const pending: Hit[] = [];
/** 아직 다 읽지 않은 Anthropic 응답 (보내기 전에 기다린다) */
const inflight = new Set<Promise<unknown>>();
let patched = false;

/** 공공데이터포털 주소에서 서비스/오퍼레이션 이름 */
export function dataGoKrKey(u: URL): string {
  const parts = u.pathname.split("/").filter(Boolean);
  // 예: /1230000/ad/BidPublicInfoService02/getBidPblancListInfoServcPPSSrch02 → BidPublicInfoService02/getBid…
  const op = parts[parts.length - 1] ?? "";
  const svc = parts[parts.length - 2] ?? "";
  return `${svc}/${op}`.slice(0, 100);
}

export function patchFetch() {
  if (patched) return;
  patched = true;
  const orig = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let u: URL | null = null;
    try { u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url); } catch { u = null; }
    const host = u?.hostname ?? "";
    try {
      const res = await orig(input as RequestInfo, init);
      if (u && (host === "apis.data.go.kr" || host.endsWith(".data.go.kr") || host === "plus.kipris.or.kr")) {
        const key = dataGoKrKey(u);
        pending.push({ kind: "api", key });
        if (!res.ok) pending.push({ kind: "apierr", key: `${key}:${res.status}` });
      } else if (host === "api.anthropic.com" && u?.pathname.includes("/messages")) {
        countAnthropic(res);
      }
      return res;
    } catch (e) {
      if (u && host.endsWith("data.go.kr")) pending.push({ kind: "api", key: dataGoKrKey(u) }, { kind: "apierr", key: `${dataGoKrKey(u)}:network` });
      if (host === "api.anthropic.com") pending.push({ kind: "aierr", key: "network" });
      throw e;
    }
  }) as typeof fetch;
}

/** Anthropic 응답(스트리밍 또는 JSON)에서 모델·토큰 수를 읽는다. 본문을 복제해 따로 읽어 화면 응답을 늦추지 않는다 */
function countAnthropic(res: Response) {
  if (!res.ok) { pending.push({ kind: "aierr", key: String(res.status) }); return; }
  const c = res.clone();
  const p: Promise<unknown> = c.text().then((t) => {
    const model = /"model"\s*:\s*"([^"]+)"/.exec(t)?.[1] ?? "unknown";
    const num = (name: string) => { let s = 0; for (const m of t.matchAll(new RegExp(`"${name}"\\s*:\\s*(\\d+)`, "g"))) s = Math.max(s, Number(m[1])); return s; };
    // 스트리밍은 message_start 에 입력 토큰, 마지막 message_delta 에 누적 출력 토큰이 온다 (가장 큰 값을 쓴다)
    pending.push(
      { kind: "ai", key: model },
      { kind: "ai_in", key: model, n: num("input_tokens") },
      { kind: "ai_cache_w", key: model, n: num("cache_creation_input_tokens") },
      { kind: "ai_cache_r", key: model, n: num("cache_read_input_tokens") },
      { kind: "ai_out", key: model, n: num("output_tokens") },
    );
  }).catch(() => pending.push({ kind: "aierr", key: "read" })).finally(() => inflight.delete(p));
  inflight.add(p);
}

/** 지금까지 모인 바깥 호출 기록을 꺼낸다 */
export async function takePending(): Promise<Hit[]> {
  if (inflight.size) await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, 20_000))]);
  return pending.splice(0, pending.length);
}
