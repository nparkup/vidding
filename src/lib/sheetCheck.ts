import { CREDIT_GRADES, type EvalItem, type EvalSheet, type ItemKind, type ScoreBand } from "./evalscore";

/**
 * 공고 원문 배점표 해석 점검 (사용자 요청 2026-12-15: 배점표 해석 검증).
 * - sheetIssues: 규칙으로 바로 보이는 해석 오류를 찾는다 (등급 빠짐·순서 뒤집힘, 구간 단위 어긋남, 깨진 항목명 등).
 *   예) R26BK01872791 신용등급 병합 칸(AA0 0점), 건수 기준 실적을 % 로 계산(2303%).
 * - applySheetPatches: 중계 서버(worker/corp-lookup ?sheetverify)가 원문 본문과 맞춰 본 고칠 점을 평가표에 반영한다.
 *   고칠 점은 서버가 원문 확인을 거친 것만 오며, 배점(max)·항목 수는 바꾸지 않는다.
 * 화면 문구에는 AI를 언급하지 않는다 ('배점표 확인').
 */

export interface SheetIssue { id: string; text: string }

/** 서버가 돌려주는 항목 한 개의 고칠 점 */
export interface SheetPatch {
  id: string;
  /** 무엇이 틀렸는지 (화면 메모) */
  why: string;
  kind?: ItemKind;
  label?: string;
  /** 신용등급 표: 등급마다 점수 (CREDIT_GRADES 모두). missing: 등급 확인서가 없을 때 점수 (-1 이면 최저등급 점수) */
  grades?: { points: Record<string, number>; missing: number };
  /** 구간 표 전체 (등급이 아닌 구간: 실적 %·건수, 인원, 업력) */
  bands?: ScoreBand[];
}

/** 평가표 해석 확인을 마쳤다는 표시 (EvalSheet.checked) 의 판 */
export const SHEET_CHECK_MARK = 1;

const gradeName = (i: number | undefined) => (i === undefined ? "?" : CREDIT_GRADES[i] ?? "?");

function gradeIssues(it: EvalItem, bands: ScoreBand[]): string[] {
  const out: string[] = [];
  const n = CREDIT_GRADES.length;
  const points: (number | undefined)[] = new Array(n).fill(undefined);
  for (const b of bands) for (let g = b.best ?? 0; g <= Math.min(n - 1, b.worst ?? n - 1); g++) if (points[g] === undefined) points[g] = b.points;
  const missing = points.map((p, g) => (p === undefined ? g : -1)).filter((g) => g >= 0);
  const lastKnown = points.reduce<number>((a, p, g) => (p !== undefined ? g : a), -1);
  const gaps = missing.filter((g) => g < lastKnown);
  if (gaps.length) out.push(`${gradeName(gaps[0])}${gaps.length > 1 ? `~${gradeName(gaps[gaps.length - 1])}` : ""} 등급의 점수가 표에서 비어 있습니다 (병합 칸일 수 있음)`);
  if (lastKnown >= 0 && lastKnown < n - 1) out.push(`${gradeName(lastKnown + 1)} 이하 등급의 점수가 표에 없어 0점으로 계산됩니다`);
  for (let g = 1; g < n; g++) {
    const a = points[g - 1], b = points[g];
    if (a !== undefined && b !== undefined && b > a + 1e-6) { out.push(`낮은 등급(${gradeName(g)})이 높은 등급(${gradeName(g - 1)})보다 점수가 높습니다`); break; }
  }
  if (it.max > 0 && !bands.some((b) => Math.abs(b.points - it.max) < 0.01)) out.push(`배점 ${it.max}점을 받는 등급 구간이 없습니다`);
  return out;
}

function numberIssues(it: EvalItem, bands: ScoreBand[]): string[] {
  const out: string[] = [];
  const sorted = [...bands].sort((a, b) => a.min - b.min);
  for (let i = 1; i < sorted.length; i++) if (sorted[i].points + 1e-6 < sorted[i - 1].points) { out.push(`구간 값이 클수록 점수가 낮아지는 표로 읽혔습니다 ('${sorted[i].cond}')`); break; }
  const low = sorted[0];
  if (low && low.min > 0 && /(이하|미만|없음|외)/.test(low.cond)) out.push(`가장 낮은 구간 '${low.cond}'의 시작 값이 ${low.min}로 읽혀 그 아래 값은 0점이 됩니다`);
  const units = new Set(bands.map((b) => b.unit));
  if (units.size > 1) out.push("한 항목의 구간 단위가 섞여 있습니다");
  const text = bands.map((b) => b.cond).join(" ");
  if (it.kind === "performance") {
    if (bands[0].unit === "%" && /\d\s*(건|개)\s*(이상|이하|미만|~)/.test(text) && !/\d\s*%/.test(text)) out.push("건수로 평가하는 실적인데 금액 비율(%)로 계산됩니다");
    if (bands[0].unit === "건" && /\d\s*%/.test(text) && !/\d\s*(건|개)/.test(text)) out.push("금액 비율(%)로 평가하는 실적인데 건수로 계산됩니다");
  }
  if (it.max > 0 && !bands.some((b) => Math.abs(b.points - it.max) < 0.01)) out.push(`배점 ${it.max}점을 받는 구간이 없습니다`);
  return out;
}

/** 규칙으로 보이는 해석 오류. 원문 배점표(source extracted)일 때만 본다 */
export function sheetIssues(sheet: EvalSheet): SheetIssue[] {
  if (sheet.source !== "extracted") return [];
  const out: SheetIssue[] = [];
  for (const it of sheet.items) {
    const add = (text: string) => out.push({ id: it.id, text });
    const label = it.label.trim();
    if (/^[\d.\s점수()]+$/.test(label) || /^점\s*수/.test(label) || /…{2,}|\.{4,}|·{4,}/.test(label) || /제\s*\d+\s*조/.test(label)) add(`항목 이름 '${label}'이 평가항목이 아닌 글 조각으로 보입니다`);
    if (it.bands?.length) {
      const bands = it.bands;
      if (bands[0].unit === "grade") gradeIssues(it, bands).forEach(add);
      // 점수에 쓰는 구간만 본다 (그 밖의 정량 항목은 거리처럼 값이 작을수록 높은 표도 있고, 준비 수준으로 계산한다)
      else if (["performance", "staff", "years"].includes(it.kind)) numberIssues(it, bands).forEach(add);
      if (bands.some((b) => b.points > it.max + 0.01)) add("배점보다 큰 구간 점수가 있습니다");
    }
    if (it.lookup?.of === "credit") {
      const pts = CREDIT_GRADES.map((g) => it.lookup!.points[g]);
      for (let g = 1; g < pts.length; g++) if (pts[g] !== undefined && pts[g - 1] !== undefined && pts[g]! > pts[g - 1]! + 1e-6) { add("등급표에서 낮은 등급이 더 높은 점수입니다"); break; }
    }
    if (it.kind === "plan" && /정성/.test(`${it.group} ${it.label}`)) add("정성평가 항목인데 서류만 내면 만점인 항목으로 분류됐습니다");
    if (it.kind === "credit" && it.max > 0 && !it.bands?.length && !it.lookup) add("신용등급 구간을 읽지 못해 금액대 표준 비율로 추정합니다");
    if (it.kind === "performance" && it.max > 0 && !it.bands?.length && !it.perfLinear) add("실적 점수 구간을 읽지 못해 표준 비율로 추정합니다");
  }
  return out;
}

/** 서버가 확인한 고칠 점을 평가표에 반영한다. 배점·항목 수는 그대로, 고친 항목은 메모로 남긴다 */
export function applySheetPatches(sheet: EvalSheet, patches: SheetPatch[]): EvalSheet {
  const byId = new Map(patches.map((p) => [p.id, p]));
  const fixed: string[] = [];
  const items = sheet.items.map((it) => {
    const p = byId.get(it.id);
    if (!p) return it;
    const next: EvalItem = { ...it };
    if (p.kind) next.kind = p.kind;
    if (p.label) next.label = p.label;
    if (p.grades && next.kind === "credit") {
      next.lookup = { of: "credit", points: p.grades.points, missing: p.grades.missing, notice: true };
      next.bands = undefined;
    } else if (p.bands?.length) {
      next.bands = p.bands;
      next.lookup = undefined;
    }
    fixed.push(`${next.label}: ${p.why}`);
    return next;
  });
  const notes = fixed.length ? [...sheet.notes, `배점표 확인: 원문 표와 맞춰 ${fixed.length}개 항목을 바로잡았습니다 (${fixed.join(" / ").slice(0, 300)})`] : sheet.notes;
  return { ...sheet, items, notes, checked: SHEET_CHECK_MARK };
}

/** 확인할 수 없을 때(서버 오류 등) 규칙 점검 결과를 메모로만 남긴다 */
export function noteIssues(sheet: EvalSheet, issues: SheetIssue[]): EvalSheet {
  if (!issues.length) return { ...sheet, checked: SHEET_CHECK_MARK };
  const names = new Map(sheet.items.map((i) => [i.id, i.label]));
  const text = issues.map((i) => `${names.get(i.id) ?? ""}: ${i.text}`).join(" / ").slice(0, 300);
  return { ...sheet, notes: [...sheet.notes, `배점표 확인 필요: ${text}`], checked: SHEET_CHECK_MARK };
}
