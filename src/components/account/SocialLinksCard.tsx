"use client";

import { useEffect, useState } from "react";
import { accountCall, refreshAccount, type AccountMember } from "@/lib/account";
import { PROVIDER_NAME, socialError, startSocial, useSocialProviders, type Provider } from "@/lib/social";
import { PasswordAsk } from "@/components/account/PasswordAsk";
import { ProviderMark } from "@/components/account/SocialButtons";

const day = (d: string) => (d ? `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8, 10)}` : "");
const MARK_BG: Record<Provider, string> = { naver: "bg-[#03C75A] text-white", kakao: "bg-[#FEE500] text-black/85", google: "border border-ink-100 bg-white" };

/**
 * 마이페이지 회원정보: 간편 로그인(네이버·카카오·구글) 연결·해제.
 * 연결은 제공자 로그인 화면을 다녀온 뒤 /account?social=linked-제공자 로 돌아온다. 오류는 ?social_error=.
 * 비밀번호가 없는 회원은 마지막 하나를 해제할 수 없다 (서버가 막는다).
 */
export function SocialLinksCard({ m }: { m: AccountMember }) {
  const list = useSocialProviders();
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState<Provider | null>(null);
  /** 비밀번호를 기다리는 동작 */
  const [ask, setAsk] = useState<{ p: Provider; on: boolean } | null>(null);
  const hasPw = m.login?.hasPassword !== false;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const linked = q.get("social") ?? "";
    const err = q.get("social_error");
    if (!linked && !err) return;
    window.history.replaceState(null, "", window.location.pathname);
    const auto = linked.startsWith("auto-");
    const p = linked.replace(/^(linked|auto)-/, "") as Provider;
    if (err) setMsg({ ok: false, t: socialError(err) });
    else if (PROVIDER_NAME[p]) {
      setMsg({ ok: true, t: auto
        ? `${PROVIDER_NAME[p]} 계정의 이름·휴대폰번호·이메일이 이 회원정보와 맞아 같은 계정으로 연결했습니다. 다음부터 ${PROVIDER_NAME[p]}로 로그인해도 이 계정으로 들어옵니다.`
        : `${PROVIDER_NAME[p]} 계정을 연결했습니다. 다음부터 ${PROVIDER_NAME[p]}로 로그인할 수 있습니다.` });
      refreshAccount();
    }
  }, []);
  const linked = m.social ?? {};
  /** 간편 로그인은 하나만 연결 (이미 연결된 제공자가 있으면 다른 제공자의 '연결하기'를 숨긴다) */
  const linkedOne = (Object.keys(linked) as Provider[]).find((p) => linked[p]);
  const shown = (list ?? []).concat((Object.keys(linked) as Provider[]).filter((p) => !list?.includes(p)));
  if (!shown.length) return null;

  async function link(p: Provider, password = "") {
    setBusy(p); setMsg(null);
    try { await startSocial(p, "link", "", false, password); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); setBusy(null); }
  }
  async function unlink(p: Provider, password = "") {
    setBusy(p); setMsg(null);
    try {
      await accountCall("oauth-unlink", { p, password });
      setAsk(null);
      await refreshAccount();
      setMsg({ ok: true, t: `${PROVIDER_NAME[p]} 연결을 해제했습니다.` });
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } finally { setBusy(null); }
  }

  // 로그인 방법을 늘리거나 줄이는 일이라 비밀번호를 한 번 더 확인한다
  const pick = (p: Provider, on: boolean) => { setMsg(null); if (hasPw) setAsk({ p, on }); else if (on) link(p); else unlink(p); };

  return (
    <section className="card p-5 sm:p-6">
      <p className="font-bold">간편 로그인 연결</p>
      <p className="mt-1 text-xs text-ink-400">연결하면 이메일·비밀번호 없이 그 계정으로 로그인할 수 있습니다. 네이버·카카오·구글 중 하나만 연결할 수 있습니다. 다른 것으로 바꾸려면 지금 연결을 해제한 뒤 새로 연결해 주세요.</p>
      <ul className="mt-4 divide-y divide-ink-100 rounded-xl border border-ink-100">
        {shown.map((p) => {
          const v = linked[p];
          return (
            <li key={p} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${MARK_BG[p]}`}><ProviderMark p={p} className="h-4 w-4" /></span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{PROVIDER_NAME[p]}</p>
                  <p className="text-xs text-ink-400 [overflow-wrap:anywhere]">{v ? `${v.email ? `${v.email} · ` : ""}${day(v.at)} 연결` : "연결 안 됨"}</p>
                </div>
              </div>
              {v ? (
                <button type="button" onClick={() => pick(p, false)} disabled={!!busy} className="btn-ghost btn-sm">{busy === p ? "해제하는 중…" : "연결 해제"}</button>
              ) : linkedOne ? (
                <span className="text-xs text-ink-400">{PROVIDER_NAME[linkedOne]} 연결을 해제하면 연결할 수 있습니다{hasPw ? "" : " (먼저 비밀번호를 정해 주세요)"}</span>
              ) : list?.includes(p) ? (
                <button type="button" onClick={() => pick(p, true)} disabled={!!busy} className="btn-primary btn-sm">{busy === p ? "이동하는 중…" : "연결하기"}</button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {ask && <PasswordAsk key={`${ask.p}${ask.on}`} label={`${PROVIDER_NAME[ask.p]} ${ask.on ? "연결하기" : "연결 해제"}`} busy={!!busy} onSubmit={(pw) => (ask.on ? link : unlink)(ask.p, pw)} onClose={() => setAsk(null)} />}
      {msg && <p className={`mt-3 text-sm ${msg.ok ? "text-mint-700" : "text-coral"}`}>{msg.t}</p>}
    </section>
  );
}
