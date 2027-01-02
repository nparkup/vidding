/** Cloudflare Workers TCP 소켓 (mailer.ts). @cloudflare/workers-types 를 들이지 않고 쓰는 만큼만 적는다 */
declare module "cloudflare:sockets" {
  export interface Socket {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    opened: Promise<unknown>;
    close(): Promise<void>;
    startTls(): Socket;
  }
  export function connect(addr: { hostname: string; port: number }, opts?: { secureTransport?: "off" | "on" | "starttls"; allowHalfOpen?: boolean }): Socket;
}
