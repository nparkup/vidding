/**
 * 정적 사이트 HTML 마다 콘텐츠 보안 정책(CSP)을 넣는다 (build-static.mjs 가 빌드 뒤에 부른다).
 *
 * GitHub Pages 는 응답 헤더를 정할 수 없어 <meta http-equiv> 로 넣는다. 화면에 글자를 끼워 넣는 공격(XSS)이 성공해도
 * - 페이지에 원래 있던 인라인 스크립트(내용의 SHA-256 해시로 하나하나 허용)와 정해 둔 주소의 스크립트만 돌고
 * - 훔친 값을 정해 두지 않은 서버로 보내지 못하게 한다 (connect-src)
 * 새 외부 스크립트나 서버를 쓰게 되면 아래 목록에 더한다. 빠지면 브라우저 콘솔에 Content Security Policy 오류가 뜬다.
 *
 * 결제창(포트원)은 PG 마다 다른 주소를 iframe·폼으로 열어 frame-src·form-action 은 https 전체를 둔다.
 * frame-ancestors(다른 사이트 안에 끼워 넣기 막기)는 meta 로 쓸 수 없어 layout.tsx 의 frameGuard 스크립트가 대신한다.
 */
import { createHash } from "crypto";
import { readdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";

const SCRIPT_HOSTS = ["https://challenges.cloudflare.com", "https://cdn.portone.io", "https://*.portone.io", "https://*.iamport.co", "https://*.iamport.kr", "https://t1.kakaocdn.net", "https://static.cloudflareinsights.com"];
const CONNECT_HOSTS = ["https://*.portone.io", "https://*.iamport.co", "https://*.iamport.kr", "https://*.kakao.com", "https://challenges.cloudflare.com", "https://cloudflareinsights.com"];

const INLINE = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;

/** 페이지 하나의 정책. api 는 중계 서버 주소 */
export function policyOf(html, api = "") {
  const hashes = new Set();
  for (const [, attrs, code] of html.matchAll(INLINE)) {
    if (/\ssrc\s*=/i.test(attrs) || !code) continue;
    hashes.add(`'sha256-${createHash("sha256").update(code, "utf8").digest("base64")}'`);
  }
  let apiOrigin = "";
  try { apiOrigin = new URL(api).origin; } catch { /* 중계 서버 없음 */ }
  return [
    "default-src 'self'",
    `script-src 'self' ${[...hashes, ...SCRIPT_HOSTS].join(" ")}`,
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${["'self'", apiOrigin, ...CONNECT_HOSTS].filter(Boolean).join(" ")}`,
    "frame-src 'self' https:",
    "form-action 'self' https:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

export function withCsp(html, api) {
  if (html.includes('http-equiv="Content-Security-Policy"')) return html;
  // 정책은 그 뒤에 나오는 스크립트에만 걸리므로 <head> 바로 뒤에 넣는다 (문자 인코딩 표시는 앞에 둔다)
  const meta = `<meta charSet="utf-8"/><meta http-equiv="Content-Security-Policy" content="${policyOf(html, api)}"/>`;
  const out = html.replace(/<head>(?:<meta charSet="utf-8"\/>)?/, () => `<head>${meta}`);
  if (out === html) throw new Error("<head> 를 찾지 못해 보안 정책을 넣지 못했습니다");
  return out;
}

export function addCsp(dir, api) {
  let n = 0;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith(".html")) continue;
    const f = join(e.parentPath ?? e.path, e.name);
    writeFileSync(f, withCsp(readFileSync(f, "utf8"), api));
    n++;
  }
  return n;
}
