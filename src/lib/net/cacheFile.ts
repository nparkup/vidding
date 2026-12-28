import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, relative, resolve, sep } from "node:path";

/**
 * 빌드·수집이 쓰는 JSON 캐시 파일.
 * - 있는지 먼저 보고 나서 여는 대신 바로 열어, 연 파일 하나로 시각과 내용을 읽는다 (그 사이 파일이 바뀌는 틈이 없다)
 * - 임시 파일에 다 쓴 뒤 이름을 바꿔 넣는다 (쓰다 끊겨도 반쯤 쓴 파일이 남지 않는다)
 */

/** 캐시 폴더 안의 경로. 외부 자료에서 온 이름(공고번호·단지코드)에 ../ 등이 섞여 폴더 밖을 가리키면 오류 */
export function insideDir(dir: string, name: string): string {
  const root = resolve(dir);
  const file = resolve(root, name);
  const rel = relative(root, file);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || resolve(root, rel) !== file || name.includes("\0")) throw new Error("캐시 폴더 밖의 경로입니다");
  return file;
}

/** 캐시를 읽는다. 없거나 maxAgeMs 보다 오래됐거나 깨졌으면 undefined */
export function readJsonCache<T>(file: string, maxAgeMs = Number.POSITIVE_INFINITY): T | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    if (Date.now() - fstatSync(fd).mtimeMs > maxAgeMs) return undefined;
    return JSON.parse(readFileSync(fd, "utf8")) as T;
  } catch { return undefined; } finally { if (fd !== undefined) closeSync(fd); }
}

export function writeJsonCache(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value), { flag: "wx" });
    renameSync(tmp, file);
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
