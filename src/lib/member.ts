"use client";

/**
 * 가입·로그인한 회원의 사업자번호. 로그인 정보를 받으면 적어 두고(src/lib/account.ts), 로그아웃하면 지운다.
 * 같이 쓰는 PC에 회사 정보가 남지 않게 브라우저 저장소에는 적지 않고 화면 메모리에만 둔다.
 * 새로고침한 뒤에는 서버에서 회원 정보를 받아야 채워지므로, 화면은 useAccount() 가 바뀔 때 다시 읽는다.
 * 입찰점수 예측이 그 번호로 무료 체험 건수를 중계 서버와 맞춘다 (src/lib/trial.ts).
 */
/** 예전에 localStorage 에 적던 키. 남아 있으면 account.ts 가 지운다 */
export const MEMBER_KEY = "bm-member.v1";

export interface MemberLocal { bizno: string; company: string; at: number }

let member: MemberLocal | null = null;

export const readMember = (): MemberLocal | null => (member && /^\d{10}$/.test(member.bizno) ? member : null);
export function saveMember(m: MemberLocal) { member = m; }
export function clearMember() { member = null; }
