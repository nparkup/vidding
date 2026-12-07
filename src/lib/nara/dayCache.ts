import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { gunzipSync, gzipSync } from "zlib";

/**
 * 공고 목록 날짜별 캐시 (정적 빌드 증분 수집).
 *
 * 공고 목록은 게시일(등록일) 하루 단위로 받는다. 정정·재입찰·취소는 새 차수가 그날 게시일로 새로 올라오므로
 * 이틀 넘게 지난 날의 목록은 거의 바뀌지 않는다. 그래서 2시간마다 도는 빌드는
 *  - 오늘·어제(아직 바뀔 수 있는 날)와 처음 보는 날만 새로 받고
 *  - 게시일 이틀 뒤 이후에 받아 둔 날은 캐시를 쓴다.
 * 하루에 한 번(직전 전체 받기가 20시간 넘게 지났을 때)은 60일 전체를 다시 받아 놓친 변경을 바로잡는다.
 *
 * NARA_DAY_CACHE 환경변수(폴더)가 있을 때만 켜진다. 없으면 예전처럼 매번 전체를 받는다.
 * NARA_FULL=1 이면 이번 빌드는 캐시가 있어도 전체를 받는다.
 */
const DIR = process.env.NARA_DAY_CACHE || "";
const FULL_EVERY_MS = 20 * 3600e3;
const MARK = "full-at";

type Item = Record<string, string | undefined>;

let fullDecided: boolean | undefined;

/** 이번 빌드가 전체 받기인지 (캐시 꺼짐·강제·하루 한 번) */
export function dayCacheFull(): boolean {
  if (fullDecided !== undefined) return fullDecided;
  if (!DIR || process.env.NARA_FULL === "1") return (fullDecided = true);
  const p = join(DIR, MARK);
  const at = existsSync(p) ? Number(readFileSync(p, "utf8").trim()) : 0;
  return (fullDecided = !(at > 0 && Date.now() - at < FULL_EVERY_MS));
}

/** 전체 받기가 모두 성공했을 때 표시를 남긴다 (다음 20시간은 증분) */
export function markDayCacheFull() {
  if (!DIR || !fullDecided) return;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(join(DIR, MARK), String(Date.now()));
}

/** 마지막 전체 받기 시각 (로그용) */
export function dayCacheFullAt(): number | undefined {
  if (!DIR) return undefined;
  const p = join(DIR, MARK);
  return existsSync(p) ? Number(readFileSync(p, "utf8").trim()) || undefined : undefined;
}

const dayStart = (day: string) => Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T00:00:00+09:00`);

interface DayFile { at: number; items: Item[] }

const stats = new Map<string, { fresh: number; cached: number }>();

/** 이번 빌드에서 이름(ns)별로 새로 받은 날·캐시를 쓴 날 수 */
export function dayCacheStats(ns: string) {
  return stats.get(ns) ?? { fresh: 0, cached: 0 };
}

/**
 * day(YYYYMMDD, KST) 하루치 목록. 캐시가 '굳은 날'(게시일 이틀 뒤 이후에 받은 것)이면 그대로 쓰고, 아니면 fetch 로 받는다.
 * keep 이 있으면 그 줄만 저장한다 (용량 줄이기). 받기 실패는 그대로 던진다
 */
export async function cachedDay(ns: string, day: string, fetch: () => Promise<Item[]>, keep?: (it: Item) => boolean): Promise<Item[]> {
  const st = stats.get(ns) ?? stats.set(ns, { fresh: 0, cached: 0 }).get(ns)!;
  const file = DIR ? join(DIR, ns, `${day}.json.gz`) : "";
  if (file && !dayCacheFull() && existsSync(file)) {
    try {
      const f = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as DayFile;
      if (f.at >= dayStart(day) + 2 * 86400e3) {
        st.cached++;
        return f.items;
      }
    } catch {
      // 깨진 캐시는 새로 받는다
    }
  }
  const items = await fetch();
  st.fresh++;
  if (file) {
    mkdirSync(join(DIR, ns), { recursive: true });
    writeFileSync(file, gzipSync(JSON.stringify({ at: Date.now(), items: keep ? items.filter(keep) : items } satisfies DayFile)));
  }
  return items;
}

/** 수집 기간 밖의 날 파일을 지운다 */
export function pruneDayCache(ns: string, keepDays: string[]) {
  if (!DIR || !existsSync(join(DIR, ns))) return 0;
  const keep = new Set(keepDays.map((d) => `${d}.json.gz`));
  let n = 0;
  for (const f of readdirSync(join(DIR, ns))) if (!keep.has(f)) { rmSync(join(DIR, ns, f), { force: true }); n++; }
  return n;
}
