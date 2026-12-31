// ClickHouse의 EXPLAIN AST·EXPLAIN QUERY TREE 결과(들여쓴 글)를 나무로 읽는다(docs/features/analytics.md §8.6.4).
// 글의 모양은 판마다 다를 수 있다. 읽지 못하면 undefined를 내고, 부른 쪽은 그 SQL을 실행하지 않는다.
export interface TextNode {
  readonly text: string;
  readonly children: TextNode[];
}

export interface QueryNode {
  /** COLUMN, CONSTANT, FUNCTION, LIST, QUERY, TABLE … */
  readonly kind: string;
  readonly id: string;
  /** function_name, table_name처럼 노드에 적힌 칸 */
  readonly fields: Readonly<Record<string, string>>;
  readonly sections: ReadonlyMap<string, readonly QueryNode[]>;
  /** PROJECTION COLUMNS 아래의 '이름 종류' 줄 */
  readonly projected: readonly { readonly name: string; readonly type: string }[];
}

/** 줄마다 깊이로 나무를 만든다. 첫 줄이 뿌리다 */
export function readIndented(text: string, step: number): TextNode | undefined {
  const lines = text.split('\n').filter((line) => line.trim() !== '');
  const stack: TextNode[] = [];
  for (const [i, line] of lines.entries()) {
    const spaces = line.length - line.trimStart().length;
    const depth = spaces / step;
    if (!Number.isInteger(depth) || (i === 0 ? depth !== 0 : depth < 1 || depth > stack.length)) return undefined;
    const node: TextNode = { text: line.trim(), children: [] };
    stack.length = depth;
    stack.at(-1)?.children.push(node);
    stack.push(node);
  }
  return stack[0];
}

const HEAD = /^([A-Z_]+) id: (\d+)(?:, (.*))?$/s;
/** 노드가 아닌 묶음 제목. 모르는 제목이 나오면 읽지 못한 것으로 본다 */
const SECTIONS = new Set([
  'WITH', 'PROJECTION', 'JOIN TREE', 'PREWHERE', 'WHERE', 'GROUP BY', 'HAVING', 'WINDOW', 'QUALIFY', 'ORDER BY', 'LIMIT BY LIMIT', 'LIMIT BY OFFSET', 'LIMIT BY', 'LIMIT', 'OFFSET', 'INTERPOLATE',
  'ARGUMENTS', 'PARAMETERS', 'EXPRESSION', 'PARTITION BY', 'FRAME BEGIN OFFSET', 'FRAME END OFFSET', 'FILL FROM', 'FILL TO', 'FILL STEP', 'LEFT TABLE EXPRESSION', 'RIGHT TABLE EXPRESSION', 'JOIN EXPRESSION', 'QUERIES', 'SORT EXPRESSION',
]);
/** 값에 쉼표가 들 수 있는 칸은 그다음 칸의 이름까지를 값으로 본다 */
const FIELD = /(?:^|, )([a-z_]+): /g;

function fieldsOf(text: string): Record<string, string> {
  const fields: Record<string, string> = {};
  if (text.startsWith('constant_value: ')) {
    const end = text.lastIndexOf(', constant_value_type: ');
    return { constant_value: text.slice('constant_value: '.length, end), constant_value_type: text.slice(end + ', constant_value_type: '.length) };
  }
  const marks = [...text.matchAll(FIELD)];
  for (const [i, mark] of marks.entries()) {
    const from = mark.index + mark[0].length;
    fields[mark[1]!] = text.slice(from, marks[i + 1]?.index ?? text.length);
  }
  return fields;
}

function nodeOf(node: TextNode): QueryNode | undefined {
  const head = HEAD.exec(node.text);
  if (!head) return undefined;
  const sections = new Map<string, readonly QueryNode[]>();
  let projected: QueryNode['projected'] = [];
  const direct: QueryNode[] = [];
  for (const child of node.children) {
    if (child.text === 'PROJECTION COLUMNS') {
      projected = child.children.map(({ text }) => {
        const cut = splitNameAndType(text);
        return { name: text.slice(0, cut), type: text.slice(cut + 1) };
      });
      continue;
    }
    if (SECTIONS.has(child.text)) {
      const inside = child.children.map(nodeOf);
      if (inside.some((n) => n === undefined)) return undefined;
      sections.set(child.text, inside as QueryNode[]);
      continue;
    }
    // LIST의 아이는 제목 없이 바로 온다
    const element = nodeOf(child);
    if (!element) return undefined;
    direct.push(element);
  }
  if (direct.length > 0) sections.set('ITEMS', direct);
  return { kind: head[1]!, id: head[2]!, fields: fieldsOf(head[3] ?? ''), sections, projected };
}

/** 이름에도 종류에도 빈칸이 들 수 있다('plus(a, 1) Nullable(UInt64)'). 종류는 괄호 밖의 마지막 빈칸 뒤다 */
function splitNameAndType(text: string): number {
  let depth = 0;
  for (let i = text.length - 1; i >= 0; i -= 1) {
    if (text[i] === ')') depth += 1;
    else if (text[i] === '(') depth -= 1;
    else if (text[i] === ' ' && depth === 0) return i;
  }
  return text.length;
}

export function readQueryTree(text: string): QueryNode | undefined {
  const root = readIndented(text, 2);
  return root && nodeOf(root);
}

/** LIST로 싸인 아이들을 푼다 */
export const itemsOf = (node: QueryNode, section: string): readonly QueryNode[] => (node.sections.get(section) ?? []).flatMap((n) => (n.kind === 'LIST' ? (n.sections.get('ITEMS') ?? []) : [n]));

/** 자기와 그 아래의 모든 노드. 상수로 접힌 식의 안쪽(EXPRESSION)도 든다 */
export function* walk(node: QueryNode): Generator<QueryNode> {
  yield node;
  for (const nodes of node.sections.values()) for (const n of nodes) yield* walk(n);
}
