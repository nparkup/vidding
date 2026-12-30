import { Fragment, type ReactNode } from "react";

/**
 * 머리말 설명 문단: 문장이 끝날 때마다 줄을 바꾼다(PC·태블릿, 휴대폰은 자연 줄바꿈).
 * 문자열이 아니면(이미 JSX로 줄을 나눈 설명) 그대로 둔다.
 */
export function Sentences({ children }: { children: ReactNode }) {
  if (typeof children !== "string") return <>{children}</>;
  const parts = children.split(/(?<=[.!?])\s+(?=\S)/);
  return (
    <>
      {parts.map((p, i) => (
        <Fragment key={i}>
          {i > 0 && <br className="hidden sm:block" />}
          {i > 0 && " "}
          {p}
        </Fragment>
      ))}
    </>
  );
}

/** JSX 설명 안에서 문장 사이에 직접 넣는 줄바꿈 */
export function SentenceBreak() {
  return <><br className="hidden sm:block" /> </>;
}
