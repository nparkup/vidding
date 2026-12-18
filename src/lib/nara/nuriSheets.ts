import "server-only";
import type { Bid, BidAttachment } from "../types";
import { extractSheet, resolveGroups, templateSheet, type EvalSheet } from "../evalscore";
import type { NuriBid, NuriDocs, NuriSheet } from "../nuri";
import { readNoticeCriteria } from "../noticeCriteria";
import { download, dropRepeatedEntries, rankFiles, textOf } from "./attachText";
import { textCacheKey, type TextCache } from "./docExtract";
import { mapLimit } from "./client";

/**
 * 누리장터 민간 공고 첨부에서 평가 배점표를 읽는다 (빌드 때, 나라장터 첨부와 같은 본문 캐시).
 * 2026-11-24 진행 중 371건 실측: 첨부 본문은 355건 모두 읽힘, 합계 90~110점 배점표는 114건(적격심사제 223건 중 94, 제안서평가 108건 중 18).
 * 최고가·최저가와 정비사업 시공자 선정(총회 의결)은 배점표가 거의 없다. 읽은 표는 상세 화면에 항목·배점으로만 보여 준다.
 * 2026-12-09: 총 배점은 100점을 넘을 수 없다(나라장터와 같은 기준). 합계가 정확히 100점인 표만 쓰고, 가격 배점을 나머지로 채운 표는 쓰지 않는다.
 * 무작위 300건(적격·제안서 213건) 시험: 바로 읽힘 38건, 표는 있으나 못 읽음 83건(예측에서 고를 때 배점표 판독), 배점표 없음 90건.
 */
export const NURI_SHEET_AWARD = /^(적격심사|제안서)/;

export async function extractNuriSheets(
  bids: NuriBid[], cache: TextCache, budgetMs = 5 * 60_000,
  /** 규칙 파서가 쓸 수 있는 표를 못 읽은 공고의 본문을 넘긴다 (배점표 판독 입력, scripts/aiSheets.ts makeAiInputs). 돌려주는 값이 참이면 판독 입력을 만든 것 */
  collect?: (bid: Bid, text: string) => boolean,
  /** 규칙으로 쓸 수 있는 표를 읽은 공고의 본문 (배점표 해석 확인용, scripts/aiSheets.ts collectVerify) */
  verify?: (bid: Bid, text: string) => void,
): Promise<{ found: number; targets: number; read: number; failed: number; timedOut: boolean; ai: number; docs: Record<string, NuriDocs> }> {
  const until = Date.now() + budgetMs;
  const targets = bids.filter((b) => NURI_SHEET_AWARD.test(b.award ?? "") && b.files.length && new Date(b.closeAt).getTime() > Date.now());
  const st = { found: 0, targets: targets.length, read: 0, failed: 0, timedOut: false, ai: 0, docs: {} as Record<string, NuriDocs> };
  await mapLimit(targets, 6, async (b) => {
    const files: BidAttachment[] = rankFiles(b.files.map((f) => ({ name: f.name, url: f.url, kind: "규격서·기타" })));
    if (Date.now() > until && files.some((f) => cache.get(textCacheKey(f)) === undefined)) { st.timedOut = true; return; }
    const seen = new Set(files.map((f) => f.name.trim()));
    const texts: string[] = [];
    const named: string[] = [];
    let best: { sheet: EvalSheet; file: string } | undefined;
    for (const f of files) {
      let t = cache.get(textCacheKey(f));
      if (t === undefined) {
        try {
          const buf = await download(f.url, 20_000);
          if (!buf) { st.failed++; continue; }
          t = await textOf(f, buf);
          cache.set(textCacheKey(f), t);
        } catch { st.failed++; continue; }
      }
      t = dropRepeatedEntries(t, seen);
      if (!t.trim()) continue;
      texts.push(t);
      named.push(`=== 파일: ${f.name} ===\n${t}`);
      // 파일을 더할 때마다 읽어 보고, 쓸 수 있는 표(합계 100점) 가운데 가장 나은 것을 고른다
      const raw = extractSheet(texts.join("\n"), templateSheet(pseudoBid(b)));
      const sheet = raw && nuriSheetOf(raw);
      if (sheet && (!best || rank(sheet) > rank(best.sheet))) best = { sheet, file: f.name };
    }
    if (texts.length) st.read++;
    const sheet = best && toNuriSheet(best.sheet, best.file);
    if (sheet && best) {
      b.sheet = sheet;
      st.found++;
      // 민간 예측(/premium/nuri)이 쓰는 전체 평가표: 점수 구간·인정 범위·평가 요소와 공고서 문장 기준(통과점수·하한율 등)
      const notice = readNoticeCriteria(texts.join("\n"));
      st.docs[nuriKey(b)] = { sheet: best.sheet, sheetFile: best.file, ...(notice ? { notice } : {}) };
      verify?.(aiBid(b), named.join("\n"));
    } else if (texts.length && collect?.(aiBid(b), named.join("\n"))) {
      // 합계가 맞지 않는 표(묶음 머리글·점수 구간 줄이 항목으로 읽힌 표 등)와 규칙으로 못 읽은 표: 고를 때 배점표 판독으로 읽는다
      b.aiSheet = true;
      st.ai++;
      const notice = readNoticeCriteria(texts.join("\n"));
      st.docs[nuriKey(b)] = { ai: true, ...(notice ? { notice } : {}) };
    }
  });
  return st;
}

export const nuriKey = (b: Pick<NuriBid, "no" | "ord">) => `${b.no}-${b.ord}`;

/** 판독 입력용 공고 정보 (id 는 나라장터와 같은 번호 체계의 공고번호-차수) */
const aiBid = (b: NuriBid) => ({
  id: nuriKey(b), title: b.title, agency: b.agency, baseAmount: b.refAmount ?? b.budget ?? 0,
  contractMethod: /제안서/.test(b.award ?? "") ? "협상에 의한 계약" : "적격심사",
}) as Bid;

const rank = (s: EvalSheet) => ({ 높음: 3, 보통: 2, 낮음: 1 })[s.confidence] * 100 + s.items.length;

/** 배점표 판독용 가짜 공고 (평가 구조만 고른다: 제안서평가 → 협상, 그 밖 → 적격심사) */
const pseudoBid = (b: NuriBid) => ({
  contractMethod: /제안서/.test(b.award ?? "") ? "협상에 의한 계약" : "적격심사",
  bizType: b.biz === "기타" ? "용역" : b.biz,
  baseAmount: b.refAmount ?? b.budget ?? 0,
  category: b.category ?? "기타 용역",
  lowerLimitRate: 87.745,
}) as unknown as Pick<Bid, "contractMethod" | "bizType" | "baseAmount" | "category" | "lowerLimitRate">;

/** 표 항목 줄로 잘못 읽은 문장 조각 ("…평가 결과는", "<별지 제4호 서식>", "「 … 」 제") */
const JUNK_LABEL = /(는|은|을|를|이며|경우|의하여|따라)$|^[<〈「\[]|^\s*[-–]\s/;
/** 항목 앞 번호·글머리("① ", "가 . ", "1. ")와 칸을 감싼 꺾쇠("> 기업신용등급 평가 <")는 떼어 낸다 */
const stripNo = (l: string) => l.replace(/^\s*[>〉]\s*|\s*[<〈]\s*$/g, "").replace(/^\s*(?:[①-⑳]|[가-하]\s*[.)]|\d{1,2}\s*[.)])\s*/, "").trim();

/**
 * 민간 공고 표를 화면에 쓸 모양으로 고른다: 번호를 떼고, 문장 조각 줄을 뺀 뒤 nuriUsable 을 통과하면 그 표.
 * 문장 조각을 빼고도 합계가 100점이 아니면 쓰지 않는다 (나머지를 지어내지 않는다).
 */
export function nuriSheetOf(s: EvalSheet): EvalSheet | undefined {
  const items = s.items.map((i) => ({ ...i, label: stripNo(i.label) })).filter((i) => !(i.max > 0 && JUNK_LABEL.test(i.label)));
  const t = { ...s, items };
  if (nuriUsable(t)) return t;
  // 문서 전체에서 읽은 표는 묶음 머리글(회사 평가 30)과 세부·구간 줄(지역업체 10)이 함께 잡혀 합계가 넘친다:
  // 나라장터 배점표 머리글 읽기와 같은 규칙(resolveGroups)으로 합계 100점 짜임을 찾아 본다. 가격 배점을 나머지로 채운 표는 하지 않는다
  if (s.priceFilled) return undefined;
  const sum = items.reduce((a, i) => a + (i.max > 0 ? i.max : 0), 0);
  if (Math.abs(sum - 100) <= 0.5) return undefined;
  const r = resolveGroups(items.filter((i) => i.max > 0), 100);
  // 가격 항목이 없는 짜임은 머리글·세부 줄을 잘못 맞춘 경우가 많아 쓰지 않는다 (2026-12-18 진행 중 395건 대조)
  if (!r?.some((i) => i.kind === "price")) return undefined;
  const g = { ...t, items: r };
  return nuriUsable(g) ? g : undefined;
}

function toNuriSheet(s: EvalSheet, file: string): NuriSheet | undefined {
  if (!nuriUsable(s)) return undefined;
  const items = s.items.filter((i) => i.max > 0).map((i) => ({ group: i.group, label: i.label, max: i.max }));
  const total = Math.round(items.reduce((a, i) => a + i.max, 0) * 100) / 100;
  return { file, total, items, pass: s.pass?.kind === "total" ? s.pass.score : undefined };
}

/**
 * 민간 공고 배점표를 쓸지: 나라장터처럼 공고 목록의 기술·가격 배점과 맞춰 볼 값이 없어 표 자체로만 본다.
 * 항목 둘 이상, 합계 100점(총 배점은 100점을 넘을 수 없다), 가격 배점은 원문에 있을 것, 가격 항목은 하나까지, 합계·소계 줄이나 산식 줄을 항목으로 읽지 않았을 것.
 */
export function nuriUsable(s: EvalSheet): boolean {
  const items = s.items.filter((i) => i.max > 0);
  const total = items.reduce((a, i) => a + i.max, 0);
  // 공고 표는 틀리지 않는다고 본다: 합계가 100점에 맞지 않으면 구간 줄·머리글이 섞인 것이다
  if (items.length < 2 || Math.abs(total - 100) > 0.5) return false;
  // 가격 배점을 100점에서 나머지로 채운 표는 원문 합계가 아니다
  if (s.priceFilled) return false;
  // 공고문 문장(사업명 : …, 접수기간 : …)이나 긴 조건 문장을 항목으로 읽은 표. 항목 이름 가운데의 [2025년도 기준]·[보존제외] 같은 덧붙임은 표 칸 그대로라 둔다(2026-12-18)
  if (items.some((i) => /[:：〈<]|^\[|^[-–]|(는|은|을|를|이며|경우)$/.test(i.label) || i.label.length > 45 || /^(점\s*수|항\s*목|평\s*가|기\s*준|배\s*점|상\s*태)$/.test(i.label.trim()) || /^(그\s*외(\s|$)|(특급|고급|중급|초급)(\s*(이하|이상))?$)|「/.test(i.label.trim()))) return false;
  if (s.items.filter((i) => i.kind === "price").length > 1) return false;
  if (s.items.some((i) => /^(합\s*계|소\s*계|총\s*계|계)(\s|\d|$)/.test(i.label.trim()))) return false;
  return !s.items.some((i) => /[=＝]|^평점|^[o□■①-⑳]\s/.test(i.label));
}
