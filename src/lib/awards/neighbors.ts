/**
 * 비슷한 과거 낙찰 찾기: 공고 특징 다섯 묶음 코사인 (사용자 제안, 2026-12-09)
 *
 * 과거 낙찰(최근 3년) 하나하나를 특징 벡터로 만든다: 1) 업종(투찰 가능 업종) 2) 업무구분(용역·공사·물품)
 * 3) 기관명(수요기관) 4) 공고명 핵심어 1~10 (+세부품명). 5) 참여 기업(낙찰·개찰 1~5위)은 벡터에 넣지 않고
 * 결과로 쓴다: 지금 공고는 참여 기업을 모르므로 1~4로 가장 가까운 과거 낙찰 30건을 찾고, 그 공고들의 참여 기업을
 * 유사도만큼 더해 참가 예상 기업을 만든다. 특징마다 흔한 정도(idf)로 무게를 매기고 묶음 무게는 모두 1.
 *
 * 공고명 핵심어가 하나도 겹치지 않는 과거 낙찰은 쓰지 않는다 (같은 기관·업종의 다른 사업이 끼지 않게).
 * 세부품명만 같은 것도 쓰지 않는다: '운영위탁서비스'처럼 넓은 세부품명은 건강검진과 정보시스템 운영을 함께 묶는다.
 *
 * 되짚어 보기(최근 8주 낙찰 2,000건, 2026-12-09): 참가 예상 기업 안에 실제 낙찰자가 든 비율
 * 기존 25.3% → 같은 사업 + 이 방식 28.7%. 핵심어 무게 2~3배는 24~27%로 더 낮았고, 과거 공고를 참여 기업까지 넣어
 * 두 단계로 묶기 29.1%, 기업끼리 함께 참여 코사인 28.1%로 나아지지 않아 쓰지 않는다.
 *
 * 계산은 낙찰 수집(scripts/awards/collect.ts)이 지금 사이트 공고마다 미리 해 R2 idx/neighbors.json.gz 에 두고,
 * 사이트 빌드가 공고 분석(AwardAnalysis.neighbors)에 붙인다. 화면에서는 계산하지 않는다.
 */
import { keywords, titleKey } from "./analysis";

/** 공고 하나의 참가 예상 기업 후보: [업체명, 비슷한 낙찰에서 낙찰 횟수, 1~5위 횟수] (점수 높은 순) */
export type NeighborCorp = [name: string, wins: number, top: number];
export interface NeighborLikely {
  /** 쓴 비슷한 과거 낙찰 수 */
  n: number;
  corps: NeighborCorp[];
}
export interface NeighborFile {
  v: 1;
  builtAt: string;
  /** 공고번호 → 후보 */
  items: Record<string, NeighborLikely>;
}

/** 과거 낙찰 한 건 */
export interface NeighborPast {
  biz: string;
  title: string;
  agency: string;
  /** 투찰 가능 업종 원문 (쉼표로 구분, 괄호 속 코드는 지운다) */
  lic: string;
  /** 세부품명 번호 */
  cls: string;
  winner: string;
  /** 개찰 1~5위 업체 */
  top: string[];
}
/** 지금 공고 */
export interface NeighborTarget { biz: string; title: string; agency: string; lic: string; cls: string }

type Group = "lic" | "biz" | "agency" | "kw" | "cls" | "gram";
const GROUPS: Group[] = ["lic", "biz", "agency", "kw", "cls", "gram"];
/** 이 공고 수보다 흔한 특징으로는 후보를 찾지 않는다 (유사도 계산에는 쓴다) */
const POST_MAX = 3000;
/** 참가 예상 기업을 모을 비슷한 과거 낙찰 수 */
export const NEIGHBORS = 30;

export const bizOf = (b?: string) => (b === "공사" || b === "물품" ? b : "용역");
const licNames = (raw: string) => [...new Set(raw.split(/\s*,\s*/).map((x) => x.replace(/\(.*?\)/g, "").trim()).filter(Boolean))];

export function buildNeighborIndex(past: NeighborPast[], opt: { clsContent?: boolean; title?: "kw" | "gram" | "both" } = {}) {
  const mode = opt.title ?? "kw";
  const fid = new Map<string, number>();
  const id = (k: string) => fid.get(k) ?? (fid.set(k, fid.size), fid.size - 1);
  const featsOf = (x: NeighborTarget): [Group, number][] => {
    const out: [Group, number][] = [];
    for (const l of licNames(x.lic)) out.push(["lic", id(`l:${l}`)]);
    out.push(["biz", id(`b:${bizOf(x.biz)}`)]);
    if (x.agency) out.push(["agency", id(`a:${x.agency}`)]);
    if (mode !== "gram") for (const k of keywords(x.title).slice(0, 10)) out.push(["kw", id(`k:${k}`)]);
    if (mode !== "kw") {
      // 공고명 글자 2개 묶음 (붙여 쓴 말도 나뉜다: 청사청소 → 청사·사청·청소)
      const t = titleKey(x.title).replace(/[^가-힣A-Za-z]/g, "");
      for (const g of new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)))) out.push(["gram", id(`g:${g}`)]);
    }
    if (x.cls) out.push(["cls", id(`c:${x.cls}`)]);
    return out;
  };
  const feats = past.map(featsOf);
  const df = new Map<number, number>();
  for (const f of feats) for (const [, x] of f) df.set(x, (df.get(x) ?? 0) + 1);
  const idf = (x: number) => Math.log((past.length + 1) / ((df.get(x) ?? 0) + 1));
  const norm = feats.map((f) => Math.sqrt(f.reduce((s, [, x]) => s + idf(x) ** 2, 0)));
  const bizF = feats.map((f) => f.find(([g]) => g === "biz")![1]);
  const post = new Map<number, number[]>();
  feats.forEach((f, i) => { for (const [g, x] of f) if (g !== "biz" && (df.get(x) ?? 0) <= POST_MAX) (post.get(x) ?? post.set(x, []).get(x)!).push(i); });

  /** 지금 공고의 참가 예상 기업 후보 (없으면 undefined) */
  function query(t: NeighborTarget, max = 12): NeighborLikely | undefined {
    const tf = featsOf(t);
    const tv = new Map(tf.map(([g, x]) => [x, { g, w: idf(x) }]));
    const tn = Math.sqrt([...tv.values()].reduce((s, v) => s + v.w ** 2, 0));
    const tb = tf.find(([g]) => g === "biz")![1];
    const cand = new Set<number>();
    for (const [, x] of tf) for (const i of post.get(x) ?? []) cand.add(i);
    const sc: [number, number][] = [];
    for (const i of cand) {
      if (bizF[i] !== tb) continue;
      let dot = 0, content = false, grams = 0;
      for (const [g, x] of feats[i]) { const v = tv.get(x); if (v) { dot += v.w * idf(x); if (g === "kw" || (opt.clsContent && g === "cls")) content = true; if (g === "gram") grams++; } }
      if (grams >= 3) content = true;
      if (!dot || !content) continue;
      sc.push([i, dot / (tn * norm[i])]);
    }
    if (!sc.length) return undefined;
    sc.sort((a, b) => b[1] - a[1]);
    const near = sc.slice(0, NEIGHBORS);
    const score = new Map<string, { s: number; w: number; t: number }>();
    const add = (name: string, s: number, win: boolean) => {
      const v = score.get(name) ?? score.set(name, { s: 0, w: 0, t: 0 }).get(name)!;
      v.s += s * (win ? 2 : 1);
      if (win) v.w++; else v.t++;
    };
    for (const [i, s] of near) {
      const p = past[i];
      if (p.winner) add(p.winner, s, true);
      for (const n of p.top) if (n && n !== p.winner) add(n, s, false);
    }
    const corps = [...score].sort((a, b) => b[1].s - a[1].s).slice(0, max).map(([name, v]) => [name, v.w, v.t] as NeighborCorp);
    return corps.length ? { n: near.length, corps } : undefined;
  }
  return { size: past.length, features: fid.size, query };
}

/** 특징 묶음 이름 (설명용) */
export const NEIGHBOR_GROUPS = GROUPS;
