"use client";

/**
 * 국방전자조달·누리장터 예측의 '같은 사업 지난 개찰': 그 발주기관의 5년(누리장터는 모은 기간) 개찰 기록(/src-analysis/{src}-ag{n}.json)에서
 * 이 공고와 같은 사업(lib/sameProject.ts)을 찾아 최근 순으로 돌려준다. 첫 줄이 이 공고의 직전 개찰이다.
 * 공고 목록 파일(d2b-bids-data.json·nuri-bids-data.json)의 지난 개찰은 기관마다 최근 40건뿐이라 큰 기관은 지난해 같은 사업이 빠진다.
 */
import { useEffect, useState } from "react";
import type { AgencyRow } from "./awards/analysis";
import { sameProjectOf } from "./sameProject";
import { agencyId } from "./awards/agency";
import { srcAgency } from "./srcFiles";

/** 화면·후보 계산용 지난 개찰 한 건 (D2bResult·NuriResult 와 같은 이름의 값) */
export interface SamePast {
  id: string;
  no: string;
  title: string;
  /** 개찰일 YYYY-MM-DD */
  openedAt: string;
  bidders: number;
  ranks: { rank: number; name: string; amount?: number; rate?: number }[];
}

const toPast = (r: AgencyRow): SamePast => ({
  id: r[0], no: r[0], title: r[1], openedAt: r[2], bidders: r[6] || 0,
  ranks: (r[14] ?? []).map((c, i) => ({ rank: i + 1, name: c[0], rate: c[1] || undefined, amount: c[2] || undefined })),
});

/** 같은 기관 지난 개찰 줄 가운데 같은 사업 (최근 순). no 는 이 공고의 공고번호(차수 없이), 공고번호가 같은 줄은 뺀다 */
export function sameProjectRows(rows: AgencyRow[], t: { no: string; title: string; base?: number }): SamePast[] {
  const pv = (r: AgencyRow) => (r[5] > 0 && r[4] > 0 ? r[4] / (r[5] / 100) : r[9] || undefined);
  const mine = (r: AgencyRow) => r[0] === t.no || r[0].startsWith(`${t.no}-`);
  return sameProjectOf({ title: t.title, base: t.base }, rows.filter((r) => !mine(r)), { no: (r) => r[0], title: (r) => r[1], opened: (r) => r[2], base: pv }).map(toPast);
}

/** 고른 공고의 같은 사업 지난 개찰. 기관 파일을 못 받으면 빈 목록 */
export function useSameProject(src: "d2b" | "nuri" | undefined, t: { no: string; title: string; agency: string; base?: number } | undefined): SamePast[] | null {
  const [state, setState] = useState<{ k: string; rows: SamePast[] } | null>(null);
  const k = src && t ? `${src}|${t.no}|${t.agency}` : "";
  useEffect(() => {
    if (!src || !t) return;
    let alive = true;
    srcAgency(src, agencyId(t.agency))
      .then((p) => alive && setState({ k, rows: p ? sameProjectRows(p.rows, t) : [] }))
      .catch(() => alive && setState({ k, rows: [] }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  if (!k) return null;
  return state?.k === k ? state.rows : null;
}
