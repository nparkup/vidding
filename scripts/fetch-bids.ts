/**
 * 나라장터 공고를 받아 JSON 파일로 저장 (GitHub Actions 정적 빌드용).
 * 사용: DATA_GO_KR_SERVICE_KEY=... npx tsx --conditions=react-server scripts/fetch-bids.ts data/bids.json
 * 키가 없으면 목업 데이터를 저장한다. 키가 있는데 수집에 실패하면 종료 코드 1 (이전 배포 유지).
 */
import { appendFileSync, closeSync, mkdirSync, openSync, writeFileSync, writeSync } from "fs";
// 공공데이터포털 호출 수 (관리자 화면 API 사용량). 다른 모듈보다 먼저 불러 전역 fetch를 감싼다
import { flushApiCounts } from "./apiCounter";
import { dirname, join } from "path";
import { buildMockBids } from "../src/lib/mock/bids";
import { fetchAllBidsWithChanges, hasServiceKey } from "../src/lib/nara/client";
import { waitForDataGoKr } from "../src/lib/net/retry";
import { dayCacheFull, dayCacheFullAt, dayCacheStats, markDayCacheFull } from "../src/lib/nara/dayCache";
import { NARA_APIS } from "../src/lib/nara/endpoints";
import type { NoticeChange } from "../src/lib/noticeChanges";
import { fetchAttachmentsBulk } from "../src/lib/nara/corp";
import { extractSheetsForBids, textCacheKey } from "../src/lib/nara/docExtract";
import { fetchPreSpecFileIndex, preSpecAttachments } from "../src/lib/nara/preSpecFiles";
import { fetchQualBulk } from "../src/lib/nara/qualification";
import { g2bAgencyRegions, namedRegion } from "../src/lib/regionGuess";
import { agencyDirectory, fillG2bRegions } from "../src/lib/nara/agencyRegionFill";
import { applyIndustryLaws, fetchIndustryLaws, writeIndustryCodes, type IndustryLawTable } from "../src/lib/nara/industryLaw";
import { fetchNuriBids, rateStats as nuriRateStats } from "../src/lib/nara/nuri";
import { extractNuriSheets } from "../src/lib/nara/nuriSheets";
import { accumulateNuriResults } from "./awards/nuriStore";
import type { NuriBidsFile, NuriDocs } from "../src/lib/nuri";
import { fetchD2bBids } from "../src/lib/nara/d2b";
import type { D2bBidsFile } from "../src/lib/d2b";
import { usableLwlt, tableCheck } from "../src/lib/criteria";
import { learnedLwlt, lwltKey } from "../src/lib/awards/lwltTable";
import { jointAllowed } from "../src/lib/noticeInfo";
import { buildAwardStats } from "../src/lib/nara/awardStats";
import { awardAnalysesFromR2, logPredictions, lwltTableFromR2, awardStatsFromR2, recentNoticeClasses, awardMeta, aptMeta, rateTableFromR2, agencySummariesFromR2, industrySummariesFromR2, recentAwardsFromR2, uploadAssessShards } from "./awards/forBuild";
import type { AwardCount } from "../src/lib/awards/format";
import { buildRateRows, type RateTable } from "../src/lib/rateTable";
import { makeAiInputs } from "./aiSheets";
import { fetchPreSpecs } from "../src/lib/nara/preSpec";
import { attachAptFileNames, attachAptNoticeMonths, attachPriors, COMPARABLE, fetchAptAwards, fetchAptEntrants, fetchAptInfo, fetchAptNoticesAll, fetchAptPrivateContracts, type AptAward, type AptEntrants } from "../src/lib/kapt/client";
import { attachRefBases, refInfoCodes } from "../src/lib/kapt/refBase";
import { loadEntrants, toEntrants } from "./awards/aptEntrantsStore";
import { loadAptBids } from "./awards/aptBiddersStore";
import { aptAnalysis, d2bAnalysis, nuriAnalysis, type SrcAnalysisData } from "../src/lib/nara/srcAnalysis";
import { aptChanges } from "../src/lib/kapt/changes";
import type { AptBidsFile } from "../src/lib/apt";
import { buildAptPriceModel } from "../src/lib/aptPrice";
import { attachAptHistory } from "../src/lib/kapt/history";
import { aptScorecard, d2bScorecard, nuriScorecard, SRC_CUTOFF_DAYS, srcScoreLog, srcWindow, type SrcScore, type SrcScorecard } from "../src/lib/srcScorecard";
import { fetchOrderPlans } from "../src/lib/nara/orderPlan";
import { fetchContracts } from "../src/lib/nara/contract";
import { linkPlansToBids } from "../src/lib/orderPlans";
import { makeTextCache } from "./attachCache";
import type { BidAttachment } from "../src/lib/types";

// pdf.js 는 깨진 글꼴이 든 PDF에서 글꼴 미리 읽기 실패(FormatError)를 아무도 기다리지 않는 promise로 던진다.
// 그 PDF 본문만 못 읽으면 될 일인데 Node가 빌드 전체를 멈추므로, pdf.js 오류는 경고만 남기고 넘어간다 (다른 오류는 그대로 멈춘다)
let pdfRejections = 0;
process.on("unhandledRejection", (reason) => {
  const name = (reason as { name?: string } | null)?.name ?? "";
  const msg = String((reason as { message?: unknown } | null)?.message ?? reason);
  if (/^(FormatError|InvalidPDFException|UnknownErrorException|PasswordException|MissingPDFException|AbortException)$/.test(name) || /^(FormatError|InvalidPDFException):/.test(msg)) {
    if (pdfRejections++ < 5) console.warn(`PDF 읽기 경고(빌드는 계속): ${name || "Error"}: ${msg}`);
    return;
  }
  throw reason;
});

/**
 * 공동주택(아파트) 입찰 (/apt-bids): 국토교통부 공동주택 입찰공고·입찰결과공지. 실패해도 배포는 계속.
 * 나라장터 자료와 상관없고 대부분 K-apt 응답을 기다리는 시간이라, 나라장터 수집과 함께 돌린다 (빌드 시간 단축)
 */
async function collectApt(): Promise<{ aptBids?: AptBidsFile; aptChangeItems: NoticeChange[]; aptAn?: SrcAnalysisData["apt"]; aptScore?: SrcScore }> {
  let aptBids: AptBidsFile | undefined;
  let aptScore: SrcScore | undefined;
  let aptAn: SrcAnalysisData["apt"];
  const aptChangeItems: NoticeChange[] = [];
  try {
    const notices = await fetchAptNoticesAll();
    const items = notices.open;
    // 정정·취소 (공고명 수정 표시 + 같은 공고번호의 변경). 나라장터 정정·취소 목록에 출처 '공동주택'으로 더한다
    try {
      const ac = aptChanges(notices.all, items, notices.complete);
      aptChangeItems.push(...ac.items);
      console.log(ac.log);
    } catch (e) {
      console.warn("공동주택 정정·취소 건너뜀:", e instanceof Error ? e.message : e);
    }
    let awards = 0, privates = 0, priors = 0;
    const prev: AptAward[] = [];
    try {
      const a = await fetchAptAwards();
      awards = a.length;
      prev.push(...a);
    } catch (e) {
      console.warn("공동주택 낙찰 결과 건너뜀:", e instanceof Error ? e.message : e);
    }
    try {
      const pc = await fetchAptPrivateContracts(items.filter((b) => COMPARABLE.includes(b.category)).map((b) => b.aptCode));
      privates = pc.items.length;
      prev.push(...pc.items);
      console.log(`공동주택 수의계약: 단지 ${pc.asked.toLocaleString()}곳 조회·${pc.cached.toLocaleString()}곳 캐시, 최근 3개 연도 ${privates.toLocaleString()}건`);
    } catch (e) {
      console.warn("공동주택 수의계약 건너뜀:", e instanceof Error ? e.message : e);
    }
    priors = attachPriors(items, prev);
    // 같은 단지 직전 계약이 없는 공고: 같은 지역·비슷한 세대수 단지의 최근 낙찰로 기준 금액 (src/lib/kapt/refBase.ts)
    try {
      const info = await fetchAptInfo(refInfoCodes(items, prev));
      const r = attachRefBases(items, prev, info.map);
      const hh = [...info.map.values()].filter((v) => v.hh).length;
      console.log(`공동주택 기준 금액(직전 계약 없음): 공고 ${r.attached.toLocaleString()}건 (세대수 기준 ${r.byHousehold.toLocaleString()}건), 단지 세대수 ${hh.toLocaleString()}곳 (이번 조회 ${info.asked}곳·캐시 ${info.cached}곳${info.failed ? `·실패 ${info.failed}곳 (${info.error})` : ""})`);
    } catch (e) {
      console.warn("공동주택 기준 금액 건너뜀:", e instanceof Error ? e.message : e);
    }
    try {
      const fn = await attachAptFileNames(items);
      console.log(`공동주택 첨부 파일명: 공고 ${fn.named.toLocaleString()}건, 이번 조회 ${fn.asked.toLocaleString()}개·실패 ${fn.failed}개`);
    } catch (e) {
      console.warn("공동주택 첨부 파일명 건너뜀:", e instanceof Error ? e.message : e);
    }
    // 이번 계약기간: 공고 내용 → 공고문 첨부 (예측 업종만, 직전 계약과 기간이 다르면 예상 금액을 맞춘다)
    try {
      const nm = await attachAptNoticeMonths(items, (b) => COMPARABLE.includes(b.category));
      console.log(`공동주택 이번 계약기간: 공고 내용 ${nm.content}건·공고문 첨부 ${nm.file}건 (이번에 첨부 읽은 공고 ${nm.asked}건, 실패 ${nm.failed}건)`);
    } catch (e) {
      console.warn("공동주택 이번 계약기간 건너뜀:", e instanceof Error ? e.message : e);
    }
    // 낙찰 결과로 본 예측 (아파트 예측): 같은 단지 지난 계약·비슷한 낙찰·응찰 업체 수·참가 예상 기업
    // 응찰 업체 채우기 작업(.github/workflows/apt-entrants.yml)이 R2에 모아 둔 것 (업체별 최근 낙찰금액·입찰 분석에 쓴다)
    const stored = new Map<string, AptEntrants>();
    try { for (const [no, v] of Object.entries(await loadEntrants())) stored.set(no, toEntrants(v)); } catch (e) { console.warn("공동주택 응찰 업체 저장소 읽기 실패:", e instanceof Error ? e.message : e); }
    // K-apt 공개 화면에서 모은 응찰금액·평가점수·계약기간 (.github/workflows/apt-bidders.yml). 응찰 업체 전원이 있어 API 이름 목록보다 먼저 쓴다
    try {
      const y = new Date(Date.now() + 9 * 3600e3).getUTCFullYear();
      const sb = await loadAptBids([y - 3, y - 2, y - 1, y]);
      for (const [no, v] of sb.map) stored.set(no, v);
      console.log(`공동주택 응찰 금액(공개 화면): ${sb.read.join("·") || "없음"}년 ${sb.total.toLocaleString()}건 중 응찰 업체 있는 ${sb.map.size.toLocaleString()}건`);
    } catch (e) { console.warn("공동주택 응찰 금액 저장소 읽기 실패:", e instanceof Error ? e.message : e); }
    try {
      const h = await attachAptHistory(items, prev, stored);
      console.log(`공동주택 낙찰 결과로 본 예측: 공고 ${h.attached.toLocaleString()}건, 응찰업체 조회 ${h.asked.toLocaleString()}건·캐시 ${h.cached.toLocaleString()}건${h.failed ? `·실패 ${h.failed}건 (${h.error})` : ""}`);
    } catch (e) {
      console.warn("공동주택 낙찰 결과로 본 예측 건너뜀:", e instanceof Error ? e.message : e);
    }
    // 입찰 분석 출처 선택(공동주택): 최근 3개 연도 낙찰 + 응찰 업체. 응찰 업체는 최근 낙찰부터 빌드마다 조금씩 더 묻는다 (나머지는 캐시)
    try {
      const won = prev.filter((a) => a.prior.via === "낙찰" && a.prior.closedAt).sort((a, b) => (b.prior.closedAt ?? "").localeCompare(a.prior.closedAt ?? ""));
      const en = await fetchAptEntrants(won.map((a) => a.no), 600, 90_000);
      // 응찰 업체 채우기 작업(.github/workflows/apt-entrants.yml)이 R2에 모아 둔 것을 더한다
      let fromR2 = 0;
      for (const [no, v] of stored) if (!en.map.has(no) || v.bids) { en.map.set(no, v); fromR2++; }
      if (fromR2) console.log(`공동주택 응찰 업체 저장소에서 ${fromR2.toLocaleString()}건 더함`);
      aptAn = aptAnalysis(won, en.map);
      console.log(`입찰 분석(공동주택): 낙찰 ${aptAn.summary.total.toLocaleString()}건, 단지 ${aptAn.summary.agencies.length.toLocaleString()}곳, 응찰 업체 있는 낙찰 ${aptAn.summary.withEntrants.toLocaleString()}건 (이번 조회 ${en.asked}건·실패 ${en.failed}건${en.error ? ` — ${en.error.slice(0, 120)}` : ""}), 업체 ${aptAn.summary.corps.length.toLocaleString()}곳`);
    } catch (e) {
      console.warn("입찰 분석(공동주택) 건너뜀:", e instanceof Error ? e.message : e);
    }
    // 입찰가격 예측: 지난해까지의 (직전 계약 → 다음 낙찰) 짝으로 비율을 만들고 올해 낙찰로 맞춰 본다
    const pricing = prev.length ? buildAptPriceModel(prev, `${new Date(Date.now() + 9 * 3600e3).getUTCFullYear()}-01-01`) : undefined;
    if (pricing) console.log(`공동주택 입찰가격 방식: ${Object.entries(pricing.byCat).map(([k, v]) => `${k} ${v.method}${v.method === "최저임금" ? `×${v.mw}` : ` ${v.center ?? v.median}`}`).join(", ")} · 모든 짝 5% 안 ${((pricing.check.every?.within5 ?? 0) * 100).toFixed(1)}%`);
    if (pricing) console.log(`공동주택 입찰가격 예측: 짝 ${pricing.pairs.toLocaleString()}개, 검증 ${pricing.check.all.n.toLocaleString()}건 구간 적중 ${(pricing.check.all.inRange * 100).toFixed(1)}%, 3% 안 ${((pricing.check.all.within3 ?? 0) * 100).toFixed(1)}% (직전 금액 그대로 ${((pricing.check.all.naive3 ?? 0) * 100).toFixed(1)}%), 10% 안 ${(pricing.check.all.within10 * 100).toFixed(1)}% (직전 금액 그대로 ${(pricing.check.all.naive10 * 100).toFixed(1)}%), 오차 가운데값 ${(pricing.check.all.medianError * 100).toFixed(1)}%, 분야별 3% 안 ${Object.entries(pricing.check.byCat).map(([k, c]) => `${k} ${((c.within3 ?? 0) * 100).toFixed(0)}%(직전 ${((c.naive3 ?? 0) * 100).toFixed(0)}%)·10% 안 ${(c.within10 * 100).toFixed(0)}%(직전 ${(c.naive10 * 100).toFixed(0)}%)/${c.n}`).join(' ')}`);
    // 예측 성적표(/accuracy): 지난 8주 낙찰을 그 앞 자료만으로 예측해 맞춰 본다
    try { aptScore = aptScorecard(prev, srcWindow()); console.log(srcScoreLog("공동주택", aptScore)); } catch (e) { console.warn("공동주택 성적표 건너뜀:", e instanceof Error ? e.message : e); }
    aptBids = { builtAt: new Date().toISOString(), items, awards, privates, pricing };
    const by = (k: string) => items.filter((b) => b.category === k).length;
    console.log(`공동주택 입찰: 진행 중 ${items.length.toLocaleString()}건 (청소 ${by("청소")}, 경비 ${by("경비")}, 소독 ${by("소독")}, 위탁관리 ${by("주택관리(위탁)")}, 공사 ${by("공사")}), 낙찰 ${awards.toLocaleString()}건·수의계약 ${privates.toLocaleString()}건 중 직전 계약 붙인 공고 ${priors}건`);
  } catch (e) {
    console.warn("공동주택 입찰 건너뜀:", e instanceof Error ? e.message : e);
  }
  return { aptBids, aptChangeItems, aptAn, aptScore };
}

async function main() {
  const out = process.argv[2] ?? "data/bids.json";
  mkdirSync(dirname(out), { recursive: true });
  const syncedAt = new Date().toISOString();
  if (!hasServiceKey()) {
    writeFileSync(out, JSON.stringify({ items: buildMockBids(), syncedAt, source: "mock" }));
    console.log("서비스키 없음: 목업 공고 저장");
    return;
  }
  // 공공데이터포털 연결이 잠깐 끊긴 때 시작하면 첫 호출에서 빌드 전체가 실패한다: 돌아올 때까지 조금 기다린다
  // 러너(IP)에 따라 연결이 안 되는 때가 있어 오래 기다리지 않고, 워크플로가 새 러너로 다시 돌린다 (pages.yml unreachable)
  if (!(await waitForDataGoKr(3 * 60_000))) {
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "unreachable=1\n");
    throw new Error("공공데이터포털에 연결되지 않습니다 (새 러너로 다시 실행하거나 다음 정기 배포 때 받습니다)");
  }
  const full = dayCacheFull();
  const fullAt = dayCacheFullAt();
  console.log(full ? "공고 목록: 전체 받기 (60일 모두 새로 받음)" : `공고 목록: 증분 받기 (오늘·어제와 바뀔 수 있는 날만, 마지막 전체 받기 ${fullAt ? new Date(fullAt + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ") + " KST" : "?"})`);
  // 공동주택은 나라장터와 상관없어 먼저 띄워 두고 함께 돌린다
  const aptPromise = collectApt();
  const { bids: items, changes } = await fetchAllBidsWithChanges();
  if (items.length === 0) throw new Error("수집된 공고가 0건입니다");
  const std = dayCacheStats("std");
  console.log(`공고 목록: 새로 받은 날 ${std.fresh}일, 캐시 쓴 날 ${std.cached}일, 진행 중 공고 ${items.length.toLocaleString()}건`);
  console.log(`정정·취소: 최근 정정 ${changes.filter((c) => c.kind === "정정").length}건(바뀐 항목 비교 ${changes.filter((c) => c.fields.length).length}건), 취소 ${changes.filter((c) => c.kind === "취소").length}건`);
  // 첨부파일(평가점수 예측용)은 입찰공고정보서비스 승인이 필요하다. 실패해도 공고 배포는 계속한다
  let attachments = {};
  // 첨부 목록을 받을 때 같은 목록 원본(업종제한 여부·지역제한 기준·자격 등록 마감)을 참가자격 수집에 넘긴다
  const listItems = new Map<string, { item: Record<string, string | undefined>; day: string }>();
  try {
    attachments = await fetchAttachmentsBulk(new Set(items.map((b) => b.id)), undefined, (id, item, day) => {
      const prev = listItems.get(id);
      if (!prev || prev.day < day) listItems.set(id, { item, day });
    });
    const ad = ["serviceList", "constructionList", "goodsList"].map((k) => dayCacheStats(`attach-${(NARA_APIS.find((x) => x.key === "bidPublic")!.operations as Record<string, string>)[k]}`));
    console.log(`첨부파일 목록 ${Object.keys(attachments).length}건 (새로 받은 날·업무 ${ad.reduce((x, y) => x + y.fresh, 0)}개, 캐시 ${ad.reduce((x, y) => x + y.cached, 0)}개)`);
    // 전체 받기가 끝까지 성공했으면 표시를 남겨 다음 20시간은 증분으로 받는다
    if (full) markDayCacheFull();
  } catch (e) {
    console.warn("첨부파일 목록 수집 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 사전규격 규격서: 제안요청서·평가기준을 사전규격에만 올린 공고가 있어, 평가 구조가 있는 공고(적격심사·협상)는 사전규격 규격서도 첨부 뒤에 붙여 읽는다. 실패해도 배포는 계속
  try {
    const methods = new Map(items.map((b) => [b.id, b.contractMethod]));
    const want = [...listItems.entries()].filter(([id, v]) => v.item.bfSpecRgstNo && /^(적격심사|협상에 의한 계약)$/.test(methods.get(id) ?? ""));
    if (want.length) {
      const r = await fetchPreSpecFileIndex({ cacheDir: process.env.AWARD_CACHE_DIR ? `${process.env.AWARD_CACHE_DIR}/prespec-files` : ".cache/award/prespec-files" });
      let n = 0, files = 0;
      const att = attachments as Record<string, BidAttachment[]>;
      for (const [id, v] of want) {
        const pre = preSpecAttachments(v.item.bfSpecRgstNo, r.index);
        if (!pre.length) continue;
        att[id] = [...(att[id] ?? []), ...pre];
        n++;
        files += pre.length;
      }
      console.log(`사전규격 규격서: 사전규격 번호가 있는 적격·협상 공고 ${want.length}건 중 ${n}건에 규격서 ${files}개를 붙임 (사전규격 목록 ${r.index.size.toLocaleString()}건, 이번 호출 ${r.fetched}회, 실패 ${r.failed}회)`);
    }
  } catch (e) {
    console.warn("사전규격 규격서 붙이기 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 입찰 참가자격(업종 제한·참가지역): 사업자번호 조회 때 공고별로 가능/불가/확인 필요를 판정하는 데 쓴다. 실패해도 배포는 계속
  let quals: Awaited<ReturnType<typeof fetchQualBulk>>["quals"] = {};
  if (listItems.size) {
    try {
      const r = await fetchQualBulk(listItems, { cacheDir: process.env.AWARD_CACHE_DIR ? `${process.env.AWARD_CACHE_DIR}/qual` : ".cache/award/qual" });
      quals = r.quals;
      const s = r.stats;
      console.log(`참가자격: 공고 ${s.bids}건, 업종 제한 ${s.licenseLimited}건, 지역 제한 ${s.regionLimited}건, 자료 없음 ${s.unknown}건 (이번 호출 ${s.fetched}일분, 실패 ${s.failedDays}일분)`);
      // 낙찰하한율: 개방표준 목록에는 없어 임시값을 넣어 두었다. 입찰공고정보서비스의 공고 값으로 바꾼다
      let fixed = 0;
      for (const bid of items) {
        const v = usableLwlt(r.quals[bid.id]?.basis?.lwlt);
        if (v !== undefined && bid.lowerLimitRate !== v) { bid.lowerLimitRate = v; fixed++; }
      }
      console.log(`낙찰하한율: 공고 값으로 ${fixed}건 바꿈`);
      // 공고에 하한율이 없는 적격심사: 임시값 대신 최근 낙찰 자료로 만든 낙찰방법 이름별 하한율 (src/lib/awards/lwltTable.ts)
      try {
        const lt = await lwltTableFromR2();
        let none = 0, filled = 0;
        for (const bid of items) {
          const basis = r.quals[bid.id]?.basis;
          if (bid.contractMethod !== "적격심사" || usableLwlt(basis?.lwlt) !== undefined) continue;
          none++;
          if (!lt || !basis?.method) continue;
          const chk = tableCheck(bid, basis);
          const v = learnedLwlt(lt, chk.kind, lwltKey(bid.bizType ?? "용역", basis.method.split(" / ").pop() ?? basis.method, chk.lowerLimit), chk.lowerLimit);
          if (v !== undefined && bid.lowerLimitRate !== v) { bid.lowerLimitRate = v; filled++; }
        }
        console.log(`낙찰하한율: 공고 값이 없는 적격심사 ${none}건 중 ${filled}건을 최근 낙찰 자료 값으로 바꿈`);
      } catch (e) {
        console.warn("낙찰하한율 표 건너뜀:", e instanceof Error ? e.message : e);
      }
      // 업종 제한 코드 (참가 예상 기업 자격 거르기, scripts/awards/collect.ts buildNeighbors)
      let lg = 0;
      for (const bid of items) {
        const gs = r.quals[bid.id]?.licenseGroups ?? [];
        const codes = gs.map((g) => g.map((q) => [q.code, ...q.alt.map((a) => a.code)].filter(Boolean))).filter((g) => g.length && g.every((q) => q.length));
        if (codes.length) { bid.licGroups = codes; lg++; }
      }
      console.log(`업종 제한 코드: ${lg}건`);
      // 공동도급: 개방표준의 공동계약 여부(cmmnCntrctYn)는 '공동수급불허' 공고에도 Y 로 오는 일이 있어 공동수급 방식으로 바로잡는다
      let joint = 0;
      for (const bid of items) {
        const ok = jointAllowed(r.quals[bid.id]?.info?.jointMethod);
        if (ok !== undefined && bid.jointContract !== ok) { bid.jointContract = ok; joint++; }
      }
      console.log(`공동도급: 공동수급 방식으로 ${joint}건 바꿈, 기초금액 공개 ${s.withBase}건${s.baseFailedDays ? ` (기초금액 조회 실패 ${s.baseFailedDays}일분)` : ""}`);
    } catch (e) {
      console.warn("참가자격 수집 건너뜀:", e instanceof Error ? e.message : e);
    }
  }
  // 업종 및 근거법규: 제한 업종마다 근거법령을 붙이고, 그 업종을 포함하는 업종(예: 토목건축공사업 → 건축공사업)을 허용업종에 더한다. 실패해도 배포는 계속
  let laws: IndustryLawTable | undefined;
  try { laws = await fetchIndustryLaws(); } catch (e) { console.warn("업종 근거법규 받기 실패:", e instanceof Error ? e.message : e); }
  // 화면의 업종코드 옆 업종명 표 (src/lib/industryCodes.json) 를 새 자료로 바꿔 이번 빌드에 넣는다
  if (laws) { try { const n = writeIndustryCodes(laws); if (n) console.log(`업종코드 표: ${n.toLocaleString()}개`); } catch (e) { console.warn("업종코드 표 쓰기 실패:", e instanceof Error ? e.message : e); } }
  if (Object.keys(quals).length && laws) {
    try {
      const t = laws;
      const r = applyIndustryLaws(quals, t);
      console.log(`업종 근거법규: 업종 ${Object.keys(t.laws).length.toLocaleString()}개(포함 관계 ${Object.values(t.includedBy).flat().length}개), 공고 제한 업종 ${r.reqs.toLocaleString()}개 중 근거법령 ${r.withLaw.toLocaleString()}개, 포함 업종으로 더한 허용업종 ${r.added.toLocaleString()}개`);
    } catch (e) {
      console.warn("업종 근거법규 건너뜀:", e instanceof Error ? e.message : e);
    }
  }
  // 첨부를 내려받아 평가표를 미리 추출 (평가점수 예측이 공고 선택만으로 원문 배점을 쓰도록). 실패해도 배포는 계속
  let sheets: Awaited<ReturnType<typeof extractSheetsForBids>>["sheets"] = {};
  // 규칙 파서가 쓸 수 있는 배점표를 못 읽은 공고는 평가 관련 본문을 AI 판독 입력으로 남긴다 (공고를 고를 때 중계 서버가 읽는다)
  const ai = makeAiInputs(quals);
  // 첨부는 모두 읽는다(같은 파일명은 하나만). 읽은 본문은 캐시에 남겨 다음 빌드는 새 첨부만 받는다 (누리장터 첨부도 같은 캐시, 정리는 누리장터 뒤에)
  const textCache = makeTextCache();
  let textPruneReady = false;
  try {
    const r = await extractSheetsForBids(items, attachments, { collect: ai.collect, textCache, budgetMs: 10 * 60_000, estimatedOf: (b) => quals[b.id]?.basis?.presmpt });
    sheets = r.sheets;
    textPruneReady = true;
    console.log(`평가표 추출: 대상 ${r.stats.bids}건 중 ${r.stats.done}건 읽음, 파일 ${r.stats.files}개(캐시 ${r.stats.cached}, 새로 받음 ${textCache.stats().added}, 실패 ${r.stats.downloadFailed}), 배점표 ${r.stats.found}건, 공고 기준 문장 ${r.stats.notice}건${r.stats.timedOut ? ", 시간 한도로 남은 공고는 다음 빌드에서 (화면에서 고르면 그 자리에서 읽음)" : ""}`);
  } catch (e) {
    console.warn("평가표 추출 건너뜀:", e instanceof Error ? e.message : e);
  }
  for (const [id, input] of Object.entries(ai.inputs)) sheets[id] = { ...sheets[id], ai: input };
  const aiChars = Object.values(ai.inputs).reduce((a, i) => a + i.text.length, 0);
  console.log(`AI 판독 입력: ${Object.keys(ai.inputs).length}건 (본문 합계 ${aiChars.toLocaleString()}자)`);
  // 예상 최저 경쟁 투찰률 통계. 낙찰 저장소(R2)에 최근 1년치가 있으면 그것을 쓰고(조달청 호출 없음),
  // 아직 수집 중이면 예전처럼 전년도 낙찰을 조금씩 받아 GitHub Actions 캐시에 쌓는다. 실패해도 배포는 계속
  let awardStats;
  const targets = items.filter((b) => b.contractMethod === "적격심사" || b.contractMethod === "협상에 의한 계약");
  try {
    awardStats = await awardStatsFromR2(targets);
    if (awardStats) console.log(`낙찰률 통계: 낙찰 저장소 최근 1년, 통계 ${Object.keys(awardStats.strata).length}개, 같은 수요기관 유사 공고 찾은 공고 ${Object.keys(awardStats.prior ?? {}).length}건`);
  } catch (e) {
    console.warn("낙찰 저장소 통계 읽기 실패:", e instanceof Error ? e.message : e);
  }
  if (!awardStats) {
    try {
      const r = await buildAwardStats(process.env.AWARD_CACHE_DIR ?? ".cache/award", { targets });
      awardStats = r.stats;
      const c = r.stats.coverage;
      console.log(`전년도(${r.stats.year}) 낙찰률: 이번 호출 ${r.fetched}회, 낙찰 ${c.weeks}/${c.totalWeeks}주, 공고 ${c.noticeDays}/${c.totalNoticeDays}일 확보, 전년도 유사 공고 찾은 공고 ${Object.keys(r.stats.prior ?? {}).length}건${r.stopped ? ` (중단: ${r.stopped})` : ""}`);
    } catch (e) {
      console.warn("전년도 낙찰률 통계 건너뜀:", e instanceof Error ? e.message : e);
    }
  }
  // 지금 공고의 세부품명·중분류 (유사 실적 비교 기준)
  try {
    const cls = await recentNoticeClasses();
    let n = 0;
    for (const b of items) { const c = cls.get(b.bidNtceNo); if (c) { b.cls = c; n++; } }
    if (cls.size) console.log(`공고 분류: ${items.length}건 중 ${n}건에 세부품명·중분류를 붙임`);
  } catch (e) {
    console.warn("공고 분류 붙이기 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 낙찰 결과 분석 (평가점수 예측): 분류를 붙인 뒤에 만든다 (비슷한 공고를 세부품명으로 찾는다). 실패해도 배포는 계속
  let analyses;
  try {
    analyses = await awardAnalysesFromR2(items) ?? undefined;
    if (analyses) {
      const v = Object.values(analyses);
      console.log(`낙찰 결과 분석: 공고 ${v.length}건, 직전 낙찰 ${v.filter((a) => a.prior).length}건, 과거 같은 사업 2건 이상 ${v.filter((a) => a.history.length >= 2).length}건, 비슷한 공고 ${v.filter((a) => a.similar).length}건`);
    } else console.log("낙찰 결과 분석: 낙찰 저장소 색인이 아직 없어 건너뜀");
  } catch (e) {
    console.warn("낙찰 결과 분석 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 개찰 전 예측 기록 (성적표가 나중에 실제 결과와 비교). 실패해도 배포는 계속
  if (analyses && process.env.CLOUDFLARE_API_TOKEN) {
    try {
      const lg = await logPredictions(items, analyses, (b) => quals[b.id]?.info?.base);
      console.log(`개찰 전 예측 기록: 새 공고 ${lg.added}건 (파일 ${lg.files}개)`);
    } catch (e) {
      console.warn("개찰 전 예측 기록 건너뜀:", e instanceof Error ? e.message : e);
    }
  }
  // 사정율 표본은 공개 파일에 넣지 않고 R2 에 올려 로그인 회원만 받게 한다 (src/lib/awards/assessShard.ts)
  if (analyses) {
    try {
      const up = await uploadAssessShards(analyses);
      if (up) console.log(`사정율 표본 R2 업로드: 공고 ${up.ids}건, ${(up.bytes / 1e6).toFixed(1)}MB`);
    } catch (e) {
      console.warn("사정율 표본 업로드 실패 (회원 화면에 사정율 분석이 빠짐):", e instanceof Error ? e.message : e);
    }
  }
  // 발주처 분석 (/agencies): 지금 공고의 수요기관마다. 위에서 받은 수요기관 색인을 다시 쓴다
  let agencies;
  // 조달청 수요기관 정보(주소 → 시·도): 발주처 분석 지역. 국방전자조달·누리장터 기관도 같은 이름이 있으면 쓴다
  const agencyDir = new Map<string, string>();
  try {
    const d = await agencyDirectory(process.env.AWARD_CACHE_DIR ?? ".cache/award");
    for (const [n, r] of d.map) { agencyDir.set(n, r); agencyDir.set(n.replace(/\s+/g, ""), r); }
    console.log(`수요기관 정보: ${d.map.size.toLocaleString()}곳 (${d.years}개 해, 호출 ${d.calls}회, 실패 ${d.failed}개 해)`);
  } catch (e) {
    console.warn("수요기관 정보 건너뜀:", e instanceof Error ? e.message : e);
  }
  try {
    agencies = await agencySummariesFromR2(items) ?? undefined;
    if (agencies) {
      // 지역: 이름에 시·도가 없는 기관(중앙행정기관 소속·대학·공기업 등)도 지역이 나오게, 공고 원본으로 시·도를 추정해 붙인다
      const rg = g2bAgencyRegions(items, listItems, quals);
      let named = 0, byDir = 0, guessed = 0, filled = 0, fillCalls = 0;
      for (const [name, s] of Object.entries(agencies)) {
        const n = namedRegion(name), d = agencyDir.get(name) ?? agencyDir.get(name.replace(/\s+/g, "")), g = rg.best(name);
        if (n) named++; else if (d) byDir++; else if (g) guessed++;
        const r = n ?? d ?? g;
        if (r) s.rg = r;
      }
      // 그래도 모르는 기관은 최근 낙찰 공고를 공고번호로 다시 조회한다 (공고번호별 캐시)
      try {
        const miss = Object.values(agencies).filter((s) => !s.rg).map((s) => ({ name: s.name, bids: (s.recent ?? []).map((x) => [x[0], x[3]] as [string, string]) }));
        const f = await fillG2bRegions(miss, `${process.env.AWARD_CACHE_DIR ?? ".cache/award"}/agency-region.json`);
        fillCalls = f.calls;
        for (const s of Object.values(agencies)) if (!s.rg && f.found[s.name]) { s.rg = f.found[s.name]; filled++; }
      } catch (e) {
        console.warn("발주처 지역(지난 공고) 건너뜀:", e instanceof Error ? e.message : e);
      }
      const total = Object.keys(agencies).length;
      console.log(`발주처 분석: 수요기관 ${total.toLocaleString()}곳 (지역: 이름 ${named.toLocaleString()}·수요기관 정보 ${byDir.toLocaleString()}·지금 공고로 추정 ${guessed.toLocaleString()}·지난 공고로 추정 ${filled.toLocaleString()}(조회 ${fillCalls}회)·모름 ${(total - named - byDir - guessed - filled).toLocaleString()})`);
    }
  } catch (e) {
    console.warn("발주처 분석 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 업종별 분석 (/analysis/industry): 낙찰 수집이 업종마다 만들어 둔 요약을 받는다
  let industries;
  try {
    industries = await industrySummariesFromR2() ?? undefined;
    console.log(industries ? `업종별 분석: ${Object.keys(industries).length}개 업종` : "업종별 분석: 낙찰 저장소에 아직 없어 건너뜀");
  } catch (e) {
    console.warn("업종별 분석 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 사전규격 미리보기 (/prespecs): 최근 2주 등록분. 실패해도 배포는 계속
  let preSpecs;
  try {
    preSpecs = await fetchPreSpecs();
    console.log(`사전규격: ${preSpecs.length.toLocaleString()}건 (본공고 나온 것 ${preSpecs.filter((p) => p.bidNos.length).length.toLocaleString()}건)`);
  } catch (e) {
    console.warn("사전규격 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 공동주택 입찰: 나라장터 수집과 따로 돌려 둔 것을 여기서 받는다 (정정·취소는 나라장터 목록 뒤에 붙인다)
  const { aptBids, aptChangeItems, aptAn, aptScore } = await aptPromise;
  // 출처별 예측 성적표 (/accuracy, src/lib/srcScorecard.ts)
  const srcScore: SrcScorecard = { v: 1, builtAt: new Date().toISOString(), window: srcWindow(), cutoffDays: SRC_CUTOFF_DAYS, apt: aptScore };
  const srcAnalysis: SrcAnalysisData = { builtAt: new Date().toISOString(), apt: aptAn };
  changes.push(...aptChangeItems);
  // 누리장터 민간 입찰 (/nuri-bids): 민간입찰공고·개찰 결과·계약. 실패해도 배포는 계속
  let nuriBids: NuriBidsFile | undefined;
  let nuriDocs: Record<string, NuriDocs> = {};
  try {
    const r = await fetchNuriBids(laws);
    nuriBids = r.file;
    changes.push(...r.changes);
    console.log(r.log);
    let nuriAll = r.all;
    try { const acc = await accumulateNuriResults(nuriBids, r.all); console.log(acc.log); nuriAll = acc.all; } catch (e) { console.warn("누리장터 개찰 누적 건너뜀:", e instanceof Error ? e.message : e); }
    try { srcScore.nuri = nuriScorecard(nuriAll, srcScore.window, nuriRateStats); console.log(srcScoreLog("누리장터", srcScore.nuri)); } catch (e) { console.warn("누리장터 성적표 건너뜀:", e instanceof Error ? e.message : e); }
    try { srcAnalysis.nuri = nuriAnalysis(nuriAll, r.contracts, r.agencyRegions, agencyDir); console.log(`입찰 분석(누리장터): 개찰 ${srcAnalysis.nuri.rows.length.toLocaleString()}건 (${srcAnalysis.nuri.from}~), 계약 ${srcAnalysis.nuri.contracts.length.toLocaleString()}건`); } catch (e) { console.warn("입찰 분석(누리장터) 건너뜀:", e instanceof Error ? e.message : e); }
    // 규칙으로 쓸 수 있는 표를 못 읽은 공고는 배점표 판독 입력을 만든다 (나라장터와 같은 /ai-input/{공고번호-차수}.json, 공고번호 체계가 같아 겹치지 않는다)
    const sh = await extractNuriSheets(nuriBids.items, textCache, undefined, (bid, text) => ai.collect(bid, text, undefined), ai.collectVerify);
    nuriDocs = sh.docs;
    // 판독 입력과 배점표 해석 확인용 본문 (/ai-input/{공고번호-차수}.json)
    for (const id of Object.keys(sh.docs)) if (ai.inputs[id]) sheets[id] = { ...sheets[id], ai: ai.inputs[id] };
    console.log(`누리장터 배점표: 대상(적격심사·제안서평가, 진행 중) ${sh.targets}건 중 첨부 읽음 ${sh.read}건, 배점표 ${sh.found}건, 판독 입력 ${sh.ai}건, 받기 실패 ${sh.failed}개${sh.timedOut ? ", 시간 한도로 남은 공고는 다음 빌드에서" : ""}`);
  } catch (e) {
    console.warn("누리장터 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 국방전자조달(D2B, /d2b-bids): 방위사업청 공고·개찰 결과·계약. bids.json 이 512MB 근처라 따로 d2b-bids.json 에 쓴다. 실패해도 배포는 계속
  let d2bBids: D2bBidsFile | null = null;
  try {
    const r = await fetchD2bBids(new Set(items.map((b) => b.bidNtceNo.toUpperCase())));
    d2bBids = r.file;
    changes.push(...r.changes);
    console.log(r.log);
    try { srcScore.d2b = d2bScorecard(r.all.results, srcScore.window); console.log(srcScoreLog("국방전자조달", srcScore.d2b)); } catch (e) { console.warn("국방전자조달 성적표 건너뜀:", e instanceof Error ? e.message : e); }
    try { srcAnalysis.d2b = d2bAnalysis(r.all.results, r.all.contracts, r.file.from ?? "", r.all.agencyRegions, agencyDir); console.log(`입찰 분석(국방전자조달): 개찰 ${srcAnalysis.d2b.rows.length.toLocaleString()}건, 계약 ${srcAnalysis.d2b.contracts.length.toLocaleString()}건`); } catch (e) { console.warn("입찰 분석(국방전자조달) 건너뜀:", e instanceof Error ? e.message : e); }
  } catch (e) {
    console.warn("국방전자조달 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 첨부 본문 캐시 정리: 이번 빌드의 나라장터·누리장터 공고에 없는 첨부를 지운다 (나라장터 추출이 실패한 빌드는 정리하지 않는다)
  if (textPruneReady) {
    const keep = [...(Object.values(attachments) as BidAttachment[][]).flat(), ...(nuriBids?.items ?? []).flatMap((b) => b.files.map((f) => ({ name: f.name, url: f.url, kind: "규격서·기타" as const })))].map(textCacheKey);
    console.log(`첨부 본문 캐시 정리 ${textCache.prune(keep)}개`);
  }
  // 발주계획 모아보기 (/plans): 이번 달부터 넉 달 발주 예정. 실패해도 배포는 계속
  let orderPlans;
  try {
    orderPlans = await fetchOrderPlans();
    const linked = linkPlansToBids(orderPlans, items);
    console.log(`발주계획: ${orderPlans.length.toLocaleString()}건 (진행 중 공고와 이어진 것 ${linked.toLocaleString()}건)`);
  } catch (e) {
    console.warn("발주계획 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 계약현황 (/contracts): 최근 2주 경쟁 계약. 지난 날짜는 .cache/contracts 에서 읽는다
  let contracts;
  try {
    contracts = await fetchContracts();
    console.log(`계약현황: ${contracts.length.toLocaleString()}건`);
  } catch (e) {
    console.warn("계약현황 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 메인 상단 현황 줄의 '낙찰정보 N건' (낙찰 저장소에 쌓인 낙찰 건수)
  // '누적입찰공고' (저장소의 나라장터 공고 + 아파트 공고, 겹치는 번호는 한 번), '누적낙찰정보'에 더할 아파트 누적 낙찰
  let awardCount: AwardCount | undefined;
  try {
    const m = await awardMeta();
    if (m?.rows) awardCount = { rows: m.rows, builtAt: m.builtAt, notices: m.notices, aptDup: m.aptDup };
  } catch (e) {
    console.warn("낙찰 저장소 건수 읽기 실패:", e instanceof Error ? e.message : e);
  }
  try {
    const a = await aptMeta();
    if (a && awardCount) Object.assign(awardCount, { aptNotices: a.notices, aptAwards: a.awards });
    if (awardCount) console.log(`누적: 나라장터 공고 ${awardCount.notices ?? "?"} + 아파트 공고 ${a?.notices ?? "?"} - 겹침 ${awardCount.aptDup ?? 0}, 나라장터 낙찰 ${awardCount.rows} + 아파트 낙찰 ${a?.awards ?? "?"}`);
  } catch (e) {
    console.warn("아파트 누적 건수 읽기 실패:", e instanceof Error ? e.message : e);
  }
  // 기준표 화면: 발주 기준·금액 구간별 낙찰하한율. 낙찰 저장소 최근 26주 공고, 없으면 지금 공고(참가자격 자료의 낙찰방법·하한율)
  let rateTable: RateTable | undefined;
  try {
    rateTable = (await rateTableFromR2()) ?? undefined;
  } catch (e) {
    console.warn("낙찰 저장소 하한율 집계 실패:", e instanceof Error ? e.message : e);
  }
  if (!rateTable) {
    const inputs = items.map((b) => ({ biz: (b.bizType === "외자" ? "물품" : b.bizType ?? "용역") as "공사" | "용역" | "물품", method: quals[b.id]?.basis?.method ?? "", presmpt: quals[b.id]?.basis?.presmpt, lwlt: quals[b.id]?.basis?.lwlt }));
    rateTable = { builtAt: new Date().toISOString(), source: "진행 중 공고", notices: inputs.filter((x) => x.method && x.lwlt).length, rows: buildRateRows(inputs) };
  }
  console.log(`하한율 기준표: ${rateTable.source} 공고 ${rateTable.notices.toLocaleString()}건, 기준 ${rateTable.rows.length}개`);
  // 최근 낙찰 결과 목록 (/awards): 최근 한 달 최종낙찰분. 실패해도 배포는 계속
  let recentAwards;
  try {
    recentAwards = await recentAwardsFromR2() ?? undefined;
    if (recentAwards) console.log(`최근 낙찰 결과: ${recentAwards.from}~${recentAwards.to} ${recentAwards.rows.length.toLocaleString()}건 (기초금액 ${recentAwards.rows.filter((r) => r[11]).length.toLocaleString()}건, 개찰 순위 ${recentAwards.rows.filter((r) => r[15].length).length.toLocaleString()}건)`);
  } catch (e) {
    console.warn("최근 낙찰 결과 건너뜀:", e instanceof Error ? e.message : e);
  }
  // 최근 낙찰 결과는 /awards 화면만 쓰므로 따로 둔다 (페이지 생성 워커마다 bids.json 전체를 읽기 때문)
  writeJsonStream(join(dirname(out), "recent-awards.json"), recentAwards ?? null);
  writeJsonStream(join(dirname(out), "d2b-bids.json"), d2bBids);
  writeJsonStream(join(dirname(out), "src-analysis.json"), srcAnalysis);
  writeFileSync(join(dirname(out), "src-scorecard.json"), JSON.stringify(srcScore));
  writeJsonStream(out, { items, attachments, sheets, quals, awardStats, analyses, agencies, industries, preSpecs, orderPlans, contracts, aptBids, nuriBids, nuriDocs, awardCount, changes, rateTable, syncedAt, source: "g2b" });
  console.log(`나라장터 공고 ${items.length}건 저장 → ${out}`);
}

/**
 * JSON.stringify 한 번에 전체를 만들면 수백 MB 문자열을 통째로 들고 있어 힙 6GB를 넘는다
 * (2026-11-29 run 46271483094). 최상위 칸과 배열·객체 원소를 하나씩 문자열로 만들어 이어 쓴다. 결과는 JSON.stringify와 같다
 */
function writeJsonStream(file: string, value: unknown, depth = 2) {
  const fd = openSync(file, "w");
  let buf = "";
  const put = (t: string) => {
    buf += t;
    if (buf.length > 8 * 1024 * 1024) { writeSync(fd, buf); buf = ""; }
  };
  const walk = (v: unknown, d: number) => {
    if (d <= 0 || v === null || typeof v !== "object" || typeof (v as { toJSON?: unknown }).toJSON === "function") {
      put(JSON.stringify(v) ?? "null");
      return;
    }
    if (Array.isArray(v)) {
      put("[");
      v.forEach((x, i) => { if (i) put(","); if (x === undefined || typeof x === "function") put("null"); else walk(x, d - 1); });
      put("]");
      return;
    }
    put("{");
    let first = true;
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined || typeof x === "function") continue;
      if (!first) put(",");
      first = false;
      put(JSON.stringify(k) + ":");
      walk(x, d - 1);
    }
    put("}");
  };
  try {
    walk(value, depth);
    if (buf) writeSync(fd, buf);
  } finally {
    closeSync(fd);
  }
}

/** 공공데이터포털 쪽 일시 장애로 보이는 실패 (오류 안내 화면 HTML·연결 끊김·5xx·게이트웨이 일시 오류). 키 오류·하루 한도 같은 영구 오류는 아니다 */
function portalOutage(e: unknown): boolean {
  if ((e as { fatal?: boolean })?.fatal) return false;
  const msg = `${e instanceof Error ? e.message : e} ${(e as { cause?: { code?: string } })?.cause?.code ?? ""}`;
  return /응답 파싱 실패|fetch failed|UND_ERR|ECONNRESET|ETIMEDOUT|HTTP 5\d\d|게이트웨이 오류|aborted|timeout/i.test(msg);
}

main().then(() => flushApiCounts("pages-build"), async (e) => {
  console.error("공고 수집 실패:", e instanceof Error ? e.message : e);
  // 포털이 오류 화면을 돌려주거나 연결이 끊겨 실패하면, 워크플로가 몇 분 쉬었다 새 러너로 다시 돌린다 (pages.yml outage)
  if (portalOutage(e) && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "outage=1\n");
  await flushApiCounts("pages-build");
  process.exit(1);
});
