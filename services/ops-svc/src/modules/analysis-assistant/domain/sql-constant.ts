// 분석 결과에 적힌 상수를 읽는다: UInt64_3, 'VIP석', Tuple_('VIP석', 'R석'), 날짜(1970년부터 센 날), 시각(초).
import type { QueryNode } from './explain-tree.js';

export type ConstantValue = string | number | null;

const QUOTED = /^'((?:[^'\\]|\\.)*)'/s;
const ESCAPES: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', 0: '\0' };
const KST_OFFSET_MS = 9 * 3_600_000;
const unescape = (text: string): string => text.replace(/\\(.)/gs, (_, c: string) => ESCAPES[c] ?? c);

/** 괄호 안의 값을 쉼표로 나눈다. 글자 안의 쉼표는 나누지 않는다 */
function elementsOf(body: string): string[] {
  const out: string[] = [];
  let rest = body.trim();
  while (rest !== '') {
    const element = QUOTED.exec(rest)?.[0] ?? /^[^,]+/.exec(rest)?.[0] ?? '';
    if (element === '') return [];
    out.push(element);
    rest = rest.slice(element.length).replace(/^\s*,\s*/, '');
  }
  return out;
}

function scalarOf(raw: string, type: string): ConstantValue | undefined {
  const quoted = QUOTED.exec(raw);
  if (quoted) return unescape(quoted[1]!);
  if (raw === 'NULL') return null;
  const number = Number(/^(?:U?Int\d+|Float\d+|Bool|Decimal\d+)_(.+)$/.exec(raw)?.[1] ?? raw);
  if (!Number.isFinite(number)) return undefined;
  if (/^(?:Nullable\()?Date(?:32)?\)?$/.test(type)) return new Date(number * 86_400_000).toISOString().slice(0, 10);
  if (/^(?:Nullable\()?DateTime(?:\(|\)|$)/.test(type)) return new Date(number * 1_000 + KST_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
  if (type.includes('DateTime64')) return undefined;
  return number;
}

/** 상수의 값들. 묶음이면 여럿, 읽지 못하면 undefined다 */
export function constantValues(node: QueryNode): readonly ConstantValue[] | undefined {
  const raw = node.fields.constant_value ?? '';
  const type = node.fields.constant_value_type ?? '';
  const group = /^(?:Tuple_\((.*)\)|Array_\[(.*)\])$/s.exec(raw);
  if (!group) {
    const value = scalarOf(raw, type);
    return value === undefined ? undefined : [value];
  }
  const inner = /^(?:Tuple|Array)\((.*)\)$/s.exec(type)?.[1]?.split(', ')[0] ?? '';
  const values = elementsOf(group[1] ?? group[2] ?? '').map((e) => scalarOf(e, inner));
  return values.length === 0 || values.includes(undefined) ? undefined : (values as ConstantValue[]);
}
