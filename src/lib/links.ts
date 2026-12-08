/**
 * 공고 상세 링크.
 * 공고가 1만 건이 넘어 공고마다 정적 페이지를 만들면 GitHub Pages 용량(1GB)과 빌드 시간을 넘는다.
 * 그래서 상세는 /bids/view?id=... 한 페이지가 /bids-data.json 에서 공고를 찾아 브라우저에서 그린다 (서버 배포도 같은 주소).
 */
export function bidHref(id: string, qs?: string): string {
  const q = new URLSearchParams({ id });
  return `/bids/view?${q}${qs ? `&${qs}` : ""}`;
}

/** 아파트(K-apt) 공고 상세: /apt-bids/view?no=입찰번호 한 페이지가 /apt-bids-data.json 에서 공고를 찾아 그린다 */
export function nuriBidHref(no: string): string {
  return `/nuri-bids/view?${new URLSearchParams({ no })}`;
}

export function aptBidHref(no: string): string {
  return `/apt-bids/view?${new URLSearchParams({ no })}`;
}

/** 국방전자조달(D2B) 공고 상세: /d2b-bids/view?id=… 한 페이지가 /d2b-bids-data.json 에서 공고를 찾아 그린다 */
export function d2bBidHref(id: string): string {
  return `/d2b-bids/view?${new URLSearchParams({ id })}`;
}
