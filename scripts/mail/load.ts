/**
 * 맞춤 공고 메일 작업 공용: 사이트에 배포된 공고 파일 네 개를 받아 MailBid 로 바꾸고,
 * 메일에 보이는 나라장터 공고에 낙찰 결과 분석 값(직전 낙찰·예상 참가 업체 수)을 붙인다.
 * daily.ts(발송)와 preview.ts(미리보기 HTML)가 함께 쓴다.
 */
import type { Bid } from "../../src/lib/types";
import type { AptBidsFile } from "../../src/lib/apt";
import type { NuriBidsFile } from "../../src/lib/nuri";
import type { D2bBidsFile } from "../../src/lib/d2b";
import type { AwardAnalysis } from "../../src/lib/awards/analysis";
import { fromApt, fromD2b, fromNara, fromNuri, type MailBid, type MailSource } from "../../src/lib/mailing";
import { naraInsight } from "../../src/lib/mailInsight";

export const SITE = (process.env.SITE_URL || "https://nparkup.github.io/vidding").replace(/\/$/, "");

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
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
export async function loadBids(): Promise<Record<MailSource, MailBid[] | null>> {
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
  const [g2b, apt, nuri, d2b] = await Promise.all([
    one<Bid[]>("bids-data.json", (j) => latest(j.map(fromNara))),
    one<AptBidsFile>("apt-bids-data.json", (j) => uniq(j.items.map(fromApt))),
    one<NuriBidsFile>("nuri-bids-data.json", (j) => latest(j.items.map(fromNuri))),
    one<D2bBidsFile>("d2b-bids-data.json", (j) => latest(j.items.map(fromD2b))),
  ]);
  return { g2b, apt, nuri, d2b };
}


/** 나라장터 공고의 낙찰 결과 분석 파일 (공고마다 한 번만 받는다. 없으면 null) */
const analysisCache = new Map<string, Promise<AwardAnalysis | null>>();
function analysisOf(id: string): Promise<AwardAnalysis | null> {
  let p = analysisCache.get(id);
  if (!p) {
    p = fetch(`${SITE}/award-analysis/${encodeURIComponent(id)}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null) as Promise<AwardAnalysis | null>;
    analysisCache.set(id, p);
  }
  return p;
}

/** 메일에 보이는 나라장터 공고에 직전 낙찰·예상 참가 업체 수를 붙인다 (공동주택은 공고 파일에 직전 낙찰이 이미 있다) */
export async function addInsights(list: MailBid[]) {
  const todo = list.filter((b) => b.src === "g2b" && b.ref && !b.insight);
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async (b) => { b.insight = naraInsight(await analysisOf(b.ref!), b); }));
  }
}

