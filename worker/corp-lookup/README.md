# 기업 정보 중계 서버 (Cloudflare Worker)

평가점수 예측의 "사업자번호 조회"는 공공데이터포털 서비스키가 필요하다. GitHub Pages는 정적 사이트라 키를 숨길 곳이 없어서,
이 Worker가 키를 비밀값으로 들고 국세청·나라장터·금융위원회 API를 대신 호출한다. 조회 로직은 `src/lib/corpLookup.ts`.

## 처음 한 번 설정

1. Cloudflare 무료 가입 후 대시보드의 Workers & Pages 화면을 한 번 열어 workers.dev 하위 도메인을 만든다.
2. My Profile > API Tokens > Create Token > "Edit Cloudflare Workers" 템플릿으로 토큰을 만든다.
3. GitHub 저장소 Settings > Secrets and variables > Actions 에 추가한다.
   - `CLOUDFLARE_API_TOKEN`: 2번 토큰
   - `CLOUDFLARE_ACCOUNT_ID`: 대시보드 오른쪽의 Account ID
   - `DATA_GO_KR_SERVICE_KEY`: 이미 있음
4. Actions > "기업 정보 중계 서버 배포" 를 실행한 뒤, "GitHub Pages 배포" 를 한 번 실행한다.
   Pages 빌드가 계정의 workers.dev 주소를 찾아 사이트에 넣는다. 주소를 직접 정하려면 저장소 변수 `CORP_API_URL` 을 쓴다.

허용 사이트는 `wrangler.toml` 의 `ALLOWED_ORIGINS`, 같은 번호는 12시간 캐시한다.

## 유사 실적 조회

평가점수 예측에서 사업자번호를 조회하면, 브라우저가 이 Worker에 최근 1년 낙찰 이력을 15주씩 나눠 묻는다 (`?perf=용역&bizno=&from=&to=`).
Worker는 그 기간을 7일 단위로 다시 쪼개 조달청 낙찰정보서비스를 부른다(이 API는 사업자번호 조건을 받지만 7일까지만 조회된다). 로직은 `src/lib/perfLookup.ts`.

- 공공데이터포털은 초당 요청 수를 제한한다(2026-11-13 실측: 초당 20회 통과, 40회는 429 후 20초가량 차단). 호출 간격 150ms, 브라우저 동시 묶음 2개로 맞췄다.
- 하루 호출 한도도 있다. 처음 조회하는 업체는 업무구분 하나에 약 53회를 쓴다(1년). 3년이면 약 157회라 2026-11-13에 1년으로 줄였다. 개발계정 한도를 넘으면 "일일 서비스 요청제한 횟수 초과"로 실패하므로, 실제 운영 전에 낙찰정보서비스 운영계정(트래픽 증가)을 신청한다.
- 끝난 지 일주일 넘은 기간은 결과가 바뀌지 않아 30일 캐시한다. 한 주라도 실패한 묶음은 캐시하지 않는다.
- 낙찰 건의 세부품명·중분류는 `?ntce=공고번호,…&biz=용역` 으로 입찰공고정보서비스에서 가져온다.

## 낙찰 저장소 (R2)

유사 실적과 낙찰률 통계는 Cloudflare R2 버킷 `bidmate-awards` 에 모은 나라장터 낙찰 10년치(유사 실적은 최근 5년)를 먼저 쓴다. 조회 때 조달청 API를 부르지 않는다.

- 수집: `.github/workflows/awards.yml` → `scripts/awards/collect.ts`. 한 주씩 낙찰·공고·참가가능지역·업종제한을 받아 `raw/` 에 두고,
  공고번호로 합쳐 사업자번호 6~9번째 자리별 `shards/0000~9999.json.gz` 와 `stats/` 를 만든다. 처음 채우는 기간은 실행마다 100분씩 며칠에 나눠 채운다.
- Worker: `GET /?awards=사업자번호&biz=용역` (R2 바인딩 `AWARDS`). 저장소가 그 기간을 다 채우기 전에는 화면이 예전 방식(`?perf=`)으로 직접 조회한다.
- 사이트 빌드: `scripts/awards/forBuild.ts` 가 최근 1년 낙찰률 통계, 같은 수요기관의 과거 유사 공고, 지금 공고의 세부품명·중분류를 R2에서 읽는다.
- 용량: R2 사용량이 승인 용량(저장소 변수 `R2_APPROVED_BYTES`, 기본 5GB)의 90%에 닿거나 예상 최종 용량이 넘으면 수집이 올리지 않고 실패로 끝난다.
  사용자 승인 후 변수를 올려야 이어진다. 2026-11-15 첫 수집 기준 약 2년치가 0.12GB여서 5년치는 약 0.35GB로 예상한다.
- 토큰: `CLOUDFLARE_API_TOKEN` 에 Workers R2 Storage Write 권한이 있어야 한다. 수집 워크플로의 "R2 권한 확인" 단계가 읽기·쓰기를 시험한다.

## 관리자 화면 API와 운영 지표

관리자 화면(`/admin`, `src/components/admin/AdminConsole.tsx`)은 `?admin=동작` 으로 이 Worker를 부른다. 로그인(`?admin=login`)만 빼고 모두 12시간 서명 토큰이 필요하다. 동작 목록은 `admin.ts` 머리말.

- 회원: R2 `members/{사업자번호}.json` (가입 정보·상태·관리 메모), `trial/{사업자번호}.json` (무료 체험 사용 공고), `billing/{사업자번호}.json` (결제 기록, 결제 대행사 연동 전이라 관리자가 적는다)
- 이용 정지(`status: "suspended"`)한 사업자번호는 `?trial=` 이 새 공고를 더하지 않고 `suspended: true` 를 돌려준다
- 운영 지표: Durable Object `Metrics`(`metrics.ts`, SQLite). 요청마다 경로·상태·처리 시간, 그 사이 공공데이터포털·Anthropic 호출(전역 fetch를 감싸 센다)을 날짜별로 더한다.
  사이트는 화면을 옮길 때 `?pv=1&p=경로` 를 보낸다(`src/components/PageBeacon.tsx`). 순 방문은 그날만 쓰는 무작위 값과 IP·브라우저 정보를 섞은 해시로 세고 이틀 뒤 지운다. IP는 앞 세 자리만 남긴다.

## 기업 특허 (?patents=사업자번호)

기본: 특허청 등록원부 사업자 권리목록 (공공데이터포털 15124946 `PttRgstRtInfoInqSvc/getBusinessRightList`, searchType=1 사업자등록번호).
공공데이터포털 서비스키(DATA_GO_KR_SERVICE_KEY)를 그대로 쓰므로 포털에서 활용신청(자동승인)만 하면 된다. 개발계정 하루 10,000회.
예비: KIPRIS_API_KEY 가 있으면 등록원부가 실패할 때 KIPRIS Plus(출원인 법인 → 특허·실용 등록공보)로 찾는다 (월 상한 950회, KIPRIS_MONTHLY_LIMIT).
결과는 R2 patents/{사업자번호}.json 에 30일 둔다 (src/lib/patents.ts).

## 회원 개인정보 암호화 (sealed.ts)

- 저장소 Secrets `MEMBER_KEY`(16자 이상 임의 문자열)를 넣으면 corp-worker.yml 이 Worker 비밀값으로 넣는다. 잃어버리면 회원 자료를 풀 수 없으니 따로 보관한다.
- `members/`·`billing/`·`withdraw/`·`retain/`·`mybox/`·`bizcorp/`·`oauth/`·`orders/`, `config/auth-key.json`, `config/admin-totp.json` 을 AES-256-GCM(파일 경로를 AAD로)으로 암호화해 쓴다. 다른 자료는 그대로다.
- 예전 평문 파일은 매시 25분 예약 작업(또는 관리자 화면 백업 카드의 '지금 암호화')이 암호화한다. 백업은 암호화된 그대로 복사한다.
- 키를 바꿀 때는 예전 키를 `MEMBER_KEY_OLD` 에 함께 넣는다. 없이 바꾸면 배포 단계가 멈춘다.
- 키 없이 암호화된 파일을 읽으면 오류를 낸다(빈 회원으로 보고 다시 가입받지 않게). 관리자 2단계 인증이 풀리지 않으면 R2 에서 `config/admin-totp.json` 을 지우면 꺼진다.

## 공격 방어 (2026-12-28 보안 점검)

- 비밀번호·인증 코드 시도: `security.ts takeTry`. 회원마다 15분에 5번(찾아낸 회원 ID 기준), 관리자 인증 코드는 확인표마다 5번·전체 1시간 50번. 관리자 아이디·비밀번호 단계는 잠그지 않는다(사용자 결정).
- 하루 한도: `takeDaily`. 회원 조회 2,000·새 판독 300(`AI_MEMBER_DAILY`)·저장 2,000·예측 저장 300, 비회원 공공데이터 조회 합계 20,000(`ANON_DATA_DAILY`), 판독 전체 1,500.
- 관리자 토큰은 로그인한 브라우저의 HttpOnly 쿠키(`__Host-bm_a`)와 짝이 맞아야 통한다. 간편 로그인도 시작한 브라우저(`__Host-bm_o`)에서만 끝낼 수 있다.
- 사이트 화면의 보안 정책(CSP)은 `scripts/csp.mjs` 가 빌드 뒤에 넣는다. 새 외부 스크립트·서버를 쓰면 그 목록에 더한다.

## 로봇 자동 차단

- 숨은 함정 주소, 자동 조종 브라우저, 가짜 검색 로봇, 크롬 흉내, 오래 이어진 과다 요청을 찾으면 IP를 7일(다시 걸리면 30일) 막는다 (`botguard.ts`). 관리자 화면 > 접속 차단에서 보고 푼다.
- 저장소 Secrets `CF_FIREWALL_TOKEN`(선택, bidmatrix.co.kr 존의 Zone 읽기·Firewall Services 편집)을 넣고 corp-worker.yml 을 돌리면 Cloudflare 앞단에서도 막는다.
