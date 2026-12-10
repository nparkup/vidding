/**
 * 맞춤 공고 메일의 공고별 분석 값: 나라장터 공고의 낙찰 결과 분석(/award-analysis/{id}.json)에서
 * 직전 낙찰·예상 참가 업체 수·경쟁 강도·과거 낙찰률만 뽑는다. 메일 작업(scripts/mail/daily.ts)과 사이트 메일 미리보기가 함께 쓴다.
 */
import { forecast, priorOf, type AwardAnalysis } from "./awards/analysis";
import type { MailBid, MailInsight } from "./mailing";

export function naraInsight(a: AwardAnalysis | null | undefined, b: Pick<MailBid, "method" | "lowerLimit">): MailInsight | undefined {
  if (!a || !Array.isArray(a.history)) return undefined;
  const p = priorOf(a);
  const f = forecast(a, { contractMethod: b.method ?? "", lowerLimitRate: b.lowerLimit });
  const out: MailInsight = {};
  if (p?.amount) out.prior = { label: "직전 낙찰", amount: p.amount, rate: p.rate || undefined, winner: p.winner || undefined, date: p.date || undefined };
  if (f.bidders) out.bidders = f.bidders.q;
  if (f.competition) out.level = f.competition.level;
  if (f.winRate) out.winRate = f.winRate.value;
  return Object.keys(out).length ? out : undefined;
}
