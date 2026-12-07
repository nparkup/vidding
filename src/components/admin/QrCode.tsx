"use client";

import { useEffect, useState } from "react";

/**
 * 문자열(otpauth:// 주소 등)을 QR 코드 SVG로 그린다. 브라우저 안에서만 만들고 외부 QR 서비스로 보내지 않는다.
 * 인코더(src/lib/vendor/qrcode-generator.mjs)는 이 화면을 열 때만 불러온다.
 */
export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const [cells, setCells] = useState<{ n: number; path: string } | null>(null);

  useEffect(() => {
    let alive = true;
    import("@/lib/vendor/qrcode-generator.mjs").then(({ qrcode }) => {
      const qr = qrcode(0, "M"); // 0 = 길이에 맞춰 버전 자동
      qr.addData(value, "Byte");
      qr.make();
      const n = qr.getModuleCount();
      let path = "";
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c} ${r}h1v1h-1z`;
      if (alive) setCells({ n, path });
    });
    return () => { alive = false; };
  }, [value]);

  const q = 4; // 바깥 여백(quiet zone) 4칸
  return (
    <div className="inline-block rounded-xl border border-ink-100 bg-white p-2" style={{ width: size + 18, height: size + 18 }}>
      {cells && (
        <svg role="img" aria-label={label} width={size} height={size} viewBox={`${-q} ${-q} ${cells.n + q * 2} ${cells.n + q * 2}`} shapeRendering="crispEdges">
          <rect x={-q} y={-q} width={cells.n + q * 2} height={cells.n + q * 2} fill="#fff" />
          <path d={cells.path} fill="#000" />
        </svg>
      )}
    </div>
  );
}
