/**
 * 수집 예약 실행 (2026-12-07). GitHub Actions 예약(schedule)은 몇 시간씩 밀리거나 빠져서(첫 2시간 예약 두 번 모두 안 돎),
 * Cloudflare 예약(wrangler.toml crons)이 제시간에 GitHub 워크플로를 수동 실행(workflow_dispatch)으로 깨운다.
 *  - KST 짝수 시 10분: 낙찰 저장소 수집 (awards.yml, collect)
 *  - KST 짝수 시 40분: 공고 수집·사이트 배포 (pages.yml)
 *  - 매일 0시 10분(KST, 하루 호출 한도가 새로 시작된 뒤): 개찰 순위·참가업체 전체 (awards.yml mode rank, 300분).
 *    GitHub 예약(00:40 KST)은 거의 뜨지 않아 참가 이력 수집이 멈춰 있었다 (2026-12-10 확인)
 * Worker 비밀값 ACTIONS_DISPATCH_TOKEN (저장소 Secrets 같은 이름 → corp-worker.yml 이 넣는다, Actions 읽기·쓰기 권한)이 없으면 아무것도 하지 않는다.
 * GitHub 예약도 그대로 두되, 워크플로가 최근 수동 실행이 있으면 예약 실행을 건너뛴다 (중복 방지, 토큰이 없거나 실패하면 GitHub 예약이 예비로 돈다).
 */
export const AWARDS_CRON = "10 1-23/2 * * *";
export const PAGES_CRON = "40 1-23/2 * * *";

const WORKFLOW: Record<string, string> = { [AWARDS_CRON]: "awards.yml", [PAGES_CRON]: "pages.yml" };

export async function dispatchCollect(cron: string, token: string | undefined, repo = "nparkup/vidding", inputs?: Record<string, string>): Promise<string> {
  const wf = inputs ? "awards.yml" : WORKFLOW[cron];
  if (!wf) return "대상 아님";
  if (!token) return "ACTIONS_DISPATCH_TOKEN 없음";
  const r = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${wf}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "bidmatrix-collect-cron",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(inputs ? { ref: "main", inputs } : { ref: "main" }),
  });
  if (r.status !== 204) {
    const msg = `${wf} 실행 요청 실패: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
    console.error(msg);
    return msg;
  }
  return `${wf} 실행 요청`;
}

/** 매일 0시 10분(KST): 개찰 순위·참가업체 전체 수집 */
export const dispatchRank = (token: string | undefined) => dispatchCollect("rank", token, undefined, { mode: "rank", max_minutes: "300" });
