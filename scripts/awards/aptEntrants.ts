/**
 * 공동주택(K-apt) 최근 3개 연도 낙찰의 응찰 업체를 한꺼번에 채운다 (입찰 분석 공동주택 화면의 낙찰 업체 순위·경쟁사).
 * 최근 낙찰부터 묻고, 받은 것은 R2 apt/entrants.json.gz 에 몇 분마다 저장한다. 이미 받은 낙찰은 다시 묻지 않으므로
 * 시간 한도나 하루 호출 한도에 걸려 멈춰도 다음 실행이 이어 받는다. 다 채운 뒤에는 새 낙찰만 묻는다.
 * K-apt 게이트웨이는 초당 호출이 많으면 429를 돌려줘 동시에 2건만 묻고, 429·게이트웨이 오류가 이어지면 쉬었다 간다.
 * 업체명·낙찰 여부만 남기고 담당자 이름·전화는 버린다.
 * 실행: npx tsx --conditions=react-server scripts/awards/aptEntrants.ts (DATA_GO_KR_SERVICE_KEY, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, MAX_MINUTES)
 */
import { appendFileSync } from "node:fs";
import { askAptEntrants, fetchAptAwards } from "../../src/lib/kapt/client";
import { canUseR2, loadEntrants, saveEntrants } from "./aptEntrantsStore";

const MAX_MS = Math.min(330, Number(process.env.MAX_MINUTES || 300)) * 60_000;
const SAVE_EVERY = 5 * 60_000;
const PARALLEL = Number(process.env.APT_ENTRANTS_PARALLEL || 2);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!canUseR2()) throw new Error("Cloudflare 토큰이 없어 저장할 수 없습니다");
  const started = Date.now();
  const store = await loadEntrants();
  const before = Object.keys(store).length;
  const awards = (await fetchAptAwards()).filter((a) => a.prior.via === "낙찰" && a.prior.closedAt)
    .sort((a, b) => (b.prior.closedAt ?? "").localeCompare(a.prior.closedAt ?? ""));
  const nos = [...new Set(awards.map((a) => a.no))];
  const todo = nos.filter((no) => !store[no]);
  console.log(`공동주택 낙찰 ${nos.length.toLocaleString()}건, 저장소 ${before.toLocaleString()}건, 이번에 물을 것 ${todo.length.toLocaleString()}건`);

  let done = 0, failed = 0, lastSave = Date.now(), stop = "", streak = 0, i = 0;
  const save = async () => { const bytes = await saveEntrants(store); lastSave = Date.now(); return bytes; };
  const worker = async () => {
    while (!stop) {
      if (Date.now() - started > MAX_MS) { stop = "시간 한도"; break; }
      const no = todo[i++];
      if (!no) break;
      try {
        const e = await askAptEntrants(no);
        store[no] = [e.winner ?? "", e.names];
        done++;
        streak = 0;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failed++;
        if (/LIMITED|한도|EXCEEDS/i.test(msg)) { stop = `하루 호출 한도 (${msg})`; break; }
        // 연달아 실패하면 게이트웨이가 막은 것이라 1분 쉰다
        if (++streak >= 6) { console.warn(`연속 실패 ${streak}회, 1분 쉼: ${msg}`); await sleep(60_000); streak = 0; }
      }
      if (Date.now() - lastSave > SAVE_EVERY) {
        const bytes = await save();
        const min = (Date.now() - started) / 60_000;
        console.log(`${min.toFixed(0)}분: 받음 ${done.toLocaleString()}건·실패 ${failed.toLocaleString()}건 (분당 ${(done / min).toFixed(0)}건), 저장 ${(bytes / 1e6).toFixed(1)}MB`);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const bytes = await save();
  const have = nos.filter((no) => store[no]).length;
  const withNames = nos.filter((no) => store[no]?.[1].length).length;
  console.log(`끝: ${stop || "모두 물음"} · 이번에 받음 ${done.toLocaleString()}건·실패 ${failed.toLocaleString()}건 · 최근 3개 연도 낙찰 ${nos.length.toLocaleString()}건 중 ${have.toLocaleString()}건 조회됨(응찰 업체 있음 ${withNames.toLocaleString()}건), 남은 ${(nos.length - have).toLocaleString()}건 · 저장 ${(bytes / 1e6).toFixed(1)}MB`);
  // 워크플로가 남은 것이 많으면 다음 실행을 바로 잇는다 (.github/workflows/apt-entrants.yml)
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `left=${nos.length - have}\nstop=${stop === "시간 한도" ? "time" : "other"}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
