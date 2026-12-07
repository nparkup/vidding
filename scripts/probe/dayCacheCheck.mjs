// 임시 점검(PR 전 삭제): 정정·취소 차수가 원 공고와 다른 게시일(날짜 파일)에 들어오는지
import { readdirSync, readFileSync } from "fs";
import { gunzipSync } from "zlib";
const dir = process.argv[2];
const where = new Map();
for (const f of readdirSync(dir)) {
  const { items } = JSON.parse(gunzipSync(readFileSync(`${dir}/${f}`)).toString());
  for (const it of items) {
    const m = where.get(it.bidNtceNo) ?? where.set(it.bidNtceNo, []).get(it.bidNtceNo);
    m.push([it.bidNtceOrd, f.slice(0, 8), it.bidNtceDate, it.bidNtceSttusNm]);
  }
}
let multi = 0, sameDay = 0, diffDay = 0;
const ex = [];
for (const [no, rows] of where) {
  const ords = new Set(rows.map((r) => r[0]));
  if (ords.size < 2) continue;
  multi++;
  const byOrd = new Map(rows.map((r) => [r[0], r[1]]));
  const sorted = [...byOrd.entries()].sort();
  const later = sorted.slice(1);
  if (later.every(([, d]) => d === sorted[0][1])) { sameDay++; if (ex.length < 5) ex.push([no, rows]); } else diffDay++;
}
console.log(`차수 2개 이상 공고 ${multi}건: 나중 차수가 원 공고와 같은 날 파일 ${sameDay}건, 다른 날 ${diffDay}건`);
for (const e of ex) console.log(JSON.stringify(e));
