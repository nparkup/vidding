import "server-only";
import { isSideDeal, type AptBid, type AptRefBase } from "../apt";
import type { AptAward, AptInfo } from "./client";

/**
 * 같은 단지 직전 계약이 없는 공동주택 공고에 '기준 금액'을 붙인다 (사용자 요청 2026-12-09: 예상 낙찰금액이 항상 나오게).
 * 같은 업종(잡수입 계약은 따로)의 최근 2년 낙찰을 단지마다 가장 최근 한 건씩 모아, 아래 순서로 첫 번째로 되는 묶음을 쓴다.
 *  1. 세대수를 알면: 같은 시군구 → 같은 시·도에서 세대수가 이 단지의 0.67~1.5배인 단지 3곳 이상의 세대당 낙찰금액 가운데 값 × 이 단지 세대수
 *  2. 세대수를 알면: 같은 시·도 같은 업종 단지(규모 무관) 5곳 이상의 세대당 금액 가운데 값 × 이 단지 세대수
 *  3. 세대수를 모르면: 같은 시·도 같은 업종 단지 5곳 이상의 낙찰금액 가운데 값
 *  4. 전국 같은 업종 단지 낙찰금액 가운데 값 (세대수를 알면 세대당 × 세대수)
 * 쓴 묶음·단지 수·기간·예시 단지는 화면에 그대로 보여 준다. 사용자가 계산기 칸을 직접 고칠 수 있다.
 */
const BAND: [number, number] = [0.67, 1.5];
const RECENT_MS = 730 * 86_400_000;

interface Row { code: string; apt: string; area?: string; amount: number; date: string; info?: AptInfo }

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (n: number) => Math.round(n / 1000) * 1000;
const ym = (d: string) => d.slice(0, 7);

/**
 * 세대수 조회 순서: 직전 계약이 없는 공고의 단지 → 그 공고마다 같은 지역·업종의 최근 낙찰 단지를 고르게(공고별 앞쪽부터 번갈아) → 나머지.
 * 게이트웨이가 느려 한 빌드에 수백 곳만 물을 수 있으므로, 공고마다 비교 단지가 먼저 차도록 순서를 잡는다.
 */
export function refInfoCodes(bids: AptBid[], awards: AptAward[]): string[] {
  const need = bids.filter((b) => !b.prior);
  const since = new Date(Date.now() - RECENT_MS).toISOString().slice(0, 10);
  const byGroup = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const a of [...awards].filter((a) => a.prior.via === "낙찰" && a.area && (a.prior.closedAt ?? "") >= since).sort((a, b) => (b.prior.closedAt ?? "").localeCompare(a.prior.closedAt ?? ""))) {
    const g = `${a.area}|${a.key.split("|")[1]}`;
    const code = a.key.split("|")[0];
    if (seen.has(`${g}|${code}`)) continue;
    seen.add(`${g}|${code}`);
    (byGroup.get(g) ?? byGroup.set(g, []).get(g)!).push(code);
  }
  const lists = [...new Set(need.map((b) => `${b.region}|${b.category}`))].map((g) => byGroup.get(g) ?? []);
  const out = new Set(need.map((b) => b.aptCode));
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) out.add(l[i]);
  return [...out];
}

export function attachRefBases(bids: AptBid[], awards: AptAward[], info: Map<string, AptInfo>): { attached: number; byHousehold: number } {
  const since = new Date(Date.now() - RECENT_MS).toISOString().slice(0, 10);
  // 업종·잡수입 여부별로 단지마다 가장 최근 낙찰 한 건
  const latest = new Map<string, Map<string, Row>>();
  for (const a of awards) {
    if (a.prior.via !== "낙찰" || !(a.prior.amount > 0) || !a.prior.closedAt || a.prior.closedAt < since) continue;
    const [code, cat] = a.key.split("|");
    const g = `${cat}|${isSideDeal(a.prior.title) ? 1 : 0}`;
    const m = latest.get(g) ?? latest.set(g, new Map()).get(g)!;
    const cur = m.get(code);
    if (!cur || a.prior.closedAt > cur.date) m.set(code, { code, apt: a.apt ?? "", area: a.area, amount: a.prior.amount, date: a.prior.closedAt, info: info.get(code) });
  }
  const groups = new Map<string, Row[]>();
  for (const [g, m] of latest) groups.set(g, [...m.values()].sort((x, y) => y.date.localeCompare(x.date)));

  let attached = 0, byHousehold = 0;
  for (const b of bids) {
    if (b.prior) continue;
    const rows = (groups.get(`${b.category}|${isSideDeal(b.title) ? 1 : 0}`) ?? []).filter((r) => r.code !== b.aptCode);
    if (!rows.length) continue;
    const me = info.get(b.aptCode);
    const hh = me?.hh;
    const region = rows.filter((r) => r.area === b.region);
    const withHh = (xs: Row[]) => xs.filter((r) => r.info?.hh);
    const make = (used: Row[], basis: string, perHh: boolean): AptRefBase => {
      const per = perHh ? median(used.map((r) => r.amount / r.info!.hh!)) : 0;
      const dates = used.map((r) => r.date).sort();
      return {
        amount: round(perHh ? per * hh! : median(used.map((r) => r.amount))),
        basis,
        n: used.length,
        how: perHh ? "세대당" : "단지",
        households: hh,
        perHousehold: perHh ? Math.round(per) : undefined,
        from: ym(dates[0]),
        to: ym(dates[dates.length - 1]),
        examples: used.slice(0, 5).map((r) => ({ apt: r.apt, amount: r.amount, date: r.date, households: r.info?.hh })),
      };
    };
    let ref: AptRefBase | undefined;
    if (hh) {
      const near = (xs: Row[]) => withHh(xs).filter((r) => r.info!.hh! >= hh * BAND[0] && r.info!.hh! <= hh * BAND[1]);
      const band = `${Math.round(hh * BAND[0])}~${Math.round(hh * BAND[1])}세대`;
      const sgg = me?.sgg ? near(region.filter((r) => r.info?.sgg === me.sgg)) : [];
      const reg = near(region);
      const regAll = withHh(region);
      const nat = withHh(rows);
      if (sgg.length >= 3) ref = make(sgg, `${b.region} ${me?.sggName ?? ""} · ${b.category} · ${band} 단지`.replace(/\s+·/g, " ·").replace(/\s{2,}/g, " "), true);
      else if (reg.length >= 3) ref = make(reg, `${b.region} · ${b.category} · ${band} 단지`, true);
      else if (regAll.length >= 5) ref = make(regAll, `${b.region} · ${b.category} 단지 (세대수 무관, 세대당 금액)`, true);
      else if (nat.length >= 5) ref = make(nat, `전국 · ${b.category} 단지 (세대당 금액)`, true);
    }
    if (!ref) {
      if (region.length >= 5) ref = make(region, `${b.region} · ${b.category} 단지`, false);
      else if (rows.length >= 3) ref = make(rows, `전국 · ${b.category} 단지`, false);
    }
    if (!ref || !(ref.amount > 0)) continue;
    b.ref = ref;
    attached++;
    if (ref.how === "세대당") byHousehold++;
  }
  return { attached, byHousehold };
}
