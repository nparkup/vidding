/**
 * 공고명 TF-IDF 코사인 유사도. 글자 두 개 묶음(바이그램)을 낱말로 보고, 여러 공고에 흔한 묶음('용역'·'관리'·'사업' 등)은
 * 가볍게, 드문 묶음('건강검진'·'승강기' 등)은 무겁게 쳐서 두 공고명이 얼마나 같은 일을 말하는지 0~1로 낸다.
 * 서버·브라우저 공용 (외부 모듈 없음).
 */
export type Vec = Map<string, number>;

export function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  if (s.length === 1) m.set(s, 1);
  return m;
}

export class TfIdf {
  private df = new Map<string, number>();
  private n = 0;
  /** 문서(이미 다듬은 이름)들로 흔한 정도를 센다. 같은 이름은 한 번만 세는 편이 좋다 */
  constructor(docs: Iterable<string> = []) { for (const d of docs) this.add(d); }
  add(doc: string) {
    this.n++;
    for (const g of bigrams(doc).keys()) this.df.set(g, (this.df.get(g) ?? 0) + 1);
  }
  idf(g: string) { return Math.log((this.n + 1) / ((this.df.get(g) ?? 0) + 1)) + 1; }
  /** 길이 1로 맞춘 가중 벡터 */
  vec(doc: string): Vec {
    const v: Vec = new Map();
    let norm = 0;
    for (const [g, c] of bigrams(doc)) { const w = c * this.idf(g); v.set(g, w); norm += w * w; }
    norm = Math.sqrt(norm) || 1;
    for (const [g, w] of v) v.set(g, w / norm);
    return v;
  }
}

/** 길이 1 벡터 두 개의 코사인 */
export function cosine(a: Vec, b: Vec): number {
  if (!a.size || !b.size) return 0;
  const [s, l] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [g, w] of s) { const x = l.get(g); if (x) dot += w * x; }
  return Math.min(1, dot);
}
