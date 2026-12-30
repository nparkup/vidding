import type { Metadata } from "next";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./globals.css";
import { resetOnReloadScript } from "@/lib/resetOnReload";
import { PageBeacon } from "@/components/PageBeacon";
import { IpGate } from "@/components/IpGate";

export const viewport = { themeColor: "#012060" };

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://bidmatrix.co.kr";
const SITE_TITLE = "비드매트릭스 | 입찰공고 낙찰정보 빅데이터 분석 정보";
const SITE_DESC =
  "입찰공고 낙찰정보 빅데이터 분석 정보. 용역·공사·물품 전 업종 나라장터 공고를 면허·지역·규모·경쟁 강도·실적·준비 기간을 정밀 평가해 참가조건, 제출서류, 입찰 가능성까지 정리해 드립니다.";
/** 카카오톡·페이스북·X 공유 썸네일. 없으면 카카오가 화면의 첫 그림(발주기관 CI)을 집어 간다 (원본 scripts/og/og-image.html) */
// 이미지를 바꾸면 ?v= 숫자를 올린다 (카카오가 이미지 주소별로 캐시)
const OG_IMAGE = { url: `${SITE_URL}/og-image.png?v=3`, width: 1200, height: 630, alt: "비드매트릭스 입찰공고 낙찰정보 빅데이터 분석 정보" };

/**
 * 검색 노출 (사용자 요청 2026-12-14): 정식 오픈 전까지 네이버·구글 등 포털 검색에 안 나오게 모든 페이지에 noindex·nofollow.
 * 오픈할 때 false 를 true 로 바꾸면 된다. robots.txt 로 막지 않는 이유: 막으면 검색 로봇이 noindex 를 못 읽어
 * 주소만 검색에 남을 수 있고, 카카오톡 공유 썸네일도 못 가져간다.
 */
const SEARCH_INDEXING = false;

export const metadata: Metadata = {
  robots: SEARCH_INDEXING ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } },
  metadataBase: new URL(SITE_URL),
  title: { default: SITE_TITLE, template: "%s | 비드매트릭스" },
  description: SITE_DESC,
  openGraph: {
    type: "website",
    siteName: "비드매트릭스",
    locale: "ko_KR",
    url: "./",
    title: SITE_TITLE,
    description: SITE_DESC,
    images: [OG_IMAGE],
  },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SITE_DESC, images: [OG_IMAGE.url] },
};

const BOT_TRAP = process.env.NEXT_PUBLIC_CORP_API ? `${process.env.NEXT_PUBLIC_CORP_API.replace(/\/+$/, "")}/archive/bid-list` : "";

/** 다른 사이트가 이 화면을 투명한 틀(iframe)에 넣고 클릭을 가로채지 못하게: 틀 안에서 열리면 내용을 감추고 원래 주소로 빠져나온다 */
/**
 * 로그인해 둔 브라우저인지 React보다 먼저 표시한다 (html data-auth="1").
 * 새로고침 직후 회원 정보를 서버에서 받는 동안 헤더에 '로그인·무료 체험'이 잠깐 보였다 사라지지 않게
 * SiteHeader가 그 사이 버튼 자리를 비워 둔다. 조건은 src/lib/account.ts readSaved와 같게
 * (저장된 토큰 cookie=true·만료 전, 세션 쿠키 bm_alive, 1시간 미사용 아님).
 */
const authHint = `try{var j=JSON.parse(localStorage.getItem("bm-auth.v1")||"null"),n=Date.now(),t=Number(localStorage.getItem("bm-active.v1")||0)||0,c=location.protocol==="https:"?"__Host-bm_alive":"bm_alive";if(j&&j.cookie===true&&j.exp>n&&!(t>0&&n-t>36e5)&&document.cookie.split(/;\\s*/).indexOf(c+"=1")>=0)document.documentElement.setAttribute("data-auth","1")}catch(e){}`;

const frameGuard = `if(self!==top){document.documentElement.style.display="none";try{top.location=self.location.href}catch(e){}}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <meta name="referrer" content="strict-origin-when-cross-origin" />
        <script dangerouslySetInnerHTML={{ __html: frameGuard }} />
        {/* 새로고침하면 고른 조건·조회 결과를 처음 상태로 (src/lib/resetOnReload.ts) */}
        <script dangerouslySetInnerHTML={{ __html: resetOnReloadScript }} />
        <script dangerouslySetInnerHTML={{ __html: authHint }} />
      </head>
      <body>
        {children}
        <PageBeacon />
        <IpGate />
        {/* 로봇 함정: 사람에게는 보이지 않고 읽어 주기·키보드로도 닿지 않는 링크. robots.txt 로 금지한 주소라 따라오면 규칙을 어긴 수집 로봇이다 (worker botguard.ts) */}
        {BOT_TRAP && <a href={BOT_TRAP} rel="nofollow noopener" tabIndex={-1} aria-hidden="true" hidden>bid list archive</a>}
      </body>
    </html>
  );
}
