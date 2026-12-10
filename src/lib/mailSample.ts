/**
 * 사이트에 보이는 맞춤 공고 메일 미리보기 (메인 기능 소개·마이페이지 맞춤 공고 메일).
 * 빌드 때 실제 진행 중 공고(나라장터·공동주택·누리장터·국방전자조달)와 낙찰 결과 분석으로 예시 회원 메일을 그린다.
 * 발송 메일과 같은 mailHtml 을 쓰므로 디자인이 늘 같다. 낙찰 유사 묶음은 예시 회사 낙찰 기록이 없어 비어 있다.
 */
import { getAptBids, getAwardAnalyses, getBids, getD2bBids, getNuriBids } from "./store";
import { fromApt, fromD2b, fromNara, fromNuri, mailHtml, matchMail, shownBids, type MailBid, type MailSource } from "./mailing";
import { naraInsight } from "./mailInsight";
import { maskAgency, maskCompany, maskTitle, sampleOk } from "./sampleMask";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export async function sampleMailHtml(max = 3): Promise<string> {
  const now = Date.now();
  const [nara, apt, nuri, d2b, analyses] = await Promise.all([getBids(), getAptBids(), getNuriBids(), getD2bBids(), getAwardAnalyses()]);
  // 메인 예시와 같게 공고명·기관·업체 이름을 가린다 (lib/sampleMask)
  const mask = (b: MailBid): MailBid => ({ ...b, title: maskTitle(b.title, [b.agency]), agency: maskAgency(b.agency) });
  // 같은 공고의 여러 차수는 게시가 늦은 것 하나만
  const byKey = new Map<string, MailBid>();
  for (const b of [...nara.map(fromNara), ...apt.items.map(fromApt), ...nuri.items.map(fromNuri), ...d2b.items.map(fromD2b)]) {
    const p = byKey.get(b.key);
    if (!p || b.postedAt > p.postedAt) byKey.set(b.key, b);
  }
  const open = [...byKey.values()].filter((b) => Date.parse(b.closeAt) > now + 3600_000 && sampleOk(b.title)).map(mask);
  // 새 공고: 가장 최근 게시일부터 이틀 (빌드 자료가 하루 지나도 비지 않게)
  const latest = open.reduce((a, b) => (b.postedAt > a ? b.postedAt : a), "");
  const from = latest ? new Date(Date.parse(latest.length === 10 ? `${latest}T00:00:00+09:00` : latest) - 2 * 86400_000).toISOString() : "";
  const fresh = open.filter((b) => (b.postedAt.length === 10 ? `${b.postedAt}T00:00:00+09:00` : b.postedAt) >= from);
  const freshBy: Partial<Record<MailSource, number>> = {};
  for (const b of fresh) freshBy[b.src] = (freshBy[b.src] ?? 0) + 1;
  const prefs = { keywords: ["청소", "경비"], industries: ["시설관리", "방역·소독"] as MailBid["category"][], regions: ["경기"] as MailBid["regions"] };
  const m = matchMail(fresh, prefs, [], new Date(now), open);
  for (const b of shownBids(m, max)) {
    if (b.src === "g2b" && b.ref) b.insight = naraInsight(analyses[b.ref], b);
    if (b.insight?.prior?.winner) b.insight = { ...b.insight, prior: { ...b.insight.prior, winner: maskCompany(b.insight.prior.winner) } };
  }
  return mailHtml(m, { site: BASE, name: "", company: "예시 회사", unsub: `${BASE}/account/mail`, now: new Date(now), prefs, fresh: freshBy, max })
    .replace("<head>", `<head><base target="_top">`);
}
