#!/usr/bin/env node
// 마이그레이션 검사(docs/devops.md §7.3, D-T8·D-T9·D-T44 ⑤, BAS-060, F-09-2 계획 §5).
// 끝 코드: 0 통과, 1 위반, 2 인자·파일·도구 오류. Squawk가 없거나 결과를 읽지 못하면 통과로 보지 않는다.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { safeRules } from './squawk-safe.mjs';

const MARKER = '-- peaket:no-transaction';
const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
// 되돌리기 하한(docs/devops.md §7.2, ADR-0467). 실행기 packages/platform/src/migrations.ts의 rollbackFloorOf와 같은 규칙이다
const FLOOR_MARKER = /--[ \t]*peaket:rollback-floor(?![\w-])/;
const FLOOR_LINE = /^-- peaket:rollback-floor (\S+)$/;
/** 옛 앱이 쓰던 것을 없애는 문장. 되돌리기 하한이 있어야 한다(§7.3) */
const REMOVALS = { 'DROP TABLE': /\bDROP\s+TABLE\b/i, 'DROP VIEW': /\bDROP\s+VIEW\b/i, 'DROP MATERIALIZED VIEW': /\bDROP\s+MATERIALIZED\s+VIEW\b/i, 'DROP FUNCTION': /\bDROP\s+FUNCTION\b/i, 'RENAME TO': /\bRENAME\s+TO\b/i };

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string', default: '.' },
    files: { type: 'string' },
    base: { type: 'string' },
    squawk: { type: 'string' },
    now: { type: 'string' },
  },
});
const command = positionals[0];
const ROOT = resolve(values.root);
const errors = [];

const line = (path, message) => errors.push(`막음: ${path}: ${message}`);
const rel = (path) => relative(ROOT, path).split('\\').join('/');
const read = (path) => readFileSync(path, 'utf8');
const tableKey = (name) => name.replaceAll('"', '').toLowerCase();

/** 파일의 되돌리기 하한: 표시가 없으면 {}, 맞으면 { floor }, 자리나 값이 틀리면 { error } */
function rollbackFloor(sql, name, names) {
  const lines = sql.split('\n').map((row) => row.trim());
  const marked = lines.flatMap((row, index) => (FLOOR_MARKER.test(row) ? [index] : []));
  if (marked.length === 0) return {};
  if (lines[0] === MARKER) return { error: '트랜잭션 밖 파일에는 되돌리기 하한을 쓸 수 없다' };
  if (marked.length > 1) return { error: '되돌리기 하한은 한 줄만 쓴다' };
  const at = marked[0];
  if (lines.slice(0, at + 1).some((row) => row !== '' && !row.startsWith('--'))) return { error: '되돌리기 하한은 맨 위 주석 묶음에만 쓴다' };
  const floor = FLOOR_LINE.exec(lines[at])?.[1];
  if (floor === undefined) return { error: '되돌리기 하한이 `-- peaket:rollback-floor NNNN_이름.sql` 꼴이 아니다' };
  if (!names.includes(floor)) return { error: `되돌리기 하한이 같은 폴더에 없는 이름이다: ${floor}` };
  if (names.indexOf(floor) > names.indexOf(name)) return { error: `되돌리기 하한이 자기보다 뒤의 파일이다: ${floor}` };
  return { floor };
}

const FUNCTION_BODY_NEXT = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b[^;]*\bAS\s*$/i;

/**
 * 마이그레이션 때 바로 도는 글만 남긴다: 주석과 함수 정의의 본문(CREATE FUNCTION … AS $태그$ … $태그$)을 뺀다.
 * DO 블록 같은 다른 달러 인용과 따옴표 글은 남긴다. 따옴표 안의 `--`나 `$$`를 주석·인용으로 잘못 보지 않게 앞에서부터 읽는다
 */
function immediateSql(sql) {
  const token = /--[^\n]*|\/\*|[eE]'(?:[^'\\]|\\[\s\S]|'')*'|'(?:[^']|'')*'|"(?:[^"]|"")*"|(?<![\w$])\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/g;
  let out = '';
  let at = 0;
  for (let m = token.exec(sql); m; m = token.exec(sql)) {
    out += sql.slice(at, m.index);
    at = token.lastIndex;
    if (m[0].startsWith('--')) out += ' ';
    else if (m[0] === '/*') {
      // 묶음 주석은 겹칠 수 있다
      for (let depth = 1; depth > 0 && at < sql.length; ) {
        const pair = sql.slice(at, at + 2);
        depth += pair === '/*' ? 1 : pair === '*/' ? -1 : 0;
        at += pair === '/*' || pair === '*/' ? 2 : 1;
      }
      out += ' ';
    } else if (m[0].startsWith('$')) {
      const close = sql.indexOf(m[0], at);
      const end = close < 0 ? sql.length : close;
      out += FUNCTION_BODY_NEXT.test(out.slice(out.lastIndexOf(';') + 1)) ? " '' " : ` ${immediateSql(sql.slice(at, end))} `;
      at = close < 0 ? end : close + m[0].length;
    } else out += m[0];
    token.lastIndex = at;
  }
  return out + sql.slice(at);
}

function migrationDirs(root) {
  const services = join(root, 'services');
  if (!existsSync(services)) return [];
  return readdirSync(services)
    .map((name) => join(services, name, 'migrations'))
    .filter((dir) => existsSync(dir) && statSync(dir).isDirectory());
}

function sqlFiles(root) {
  const files = [];
  for (const dir of migrationDirs(root)) {
    for (const name of readdirSync(dir).sort()) if (name.endsWith('.sql')) files.push(join(dir, name));
  }
  return files;
}

/** check: 파일 이름 꼴·번호 중복·journal·트랜잭션 표시 규칙을 본다 */
function check() {
  for (const dir of migrationDirs(ROOT)) {
    const names = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
    if (names.some((name) => name.endsWith('.down.sql'))) line(rel(dir), '되돌리기(down) 마이그레이션은 받지 않는다');
    const numbers = new Set();
    for (const name of names) {
      if (name.endsWith('.down.sql')) continue;
      if (!NAME.test(name)) line(rel(join(dir, name)), '파일 이름이 NNNN_이름.sql 꼴이 아니다');
      const number = name.slice(0, 4);
      if (numbers.has(number)) line(rel(join(dir, name)), `같은 번호의 파일이 둘 있다: ${number}`);
      numbers.add(number);
    }
    const journalPath = join(dir, 'meta', '_journal.json');
    if (existsSync(journalPath)) {
      try {
        const journal = JSON.parse(read(journalPath));
        const tags = Array.isArray(journal.entries) ? journal.entries.map((entry) => entry.tag) : [];
        const stems = names.filter((name) => !name.endsWith('.down.sql')).map((name) => name.slice(0, -4));
        if (tags.length !== stems.length || tags.some((tag, index) => tag !== stems[index])) {
          line(rel(journalPath), 'journal과 마이그레이션 파일 이름이 다르다');
        }
      } catch {
        line(rel(journalPath), 'journal을 읽지 못했다');
      }
    }
    for (const name of names) {
      if (name.endsWith('.down.sql')) continue;
      const path = join(dir, name);
      const sql = read(path);
      const lines = sql.split('\n');
      const first = (lines[0] ?? '').trim();
      const markerFirst = first === MARKER;
      const mentionsMarker = lines.some((row) => row.trim() === MARKER);
      const concurrent = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY/i.test(sql) || /DROP\s+INDEX\s+CONCURRENTLY/i.test(sql);
      // no-transaction 표시는 파일 첫 줄에만 둔다. 실행기가 이 표시를 보고 트랜잭션으로 감쌀지 정한다.
      // CONCURRENTLY는 트랜잭션 안에서 돌 수 없어 같은 표시를 요구한다.
      if (mentionsMarker && !markerFirst) line(rel(path), 'no-transaction 표시는 첫 줄에만 쓴다');
      if (concurrent && !markerFirst) line(rel(path), 'CREATE INDEX CONCURRENTLY는 no-transaction 표시 파일에만 쓴다');
      if (markerFirst && (/\bBEGIN\s*;/i.test(sql) || /\bCOMMIT\s*;/i.test(sql))) {
        line(rel(path), 'no-transaction 파일에 BEGIN·COMMIT을 쓸 수 없다');
      }
      const { error } = rollbackFloor(sql, name, names);
      if (error) line(rel(path), error);
    }
  }
}

function changedSqlFiles(base) {
  // 새 가지의 첫 푸시는 github.event.before가 0 채움이고, 릴리스 PR·main 병합 푸시는 base가 옛 main이라
  // 릴리스 기준(develop)보다 뒤의 역사 마이그레이션을 전부 보게 된다. 그때는 develop 기준으로 물러선다.
  const mainPush = process.env.GITHUB_REF === 'refs/heads/main';
  const ref = mainPush || !base || /^0+$/.test(base) ? 'origin/develop' : base;
  // 30초에서 끊는다. git이 응답 없이 매달려 검사 전체가 멈추는 것을 막는다.
  const result = spawnSync('git', ['diff', '--name-only', `${ref}...HEAD`, '--', 'services'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
  });
  // git을 못 부르면 undefined를 돌려주고, 부르는 쪽이 전체 SQL 파일로 물러선다(검사를 건너뛰지 않는다).
  if (result.status !== 0) return undefined;
  return (result.stdout ?? '')
    .split('\n')
    .map((row) => row.trim())
    .filter((row) => row.endsWith('.sql'))
    .map((row) => resolve(ROOT, row))
    .filter((path) => existsSync(path));
}

/** n1: N-1 호환 축소를 막는다. --files가 없으면 --base 뒤 바뀐 파일이나 전체 파일을 본다 */
function n1() {
  const files = values.files
    ? values.files.split(',').map((path) => resolve(ROOT, path.trim())).filter(Boolean)
    : values.base !== undefined
      ? changedSqlFiles(values.base) ?? sqlFiles(ROOT)
      : sqlFiles(ROOT);
  for (const path of files) {
    if (!existsSync(path)) {
      line(rel(path), '파일이 없다');
      continue;
    }
    const sql = read(path);
    const immediate = immediateSql(sql);
    const removals = Object.entries(REMOVALS).filter(([, pattern]) => pattern.test(immediate)).map(([name]) => name);
    if (removals.length > 0) {
      const names = readdirSync(dirname(path)).filter((name) => name.endsWith('.sql')).sort();
      const { floor, error } = rollbackFloor(sql, basename(path), names);
      if (floor === undefined) line(rel(path), error ?? `옛 것을 없애는 문장(${removals.join('·')})에는 되돌리기 하한(-- peaket:rollback-floor)을 적어야 한다`);
    }
    if (/\bDROP\s+COLUMN\b/i.test(sql)) line(rel(path), 'DROP COLUMN은 N-1 비호환 축소다');
    if (/\bRENAME\s+COLUMN\b/i.test(sql)) line(rel(path), 'RENAME COLUMN은 N-1 비호환 축소다');
    if (/\bSET\s+NOT\s+NULL\b/i.test(sql)) line(rel(path), 'SET NOT NULL은 N-1 비호환 축소다');
    if (/\bALTER\s+COLUMN\s+\S+\s+TYPE\b/i.test(sql)) line(rel(path), 'ALTER COLUMN TYPE은 N-1 비호환 축소다');
    // 같은 파일에서 막 만든 표에는 행이 없어 검사가 오래 잠그지 않는다
    const created = new Set([...sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?)\s*\(/gi)].map((m) => tableKey(m[1])));
    for (const match of sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("?\w+"?)\s+ADD\s+CONSTRAINT[^;]*|ADD\s+CONSTRAINT[^;]*/gi)) {
      if (match[1] !== undefined && created.has(tableKey(match[1]))) continue;
      if (!/NOT\s+VALID/i.test(match[0])) line(rel(path), 'ADD CONSTRAINT는 NOT VALID로 먼저 더한다');
    }
  }
}

/** Squawk 예외 표. 읽지 못하거나 JSON이 아니면 빈 표로 본다(예외 없이 막는 쪽이 안전하다) */
function exceptions() {
  const path = join(ROOT, 'tools', 'ci', 'squawk-exceptions.json');
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(read(path));
  } catch {
    return {};
  }
}

function activeException(exception, now) {
  if (!exception || typeof exception !== 'object') return false;
  if (typeof exception.reason !== 'string' || exception.reason.trim() === '') return false;
  if (typeof exception.expiresAt !== 'string' || exception.expiresAt < now) return false;
  return Array.isArray(exception.rules);
}

function squawkFindings(stdout, stderr) {
  // Squawk 2.74 `--reporter json`은 [{ file, line, rule_name, ... }]을 낸다.
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((row) => row && typeof row === 'object' && typeof row.file === 'string' && typeof row.rule_name === 'string')
        .map((row) => ({ file: row.file, line: Number(row.line), rule: row.rule_name }));
    }
  } catch {
    // JSON이 아니면 아래 gcc·옛 꼴을 읽는다(시험용 가짜 실행 파일 포함).
  }
  const findings = [];
  for (const row of `${stdout}\n${stderr}`.split('\n')) {
    const text = row.trim();
    if (text === '') continue;
    // gcc: file:line:column: warning: rule message
    const gcc = /^(.+?):(\d+):\d+:\s*(?:warning|error):\s*([A-Za-z0-9_-]+)\b/i.exec(text);
    if (gcc) {
      findings.push({ file: gcc[1], line: Number(gcc[2]), rule: gcc[3] });
      continue;
    }
    // 옛 꼴·시험 대역: file:line: rule: message
    const legacy = /^(.+?):(\d+):\s*([A-Za-z0-9_-]+):/.exec(text);
    if (legacy) findings.push({ file: legacy[1], line: Number(legacy[2]), rule: legacy[3] });
  }
  return findings;
}

function squawk() {
  const configured = values.squawk ?? process.env.PEAKET_SQUAWK ?? 'squawk';
  if (configured === '') {
    line('squawk', 'Squawk 실행 파일이 없다');
    return 2;
  }
  const files = (values.files
    ? values.files.split(',').map((path) => resolve(ROOT, path.trim())).filter(Boolean)
    : values.base !== undefined
      ? changedSqlFiles(values.base) ?? sqlFiles(ROOT)
      : sqlFiles(ROOT)
  ).map((path) => (path.startsWith(ROOT) ? rel(path) : path));
  if (files.length === 0) return 0;
  // 컨테이너·호스트 어디서 불러도 같은 상대 경로가 되게 `/`로 쓴다.
  const config = 'tools/ci/squawk.toml';
  const args = existsSync(join(ROOT, ...config.split('/'))) ? ['--config', config, '--reporter', 'json', ...files] : ['--reporter', 'json', ...files];
  const useNode = /\.(mjs|cjs|js)$/i.test(configured);
  // Squawk는 파일을 여럿 읽으므로 git보다 넉넉한 60초에서 끊는다. 넘으면 도구 오류(squawk 명령은 끝 코드 2, all은 1)로 본다.
  const result = useNode
    ? spawnSync(process.execPath, [configured, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 })
    : spawnSync(configured, args, { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
  if (result.error || result.status === null) {
    line('squawk', `Squawk를 실행하지 못했다: ${result.error?.message ?? 'unknown'}`);
    return 2;
  }
  if (result.status === 0) return 0;
  const findings = squawkFindings(result.stdout ?? '', result.stderr ?? '');
  if (findings.length === 0) {
    line('squawk', 'Squawk 결과를 읽지 못했다(통과로 보지 않는다)');
    return 2;
  }
  const now = values.now ?? new Date().toISOString().slice(0, 10);
  const table = exceptions();
  // 안전한 모양(squawk-safe.mjs, ADR-0601)은 예외 없이 지나간다. 파일을 읽지 못하면 모두 막는다
  const safe = new Map();
  const safeIn = (file) => {
    if (!safe.has(file)) {
      const path = resolve(ROOT, file);
      safe.set(file, existsSync(path) ? safeRules(path, immediateSql) : new Set());
    }
    return safe.get(file);
  };
  let blocked = 0;
  for (const finding of findings) {
    const file = finding.file.split('\\').join('/');
    if (safeIn(file).has(finding.rule)) {
      console.log(`지나감(안전한 모양): ${file}: ${finding.rule} (Squawk ${finding.line}행)`);
      continue;
    }
    const exception = table[file];
    if (activeException(exception, now) && exception.rules.includes(finding.rule)) continue;
    blocked += 1;
    line(file, `${finding.rule} (Squawk ${finding.line}행)`);
  }
  return blocked > 0 ? 1 : 0;
}

/** roles: 서비스별 db/roles.sql의 Outbox 릴레이·정비 역할 권한을 본다 */
function roles() {
  const services = join(ROOT, 'services');
  if (!existsSync(services)) return;
  for (const service of readdirSync(services)) {
    const path = join(services, service, 'db', 'roles.sql');
    if (!existsSync(path)) continue;
    const text = read(path);
    const db = service.replace(/-svc$/, '').replace(/-/g, '_');
    const relay = `${db}_outbox_relay`;
    const maintenance = `${db}_maintenance`;
    if (!text.includes(`GRANT SELECT ON`) || !/GRANT\s+SELECT\s+ON[^;]*outbox/i.test(text)) line(rel(path), `${relay}에 Outbox SELECT가 없다`);
    if (!/GRANT\s+UPDATE\s+\(sent_at\)\s+ON[^;]*outbox/i.test(text)) line(rel(path), `${relay}에 sent_at UPDATE가 없다`);
    if (/GRANT\s+(INSERT|DELETE|UPDATE)\s+ON[^;]*outbox[^;]*TO[^;]*_outbox_relay/i.test(text)) line(rel(path), `${relay}에 Outbox 쓰기 권한이 과하다`);
    if (!new RegExp(`GRANT\\s+MAINTAIN\\s+ON[^;]*TO[^;]*${maintenance}`, 'i').test(text)) line(rel(path), `${maintenance}에 MAINTAIN이 없다`);
    if (!new RegExp(`GRANT\\s+DELETE\\s+ON[^;]*TO[^;]*${maintenance}`, 'i').test(text)) line(rel(path), `${maintenance}에 DELETE가 없다`);
    if (!/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pgstattuple/i.test(text)) line(rel(path), 'pgstattuple 확장이 없다');
    if (!/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+pgstattuple/i.test(text)) line(rel(path), `${maintenance}에 pgstattuple EXECUTE가 없다`);
    if (service === 'purchase-svc') {
      if (!new RegExp(`REVOKE\\s+UPDATE,\\s*DELETE\\s+ON[^;]*order_event[^;]*FROM[^;]*${db}_app`, 'i').test(text)) {
        line(rel(path), 'purchase_app의 order_event UPDATE·DELETE 회수가 없다');
      }
    } else if (/REVOKE[^;]*order_event/i.test(text)) {
      line(rel(path), 'order_event는 purchase DB에만 있다');
    }
  }
}

try {
  if (!existsSync(ROOT)) {
    console.error(`없는 폴더: ${ROOT}`);
    process.exit(2);
  }
  if (command === 'check') check();
  else if (command === 'n1') n1();
  else if (command === 'roles') roles();
  else if (command === 'squawk') {
    const status = squawk();
    if (status === 2) {
      for (const row of errors) console.error(row);
      process.exit(2);
    }
  } else if (command === 'all') {
    check();
    n1();
    roles();
    squawk();
  } else {
    console.error('쓰는 법: node tools/ci/migration-check.mjs <check|squawk|n1|roles|all> [--root <폴더>] [--files a,b] [--base <ref>] [--squawk <실행 파일>] [--now YYYY-MM-DD]');
    process.exit(2);
  }
  if (errors.length > 0) {
    for (const row of errors) console.error(row);
    process.exit(1);
  }
} catch (error) {
  console.error(`검사하지 못했다: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
