import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { PageHero } from "@/components/PageHero";
import { OPERATOR } from "@/lib/privacy";
import { TERMS_VERSION, WITHDRAW_DAYS } from "@/lib/terms";

export const metadata: Metadata = { title: "환불·취소 정책" };

/**
 * 매월 정기결제 환불·취소 정책 (결제 대행사 카드사 심사·소비자 고지용, 2026-12-30). 이용약관 제8조·제9조와 같은 내용을 한곳에 모은다.
 * 약관을 바꾸면 이 화면도 같이 고친다. 금액은 관리자 설정으로 바뀌므로 숫자를 적지 않고 요금제 화면을 가리킨다.
 */
function Sec({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 border-t border-ink-100 py-8 first:border-t-0">
      <h2 className="text-lg font-extrabold tracking-tight sm:text-xl">{title}</h2>
      <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-ink-700">{children}</div>
    </section>
  );
}

const L = ({ href, children }: { href: string; children: ReactNode }) => <Link href={href} className="font-semibold text-mint-600 underline">{children}</Link>;

export default function RefundPage() {
  const date = TERMS_VERSION.replace(/-/g, ". ") + ".";
  return (
    <>
      <PageHero title="환불·취소 정책" lead={<>비드매트릭스 이용권 매월 정기결제의 결제·해지·환불 기준입니다. 시행일 {date}</>} />
      <div className="container-x max-w-4xl py-6 sm:py-10">
        <Sec id="product" title="1. 판매 상품과 결제 방식">
          <ul className="list-disc space-y-1 pl-5">
            <li>상품: 입찰 공고·낙찰 자료 분석 정보를 이용하는 월 이용권(라이트·스탠다드). 이용권마다 한 달에 쓸 수 있는 공고 예측·입찰 분석 건수가 다릅니다. 금액과 건수는 <L href="/pricing">요금제</L> 화면에 안내하며 VAT를 포함합니다.</li>
            <li>결제 방식: 신용·체크카드 매월 정기결제(자동결제). 회원이 카드를 등록하고 정기결제에 동의하면 첫 달을 결제하고 바로 이용을 시작합니다.</li>
            <li>결제일: 첫 결제일과 같은 날짜에 매월 자동 결제합니다(그달에 그 날짜가 없으면 마지막 날). 결제일 3일 전에 결제 예정일과 금액을 이메일로 안내합니다.</li>
            <li>이용 기간: 결제일부터 다음 결제일 전날까지 한 달입니다(예: 3월 15일 결제 시 4월 14일까지).</li>
          </ul>
        </Sec>

        <Sec id="cancel" title="2. 정기결제 해지">
          <ul className="list-disc space-y-1 pl-5">
            <li>마이페이지 &gt; 이용권 구매내역에서 언제든 &lsquo;정기결제 해지&rsquo;를 누르면 됩니다. 별도 위약금이나 약정은 없습니다.</li>
            <li>해지하면 다음 결제일부터 결제되지 않습니다. 이미 결제한 기간은 종료일까지 그대로 이용할 수 있습니다.</li>
            <li>다음 결제일 전까지는 같은 화면에서 해지를 취소할 수 있습니다.</li>
            <li>회원 탈퇴를 신청하면 정기결제도 함께 해지되고 등록한 카드 정보(결제 대행사의 자동결제용 값)를 지웁니다.</li>
          </ul>
        </Sec>

        <Sec id="refund" title="3. 청약 철회와 환불">
          <ul className="list-disc space-y-1 pl-5">
            <li><b>전액 환불:</b> 각 달의 결제일부터 {WITHDRAW_DAYS}일 안에, 그 달 이용권으로 공고 예측과 입찰 분석을 한 건도 쓰지 않았다면 그 달 결제를 전액 환불합니다. 이때 정기결제도 함께 해지됩니다.</li>
            <li><b>청약 철회 제한:</b> 그 달 이용권으로 공고 예측이나 입찰 분석을 한 건이라도 쓰면 디지털 콘텐츠 제공이 시작된 것으로 보아 청약 철회가 제한됩니다(전자상거래 등에서의 소비자보호에 관한 법률 제17조 제2항 제5호). 이를 위해 결제 전에 무료 체험과 이 내용을 안내합니다.</li>
            <li><b>중도 해지:</b> 이용 중 해지하는 경우 남은 날짜만큼 나누어 돌려드리는 일할 환불은 하지 않으며, 이미 결제한 기간은 끝까지 이용할 수 있습니다.</li>
            <li><b>서비스 장애:</b> 운영자의 잘못으로 서비스를 24시간 넘게 이어서 이용하지 못했다면 그 기간만큼 이용 기간을 늘려 드리거나, 회원이 원하면 그 기간에 해당하는 금액을 돌려드립니다.</li>
            <li><b>서비스 종료:</b> 운영자가 서비스를 종료하면 남은 이용 기간에 해당하는 금액을 일할로 돌려드립니다.</li>
            <li><b>잘못된 결제:</b> 금액이 다르거나 중복된 결제 등 이용권에 적용할 수 없는 결제는 자동으로 취소하고 전액 돌려드립니다.</li>
          </ul>
        </Sec>

        <Sec id="fail" title="4. 결제 실패">
          <ul className="list-disc space-y-1 pl-5">
            <li>결제일에 카드 결제가 되지 않으면 이메일로 알리고 다음 날과 그다음 날 다시 시도합니다. 그 사이 유료 기능은 무료 체험 범위로 제한됩니다.</li>
            <li>마이페이지에서 카드를 바꾸면 바로 다시 결제하고 이용권이 이어집니다. 세 번 모두 실패하면 정기결제가 끝납니다.</li>
          </ul>
        </Sec>

        <Sec id="how" title="5. 환불 요청과 처리">
          <ul className="list-disc space-y-1 pl-5">
            <li>환불 요청은 {OPERATOR.email}로 회원 이메일 또는 사업자등록번호와 함께 보내 주세요.</li>
            <li>환불은 결제한 카드의 승인 취소로 하며, 요청을 확인한 날부터 3영업일 안에 처리합니다. 카드사 사정에 따라 실제 반영은 더 걸릴 수 있습니다.</li>
            <li>자세한 기준은 <L href="/terms#a8">이용약관 제8조(이용권과 요금)</L>와 <L href="/terms#a9">제9조(청약 철회와 환불)</L>를 따릅니다.</li>
          </ul>
        </Sec>

        <Sec id="seller" title="6. 판매자 정보">
          <ul className="list-disc space-y-1 pl-5">
            <li>상호 {OPERATOR.company} · 대표자 {OPERATOR.ceo} · 사업자등록번호 {OPERATOR.bizNo}</li>
            <li>주소 {OPERATOR.address}</li>
            {OPERATOR.mailOrder && <li>통신판매업 신고번호 {OPERATOR.mailOrder}</li>}
            <li>문의 {OPERATOR.email}</li>
          </ul>
        </Sec>
      </div>
    </>
  );
}
