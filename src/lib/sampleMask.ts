/** 예시 화면(메인·보고서 샘플)에 실제 공고를 쓸 때 거르는 규칙 */

/** 예시 화면에 쓰지 않을 공고명 ("AI·인공지능"이 들어간 공고명은 쓰지 않는다, 사이트 문구 규칙) */
export const NO_SAMPLE = /(^|[^A-Za-z])AI([^A-Za-z]|$)|인공지능/i;

/** 학교 이름을 "OOO 초등학교"처럼 가린다. "기초·최초·당초" 같은 낱말은 건드리지 않는다 */
export function maskSchool(text: string): string {
  return text.replace(/(^|[\s(])([가-힣]{1,6}?)(초등학교|초|중학교|고등학교)(?=[\s)]|$)/g, (m, pre: string, name: string, kind: string) => {
    if (kind === "초" && /^(기|최|당|연|월|년)$/.test(name)) return m;
    const label = kind === "초" || kind === "초등학교" ? "초등학교" : kind;
    return `${pre}OOO ${label}`;
  }).replace(/(^|[\s(])([가-힣]{1,6}?)고(?=\s)/g, (m, pre: string, name: string) => {
    // "초월고 고교학점제"처럼 줄인 고등학교 이름. "최고·공고·광고·창고·재고" 같은 낱말(앞 글자로 판단)은 건드리지 않는다
    if (/(최|제|재|공|참|광|경|보|특|신|사|원|수|마|입|출|금|잔|창|재)$/.test(name)) return m;
    return `${pre}OOO 고등학교`;
  });
}

/*
 * 메인 화면 예시(목업·미리보기·체험)에 실제 공고를 쓸 때 발주기관·단지·업체 이름을 "OOOO"로 가린다 (사용자 요청 2026-12-10).
 * 공고 검색·상세 같은 실제 서비스 화면은 가리지 않는다. 브라우저에서도 쓰므로 서버 전용 모듈을 쓰지 않는다.
 */

/** 가린 자리 표시 */
export const MASK = "OOOO";

/** 시·도 이름 (긴 것부터) */
const SIDO = [
  "서울특별시", "부산광역시", "대구광역시", "인천광역시", "광주광역시", "대전광역시", "울산광역시", "세종특별자치시",
  "경기도", "강원특별자치도", "강원도", "충청북도", "충청남도", "전북특별자치도", "전라북도", "전라남도", "전남광주통합특별시",
  "경상북도", "경상남도", "제주특별자치도",
  "서울", "부산", "대구", "인천", "대전", "울산", "세종", "경기", "강원", "충북", "충남", "전북", "전남", "경북", "경남", "제주",
];

/** 시·군 이름 앞부분. 보통 낱말과 겹치는 것(음성·예산·부여·진도·영광·장수·구리·고성·고령·영양·상주·기장·달성 등)은 뺀다 */
const SIGUN = (
  "수원 성남 의정부 안양 부천 광명 평택 동두천 안산 고양 과천 남양주 오산 시흥 군포 의왕 하남 용인 파주 이천 안성 김포 화성 양주 포천 여주 양평 가평 연천 " +
  "춘천 원주 강릉 동해 태백 속초 삼척 홍천 횡성 영월 평창 정선 철원 화천 양구 인제 양양 " +
  "청주 충주 제천 보은 옥천 영동 증평 진천 괴산 단양 천안 공주 보령 아산 서산 논산 계룡 당진 금산 서천 청양 홍성 태안 " +
  "전주 군산 익산 정읍 남원 김제 완주 진안 무주 임실 순창 고창 부안 목포 여수 순천 나주 광양 담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 장성 완도 신안 " +
  "포항 경주 김천 안동 구미 영주 영천 문경 경산 의성 청송 영덕 청도 성주 칠곡 예천 봉화 울진 울릉 " +
  "창원 진주 통영 사천 김해 밀양 거제 양산 의령 함안 창녕 남해 하동 산청 함양 거창 합천 서귀포 광주"
 +
  // 자치구·일반구·신도시 이름 앞부분 (수정·동안·상당·수영·연수·사상·수지·단원·청원·동작·소사 등 보통 낱말은 뺀다)
  " 강남 강동 강북 강서 관악 광진 구로 금천 노원 도봉 동대문 마포 서대문 서초 성동 성북 송파 양천 영등포 용산 은평 종로 중랑" +
  " 해운대 금정 연제 사하 달서 수성 미추홀 부평 계양 남동 유성 대덕 일산 덕양 분당 중원 팔달 장안 권선 영통 기흥 처인" +
  " 상록 만안 원미 오정 덕진 완산 흥덕 서원 의창 성산 진해 판교 동탄 광교 위례 송도 청라"
).split(" ");

/** 이 낱말로 끝나면 고유 이름(기관·시설·단체)으로 본다. 앞에 두 글자 이상이 붙어야 가린다 */
const PLACE_SUFFIX = [
  "초등학교", "중학교", "고등학교", "대학교", "대학", "교육지원청", "교육청", "산학협력단", "의료원", "병원", "보건소", "센터", "도서관",
  "체육회", "공단", "재단", "협회", "조합", "농협", "수협", "청사", "세무서", "소년원", "연구원", "연구소", "박물관", "미술관", "복지관",
  "수련원", "유치원", "어린이집", "경찰서", "소방서", "우체국", "아파트", "정수장", "사업소", "사업단", "지사", "본부",
  "의회", "회관", "문화의집", "경로당", "캠퍼스", "저수지", "시장", "공원", "댐", "마을", "농장", "수산",
];

const WORD = "[가-힣A-Za-z0-9]";
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 기관 이름에서 떼어 낼 행정·기관 꼬리 (긴 것부터) */
const ADMIN_TAIL = /(통합특별시|특별자치시|특별자치도|특별시|광역시|교육지원청|교육청|도|시|군|구)$/;

/** 기관·단지 이름을 낱말로 나눈 것과 그 앞부분(꼬리 뗀 것)을 모은다 */
function nameParts(names: (string | undefined)[]): string[] {
  const out = new Set<string>();
  for (const n of names) {
    if (!n) continue;
    for (let t of n.split(/[\s()[\],·]+/)) {
      t = t.replace(/^(사단법인|재단법인|사회복지법인|학교법인|의료법인|주식회사|㈜|\(주\)|\(사\)|\(재\))/, "");
      if (t.length < 2 || /^(각|수요기관|조달청|입대의|관리주체|입주자대표회의)$/.test(t)) continue;
      out.add(t);
      const stem = t.replace(ADMIN_TAIL, "");
      if (stem.length >= 2 && stem !== t) out.add(stem);
    }
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** 공고명 속 연도 표기를 뺀다: "2027년 OOOO", "(2026년도) OOOO", "2026학년도 OOOO" → "OOOO" */
export function stripYear(title: string): string {
  return title
    .replace(/[\[(]\s*(19|20)\d{2}\s*(년도?|학년도)\s*[\])]\s*/g, "")
    .replace(/(?<![\d])(19|20)\d{2}\s*(년도?|학년도)(?![가-힣])\s*/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/**
 * 공고명 속 기관·지역·학교·시설·업체 이름을 "OOOO"로 가린다.
 * names 는 이 공고의 발주기관·수요기관·단지 이름 (공고명에 그대로 들어간 경우가 많다).
 */
export function maskTitle(title: string, names: (string | undefined)[] = []): string {
  // 연도 표기("2027년", "2026년도", "2026학년도")는 빼고 보여 준다 (사용자 요청 2026-12-30, 메인 예시 공고)
  let s = maskSchool(stripYear(title)).replace(/OOO (초등학교|중학교|고등학교)/g, `${MASK}$1`);
  // 업체 이름: (주)OOO, OOO(주), 주식회사 OOO
  s = s.replace(new RegExp(`(\\(주\\)|㈜|주식회사\\s?)${WORD}+|${WORD}+(\\(주\\)|㈜)`, "g"), MASK);
  // 이 공고의 기관·단지 이름과 그 앞부분, 시·도와 시·군 이름 (낱말 첫머리에서만)
  const parts = [...nameParts(names), ...SIDO, ...SIGUN];
  for (const p of parts) {
    s = s.replace(new RegExp(`(?<!${WORD})${esc(p)}(특별시|광역시|특별자치시|특별자치도|도|시|군|구)?`, "g"), MASK);
  }
  // 기관·시설 꼬리로 끝나는 낱말 (앞 두 글자 이상)
  s = s.replace(new RegExp(`(?<!${WORD})${WORD}{2,14}?(${PLACE_SUFFIX.join("|")})(?!${WORD})`, "g"), (m, suf: string) => (m.startsWith(MASK) && m.length === MASK.length + suf.length ? m : `${MASK}${suf}`));
  // 줄인 학교 이름 ("근명중", "대화고", "도림초,"), 읍·면, "당암2리" 같은 마을, 건물이 아닌 "OO동"
  s = s.replace(new RegExp(`(?<!${WORD})([가-힣]{2,4})(여중|여고|중|초|고)(?=[\\s,)\\]]|$)`, "g"), (m, name: string, k: string) =>
    /(진행|사용|추진|운영|시행|검토|준비|작업|설치|공사|입찰|최|공|참|광|경|보|특|신|원|입|출|창|재|제|기|당|연)$/.test(name) ? m : `${MASK}${k === "초" ? "초등학교" : k === "중" || k === "여중" ? "중학교" : "고등학교"}`);
  s = s.replace(new RegExp(`(?<!${WORD})[가-힣]{1,4}(읍|면)(?=[\\s,)]|$)`, "g"), (m, k: string) => (/(전|일|측|이|정|평|단|표|도|지|화|장|양|내|외|대|반|국|방|후|당|구|체|석|냉|라|목|솜|세|가|수|곡|하|상|복|안|접|서|노|각|양|全)(읍|면)$/.test(m) ? m : `${MASK}${k}`));
  s = s.replace(new RegExp(`(?<!${WORD})[가-힣]{1,4}\\d*리(?=[\\s,)]|$)`, "g"), (m) => (/\d리$/.test(m) ? `${MASK}리` : m));
  s = s.replace(new RegExp(`(?<!${WORD})([가-힣]{2,3})동(?=[\\s,)]|$)`, "g"), (m, name: string) =>
    /(교사|본관|신관|별관|급식|기숙|생활|체육|강당|연구|실험|관리|후생|복지|공동|자동|활동|이동|노동|운동|변동|연동|작동|구동|가동|출동|협동|합동|행동|진동|유동|전동|수동|감동|부동|청동|교|관|사|실|식)$/.test(name) ? m : `${MASK}동`);
  // 가린 자리가 이어지면 하나로
  return s.replace(new RegExp(`(${MASK})+`, "g"), MASK).replace(new RegExp(`${MASK}(\\s*${MASK})+`, "g"), MASK);
}

/** 기관 이름 하나를 "OOOO시"·"OOOO교육청"처럼 종류만 남기고 가린다 */
export function maskAgency(name: string | undefined): string {
  if (!name) return MASK;
  const last = name.trim().split(/\s+/).pop() ?? "";
  const kind = last.match(/(교육지원청|교육청|산학협력단|초등학교|중학교|고등학교|대학교|대학|의료원|병원|보건소|공사|공단|재단|센터|본부|지사|사업소|연구원|청|시|군|구|도|부|처)$/)?.[1];
  return kind ? `${MASK}${kind}` : MASK;
}

/** 업체 이름을 가린다 ("누리소프트(주)" → "(주)OOOO") */
export function maskCompany(name: string | undefined): string {
  if (!name) return MASK;
  return /\(주\)|㈜|주식회사/.test(name) ? `(주)${MASK}` : MASK;
}

/** 예시로 쓰지 않을 공고 (상품·업체 이름이 공고명에 그대로 들어가는 디지털서비스·제3자단가 등) */
export const NO_SAMPLE_NAMED = /디지털서비스|제3자단가|우수조달|Naver|네이버|카카오|MS\s|Microsoft|오피스\s?365|구독/i;

/** 예시 공고 한 건의 공고명·기관 이름을 가린다 (공고 상세로 가는 번호 등 나머지는 그대로) */
export function maskBid<T extends { title: string; demandAgency: string; agency: string }>(b: T): T {
  return { ...b, title: maskTitle(b.title, [b.demandAgency, b.agency]), demandAgency: maskAgency(b.demandAgency), agency: maskAgency(b.agency) };
}

/** 예시로 쓸 만한 공고인지 ("AI" 문구·상품명이 들어간 공고는 쓰지 않는다) */
export const sampleOk = (title: string) => !NO_SAMPLE.test(title) && !NO_SAMPLE_NAMED.test(title);
