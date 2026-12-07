/**
 * 낙찰 공고 찾기 색인 (src/lib/awards/find.ts) 을 만들어 R2 idx/find/ 에 올린다.
 * 수집·색인 실행(collect.ts buildIndexes)이 부른다. 올린 파일의 해시를 idx/find/state.json 에 따로 두어
 * 내용이 같은 파일은 다시 올리지 않는다 (색인만 다시 만드는 실행도 manifest 를 건드리지 않게).
 * 매일 바뀌는 파일: 이번 달·지난달 공고 묶음, 올해 글자 쌍 목록(p/n), 올해 공고번호 색인. 지난해까지 목록(p/o)은 해가 바뀔 때 한 번.
 */
import { createHash } from "crypto";
import { gzipSync } from "zlib";
import {
  FIND_BLOCK, FIND_PREFIX, HEAVY_DF, ID_MONTH, NEW_BUCKETS, OLD_BUCKETS, docPath, encodePostings, keyBucket, makeId, noPath, rowKeys,
  type FindMeta, type FindRow,
} from "../../src/lib/awards/find";
import { methodCode } from "../../src/lib/awards/analysis";
import { failReason } from "../../src/lib/awards/fail";
import type { AwardBiz, OpenRawRow, ShardRow } from "../../src/lib/awards/format";
import { r2Get, r2Put } from "./r2";

const STATE = `${FIND_PREFIX}state.json`;
const gz = (b: Uint8Array | string) => gzipSync(typeof b === "string" ? Buffer.from(b) : Buffer.from(b), { level: 9 });
const sha = (b: Buffer) => createHash("sha1").update(b).digest("hex");

/** rows: 공고 1건당 1줄로 고른 낙찰 (collect.ts buildIndexes 의 rows), opens: 개찰결과 원자료 (유찰 공고를 찾는 데 쓴다) */
export async function buildFindIndex(rows: ShardRow[], opens: { row: OpenRawRow; biz: AwardBiz }[], today: string): Promise<void> {
  const t0 = Date.now();
  const docs: FindRow[] = [];
  const awarded = new Set<string>();
  for (const r of rows) {
    if (!r[2] || !r[9]) continue;
    awarded.add(r[2]);
    const wr = r[25].find((x) => x[1] === r[0])?.[0] ?? 0;
    docs.push([r[2], r[3], r[5], r[6], r[9], r[4], methodCode(r[11]), r[7], r[8], r[10], r[1], r[0], r[12], r[20], r[21], r[22], wr, r[26] ?? "", r[24] ?? "", 0]);
  }
  // 유찰: 공고번호마다 마지막 개찰 줄이 유찰이고 낙찰이 없는 공고
  const last = new Map<string, { row: OpenRawRow; biz: AwardBiz; rebid: boolean }>();
  for (const o of opens) {
    const r = o.row;
    if (awarded.has(r[0])) continue;
    const p = last.get(r[0]);
    const rebid = r[3] !== "000" && r[3] !== "";
    if (!p) { last.set(r[0], { row: r, biz: o.biz, rebid }); continue; }
    if (`${r[1]}|${r[3]}|${r[6]}` > `${p.row[1]}|${p.row[3]}|${p.row[6]}`) last.set(r[0], { row: r, biz: o.biz, rebid: p.rebid || rebid });
  }
  let fails = 0;
  for (const { row: r, biz } of last.values()) {
    if (r[8] !== 1 || !r[6]) continue;
    docs.push([r[0], r[1], r[4], r[5], r[6], biz, "", 0, 0, r[7], "", "", 0, 0, 0, 0, 0, "", "", [failReason(r[9], r[7]), (r[9] ?? "").slice(0, 80), r[3] || "000"]]);
    fails++;
  }

  // 달별로 나누고 달 안에서는 날짜·공고번호 순 → id
  const byMonth = new Map<string, FindRow[]>();
  for (const d of docs) {
    const ym = d[4].slice(0, 7);
    if (!/^20\d{2}-\d{2}$/.test(ym)) continue;
    (byMonth.get(ym) ?? byMonth.set(ym, []).get(ym)!).push(d);
  }
  const months = [...byMonth.keys()].sort();
  const files: [string, Buffer][] = [];
  const ids: { id: number; d: FindRow }[] = [];
  const meta: FindMeta = { v: 1, builtAt: new Date().toISOString(), newFrom: `${today.slice(0, 4)}-01`, months: {}, total: 0, awards: docs.length - fails, fails, heavy: {} };
  const noIndex = new Map<string, Record<string, number>>();
  for (const ym of months) {
    const list = byMonth.get(ym)!.sort((a, b) => a[4].localeCompare(b[4]) || a[0].localeCompare(b[0]));
    if (list.length > ID_MONTH) { console.warn(`낙찰 공고 찾기: ${ym} 공고 ${list.length}건이 한도 ${ID_MONTH}를 넘어 뒤를 뺍니다`); list.length = ID_MONTH; }
    meta.months[ym] = list.length;
    meta.total += list.length;
    for (let c = 0; c * FIND_BLOCK < list.length; c++) files.push([docPath(ym, c), gz(JSON.stringify(list.slice(c * FIND_BLOCK, (c + 1) * FIND_BLOCK)))]);
    list.forEach((d, i) => {
      const id = makeId(ym, i);
      ids.push({ id, d });
      const np = noPath(d[0].toUpperCase());
      (noIndex.get(np) ?? noIndex.set(np, {}).get(np)!)[d[0].toUpperCase()] = id;
    });
  }
  for (const [p, m] of noIndex) files.push([p, gz(JSON.stringify(m))]);
  ids.sort((a, b) => b.id - a.id);

  // 글자 쌍 목록: 지난해까지(o)와 올해(n)
  const df = new Map<string, number>();
  let postings = 0;
  for (const tier of ["o", "n"] as const) {
    const lists = new Map<string, number[]>();
    for (const { id, d } of ids) {
      if ((d[4].slice(0, 7) >= meta.newFrom) !== (tier === "n")) continue;
      for (const k of rowKeys(d[2], d[3])) (lists.get(k) ?? lists.set(k, []).get(k)!).push(id);
    }
    const nb = tier === "o" ? OLD_BUCKETS : NEW_BUCKETS;
    const buckets = new Map<string, [string, number[]][]>();
    for (const [k, v] of lists) {
      df.set(k, (df.get(k) ?? 0) + v.length);
      postings += v.length;
      const b = keyBucket(k, nb);
      (buckets.get(b) ?? buckets.set(b, []).get(b)!).push([k, v]);
    }
    for (let i = 0; i < nb; i++) {
      const b = String(i).padStart(4, "0");
      const l = (buckets.get(b) ?? []).sort((x, y) => (x[0] < y[0] ? -1 : 1));
      files.push([`p/${tier}/${b}.bin.gz`, gz(encodePostings(l))]);
    }
  }
  for (const [k, n] of df) if (n >= HEAVY_DF) meta.heavy[k] = n;

  // 올리기: 바뀐 파일만
  let state: Record<string, string> = {};
  try {
    const s = await r2Get(STATE);
    if (s) state = JSON.parse(s.toString()) as Record<string, string>;
  } catch { /* 처음 */ }
  const bytes = files.reduce((s, [, b]) => s + b.length, 0);
  const todo = files.filter(([p, b]) => state[p] !== sha(b));
  console.log(`낙찰 공고 찾기 색인: 공고 ${meta.total.toLocaleString()}건 (낙찰 ${meta.awards.toLocaleString()}, 유찰 ${fails.toLocaleString()}), 글자 쌍 ${df.size.toLocaleString()}개·목록 ${postings.toLocaleString()}개, 파일 ${files.length.toLocaleString()}개 ${(bytes / 1e9).toFixed(3)}GB, 바뀐 파일 ${todo.length.toLocaleString()}개 (${Math.round((Date.now() - t0) / 1000)}초)`);
  let next = 0;
  let done = 0;
  let lastSave = Date.now();
  const save = () => r2Put(STATE, Buffer.from(JSON.stringify(state)), "application/json");
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < todo.length) {
      const [p, b] = todo[next++];
      await r2Put(`${FIND_PREFIX}${p}`, b, p.endsWith(".bin.gz") ? "application/octet-stream" : "application/gzip");
      state[p] = sha(b);
      done++;
      if (Date.now() - lastSave > 3 * 60_000) {
        lastSave = Date.now();
        console.log(`  낙찰 공고 찾기 ${done}/${todo.length}개 올림`);
        await save().catch(() => undefined);
      }
    }
  }));
  await save();
  // meta 는 마지막에: 파일이 다 올라간 뒤에만 화면이 새 id 를 쓴다
  await r2Put(`${FIND_PREFIX}meta.json`, Buffer.from(JSON.stringify(meta)), "application/json");
  console.log(`낙찰 공고 찾기 색인 올림: ${done}개 (${Math.round((Date.now() - t0) / 60000)}분)`);
}
