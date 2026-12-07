"use client";

import { useState } from "react";
import { Tooltip } from "./Tooltip";
import { CHART, useWidth } from "./useWidth";
import { textW } from "./ColumnChart";

export interface Series {
  name: string;
  color: string;
  dash?: boolean;
  /** xs와 같은 길이, 값이 없으면 null */
  values: (number | null)[];
}

/**
 * 선 차트 (같은 단위 값 여러 개, 축 하나). 가까운 점에 세로선과 말풍선.
 * 두 줄 이상이면 범례를 위에 둔다. 점마다 값을 적는다(점 사이가 좁으면 세로로 세운다). 두 번째 줄 값은 점 아래에 적는다.
 */
export function LineChart({ xs, series, tips, fmt, height: h0 = 190, ariaLabel, pad = 0.3 }: { xs: string[]; series: Series[]; tips: string[][]; fmt: (v: number) => string; height?: number; ariaLabel: string; pad?: number }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null && v > 0));
  if (!xs.length || !all.length) return null;
  const n = xs.length;
  const PL = 50, PR = 10;
  const gap = n <= 1 ? W : (W - PL - PR) / (n - 1);
  const labeled = series.filter((s) => !s.dash);
  const labelW = Math.max(0, ...labeled.flatMap((s) => s.values.map((v) => (v !== null && v > 0 ? textW(fmt(v)) : 0))));
  const vertical = labelW > gap - 4;
  const room = vertical ? Math.ceil(labelW) + 10 : 16;
  const PT = 10 + room, PB = 22 + (labeled.length > 1 ? room : 0);
  const height = h0 + room + (labeled.length > 1 ? room : 0);
  // 세로축: 값 범위가 아주 좁아도(예: 88.0~88.1%) 눈금이 겹치지 않게, 적어도 pad×4 폭을 잡고 보기 좋은 간격(1·2·2.5·5×10ⁿ)으로 나눈다
  const dLo = Math.min(...all), dHi = Math.max(...all);
  const span = Math.max(dHi - dLo, pad * 4, 1e-9);
  const step = niceStep(span / 3);
  const lo = Math.floor((dLo - pad) / step) * step, hi = Math.ceil((dHi + pad) / step) * step;
  const x = (i: number) => PL + (n <= 1 ? (W - PL - PR) / 2 : (i / (n - 1)) * (W - PL - PR));
  const y = (v: number) => PT + ((hi - v) / (hi - lo)) * (height - PT - PB);
  const ticks: number[] = [];
  for (let t = lo; t <= hi + step / 2; t += step) {
    const v = Math.round(t / step) * step;
    if (!ticks.length || fmt(ticks[ticks.length - 1]) !== fmt(v)) ticks.push(v);
  }
  const every = Math.max(1, Math.ceil(56 / ((W - PL - PR) / Math.max(1, n - 1))));
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    setHover(Math.max(0, Math.min(n - 1, Math.round((px / r.width) * (n - 1)))));
  };
  return (
    <div className="min-w-0">
      {series.length > 1 && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-500">
          {series.map((s) => (
            <li key={s.name} className="flex items-center gap-1.5">
              <svg width="18" height="8" aria-hidden><line x1="1" x2="17" y1="4" y2="4" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? "4 3" : undefined} /></svg>
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="relative mt-1 min-w-0 select-none" onMouseLeave={() => setHover(null)}>
        <svg width={W} height={height} role="img" aria-label={ariaLabel} className="block">
          {ticks.map((t, i) => (
            <g key={i}>
              <line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} stroke={CHART.grid} />
              <text x={PL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill={CHART.text}>{fmt(t)}</text>
            </g>
          ))}
          {xs.map((l, i) => i === n - 1 || (i % every === 0 && n - 1 - i >= Math.ceil(every / 2)) ? (
            <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle"} fontSize="10" fill={CHART.text}>{l}</text>
          ) : null)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PT} y2={height - PB} stroke={CHART.axis} />}
          {series.map((s) => {
            const pts = s.values.map((v, i) => (v !== null && v > 0 ? [x(i), y(v)] : null)).filter((p): p is number[] => !!p);
            return (
              <g key={s.name}>
                {pts.length > 1 && <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? "4 3" : undefined} strokeLinejoin="round" />}
                {!s.dash && s.values.map((v, i) => v !== null && v > 0 && (
                  <circle key={i} cx={x(i)} cy={y(v)} r={hover === i ? 5 : 4} fill={s.color} stroke="#fff" strokeWidth="2" />
                ))}
                {!s.dash && s.values.map((v, i) => {
                  if (v === null || v <= 0) return null;
                  const below = labeled.indexOf(s) % 2 === 1;
                  const cx = x(i), cy = y(v);
                  if (vertical) {
                    const ty = below ? cy + 9 : cy - 9;
                    return <text key={`t${i}`} x={cx + 3.5} y={ty} transform={`rotate(-90 ${cx + 3.5} ${ty})`} textAnchor={below ? "end" : "start"} fontSize="10" fontWeight="600" fill={s.color}>{fmt(v)}</text>;
                  }
                  return <text key={`t${i}`} x={cx} y={below ? cy + 16 : cy - 9} textAnchor={i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle"} fontSize="10" fontWeight="600" fill={s.color}>{fmt(v)}</text>;
                })}
              </g>
            );
          })}
          <rect x={PL} y={PT} width={W - PL - PR} height={height - PT - PB} fill="transparent" onMouseMove={onMove} onClick={onMove} />
        </svg>
        {hover !== null && <Tooltip x={x(hover)} y={12} lines={tips[hover] ?? []} width={W} />}
      </div>
    </div>
  );
}

/** 대략 raw 크기의 보기 좋은 눈금 간격 (1, 2, 2.5, 5 × 10ⁿ) */
function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
