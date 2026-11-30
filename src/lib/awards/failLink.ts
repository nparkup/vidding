/**
 * 유찰 공고 상세(/awards/view?fail=1…) 주소. 유찰 공고는 낙찰 자료에 없으므로 목록에 있던 값을 주소에 실어 보내고,
 * 상세 화면이 중계 서버(?opening=)로 개찰 참가 업체·복수예비가격을 더 불러온다.
 */
export interface FailLink {
  no: string; ord: string; biz: string; title: string; date: string; reason: string; text?: string; bidders?: number;
  agency?: string; agencyId?: string; rbid?: string;
}

export function failHref(f: FailLink): string {
  const p = new URLSearchParams({ fail: "1", no: f.no, ord: f.ord || "000", biz: f.biz, t: f.title, d: f.date, r: f.reason });
  if (f.text && f.text !== f.reason) p.set("x", f.text.slice(0, 80));
  if (f.bidders) p.set("n", String(f.bidders));
  if (f.agency) p.set("ag", f.agency);
  if (f.agencyId) p.set("agency", f.agencyId);
  if (f.rbid && f.rbid !== "000") p.set("rb", f.rbid);
  return `/awards/view?${p.toString()}`;
}

export function readFail(sp: { get(k: string): string | null }): FailLink | null {
  if (sp.get("fail") !== "1") return null;
  const no = (sp.get("no") ?? "").replace(/[^0-9A-Za-z-]/g, "");
  if (!no) return null;
  const s = (k: string, max = 200) => (sp.get(k) ?? "").slice(0, max);
  return {
    no, ord: s("ord", 3).replace(/\D/g, "") || "000", biz: s("biz", 10), title: s("t"), date: s("d", 10), reason: s("r", 40), text: s("x", 80),
    bidders: Number(sp.get("n")) || 0, agency: s("ag", 80), agencyId: s("agency", 40).replace(/[^0-9a-z]/gi, ""), rbid: s("rb", 3).replace(/\D/g, ""),
  };
}
