import type { ReactNode } from "react";
import { BILLING_RETAIN_YEARS, OPERATOR, PRIVACY_VERSION } from "@/lib/privacy";


/**
 * 개인정보처리방침 본문. 사용자 요청(2026-12-31)으로 법정 기재사항만 둔다: 개인정보 보호법 제30조 제1항, 시행령 제31조 제1항
 * (처리 목적, 항목, 보유 기간, 파기, 제3자 제공, 위탁, 국외 이전, 정보주체 권리, 자동 수집 장치, 안전성 확보 조치, 보호책임자). 운영자 전화번호는 적지 않는다.
 * /privacy 페이지와 사이트 안 문서 창(LegalModal)이 같이 쓴다. 실제로 저장·처리하는 방식(worker/corp-lookup account.ts·admin.ts·metrics.ts·backup.ts)과 맞춰 적는다.
 * 저장 방식이 바뀌면 이 문서와 src/lib/privacy.ts PRIVACY_VERSION 을 같이 고친다.
 */

function Sec({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section id={`s${n}`} className="scroll-mt-24 border-t border-ink-100 py-8 first:border-t-0">
      <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">제{n}조 {title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-ink-700">{children}</div>
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-ink-100">
      <table className={`w-full text-left text-sm ${head.length > 2 ? "min-w-[560px]" : ""}`}>
        <thead className="bg-paper text-ink-500"><tr>{head.map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-ink-100 align-top">{r.map((c, j) => <td key={j} className="px-3 py-2">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export const privacyDate = () => PRIVACY_VERSION.replace(/-/g, ". ") + ".";

export function PrivacyBody() {
  return (
    <>
        <Sec n={1} title="개인정보의 처리 목적">
          <ul className="list-disc space-y-1 pl-5">
            <li>회원 가입과 확인, 로그인(간편 로그인 포함), 계정 보호</li>
            <li>무료 체험·이용권 사용 건수 확인, 이용권 정기결제와 해지·환불 처리, 결제 안내</li>
            <li>맞춤 공고 선별과, 수신에 동의한 경우 맞춤 공고·서비스 소식 메일 발송</li>
            <li>고객 문의 응대, 부정 이용 방지, 서비스 오류 확인</li>
          </ul>
        </Sec>

        <Sec n={2} title="처리하는 개인정보 항목">
          <Table
            head={["구분", "항목"]}
            rows={[
              ["회원가입 (필수)", "회사명, 사업자등록번호, 회원명, 연락처, 이메일, 비밀번호"],
              ["회원가입 (선택)", "맞춤 공고 조건(업종·면허, 지역, 사업 규모, 키워드), 이메일 수신 동의 여부"],
              ["간편 로그인 (선택)", "네이버·카카오·구글 회원 식별값과, 제공에 동의한 이메일·이름·휴대폰 번호"],
              ["이용권 결제", "결제 기록(이용권, 결제일, 금액), 카드사 이름과 카드 번호 끝 4자리, 결제 대행사가 발급한 자동결제용 값. 카드 번호 전체는 받지 않습니다"],
              ["2단계 인증 (선택)", "인증 앱 등록 키, 복구 코드"],
              ["서비스 이용", "분석한 공고와 사용 건수, 보관한 공고, 동의 기록"],
              ["비회원 이용", "입찰점수 예측에 입력한 사업자등록번호와 분석한 공고 번호"],
              ["자동 수집", "접속 기록, IP 주소, 기기·브라우저 종류, 쿠키"],
            ]}
          />
        </Sec>

        <Sec n={3} title="개인정보의 처리 및 보유 기간">
          <Table
            head={["정보", "보유 기간"]}
            rows={[
              ["회원 정보", "회원 탈퇴 때까지 (남은 이용권이 있어 탈퇴를 예약하면 이용권이 끝난 다음 날까지)"],
              ["자동결제용 값·카드 정보", "정기결제를 해지하거나 탈퇴할 때까지"],
              ["결제 기록", `${BILLING_RETAIN_YEARS}년 (전자상거래 등에서의 소비자보호에 관한 법률)`],
              ["탈퇴 기록(회사명·사업자등록번호·탈퇴일)", `${BILLING_RETAIN_YEARS}년 (결제 기록 확인과 무료 체험 중복 사용 방지)`],
              ["무료 체험 사용 기록", "마지막 사용 후 1년"],
              ["접속 기록", "최대 400일"],
            ]}
          />
        </Sec>

        <Sec n={4} title="개인정보의 파기 절차 및 방법">
          <p>보유 기간이 끝나거나 처리 목적을 이룬 개인정보는 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 지우며, 백업본에 남은 정보도 최대 약 90일 안에 함께 지워집니다.</p>
          <p>다른 법령에 따라 보존해야 하는 정보는 다른 정보와 분리해 보관합니다. 전자상거래 등에서의 소비자보호에 관한 법률에 따라 대금결제 기록(이용권, 결제일, 금액, 결제 수단)을 {BILLING_RETAIN_YEARS}년 동안 보존합니다.</p>
        </Sec>

        <Sec n={5} title="개인정보의 제3자 제공">
          <p>개인정보를 제3자에게 제공하지 않습니다. 다만 법령에 따라 요구되는 경우는 예외로 합니다.</p>
        </Sec>

        <Sec n={6} title="개인정보 처리의 위탁">
          <Table
            head={["위탁받는 자", "위탁 업무"]}
            rows={[
              ["(주)스마트로", "이용권 카드 결제와 정기결제 처리"],
              ["Cloudflare, Inc.", "서비스 운영 서버와 회원·결제 자료 저장"],
              ["GitHub, Inc.", "웹사이트 게시, 안내 메일 발송 작업 실행"],
            ]}
          />
        </Sec>

        <Sec n={7} title="개인정보의 국외 이전">
          <p>서비스 운영을 위해 아래와 같이 개인정보를 국외로 이전합니다(개인정보 보호법 제28조의8 제1항 제3호, 처리 위탁·보관).</p>
          <Table
            head={["이전받는 자", "국가", "시기·방법", "항목", "목적·보유 기간"]}
            rows={[
              ["Cloudflare, Inc. (privacy@cloudflare.com)", "미국 등", "서비스 이용 때마다 네트워크로 전송", "제2조의 항목", "서버 운영·자료 저장, 제3조의 보유 기간까지"],
              ["GitHub, Inc. (support.github.com 개인정보 문의)", "미국", "사이트 접속·안내 메일 발송 때 네트워크로 전송", "접속 정보, 메일 수신 회원의 이메일·회사명·회원명·맞춤 공고 조건", "웹사이트 게시·메일 발송, 발송 작업이 끝나면 삭제"],
            ]}
          />
          <p>국외 이전을 원하지 않으시면 회원가입을 하지 않거나 탈퇴하실 수 있습니다. 이 경우 로그인이 필요한 기능은 이용할 수 없습니다.</p>
        </Sec>

        <Sec n={8} title="정보주체의 권리·의무 및 행사 방법">
          <p>정보주체는 언제든 개인정보의 열람, 정정, 삭제, 처리 정지, 동의 철회를 요구할 수 있습니다. 마이페이지에서 직접 보고 고치거나 탈퇴할 수 있고, 그 밖의 요청은 아래 개인정보 보호책임자에게 보내 주시면 10일 안에 조치합니다. 대리인을 통해서도 요청할 수 있습니다.</p>
          <p>정보주체는 자신의 개인정보를 정확하게 유지하고, 다른 사람의 개인정보를 침해하지 않아야 합니다.</p>
        </Sec>

        <Sec n={9} title="자동 수집 장치의 설치·운영 및 거부">
          <p>로그인 유지에 필요한 쿠키만 씁니다. 광고나 행동 분석용 쿠키는 쓰지 않습니다. 브라우저 설정에서 쿠키를 거부할 수 있으며, 거부하면 로그인이 필요한 기능을 이용할 수 없습니다.</p>
        </Sec>

        <Sec n={10} title="개인정보의 안전성 확보 조치">
          <ul className="list-disc space-y-1 pl-5">
            <li>비밀번호 일방향 암호화, 중요한 개인정보 암호화 저장, 전송 구간 암호화</li>
            <li>개인정보 처리 시스템 접근 권한 최소화와 관리자 접속 기록 보관·점검</li>
            <li>정기 백업과 비정상 접근 차단</li>
          </ul>
        </Sec>

        <Sec n={11} title="개인정보 보호책임자">
          <p>개인정보 보호책임자 {OPERATOR.officer} · 연락처 <a href={`mailto:${OPERATOR.email}`} className="font-semibold text-mint-600 underline">{OPERATOR.email}</a></p>
        </Sec>
    </>
  );
}
