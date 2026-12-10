/**
 * 맞춤 공고 메일 미리보기 HTML (보내지 않는다): 사이트 공고 파일과 낙찰 결과 분석으로 예시 회원 메일을 만든다.
 *   npx tsx scripts/mail/preview.ts [출력 파일=.cache/mail/preview.html]
 * PREVIEW_KEYWORDS·PREVIEW_INDUSTRIES·PREVIEW_REGIONS(쉼표), PREVIEW_BIZNO(낙찰 유사용 사업자번호)로 조건을 바꿀 수 있다.
 * PREVIEW_BIZNO 가 없으면 관심 업종 공고의 직전 낙찰 업체 중 하나를 중계 서버 ?corps= 로 찾아 쓴다 (CORP_API_URL 있을 때).
 */
import { mkdirSync, writeFileSync } from "fs";
import { dirname } from "path";
import { MAIL_SOURCES, mailHtml, mailSubject, mailText, matchMail, shownBids, type MailBid, type MailSource, type MailWin } from "../../src/lib/mailing";
import { cleanIndustries, cleanRegions } from "../../src/lib/mailPrefs";
import { SITE, addInsights, getJson, loadBids } from "./load";

const OUT = process.argv[2] || ".cache/mail/preview.html";
const API = process.env.CORP_API_URL || "";
const list = (v: string | undefined, d: string[]) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean) : d);

async function wins(bizno: string): Promise<MailWin[]> {
  const j = await getJson<{ wins?: { title: string; agency: string; date: string; amount: number; cls?: { clsfcNo?: string; clsfcNm?: string; lic?: string } }[] }>(`${API}?awards=${bizno}`);
  const from = new Date(Date.now() - 5 * 365.25 * 86400_000).toISOString().slice(0, 10);
  return (j.wins ?? []).filter((w) => (w.date ?? "") >= from).map((w) => ({ title: w.title, agency: w.agency, date: w.date, amount: w.amount, clsNo: w.cls?.clsfcNo, clsNm: w.cls?.clsfcNm, lic: w.cls?.lic }));
}

async function main() {
  const now = Date.now();
  const all = await loadBids();
  const open = (MAIL_SOURCES.map((s) => all[s]).filter(Boolean) as MailBid[][]).flat();
  // 새 공고: 최근 하루 (공동주택은 날짜만 있어 어제부터)
  const yday = new Date(now + 9 * 3600_000 - 86400_000).toISOString().slice(0, 10);
  const fresh = open.filter((b) => (b.postedAt.length === 10 ? b.postedAt >= yday : Date.parse(b.postedAt) >= now - 86400_000));
  const freshBy: Partial<Record<MailSource, number>> = {};
  for (const b of fresh) freshBy[b.src] = (freshBy[b.src] ?? 0) + 1;
  const prefs = {
    keywords: list(process.env.PREVIEW_KEYWORDS, ["청소", "경비", "-급식"]),
    industries: cleanIndustries(list(process.env.PREVIEW_INDUSTRIES, ["시설관리", "방역·소독"])),
    regions: cleanRegions(list(process.env.PREVIEW_REGIONS, ["경기"])),
  };
  let w: MailWin[] = [];
  let bizno = process.env.PREVIEW_BIZNO || "";
  if (!bizno && API) {
    // 관심 키워드 공고의 직전 낙찰 업체를 찾아 예시 회사로 쓴다
    const cand = open.filter((b) => b.src === "g2b" && /청소|경비/.test(b.title)).slice(0, 40);
    await addInsights(cand);
    for (const b of cand) {
      const name = b.insight?.prior?.winner;
      if (!name) continue;
      try {
        const r = await getJson<{ hits?: { bizno: string; wins: number }[] }>(`${API}?${new URLSearchParams({ corps: name })}`);
        const hit = (r.hits ?? []).find((h) => h.wins >= 5);
        if (hit) { bizno = hit.bizno; break; }
      } catch { /* 다음 후보 */ }
    }
  }
  if (bizno && API) w = await wins(bizno).catch(() => []);
  const m = matchMail(fresh, prefs, w, new Date(now), open);
  await addInsights(shownBids(m));
  const ctx = { site: SITE, name: "", company: "예시 회사", unsub: `${SITE}/account/mail`, now: new Date(now), prefs, hasWins: w.length > 0, fresh: freshBy };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, mailHtml(m, ctx));
  writeFileSync(OUT.replace(/\.html$/, ".txt"), `${mailSubject(m, new Date(now))}\n\n${mailText(m, ctx)}`);
  console.log(`새 공고 ${fresh.length}건 · 메일 ${m.total}건 · 낙찰 기록 ${w.length}건 → ${OUT}`);
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
