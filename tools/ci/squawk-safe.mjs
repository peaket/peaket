// Squawk가 짚었지만 이 저장소에서는 안전한 모양을 가려낸다(ADR-0601, docs/devops.md §7.3).
// 규칙을 끄지 않고, 파일 안의 그 종류 문장이 모두 아래 모양과 맞을 때만 그 파일의 그 규칙을 지나가게 한다. 읽지 못한 문장이 하나라도 있으면 막는다.
//   require-concurrent-index-creation: 같은 트랜잭션에서 방금 만든 새 표의 색인(행도 읽는 요청도 없다)
//   ban-drop-constraint: CHECK를 지우고 같은 이름의 NOT VALID CHECK를 바로 다시 단다. 앞 정의의 글자 값이 하나라도 빠지면 막는다
//   renaming-object: 색인 이름 바꾸기. 서비스 코드가 그 이름을 부르면(중복 오류 구분, ON CONFLICT ON CONSTRAINT) 막는다
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const NAME = '((?:"[^"]+"|[a-z_][\\w$]*)(?:\\s*\\.\\s*(?:"[^"]+"|[a-z_][\\w$]*))?)';
const CREATE_TABLE = new RegExp(`^CREATE\\s+(?:UNLOGGED\\s+)?TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?${NAME}(?![\\w$.])`, 'i');
const CREATE_INDEX = new RegExp(`^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:(?:IF\\s+NOT\\s+EXISTS\\s+)?${NAME}\\s+)?ON\\s+(?:ONLY\\s+)?${NAME}(?![\\w$.])`, 'i');
const DROP_CONSTRAINT = new RegExp(`^ALTER\\s+TABLE\\s+(?:ONLY\\s+)?${NAME}\\s+DROP\\s+CONSTRAINT\\s+(?:IF\\s+EXISTS\\s+)?${NAME}\\s*(,[\\s\\S]*)?$`, 'i');
const ADD_CHECK = new RegExp(`^ADD\\s+CONSTRAINT\\s+${NAME}\\s+CHECK\\s*(?=\\()`, 'i');
const ALTER_TABLE = new RegExp(`^ALTER\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?${NAME}\\s+`, 'i');
const RENAME_TABLE = /^ALTER\s+TABLE\b[\s\S]*\bRENAME\s+TO\s+("[^"]+"|[\w$]+)$/i;
const RENAME_INDEX = new RegExp(`^ALTER\\s+INDEX\\s+(?:IF\\s+EXISTS\\s+)?${NAME}\\s+RENAME\\s+TO\\s+${NAME}$`, 'i');

/** 견줄 이름: 따옴표를 떼고, 따옴표 없는 이름은 소문자로, public.은 뗀다 */
const nameOf = (raw) => raw.split(/\s*\.\s*/).map((part) => (part.startsWith('"') ? part.slice(1, -1) : part.toLowerCase())).join('.').replace(/^public\./, '');
const escaped = (name) => name.replace(/[$.]/g, '\\$&');

/** 문장으로 나눈다. 따옴표 글과 따옴표 이름 안의 ;는 나누지 않는다 */
function statementsOf(sql) {
  const out = [''];
  for (const [part] of sql.matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|;|[^'";]+|['"]/g)) {
    if (part === ';') out.push('');
    else out[out.length - 1] += part;
  }
  return out.map((s) => s.trim()).filter(Boolean);
}
/** 따옴표 글을 비운 문장. 낱말을 찾을 때 글 속의 낱말을 세지 않는다 */
const bare = (statement) => statement.replace(/'(?:[^']|'')*'/g, "''");
const literalsOf = (text) => [...text.matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1]);

/** 맨 앞 (…)의 안과 그 뒤. 짝이 맞지 않으면 null */
function parenthesized(text) {
  let depth = 0;
  for (const m of text.matchAll(/'(?:[^']|'')*'|"(?:[^"]|"")*"|[()]/g)) {
    if (m[0] === '(') depth += 1;
    else if (m[0] === ')') {
      depth -= 1;
      if (depth === 0) return { inside: text.slice(1, m.index), rest: text.slice(m.index + 1).trim() };
    }
  }
  return null;
}

/** 문장이 만들거나 바꿔 붙인 표 이름 */
function madeName(statement) {
  const made = CREATE_TABLE.exec(statement)?.[2] ?? RENAME_TABLE.exec(statement)?.[1];
  return made === undefined ? undefined : nameOf(made);
}

function indexesOnlyOnNewTables(statements, earlier) {
  const fresh = new Set();
  let count = 0;
  for (const s of statements) {
    const table = CREATE_TABLE.exec(s);
    if (table) {
      const name = nameOf(table[2]);
      // IF NOT EXISTS는 이미 있던 표일 수 있다. 앞 파일이 만들었거나 그 이름으로 바꾼 적이 없어야 새 표다
      if (!table[1] || !earlier.some((sql) => statementsOf(sql).some((e) => madeName(e) === name))) fresh.add(name);
      continue;
    }
    if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(bare(s))) {
      const index = CREATE_INDEX.exec(s);
      if (!index || !fresh.has(nameOf(index[2]))) return false;
      count += 1;
      continue;
    }
    // 행이 든 표를 붙이거나 이름을 바꾸거나 지우면 더는 빈 새 표가 아니다
    if (/\b(?:ATTACH\s+PARTITION|RENAME\s+TO)\b/i.test(bare(s))) {
      const altered = ALTER_TABLE.exec(s);
      if (altered) fresh.delete(nameOf(altered[1]));
      const renamed = madeName(s);
      if (renamed !== undefined) fresh.delete(renamed);
    }
    if (/\bDROP\s+TABLE\b/i.test(bare(s))) fresh.clear();
  }
  return count > 0;
}

/** 'ADD CONSTRAINT 이름 CHECK (…) NOT VALID' 하나뿐이면 { name, body } */
function notValidCheck(action) {
  const m = ADD_CHECK.exec(action);
  const body = m && parenthesized(action.slice(m[0].length));
  return body && /^NOT\s+VALID$/i.test(body.rest) ? { name: nameOf(m[1]), body: body.inside } : null;
}

/** 앞 정의가 CHECK였고 그 글자 값이 새 정의에 모두 있는가. 앞 정의가 없으면 이름이 고유·외래 키의 이름 꼴이 아니어야 한다 */
function keepsOldValues(name, body, earlier) {
  const definition = new RegExp(`\\bCONSTRAINT\\s+(?:"${escaped(name)}"|${escaped(name)})\\s+(?=(?:CHECK|UNIQUE|PRIMARY|FOREIGN|EXCLUDE|NOT)\\b)`, 'gi');
  let old;
  for (const sql of earlier) {
    for (const m of sql.matchAll(definition)) {
      const def = sql.slice(m.index + m[0].length);
      if (!/^CHECK\s*\(/i.test(def)) return false;
      old = parenthesized(def.slice(def.indexOf('(')))?.inside;
      if (old === undefined) return false;
    }
  }
  if (old === undefined) return !/_(?:fkey|fk|key|uq|uk|pkey|pk|excl)$/i.test(name);
  const kept = new Set(literalsOf(body));
  return literalsOf(old).every((value) => kept.has(value));
}

function checksOnlyReplaced(statements, earlier) {
  let count = 0;
  for (const [i, s] of statements.entries()) {
    const drops = bare(s).match(/\bDROP\s+CONSTRAINT\b/gi)?.length ?? 0;
    if (drops === 0) continue;
    const drop = DROP_CONSTRAINT.exec(s);
    if (drops !== 1 || !drop) return false;
    let action = drop[3]?.slice(1).trim();
    if (action === undefined) {
      const next = ALTER_TABLE.exec(statements[i + 1] ?? '');
      if (!next || nameOf(next[1]) !== nameOf(drop[1])) return false;
      action = statements[i + 1].slice(next[0].length);
    }
    const added = notValidCheck(action);
    if (!added || added.name !== nameOf(drop[2])) return false;
    if (!keepsOldValues(added.name, added.body, [...earlier, statements.slice(0, i).join(';\n')])) return false;
    count += 1;
  }
  return count > 0;
}

/** Drizzle 표 정의의 색인 선언이 아닌 곳에서 이름을 쓰는가 */
function isCalledByName(name, source) {
  const word = new RegExp(`(?<![\\w$])${escaped(name)}(?![\\w$])`);
  return source.split('\n').some((row) => word.test(row) && !/\b(?:index|uniqueIndex|unique|primaryKey)\(\s*(?:\{\s*name:\s*)?['"`]/.test(row));
}

function renamesOnlyUnusedIndexes(statements, serviceSource) {
  let count = 0;
  for (const s of statements) {
    if (!/\bRENAME\b/i.test(bare(s))) continue;
    // 표와 칸 이름은 Squawk의 다른 규칙(renaming-table·renaming-column)과 되돌리기 하한이 본다
    if (/^ALTER\s+TABLE\b/i.test(s) && /\bRENAME\s+(?:TO|COLUMN)\b/i.test(bare(s))) continue;
    const index = RENAME_INDEX.exec(s);
    if (!index || isCalledByName(nameOf(index[1]).split('.').at(-1), serviceSource())) return false;
    count += 1;
  }
  return count > 0;
}

function sourceUnder(dir) {
  if (!existsSync(dir)) return '';
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(?:ts|mjs)$/.test(e.name))
    .map((e) => readFileSync(join(e.parentPath, e.name), 'utf8'))
    .join('\n');
}

/**
 * 파일에서 스스로 지나가는 Squawk 규칙 이름.
 * @param {string} path services/<서비스>/migrations/NNNN_이름.sql의 절대 경로
 * @param {(sql: string) => string} immediateSql 주석과 함수 본문을 뺀 글
 */
export function safeRules(path, immediateSql) {
  const raw = readFileSync(path, 'utf8');
  // 트랜잭션 밖 파일은 문장 사이가 다른 연결에 보여 위 모양의 근거가 서지 않는다
  if (raw.startsWith('-- peaket:no-transaction')) return new Set();
  const dir = dirname(path);
  const statements = statementsOf(immediateSql(raw));
  const earlier = readdirSync(dir).filter((n) => n.endsWith('.sql') && n < basename(path)).sort().map((n) => immediateSql(readFileSync(join(dir, n), 'utf8')));
  const out = new Set();
  if (indexesOnlyOnNewTables(statements, earlier)) out.add('require-concurrent-index-creation');
  if (checksOnlyReplaced(statements, earlier)) out.add('ban-drop-constraint');
  if (renamesOnlyUnusedIndexes(statements, () => sourceUnder(join(dir, '..', 'src')))) out.add('renaming-object');
  return out;
}
