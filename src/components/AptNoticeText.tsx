/**
 * 공동주택(K-apt) 공고 내용을 읽기 편하게 그린다.
 * 원문 줄을 살리고, "1." 같은 큰 항목은 굵게·앞에 여백, "가." "1)" "①" "-" 같은 하위 항목은 들여 쓴다.
 * 항목 번호 없이 이어지는 줄은 바로 앞 항목과 같은 들여쓰기로 둔다.
 * (사용자 요청 2026-12-20: 공동주택 공고 내용 줄바꿈)
 */
const HEAD = /^(\d{1,2}\.(?!\d)|[IVX]{1,4}\.|[<\[【].+[>\]】]$)/;
const SUB1 = /^[가-하]([.)]|,\s)/;
const SUB2 = /^(\d{1,2}\)|\(\d{1,2}\)|[①-⑳]|[-·•∙◦○●◎■□◆◇▶▷►]\s?)/;
const NOTE = /^[※*]/;

type Line = { text: string; kind: "head" | "item" | "note" | "text" | "gap"; level: number };

function parse(text: string): Line[] {
  const out: Line[] = [];
  let hasSub1 = false;
  let level = 0;
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) { out.push({ text: "", kind: "gap", level: 0 }); continue; }
    if (HEAD.test(t)) {
      hasSub1 = false;
      level = 0;
      out.push({ text: t, kind: "head", level: 0 });
    } else if (SUB1.test(t)) {
      hasSub1 = true;
      level = 1;
      out.push({ text: t, kind: "item", level: 1 });
    } else if (SUB2.test(t)) {
      level = hasSub1 ? 2 : 1;
      out.push({ text: t, kind: "item", level });
    } else if (NOTE.test(t)) {
      out.push({ text: t, kind: "note", level: Math.max(level, 1) });
    } else {
      out.push({ text: t, kind: "text", level });
    }
  }
  return out;
}

export function AptNoticeText({ text, className = "" }: { text: string; className?: string }) {
  const lines = parse(text);
  return (
    <div className={`text-sm leading-7 text-ink-700 [overflow-wrap:anywhere] ${className}`}>
      {lines.map((l, i) => {
        if (l.kind === "gap") return <div key={i} className="h-2" aria-hidden />;
        const indent = l.level * 1.1;
        const hang = l.kind === "item" || l.kind === "note" ? 1.4 : 0;
        // 번호 없는 이어진 줄은 앞 항목 글자 시작에 맞춘다
        const pad = indent + (hang || (l.kind === "text" && l.level > 0 ? 1.4 : 0));
        return (
          <p
            key={i}
            className={
              l.kind === "head" ? `font-semibold text-ink-900 ${i > 0 && lines[i - 1].kind !== "gap" ? "mt-3" : ""}`
                : l.kind === "note" ? "text-ink-500"
                  : l.text === "…" ? "text-ink-300" : ""
            }
            style={{ paddingLeft: `${pad}em`, textIndent: hang ? `-${hang}em` : undefined }}
          >
            {l.text}
          </p>
        );
      })}
    </div>
  );
}
