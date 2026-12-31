// 틀린 이름과 비슷한 실제 이름을 찾는다(docs/features/analytics.md §8.6.4 '단순한 실수'). 'VIP'로 'VIP석'을, 'A 구역'으로 'A구역'을 찾는다.
const SIMILAR_MAX = 4;

const pairsOf = (text: string): Set<string> => {
  const plain = text.toLowerCase().replace(/\s/g, '');
  return new Set(plain.length < 2 ? [plain] : [...plain].slice(1).map((c, i) => `${[...plain][i]}${c}`));
};

function likeness(a: string, b: string): number {
  if (a.includes(b) || b.includes(a)) return 1;
  const [left, right] = [pairsOf(a), pairsOf(b)];
  return (2 * [...left].filter((p) => right.has(p)).length) / (left.size + right.size);
}

/** 비슷한 것이 없으면 앞의 넷을 그대로 준다. 되묻기에는 고를 것이 있어야 한다 */
export function similarNames(wanted: string, names: readonly string[]): readonly string[] {
  const scored = names.map((name) => ({ name, score: likeness(wanted, name) })).sort((a, b) => b.score - a.score);
  const close = scored.filter((s) => s.score > 0);
  return (close.length > 0 ? close : scored).slice(0, SIMILAR_MAX).map((s) => s.name);
}
