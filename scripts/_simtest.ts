/* 임시 측정: 공고명 비교를 다이스(지금)와 TF-IDF 코사인으로 비교. PR 전에 지운다 */
import { gunzipSync } from "node:zlib";
import { r2Get } from "./awards/r2";
import { similarity, titleKey } from "../src/lib/nara/awardStats";
import { linkPlansToBids, planKey, type OrderPlan } from "../src/lib/orderPlans";
import { TfIdf, cosine } from "../src/lib/textSim";

const SITE = "https://nparkup.github.io/vidding";
const part = process.argv[2] ?? "all";

function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

async function prior() {
  const gz = await r2Get("stats/agency.json.gz");
  if (!gz) throw new Error("agency.json.gz 없음");
  const agency = JSON.parse(gunzipSync(gz).toString("utf8")) as Record<string, [string, string, number, "Q" | "N", string][]>;
  const keys = new Map<string, string>();
  const keyOf = (t: string) => keys.get(t) ?? (keys.set(t, titleKey(t)), keys.get(t)!);
  let maxDate = "";
  const uniq = new Set<string>();
  for (const rows of Object.values(agency)) for (const r of rows) { if (r[4] > maxDate) maxDate = r[4]; uniq.add(keyOf(r[1])); }
  const tf = new TfIdf(uniq);
  console.log(`PRIOR 기관 ${Object.keys(agency).length} · 고유 공고명 ${uniq.size} · 최신 ${maxDate}`);
  const from = new Date(new Date(maxDate.slice(0, 10)).getTime() - 56 * 864e5).toISOString().slice(0, 10);
  const targets: [string, [string, string, number, "Q" | "N", string]][] = [];
  for (const [ag, rows] of Object.entries(agency)) for (const r of rows) if (r[4] >= from) targets.push([ag, r]);
  const rand = rng(7);
  targets.sort(() => rand() - 0.5);
  const sample = targets.slice(0, 6000);
  const vecMemo = new Map<string, Map<string, number>>();
  const vec = (k: string) => vecMemo.get(k) ?? (vecMemo.set(k, tf.vec(k)), vecMemo.get(k)!);

  type M = { name: string; score: (a: string, b: string) => number; t: number };
  const methods: M[] = [
    { name: "dice0.6(지금)", score: similarity, t: 0.6 },
    { name: "dice0.7", score: similarity, t: 0.7 },
    ...[0.5, 0.6, 0.7, 0.8].map((t) => ({ name: `cos${t}`, score: (a: string, b: string) => cosine(vec(a), vec(b)), t })),
  ];
  const res = new Map<string, { hit: number; e3: number[]; e1: number[]; per: Map<string, number> }>();
  for (const m of methods) res.set(m.name, { hit: 0, e3: [], e1: [], per: new Map() });
  const base: number[] = [];
  const showDiff: string[] = [];
  for (const [ag, t] of sample) {
    const pool = agency[ag].filter((a) => a[4] < t[4] && a[0] !== t[0]);
    const k = keyOf(t[1]);
    if (pool.length) { const same = pool.filter((a) => a[3] === t[3]).map((a) => a[2]); if (same.length) base.push(Math.abs(med(same) - t[2])); }
    const picks: Record<string, string[]> = {};
    for (const m of methods) {
      const hits = pool.map((a) => ({ a, s: m.score(k, keyOf(a[1])) })).filter((x) => x.s >= m.t)
        .sort((x, y) => y.s - x.s || y.a[4].localeCompare(x.a[4])).slice(0, 3);
      picks[m.name] = hits.map((h) => h.a[1]);
      if (!hits.length) continue;
      const r = res.get(m.name)!;
      r.hit++;
      const e = Math.abs(mean(hits.map((h) => h.a[2])) - t[2]);
      r.e3.push(e); r.e1.push(Math.abs(hits[0].a[2] - t[2])); r.per.set(t[0], e);
    }
    if (showDiff.length < 40 && (picks["dice0.6(지금)"][0] ?? "") !== (picks["cos0.6"][0] ?? "")) {
      showDiff.push(`  [${t[1]}] rate ${t[2]}\n     dice: ${picks["dice0.6(지금)"].slice(0, 2).join(" | ") || "-"}\n     cos : ${picks["cos0.6"].slice(0, 2).join(" | ") || "-"}`);
    }
  }
  console.log(`PRIOR 표본 ${sample.length}건 (최근 8주 낙찰, 공고일 이전 같은 수요기관 낙찰만 후보). 같은 기관·같은 방식 가운데값 기준 오차 중앙값 ${med(base).toFixed(3)}%p (n=${base.length})`);
  const cur = res.get("dice0.6(지금)")!;
  for (const m of methods) {
    const r = res.get(m.name)!;
    // 둘 다 찾은 공고만 놓고 비교
    const both = [...r.per.keys()].filter((no) => cur.per.has(no));
    const ea = both.map((no) => r.per.get(no)!), eb = both.map((no) => cur.per.get(no)!);
    console.log(`PRIOR ${m.name.padEnd(14)} 찾음 ${r.hit} (${(r.hit / sample.length * 100).toFixed(1)}%) 오차 중앙 top3 ${med(r.e3).toFixed(3)} 평균 ${mean(r.e3).toFixed(3)} top1 중앙 ${med(r.e1).toFixed(3)} | 지금과 공통 ${both.length}건: 이 방식 평균 ${mean(ea).toFixed(3)} vs 지금 ${mean(eb).toFixed(3)}`);
  }
  console.log("PRIOR 1순위가 다른 예:\n" + showDiff.join("\n"));
}

async function plans() {
  const [pl, bids] = await Promise.all([
    fetch(`${SITE}/order-plans-data.json`).then((r) => r.json()) as Promise<OrderPlan[]>,
    fetch(`${SITE}/bids-data.json`).then((r) => r.json()) as Promise<{ id: string; title: string; agency: string; demandAgency: string }[]>,
  ]);
  console.log(`PLAN 계획 ${pl.length} · 공고 ${bids.length} · 지금 연결 ${pl.filter((p) => p.bidIds?.length).length}`);
  const tf = new TfIdf(new Set([...pl.map((p) => planKey(p.title)), ...bids.map((b) => planKey(b.title))]));
  const byAg = new Map<string, { id: string; title: string; key: string }[]>();
  for (const b of bids) for (const a of new Set([b.agency, b.demandAgency])) if (a) (byAg.get(a) ?? byAg.set(a, []).get(a)!).push({ id: b.id, title: b.title, key: planKey(b.title) });
  const rand = rng(3);
  for (const t of [0.6, 0.7, 0.8]) {
    let n = 0, gained = 0, lost = 0;
    const ex: string[] = [], lostEx: string[] = [];
    for (const p of pl) {
      const k = planKey(p.title);
      if (k.length < 4) continue;
      const v = tf.vec(k);
      const cand = byAg.get(p.agency) ?? [];
      const hits = cand.map((b) => ({ b, s: cosine(v, tf.vec(b.key)) })).filter((x) => x.s >= t).sort((x, y) => y.s - x.s);
      if (hits.length) n++;
      const had = !!p.bidIds?.length;
      if (hits.length && !had) { gained++; if (rand() < 0.3 && ex.length < 25) ex.push(`  ${hits[0].s.toFixed(2)} [${p.title}] → [${hits[0].b.title}]`); }
      if (!hits.length && had) { lost++; if (lostEx.length < 10) lostEx.push(`  [${p.title}] → [${cand.find((b) => p.bidIds!.includes(b.id))?.title}]`); }
    }
    console.log(`PLAN cos${t}: 연결 ${n} (새로 ${gained}, 빠짐 ${lost})\n 새로 붙은 예:\n${ex.join("\n")}\n 빠진 예:\n${lostEx.join("\n")}`);
  }
}

async function planCheck() {
  const key = process.env.DATA_GO_KR_SERVICE_KEY!;
  const [pl, bids] = await Promise.all([
    fetch(`${SITE}/order-plans-data.json`).then((r) => r.json()) as Promise<OrderPlan[]>,
    fetch(`${SITE}/bids-data.json`).then((r) => r.json()) as Promise<{ id: string; title: string; bizType: string }[]>,
  ]);
  const byId = new Map(bids.map((b) => [b.id, b]));
  const linked = pl.filter((p) => p.bidIds?.length);
  const rand = rng(11);
  const sample = linked.sort(() => rand() - 0.5).slice(0, 60);
  let ok = 0, wrong = 0, none = 0;
  const wrongEx: string[] = [];
  for (const p of sample) {
    const b = byId.get(p.bidIds![0]);
    if (!b) continue;
    const op = b.bizType === "공사" ? "getBidPblancListInfoCnstwk02" : b.bizType === "물품" ? "getBidPblancListInfoThng02" : "getBidPblancListInfoServc02";
    const u = `https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/${op}?serviceKey=${encodeURIComponent(key)}&pageNo=1&numOfRows=5&type=json&inqryDiv=2&bidNtceNo=${b.id.split("-")[0]}`;
    const j = await fetch(u).then((r) => r.json()).catch(() => null);
    const items = j?.response?.body?.items; const it = (Array.isArray(items) ? items : items?.item ?? [])[0];
    const no = it?.orderPlanUntyNo;
    if (!no) none++; else if (no === p.no) ok++; else { wrong++; if (wrongEx.length < 12) wrongEx.push(`  [${p.title}] → [${b.title}] (공고의 계획번호 ${no}, 이 계획 ${p.no})`); }
  }
  console.log(`PLANCHECK 지금 이름 연결 표본 ${sample.length}: 계획번호 일치 ${ok} · 다른 계획 ${wrong} · 공고에 번호 없음 ${none}\n${wrongEx.join("\n")}`);
}

async function planSim() {
  const key = process.env.DATA_GO_KR_SERVICE_KEY!;
  const [pl, bids] = await Promise.all([
    fetch(`${SITE}/order-plans-data.json`).then((r) => r.json()) as Promise<OrderPlan[]>,
    fetch(`${SITE}/bids-data.json`).then((r) => r.json()) as Promise<{ id: string; title: string; agency: string; demandAgency: string }[]>,
  ]);
  const ids = new Set(bids.map((b) => b.id));
  const planNoOf = new Map<string, string>();
  const titles = new Map<string, string>();
  for (let d = 0; d < 14; d++) {
    const day = new Date(Date.now() + 9 * 3600e3 - d * 864e5).toISOString().slice(0, 10).replace(/-/g, "");
    for (const op of ["getBidPblancListInfoServc02", "getBidPblancListInfoCnstwk02", "getBidPblancListInfoThng02"]) {
      for (let page = 1; page <= 5; page++) {
        const u = `https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/${op}?serviceKey=${encodeURIComponent(key)}&pageNo=${page}&numOfRows=999&type=json&inqryDiv=1&inqryBgnDt=${day}0000&inqryEndDt=${day}2359`;
        const j = await fetch(u).then((r) => r.json()).catch(() => null);
        const items = j?.response?.body?.items; const it = (Array.isArray(items) ? items : items?.item ?? []) as Record<string, string>[];
        for (const x of it) { const id = `${x.bidNtceNo}-${x.bidNtceOrd ?? "000"}`; if (ids.has(id) && x.orderPlanUntyNo) { planNoOf.set(id, x.orderPlanUntyNo); titles.set(id, x.bidNtceNm); } }
        if (it.length < 999) break;
      }
    }
  }
  const planNos = new Set(pl.map((p) => p.no));
  const inList = [...planNoOf.values()].filter((n) => planNos.has(n)).length;
  console.log(`PLANSIM 최근 14일 진행 공고 중 계획번호 있는 공고 ${planNoOf.size} · 그 번호가 발주계획 목록에 있는 것 ${inList}`);
  const before = pl.filter((p) => p.bidIds?.length).length;
  const copy = pl.map((p) => ({ ...p, bidIds: undefined as string[] | undefined }));
  const r = linkPlansToBids(copy, bids, planNoOf);
  console.log(`PLANSIM 지금 연결 ${before} → 새 방식 ${r.linked} (번호 ${r.byNo} · 이름 ${r.byName})`);
  const byId = new Map(bids.map((b) => [b.id, b.title]));
  const ex = copy.filter((p) => p.bidIds?.length && planNoOf.get(p.bidIds[0]) === p.no).slice(0, 15).map((p) => `  [${p.title}] → [${byId.get(p.bidIds![0])}]`);
  console.log("PLANSIM 번호 연결 예:\n" + ex.join("\n"));
  // 계획 목록에 같은 이름 계획이 두 번 있는지 (번호 다른 같은 사업)
  const dupName = new Map<string, number>();
  for (const p of pl) { const k = `${p.agency}|${planKey(p.title)}`; dupName.set(k, (dupName.get(k) ?? 0) + 1); }
  console.log(`PLANSIM 같은 기관·같은 이름 계획이 2건 이상인 묶음 ${[...dupName.values()].filter((v) => v > 1).length}`);
}

async function probe() {
  const key = process.env.DATA_GO_KR_SERVICE_KEY;
  if (!key) return console.log("PROBE 키 없음");
  for (const op of ["getBidPblancListInfoServc02", "getBidPblancListInfoCnstwk02"]) {
    const u = `https://apis.data.go.kr/1230000/ad/BidPublicInfoService02/${op}?serviceKey=${encodeURIComponent(key)}&pageNo=1&numOfRows=50&type=json&inqryDiv=1&inqryBgnDt=202612010000&inqryEndDt=202612032359`;
    const j = await fetch(u).then((r) => r.json()).catch((e) => ({ e: String(e) }));
    const items = j?.response?.body?.items ?? [];
    const it = Array.isArray(items) ? items : items.item ?? [];
    const keys = Object.keys(it[0] ?? {});
    console.log(`PROBE ${op} 항목 ${it.length} · 키 ${keys.filter((k) => /plan|Plan|bfSpec|oder|order/i.test(k)).join(",") || "(없음)"}`);
    const filled = it.filter((x: Record<string, string>) => Object.entries(x).some(([k, v]) => /orderPlan|oderPlan/i.test(k) && v));
    console.log(`PROBE ${op} 발주계획번호 채워진 공고 ${filled.length}/${it.length}`, filled.slice(0, 2).map((x: Record<string, string>) => Object.fromEntries(Object.entries(x).filter(([k]) => /plan|bidNtceNm|bidNtceNo/i.test(k)))));
  }
}


type RRow = { no: string; title: string; agency: string; openedAt: string; kind: string; award: string; rate: number };
async function srcRates(name: string, file: string, kindOf: (r: Record<string, unknown>) => string, nuri: boolean) {
  const j = await fetch(`${SITE}/${file}`).then((r) => r.json()) as { results: (Record<string, unknown> & { no: string; title: string; agency: string; openedAt: string; ranks: { rate?: number }[] })[] };
  const rows: RRow[] = j.results.filter((r) => r.ranks?.[0]?.rate && r.ranks[0].rate! > 50 && r.ranks[0].rate! < 120)
    .map((r) => ({ no: r.no, title: r.title, agency: (r.agency ?? "").replace(/\s/g, ""), openedAt: r.openedAt, kind: kindOf(r), award: String(r.award ?? ""), rate: r.ranks[0].rate! }));
  rows.sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  const tf = new TfIdf(new Set(rows.map((r) => titleKey(r.title))));
  const vec = new Map(rows.map((r) => [r.no, tf.vec(titleKey(r.title))]));
  const last = rows[rows.length - 1]?.openedAt ?? "";
  const from = new Date(new Date(last).getTime() - Number(process.env.DAYS || 30) * 864e5).toISOString();
  const targets = rows.filter((r) => r.openedAt >= from);
  console.log(`${name} 개찰 ${rows.length} · 시험 ${targets.length} (최근 30일)`);
  const curTier = (t: RRow, pool: RRow[]) => {
    const mine = pool.filter((r) => r.agency === t.agency);
    const tiers = nuri ? [mine.filter((r) => r.kind === t.kind), mine, pool.filter((r) => r.kind === t.kind && r.award === t.award), pool.filter((r) => r.kind === t.kind), pool] : [mine.filter((r) => r.kind === t.kind), mine, pool.filter((r) => r.kind === t.kind), pool];
    return tiers.find((x) => x.length >= 5) ?? tiers.find((x) => x.length > 0) ?? [];
  };
  const variants: Record<string, (t: RRow, pool: RRow[]) => RRow[]> = { "지금(기관·구분 단계)": curTier };
  const diceTop = (t: RRow, pool: RRow[], th: number, k: number) => { const kk = titleKey(t.title); return pool.filter((r) => r.kind === t.kind).map((r) => ({ r, s: similarity(kk, titleKey(r.title)) })).filter((x) => x.s >= th).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.r); };
  for (const th of [0.4]) for (const k of [3]) for (const mn of [2]) {
    variants[`d${th} 상위${k} 최소${mn}`] = (t, pool) => { const s = diceTop(t, pool, th, k); return s.length >= mn ? s : curTier(t, pool); };
  }
  variants["같은기관 비슷한 이름 → 전체 비슷한 이름 → 지금"] = (t, pool) => { const a = diceTop(t, pool.filter((r) => r.agency === t.agency), 0.4, 3); if (a.length >= 2) return a; const s = diceTop(t, pool, 0.4, 3); return s.length >= 2 ? s : curTier(t, pool); };
  variants["같은기관 비슷한 이름 상위5 → 전체 상위3 → 지금"] = (t, pool) => { const a = diceTop(t, pool.filter((r) => r.agency === t.agency), 0.4, 5); if (a.length >= 2) return a; const s = diceTop(t, pool, 0.4, 3); return s.length >= 2 ? s : curTier(t, pool); };
  variants["같은기관5건 먼저, 없으면 d0.4상위5"] = (t, pool) => { const c = curTier(t, pool); const mine = pool.filter((r) => r.agency === t.agency && r.kind === t.kind); if (mine.length >= 5) return c; const s = diceTop(t, pool, 0.4, 5); return s.length >= 3 ? s : c; };
  for (const th of [] as number[]) for (const k of [5, 10]) {
    variants[`비슷한 공고명 cos${th} 상위${k} 먼저`] = (t, pool) => {
      const v = vec.get(t.no)!;
      const sim = pool.filter((r) => r.kind === t.kind).map((r) => ({ r, s: cosine(v, vec.get(r.no)!) })).filter((x) => x.s >= th).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.r);
      return sim.length >= 3 ? sim : curTier(t, pool);
    };
    variants[`dice${th} 상위${k} 먼저`] = (t, pool) => {
      const kk = titleKey(t.title);
      const sim = pool.filter((r) => r.kind === t.kind).map((r) => ({ r, s: similarity(kk, titleKey(r.title)) })).filter((x) => x.s >= th).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.r);
      return sim.length >= 3 ? sim : curTier(t, pool);
    };
  }
  for (const [vn, f] of Object.entries(variants)) {
    const errs: number[] = [];
    let used = 0;
    for (const t of targets) {
      const pool = rows.filter((r) => r.openedAt < t.openedAt && r.no !== t.no);
      const s = f(t, pool);
      if (!s.length) continue;
      if (s !== curTier(t, pool)) used++;
      errs.push(Math.abs(med(s.map((r) => r.rate)) - t.rate));
    }
    const within = (x: number) => (errs.filter((e) => e <= x).length / errs.length * 100).toFixed(1);
    console.log(`${name} ${vn.padEnd(26)} n=${errs.length} 오차 중앙 ${med(errs).toFixed(3)} 평균 ${mean(errs).toFixed(3)} 0.5%p안 ${within(0.5)}% 1%p안 ${within(1)}%`);
  }
}

(async () => {
  if (part === "plansim") await planSim().catch((e) => console.log("PLANSIM 실패", e));
  if (part === "plancheck") await planCheck().catch((e) => console.log("PLANCHECK 실패", e));
  if (part === "all" || part === "probe") await probe().catch((e) => console.log("PROBE 실패", e));
  if (part === "all" || part === "plans") await plans().catch((e) => console.log("PLAN 실패", e));
  if (part === "all" || part === "src") {
    await srcRates("NURI", "nuri-bids-data.json", (r) => String(r.biz ?? ""), true).catch((e) => console.log("NURI 실패", e));
    await srcRates("D2B", "d2b-bids-data.json", (r) => String(r.kind ?? ""), false).catch((e) => console.log("D2B 실패", e));
  }
  if (part === "all" || part === "prior") await prior().catch((e) => console.log("PRIOR 실패", e));
})();
