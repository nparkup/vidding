import { notFound } from "next/navigation";
import { PageHead, Status } from "@/components/AdminUI";
import { WeeklyReportView } from "@/components/WeeklyReportView";
import { getAptBids, getAwardAnalyses, getBids, getClient, getD2bBids, getNoticeChanges, getNuriBids, getReport } from "@/lib/store";
import { buildWeeklyExtras } from "@/lib/weeklyReport";
import { sendReport } from "../../../actions";

export default async function ReportDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await getReport(id);
  const client = r ? await getClient(r.clientId) : undefined;
  if (!r || !client) notFound();
  const bids = await getBids();
  const now = new Date();
  const extras = buildWeeklyExtras({
    client, bids, now,
    analyses: await getAwardAnalyses(),
    apt: (await getAptBids()).items,
    nuri: (await getNuriBids()).items,
    d2b: (await getD2bBids()).items,
    changes: await getNoticeChanges(),
  });
  return (
    <>
      <PageHead title={`${client.company} · ${r.weekLabel}`} desc={`수신: ${client.email}`}>
        <Status value={r.status} />
        {r.status === "초안" && <form action={sendReport.bind(null, r.id)}><button className="btn-mint btn-sm">고객사에 발송</button></form>}
      </PageHead>
      <WeeklyReportView client={client} bids={bids} weekLabel={r.weekLabel} note={r.note} now={now} extras={extras} />
    </>
  );
}
