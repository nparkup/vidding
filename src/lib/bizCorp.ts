/**
 * 사업자정보설정에 저장한 기업 조회 결과 (사용자 요청 2026-12-08).
 * 마이페이지 사업자정보설정이 조회한 결과(국세청·나라장터·금융위원회·부정당제재·공공구매 확인서)를 회원별로 저장하고
 * (worker ?account=bizcorp, R2 bizcorp/{회원 ID}.json), 입찰점수 예측 1단계는 다시 조회하지 않고 이 값을 불러 쓴다.
 * 저장한 지 STALE_DAYS 가 지났으면 예측 화면이 새로 조회해 다시 저장한다 (부정당제재·사업자 상태가 바뀔 수 있어서).
 */
import { accountCall } from "./account";
import type { CorpLookup } from "./corpLookup";

export type SavedCorp = CorpLookup & { savedAt?: string };

export const STALE_DAYS = 30;

let memo: { bizno: string; p: Promise<SavedCorp | null> } | null = null;

/** 저장한 조회 결과 (없거나 다른 사업자번호면 null). 한 화면에서 여러 번 불러도 한 번만 받는다 */
export function loadSavedCorp(bizno: string): Promise<SavedCorp | null> {
  if (memo?.bizno === bizno) return memo.p;
  const p = accountCall<{ corp: SavedCorp | null }>("bizcorp")
    .then((j) => (j.corp && j.corp.bizno === bizno ? j.corp : null))
    .catch(() => null);
  memo = { bizno, p };
  return p;
}

/** 조회 결과 저장. 실패해도 화면은 조회 결과로 계속 쓴다 */
export async function saveCorp(corp: CorpLookup): Promise<SavedCorp | null> {
  if (!corp.corpName && !corp.nts?.registered) return null;
  try {
    const j = await accountCall<{ corp: SavedCorp }>("bizcorp", { corp });
    memo = { bizno: corp.bizno, p: Promise.resolve(j.corp) };
    return j.corp;
  } catch { return null; }
}

/** 활용신청 전인 자료(등록되지 않은 서비스키)는 다시 불러도 같은 결과라 일시 오류로 보지 않는다 */
const transient = (m: string) => !/등록되지 않은 서비스키/.test(m);

/** 출처 중 하나라도 조회에 실패한 결과 (일시 오류). 저장돼 있어도 다음에 다시 조회한다 */
export const hasLookupErrors = (c: CorpLookup) => Object.values(c.errors ?? {}).some(transient);

/**
 * 새로 조회한 결과에서 실패한 출처는 예전에 저장한 결과(그 출처는 성공한 값)로 채운다.
 * 공공데이터포털(apis.data.go.kr)이 잠깐 통째로 응답하지 않을 때(국세청만 되고 나머지 전부 실패, 2026-12-26·27 확인)
 * 다시 조회하거나 30일 지나 새로 조회하면서 멀쩡한 저장 결과를 오류로 덮어쓰지 않게 한다.
 */
export function mergeWithSaved(fresh: CorpLookup, saved: CorpLookup | null | undefined): CorpLookup {
  if (!saved || saved.bizno !== fresh.bizno || !hasLookupErrors(fresh)) return fresh;
  const out: CorpLookup = { ...fresh, errors: { ...fresh.errors }, certs: { ...fresh.certs } };
  const se = saved.errors ?? {};
  const take = (src: string, ok: boolean, apply: () => void) => {
    if (out.errors[src] && !se[src] && ok) { apply(); delete out.errors[src]; }
  };
  take("nts", !!saved.nts, () => { out.nts = saved.nts; });
  take("nara", true, () => { out.nara = saved.nara; });
  take("naraIndustry", !!out.nara && !!saved.nara && !saved.nara.industryError, () => {
    out.nara = { ...out.nara!, industries: saved.nara!.industries };
    delete out.nara.industryError;
  });
  take("fsc", true, () => { out.fsc = saved.fsc; if (!se.finance) { out.finance = saved.finance; delete out.errors.finance; } });
  take("finance", true, () => { out.finance = saved.finance; });
  take("sanction", saved.sanctions !== undefined, () => { out.sanctions = saved.sanctions; });
  take("disabledCert", saved.certs?.disabled !== undefined, () => { out.certs = { ...out.certs, disabled: saved.certs?.disabled }; });
  take("womenCert", saved.certs?.women !== undefined, () => { out.certs = { ...out.certs, women: saved.certs?.women }; });
  take("directProduction", saved.directProduction !== undefined, () => { out.directProduction = saved.directProduction; });
  out.corpName = out.nara?.corpName || out.fsc?.corpName || fresh.corpName || saved.corpName;
  out.ceoName = out.nara?.ceoName || out.fsc?.ceoName || fresh.ceoName || saved.ceoName;
  out.openedAt = out.nara?.openedAt || out.fsc?.establishedAt || fresh.openedAt || saved.openedAt;
  out.employees = out.nara?.employees ?? out.fsc?.employees ?? fresh.employees ?? saved.employees;
  return out;
}

/** 오래됐거나(30일) 일부 출처 조회에 실패한 저장 결과는 새로 조회한다 */
export const isStale = (c: SavedCorp) => !c.savedAt || Date.now() - Date.parse(c.savedAt) > STALE_DAYS * 86400e3 || hasLookupErrors(c);

/**
 * 나라장터·금융위원회에 없는 회사(신규 개인사업자 등)는 조회 결과에 상호가 없다.
 * 회원 자기 회사면 회원가입 때 등록한 회사명을 상호로 쓴다.
 */
export const withCompanyName = <T extends CorpLookup>(c: T, company?: string): T =>
  c.corpName || !company?.trim() ? c : { ...c, corpName: company.trim() };

export const savedDate = (c: SavedCorp) =>
  c.savedAt ? new Date(c.savedAt).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Seoul" }) : "";
