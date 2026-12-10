/**
 * 업체 등록 업종 수집 (기업 프로필의 '참가할 수 있는 업종').
 * 개찰 참가업체 전체(raw/part)와 낙찰업체에 나온 사업자번호마다 조달청 사용자정보 서비스
 * getPrcrmntCorpIndstrytyInfo02(inqryDiv=1, bizno, 조회기간 28일)를 한 번 불러 등록 업종 전체를 받는다.
 * (사업자번호를 주면 조회기간과 관계없이 그 업체의 등록 업종이 모두 온다: 2026-12-10 1048137225 로 확인, 2007년 등록 업종 포함)
 *
 * 저장: R2 idx/corp-ind/{00~63}.json.gz = { v:1, at: {사업자번호: 받은 날 YYYY-MM-DD}, ind: {사업자번호: [업종코드, 업종명, 대표 여부 1|0][]} }
 * 업체당 약 60바이트(압축), 20만 곳이면 약 12MB. 받은 지 REFRESH_DAYS 지난 업체만 다시 받는다.
 * 사용자정보 서비스 운영계정 한도는 오퍼레이션마다 하루 1,000,000회라 한도 걱정은 없다. 시간 한도(MAX_MINUTES)까지만 받는다.
 *
 * 실행: npx tsx scripts/awards/corpInd.ts   (awards.yml mode corpind)
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { r2Get, r2Put } from "./r2";
import type { PartFile } from "./collect";

const KEY = process.env.DATA_GO_KR_SERVICE_KEY ?? "";
const URL_IND = "https://apis.data.go.kr/1230000/ao/UsrInfoService02/getPrcrmntCorpIndstrytyInfo02";
const MAX_MS = Number(process.env.MAX_MINUTES || 100) * 60e3;
const REFRESH_DAYS = 60;
// 초당 호출 한도가 있어 동시에 너무 많이 부르면 대부분 실패한다 (2026-12-10 첫 실행: 8개 동시 → 16만 곳 중 13.6만 실패)
const PARALLEL = 3;
export const CORP_IND_BUCKETS = 64;
export const corpIndBucket = (bizno: string) => String(Number(bizno.replace(/\D/g, "").slice(-4) || 0) % CORP_IND_BUCKETS).padStart(2, "0");
export const corpIndKey = (b: string) => `idx/corp-ind/${b}.json.gz`;
export type CorpIndRow = [code: string, name: string, rep: 1 | 0];
export interface CorpIndFile { v: 1; at: Record<string, string>; ind: Record<string, CorpIndRow[]> }

const stamp = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace(/[-T:]/g, "");
const today = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

let failLogs = 0;
async function fetchInd(bizno: string): Promise<CorpIndRow[] | undefined> {
  const now = new Date();
  const q = new URLSearchParams({ ServiceKey: KEY, type: "json", pageNo: "1", numOfRows: "200", inqryDiv: "1", bizno, inqryBgnDt: stamp(new Date(now.getTime() - 28 * 864e5)), inqryEndDt: stamp(now) });
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${URL_IND}?${q}`, { signal: AbortSignal.timeout(20000) });
      const text = await r.text();
      let j: { response?: { body?: { items?: unknown } } };
      try { j = JSON.parse(text); } catch { j = {}; }
      if (!j.response) { if (failLogs++ < 5) console.log(`등록 업종 실패 예 (${r.status}): ${text.slice(0, 200)}`); throw new Error("응답 오류"); }
      const items = (j.response.body?.items ?? []) as Record<string, string>[];
      const out: CorpIndRow[] = [];
      for (const it of Array.isArray(items) ? items : []) {
        if (it.bizno !== bizno || !it.indstrytyCd) continue;
        if (it.vldPrdExprtDt && it.vldPrdExprtDt.slice(0, 10) < today()) continue;
        out.push([it.indstrytyCd.trim(), (it.indstrytyNm ?? "").trim(), it.rprsntIndstrytyYn === "Y" ? 1 : 0]);
      }
      return out;
    } catch {
      await new Promise((ok) => setTimeout(ok, 3000 * (i + 1) ** 2));
    }
  }
  return undefined;
}

async function readBucket(b: string): Promise<CorpIndFile> {
  const buf = await r2Get(corpIndKey(b)).catch(() => null);
  return buf ? (JSON.parse(gunzipSync(buf).toString("utf8")) as CorpIndFile) : { v: 1, at: {}, ind: {} };
}

/** 수집 대상 사업자번호: 참가업체 전체 파일에 나온 모든 업체 (최근 주부터) */
async function targets(): Promise<string[]> {
  const rs = await r2Get("rank-state.json");
  const parts = Object.keys((rs ? JSON.parse(rs.toString()) : {}).parts ?? {}).sort().reverse();
  const seen = new Set<string>();
  for (const k of parts) {
    const b = await r2Get(k).catch(() => null);
    if (!b) continue;
    const f = JSON.parse(gunzipSync(b).toString("utf8")) as PartFile;
    for (const no of Object.keys(f.names)) seen.add(no);
  }
  console.log(`참가업체 파일 ${parts.length}개에서 업체 ${seen.size.toLocaleString()}곳`);
  return [...seen];
}

async function main() {
  const t0 = Date.now();
  const all = await targets();
  const files = new Map<string, CorpIndFile>();
  for (let i = 0; i < CORP_IND_BUCKETS; i++) { const b = String(i).padStart(2, "0"); files.set(b, await readBucket(b)); }
  const limit = new Date(Date.now() - REFRESH_DAYS * 864e5).toISOString().slice(0, 10);
  const todo = all.filter((no) => { const at = files.get(corpIndBucket(no))!.at[no]; return !at || at < limit; });
  const have = all.length - todo.length;
  console.log(`등록 업종: 받아 둔 업체 ${have.toLocaleString()}곳, 이번에 받을 업체 ${todo.length.toLocaleString()}곳`);
  const dirty = new Set<string>();
  let done = 0, empty = 0, fail = 0, next = 0, streak = 0, lastSave = Date.now();
  const save = async () => {
    for (const b of dirty) await r2Put(corpIndKey(b), gzipSync(Buffer.from(JSON.stringify(files.get(b)))), "application/gzip");
    dirty.clear();
    lastSave = Date.now();
  };
  const day = today();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (next < todo.length && Date.now() - t0 < MAX_MS) {
      const no = todo[next++];
      const rows = await fetchInd(no);
      if (!rows) { fail++; streak++; if (streak >= 30) { console.log(`등록 업종: 연속 실패 ${streak}회, 1분 쉼`); await new Promise((ok) => setTimeout(ok, 60e3)); streak = 0; } continue; }
      streak = 0;
      const b = corpIndBucket(no);
      const f = files.get(b)!;
      f.at[no] = day; f.ind[no] = rows;
      if (!rows.length) empty++;
      dirty.add(b); done++;
      if (done % 5000 === 0) console.log(`등록 업종: ${done.toLocaleString()}/${todo.length.toLocaleString()} (업종 없음 ${empty}, 실패 ${fail}) ${Math.round((Date.now() - t0) / 60e3)}분`);
      if (Date.now() - lastSave > 10 * 60e3 && next % PARALLEL === 0) await save();
    }
  }));
  await save();
  console.log(`등록 업종 완료: 이번 ${done.toLocaleString()}곳 (업종 없음 ${empty}, 실패 ${fail}, 실패한 업체는 다음 실행에 다시 받음), 남은 업체 ${(todo.length - done).toLocaleString()}곳, ${Math.round((Date.now() - t0) / 60e3)}분`);
}

if (process.argv[1]?.endsWith("corpInd.ts")) main().catch((e) => { console.error(e); process.exit(1); });
