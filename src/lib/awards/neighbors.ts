/**
 * 비슷한 과거 낙찰 찾기: 공고 특징 다섯 묶음 코사인 (사용자 제안, 2026-12-09)
 *
 * 과거 낙찰(최근 3년) 하나하나를 특징 벡터로 만든다: 1) 업종(투찰 가능 업종) 2) 업무구분(용역·공사·물품)
 * 3) 기관명(수요기관) 4) 공고명 핵심어 1~10 (+세부품명). 5) 참여 기업(낙찰·개찰 1~5위)은 벡터에 넣지 않고
 * 결과로 쓴다: 지금 공고는 참여 기업을 모르므로 1~4로 가장 가까운 과거 낙찰 30건을 찾고, 그 공고들의 참여 기업을
 * 유사도만큼 더해 참가 예상 기업을 만든다. 특징마다 흔한 정도(idf)로 무게를 매기고 묶음 무게는 모두 1.
 *
 * 기관 이름 핵심어(IBK기업은행 등)를 뺀 공고명 핵심어 코사인이 CONTENT_MIN 미만인 과거 낙찰은 쓰지 않는다 (같은 기관·업종의 다른 사업이 끼지 않게).
 * 세부품명만 같은 것도 쓰지 않는다: '운영위탁서비스'처럼 넓은 세부품명은 건강검진과 정보시스템 운영을 함께 묶는다.
 *
 * 되짚어 보기(최근 8주 낙찰 2,000건, 2026-12-09): 참가 예상 기업 안에 실제 낙찰자가 든 비율
 * 기존 25.3% → 같은 사업 + 이 방식 28.7%. 핵심어 무게 2~3배는 24~27%로 더 낮았고, 과거 공고를 참여 기업까지 넣어
 * 두 단계로 묶기 29.1%, 기업끼리 함께 참여 코사인 28.1%로 나아지지 않아 쓰지 않는다.
 * 공고명을 글자 2개 묶음으로 쪼개면 28.7%, 낱말+글자 묶음 28.6%로 낱말(28.4%)과 차이가 없고 다른 일이 더 섞여 낱말을 쓴다 (opt.title).
 *
 * 계산은 낙찰 수집(scripts/awards/collect.ts)이 지금 사이트 공고마다 미리 해 R2 idx/neighbors.json.gz 에 두고,
 * 사이트 빌드가 공고 분석(AwardAnalysis.neighbors)에 붙인다. 화면에서는 계산하지 않는다.
 */
import { keywords, titleKey } from "./analysis";

/** 공고 하나의 참가 예상 기업 후보: [업체명, 비슷한 낙찰에서 낙찰 횟수, 1~5위 횟수] (점수 높은 순) */
/** 참가 예측 모델(part)이면 prob = 참가 확률(%), parts = 관계 공고 참가 횟수 */
export type NeighborCorp = [name: string, wins: number, top: number, prob?: number, parts?: number];
export interface NeighborLikely {
  /** 쓴 비슷한 과거 낙찰 수 (참가 예측 모델이면 관계 공고 수) */
  n: number;
  corps: NeighborCorp[];
  /** 보여 줄 업체 수 (참가 예측 모델: 상위 12곳 참가 확률 합, 1~12곳). 없으면 8곳 */
  show?: number;
  /** 1 이면 개찰 참가업체 전체로 학습한 참가 예측 모델 결과 (scripts/awards/partModel.ts) */
  part?: 1;
  /** 업체명 → 업체 유형 (조달청 등록 업종 가운데 이 공고와 관련된 업종 이름, 다른 업종이 더 있으면 "… 외 N개"). 등록 업종이 있는 업체만 */
  kinds?: Record<string, string>;
  /** 몫이 둘 이상인 물품 공고: 몫(품목)별 참가 예상 기업 [품목 이름, [업체명, 같은 품목 낙찰 횟수, 개찰 1~5위 횟수][]] */
  lots?: [item: string, corps: [name: string, wins: number, tops: number][]][];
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
/**
 * 사업 내용이 같다고 볼 공고명 핵심어 코사인 하한 (기관 이름 핵심어 제외).
 * 사용자 사례 R26BK01872791(IBK기업은행 건강검진): 핵심어 1개 겹침만 보면 'IBK기업은행'·'서비스'만 겹친 같은 은행의
 * 직원상담·교육·어학 공고 업체가 나왔다. 되짚어 보기 2,000건(2026-12-09): 하한 없음 낙찰자 포함 28.4%·업체 1곳당 적중 8.7%,
 * 0.2 → 27.2%·8.5%, 0.35 → 26.5%·8.5%, 0.5 → 25.5%·9.2%(빈 목록 5.8%). 관련 없는 업체를 줄이려고 0.5
 */
export const CONTENT_MIN = 0.5;
/**
 * 업체가 주로 하는 일과 지금 공고의 유사도 계산 방식·하한. 묶음 공고(복지 운영+건강검진+교육 등)에서 다른 업무로
 * 낙찰받은 업체를 뺀다 (사용자 사례 R26BK01872791: 고려아카데미컨설팅 0.06). 모든 업종 공통.
 * 되짚어 보기 2,000건(2026-12-09, 낙찰자 포함·업체 1곳당 낙찰/1~5위 적중): 거르기 없음 25.5%·9.2%,
 * cos 0.1 25.4%·9.5%, 0.15 25.1%·9.6%, 0.2 24.8%·9.8%, 0.3 24.6%·9.8%; 같은 일 비율(share) 0.1~0.35 23.1~23.5%·9.3~9.4%.
 * 0.2 이상은 정보시스템 유지보수처럼 공고명 낱말이 다양한 업종의 진짜 업체(0.1~0.2)까지 빠져 0.1.
 */
export const CORP_MODE: "cos" | "share" | "none" = "cos";
export const CORP_MIN = 0.1;
/** 업체가 주로 하는 일을 볼 때 쓰는 최근 과거 낙찰 수 */
const CORP_ROWS = 400;
/** 참가 예상 기업을 모을 비슷한 과거 낙찰 수 */
export const NEIGHBORS = 30;

export const bizOf = (b?: string) => (b === "공사" || b === "물품" ? b : "용역");
const licNames = (raw: string) => [...new Set(raw.split(/\s*,\s*/).map((x) => x.replace(/\(.*?\)/g, "").trim()).filter(Boolean))];

/** 기관 이름처럼 보이는 핵심어 (공고명 앞의 'IBK기업은행' 등): 같은 사업 내용인지 볼 때는 세지 않는다 */
const ORG_KW = /(은행|공사|공단|청|재단|협회|조합|대학교|의료원|위원회|본부|진흥원|연구원|평가원|공제회|군|시|구)$/;
export function isOrgKeyword(k: string, agency = ""): boolean {
  const a = agency.replace(/\s+/g, "").toUpperCase();
  return ORG_KW.test(k) || (!!a && (a.includes(k) || k.includes(a)));
}

/**
 * 사업 내용을 가르지 못하는 넓은 낱말. 공고명에 이것 말고 다른 핵심어가 있으면 사업 내용 비교에서 뺀다.
 * 사용자 사례 R26BK01872791(IBK기업은행 건강검진 위탁운영 서비스)에 교육 업체 마이에듀: '서비스'만 겹친 같은 은행의
 * 교육·연수 서비스 공고가 사업 내용이 같은 공고로 잡혔고, 업체가 주로 하는 일 비교도 '서비스'로 통과했다 (2026-12-14).
 * 핵심어가 이런 낱말뿐인 공고는 지금처럼 그 낱말로 비교한다.
 */
export const GENERIC_KW = new Set([
  "서비스", "임직원", "직원", "청사", "기관", "업체", "제공", "종합", "업무", "전문", "전문기관", "수행기관", "운영사", "운영업체", "제휴", "제휴업체",
  "이용", "도입", "실시", "시행", "활용", "대상", "전체", "본사", "본점", "본부", "센터", "프로그램", "프로젝트", "플랫폼",
]);
/** 넓은 낱말을 뺀 핵심어. 넓은 낱말뿐이면 그대로 돌려준다 */
export function specificKws(kws: string[]): string[] {
  const s = kws.filter((k) => !GENERIC_KW.has(k));
  return s.length ? s : kws;
}
/** 시험용: 넓은 낱말 거르기를 끈다 (되짚어 보기에서 전·후를 견줄 때) */
// 되짚어 보기 비교가 끝날 때까지는 GENERIC_KW_ON=1 일 때만 켠다
const GENERIC_OFF = !(typeof process !== "undefined" && !!process.env?.GENERIC_KW_ON);

export interface NeighborOpt { clsContent?: boolean; title?: "kw" | "gram" | "both"; orgFree?: boolean; contentMin?: number; corpMode?: "cos" | "share" | "none"; corpMin?: number }

export function buildNeighborIndex(past: NeighborPast[], opt: NeighborOpt = {}) {
  const mode = opt.title ?? "kw";
  // 기본: 기관 이름 핵심어를 빼고 공고명 핵심어 코사인이 CONTENT_MIN 이상인 과거 낙찰만 쓴다
  opt = { orgFree: true, contentMin: CONTENT_MIN, corpMode: CORP_MODE, corpMin: CORP_MIN, ...opt };
  const fid = new Map<string, number>();
  const names: string[] = [];
  const id = (k: string) => fid.get(k) ?? (fid.set(k, fid.size), names.push(k), fid.size - 1);
  const GI: Record<Group, number> = { lic: 0, biz: 1, agency: 2, kw: 3, cls: 4, gram: 5 };
  const featsOf = (x: NeighborTarget): [number, number][] => {
    const out: [number, number][] = [];
    for (const l of licNames(x.lic)) out.push([GI.lic, id(`l:${l}`)]);
    out.push([GI.biz, id(`b:${bizOf(x.biz)}`)]);
    if (x.agency) out.push([GI.agency, id(`a:${x.agency}`)]);
    if (mode !== "gram") for (const k of keywords(x.title).slice(0, 10)) out.push([GI.kw, id(`k:${k}`)]);
    if (mode !== "kw") {
      // 공고명 글자 2개 묶음 (붙여 쓴 말도 나뉜다: 청사청소 → 청사·사청·청소)
      const t = titleKey(x.title).replace(/[^가-힣A-Za-z]/g, "");
      for (const g of new Set(Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)))) out.push([GI.gram, id(`g:${g}`)]);
    }
    if (x.cls) out.push([GI.cls, id(`c:${x.cls}`)]);
    return out;
  };
  // 메모리를 아끼려고 과거 낙찰 특징은 한 줄짜리 배열에 이어 둔다 (start[i] ~ start[i+1])
  const start = new Uint32Array(past.length + 1);
  const chunks: [number, number][][] = [];
  let total = 0;
  past.forEach((p, i) => { const f = featsOf(p); start[i] = total; total += f.length; chunks.push(f); });
  start[past.length] = total;
  const fArr = new Uint32Array(total), gArr = new Uint8Array(total);
  chunks.forEach((f, i) => { let o = start[i]; for (const [g, x] of f) { fArr[o] = x; gArr[o] = g; o++; } });
  chunks.length = 0;
  const df = new Uint32Array(fid.size + 1);
  for (let o = 0; o < total; o++) df[fArr[o]]++;
  const idfArr = new Float32Array(fid.size + 1);
  for (let x = 0; x < idfArr.length; x++) idfArr[x] = Math.log((past.length + 1) / (df[x] + 1));
  // 기관 이름처럼 보이는 핵심어
  const org = new Uint8Array(fid.size + 1);
  for (const [k, x] of fid) if (k.startsWith("k:") && ORG_KW.test(k.slice(2))) org[x] = 1;
  // 사업 내용을 가르지 못하는 넓은 낱말 (GENERIC_KW)
  const gen = new Uint8Array(fid.size + 1);
  if (!GENERIC_OFF) for (const [k, x] of fid) if (k.startsWith("k:") && GENERIC_KW.has(k.slice(2))) gen[x] = 1;
  // kwNorm: 기관 이름을 뺀 핵심어 전체, kwNormS: 넓은 낱말도 뺀 것 (지금 공고에 넓은 낱말 말고 다른 핵심어가 있을 때 쓴다)
  const norm = new Float32Array(past.length), kwNorm = new Float32Array(past.length), kwNormS = new Float32Array(past.length), bizF = new Uint32Array(past.length);
  for (let i = 0; i < past.length; i++) {
    let s = 0, k = 0, ks = 0;
    for (let o = start[i]; o < start[i + 1]; o++) {
      const w2 = idfArr[fArr[o]] ** 2;
      s += w2;
      if (gArr[o] === GI.kw && !org[fArr[o]]) { k += w2; if (!gen[fArr[o]]) ks += w2; }
      if (gArr[o] === GI.biz) bizF[i] = fArr[o];
    }
    norm[i] = Math.sqrt(s);
    kwNorm[i] = Math.sqrt(k);
    kwNormS[i] = Math.sqrt(ks);
  }
  const post = new Map<number, number[]>();
  for (let i = 0; i < past.length; i++) for (let o = start[i]; o < start[i + 1]; o++) {
    const x = fArr[o];
    if (gArr[o] !== GI.biz && df[x] <= POST_MAX) (post.get(x) ?? post.set(x, []).get(x)!).push(i);
  }

  // 업체마다 참여한 과거 낙찰(낙찰·1~5위) 줄 번호: 업체가 주로 하는 일을 볼 때 쓴다. past 는 최근 순이라 앞쪽이 최근
  const corpId = new Map<string, number>();
  const corpCnt: number[] = [];
  const corpsOf = (p: NeighborPast) => [...new Set([p.winner, ...p.top].filter(Boolean))];
  for (const p of past) for (const n of corpsOf(p)) { const c = corpId.get(n) ?? (corpId.set(n, corpId.size), corpCnt.push(0), corpId.size - 1); corpCnt[c]++; }
  const cStart = new Uint32Array(corpId.size + 1);
  for (let c = 0; c < corpCnt.length; c++) cStart[c + 1] = cStart[c] + corpCnt[c];
  const cRows = new Uint32Array(cStart[corpId.size]), cFill = cStart.slice(0, corpId.size);
  past.forEach((p, i) => { for (const n of corpsOf(p)) cRows[cFill[corpId.get(n)!]++] = i; });
  corpCnt.length = 0;
  const rowOrg = (i: number, x: number) => !!org[x] || isOrgKeyword(names[x].slice(2), past[i].agency);

  /**
   * 업체가 주로 하는 일이 지금 공고와 같은 정도 (0~1).
   * cos: 업체가 참여한 과거 낙찰(최근 CORP_ROWS건) 공고명 핵심어를 모은 벡터와 지금 공고 핵심어의 코사인.
   * share: 그 공고들 중 지금 공고와 핵심어 코사인이 contentMin 이상인 비율.
   */
  function corpFit(name: string, tk: Map<number, number>, tkn: number, specific = false): number {
    const c = corpId.get(name);
    if (c === undefined || !tkn) return 0;
    const end = Math.min(cStart[c + 1], cStart[c] + CORP_ROWS);
    if (opt.corpMode === "share") {
      let hit = 0;
      for (let r = cStart[c]; r < end; r++) {
        const i = cRows[r];
        let kd = 0;
        for (let o = start[i]; o < start[i + 1]; o++) { const w = tk.get(fArr[o]); if (w) kd += w * idfArr[fArr[o]]; }
        const kn = specific ? kwNormS[i] : kwNorm[i];
        if (kn && kd / (tkn * kn) >= (opt.contentMin || CONTENT_MIN)) hit++;
      }
      return hit / (end - cStart[c]);
    }
    const prof = new Map<number, number>();
    for (let r = cStart[c]; r < end; r++) {
      const i = cRows[r];
      for (let o = start[i]; o < start[i + 1]; o++) if (gArr[o] === GI.kw && !rowOrg(i, fArr[o]) && !(specific && gen[fArr[o]])) prof.set(fArr[o], (prof.get(fArr[o]) ?? 0) + idfArr[fArr[o]]);
    }
    let dot = 0, pn = 0;
    for (const [x, w] of prof) { pn += w * w; const t = tk.get(x); if (t) dot += t * w; }
    return pn ? dot / (tkn * Math.sqrt(pn)) : 0;
  }

  /** 지금 공고의 참가 예상 기업 후보 (없으면 undefined) */
  function query(t: NeighborTarget, max = 12, debug?: string[], nearN = NEIGHBORS, onNear?: (p: NeighborPast, sim: number) => void): NeighborLikely | undefined {
    const tf = featsOf(t);
    const tv = new Map(tf.map(([, x]) => [x, x < idfArr.length ? idfArr[x] : Math.log(past.length + 1)]));
    const tn = Math.sqrt([...tv.values()].reduce((s, w) => s + w * w, 0));
    const tb = tf.find(([g]) => g === GI.biz)![1];
    // 사업 내용(공고명 핵심어) 유사도: 기관 이름처럼 보이는 핵심어는 뺀다
    const tAgency = t.agency;
    const contentKw = new Map<number, number>();
    for (const [g, x] of tf) if (g === GI.kw && !(opt.orgFree && (org[x] || isOrgKeyword(names[x].slice(2), tAgency)))) contentKw.set(x, tv.get(x)!);
    // 넓은 낱말(서비스·임직원 등) 말고 다른 핵심어가 있으면 넓은 낱말은 사업 내용 비교에서 뺀다
    const specific = [...contentKw.keys()].some((x) => !gen[x]) && [...contentKw.keys()].some((x) => gen[x]);
    if (specific) for (const x of [...contentKw.keys()]) if (gen[x]) contentKw.delete(x);
    const kwN = specific ? kwNormS : kwNorm;
    const tkn = Math.sqrt([...contentKw.values()].reduce((s, w) => s + w * w, 0));
    const cand = new Set<number>();
    for (const [, x] of tf) for (const i of post.get(x) ?? []) cand.add(i);
    const sc: [number, number][] = [];
    for (const i of cand) {
      if (bizF[i] !== tb) continue;
      let dot = 0, content = false, grams = 0, kdot = 0;
      for (let o = start[i]; o < start[i + 1]; o++) {
        const w = tv.get(fArr[o]);
        if (!w) continue;
        dot += w * idfArr[fArr[o]];
        const g = gArr[o];
        const ck = contentKw.get(fArr[o]);
        if (ck) { kdot += ck * idfArr[fArr[o]]; content = true; }
        else if (g === GI.kw && !opt.orgFree) content = true;
        if (opt.clsContent && g === GI.cls) content = true;
        if (g === GI.gram) grams++;
      }
      if (grams >= 3) content = true;
      if (!dot || !content) continue;
      if (opt.contentMin && (!tkn || !kwN[i] || kdot / (tkn * kwN[i]) < opt.contentMin)) continue;
      sc.push([i, dot / (tn * norm[i])]);
    }
    if (!sc.length) return undefined;
    sc.sort((a, b) => b[1] - a[1]);
    const near = sc.slice(0, nearN);
    if (onNear) for (const [i, sv] of near) onNear(past[i], sv);
    if (debug) for (const [i, sv] of near.slice(0, 10)) debug.push(`${past[i].title} (${past[i].agency}, ${past[i].winner}, ${sv.toFixed(2)})`);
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
    const all = [...score].sort((a, b) => b[1].s - a[1].s);
    // 묶음 공고(복지 운영+건강검진+교육 등)에서 다른 업무로 낙찰받은 업체는 뺀다: 업체가 주로 하는 일이 지금 공고와 달라야 빠진다
    const ranked: typeof all = [];
    for (const e of all) {
      if (ranked.length >= max) break;
      if (opt.corpMode === "none" || !opt.corpMin || corpFit(e[0], contentKw, tkn, specific) >= opt.corpMin) ranked.push(e);
    }
    if (debug) for (const [name] of all.slice(0, 15)) debug.push(`[업체] ${name} ${corpFit(name, contentKw, tkn, specific).toFixed(2)}`);
    const corps = ranked.map(([name, v]) => [name, v.w, v.t] as NeighborCorp);
    return corps.length ? { n: near.length, corps } : undefined;
  }
  return { size: past.length, features: fid.size, query };
}

/** 특징 묶음 이름 (설명용) */
export const NEIGHBOR_GROUPS = GROUPS;
