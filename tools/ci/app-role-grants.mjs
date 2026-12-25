#!/usr/bin/env node
// 앱 역할의 표 권한 정적 검사(F-09-2, BAS-060, 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.3).
// `node tools/ci/app-role-grants.mjs check [--root <저장소 뿌리>]`은 DB 없이 네 서비스(identity·payment·purchase·ticket)의
// 마이그레이션·src/·db/roles.sql을 견준다. 끝 코드 0 같음, 1 위반, 2 파일·인자 오류.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const SERVICES = ['identity', 'payment', 'purchase', 'ticket'];
const APP_VERBS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];
const FORBIDDEN_APP_VERBS = new Set(['TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']);
const TABLE_PRIVILEGES = new Set([...APP_VERBS, ...FORBIDDEN_APP_VERBS]);

class FileError extends Error {}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== 'check') throw new FileError('쓰임: node tools/ci/app-role-grants.mjs check [--root <저장소 뿌리>]');
  let root = process.cwd();
  let seen = false;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] !== '--root') throw new FileError(`모르는 인자: ${rest[i]}`);
    if (seen) throw new FileError('--root를 두 번 주었다');
    const value = rest[++i];
    if (value === undefined || value === '' || value.startsWith('--')) throw new FileError('--root에 값이 없다');
    root = value;
    seen = true;
  }
  return { root: resolve(root) };
}

const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

/** 마이그레이션을 차례로 읽어 남는 표·보기. 시험의 따로 센 셈과 같은 규칙이고 실행기 기록 표를 더한다 */
function remainingTables(dir) {
  const left = new Set(['peaket_migration']);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = read(join(dir, file)).replace(/--(?!> )[^\n]*/g, '').replace(/\$\$[\s\S]*?\$\$/g, '');
    for (const statement of sql.split(/;|--> statement-breakpoint/)) {
      const words = statement.trim().replaceAll('"', '').replace(/\bpublic\./g, '').split(/[\s(]+/);
      const head = words.slice(0, 2).join(' ').toUpperCase();
      const name = words.slice(2).find((w) => !/^(if|not|exists)$/i.test(w));
      if (head === 'CREATE TABLE' && !/^\s*\S+\s+\S+\s+(if not exists\s+)?\S+\s+partition\s+of\b/i.test(statement.trim())) left.add(name);
      if (head === 'CREATE VIEW') left.add(name);
      if (head === 'DROP TABLE' || head === 'DROP VIEW') left.delete(name);
      const renamed = /^alter\s+table\s+(\S+)\s+rename\s+to\s+(\S+)$/i.exec(words.join(' ').trim());
      // 부모에 붙인 표는 파티션 조각이다. 앱은 부모로만 읽고 쓰므로 표로 세지 않는다
      const attached = /^alter\s+table\s+\S+\s+attach\s+partition\s+(\S+)\s/i.exec(words.join(' ').trim());
      if (attached) left.delete(attached[1]);
      if (renamed) {
        left.delete(renamed[1]);
        left.add(renamed[2]);
      }
    }
  }
  return left;
}

/** SQL 주석을 같은 길이의 공백으로 바꾼다(줄 번호를 유지하고 문자열·달러 인용 안은 건드리지 않는다) */
function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end < 0 ? sql.length : end + tag.length;
        out += sql.slice(i, stop);
        i = stop;
        continue;
      }
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      out += '  ';
      i += 2;
      while (i < sql.length) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += sql[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** 달러 인용 몸을 건너뛰며 최상위 세미콜론으로 문장을 나눈다 */
function topLevelStatements(clean) {
  const list = [];
  let start = 0;
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < clean.length) {
        if (clean[i] === quote) {
          if (clean[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '$') {
      const m = /^\$[A-Za-z0-9_]*\$/.exec(clean.slice(i));
      if (m) {
        const tag = m[0];
        const end = clean.indexOf(tag, i + tag.length);
        i = end < 0 ? clean.length : end + tag.length;
        continue;
      }
    }
    if (ch === ';') {
      const raw = clean.slice(start, i);
      if (raw.trim()) list.push({ text: raw.trim(), start, end: i });
      start = i + 1;
    }
    i++;
  }
  const raw = clean.slice(start);
  if (raw.trim()) list.push({ text: raw.trim(), start, end: clean.length });
  return list;
}

const bare = (name) => name.trim().replaceAll('"', '').replace(/^public\./, '');
const bareTable = (name) => bare(name).replace(/\s+/g, '');

function splitTopLevelComma(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) {
        if (text[i + 1] === quote) i++;
        else quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

// ---- 소스 읽기 ----

/** JS 주석을 같은 길이의 공백으로 바꾸고 문자열·템플릿 안의 글을 모은다 */
function lexSource(source) {
  let code = '';
  const literals = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') {
        code += ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      code += '  ';
      i += 2;
      while (i < source.length) {
        if (source[i] === '*' && source[i + 1] === '/') {
          code += '  ';
          i += 2;
          break;
        }
        code += source[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      const start = i;
      i++;
      let content = '';
      while (i < source.length) {
        const c = source[i];
        if (c === '\\') {
          const next = source[i + 1] ?? '';
          content += next === 'n' ? '\n' : next === 't' ? '\t' : next;
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        content += c;
        i++;
      }
      literals.push({ kind: quote === '`' ? 'template' : 'string', content });
      code += source.slice(start, i);
      continue;
    }
    code += ch;
    i++;
  }
  return { code, literals };
}

/** SQL 한 글에서 작은따옴표 문자열 값을 지우고 주석을 지운다 */
function cleanSqlText(literal) {
  let out = '';
  let i = 0;
  const s = literal;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'") {
      out += "''";
      i++;
      while (i < s.length) {
        if (s[i] === "'") {
          if (s[i + 1] === "'") i += 2;
          else {
            i++;
            break;
          }
        } else i++;
      }
      continue;
    }
    if (ch === '-' && s[i + 1] === '-') {
      while (i < s.length && s[i] !== '\n') i++;
      out += ' ';
      continue;
    }
    if (ch === '/' && s[i + 1] === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
      i += 2;
      out += ' ';
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const TOKEN = String.raw`(?:"[^"]+"|\$\{[^}]+\}|[A-Za-z_][A-Za-z0-9_$]*)(?:\.(?:"[^"]+"|\$\{[^}]+\}|[A-Za-z_][A-Za-z0-9_$]*))*`;
const INSERT_RE = new RegExp(String.raw`\binsert\s+into\s+(${TOKEN})`, 'gi');
const UPDATE_RE = new RegExp(String.raw`\bupdate\s+(${TOKEN})(?:\s+(?:as\s+)?[A-Za-z_][A-Za-z0-9_]*)?\s+set\b`, 'gi');
const DELETE_RE = new RegExp(String.raw`\bdelete\s+from\s+(?:only\s+)?(${TOKEN})`, 'gi');
const FROM_RE = new RegExp(String.raw`\bfrom\s+(${TOKEN})`, 'gi');
const JOIN_RE = new RegExp(String.raw`\bjoin\s+(${TOKEN})`, 'gi');
const DDL_RE = /\b(?:create\s+(?:unique\s+)?(?:table|index|view|schema|sequence|extension|function|trigger|or\s+replace)|alter\s+(?:table|index|role|sequence)|drop\s+(?:table|view|index|function)|truncate\s+(?:table\s+)?[A-Za-z_"${]|grant\s+\w|revoke\s+\w|vacuum\s|analyze\s|reindex\s|comment\s+on|do\s+\$)/i;

/** roles.sql 한 서비스 검사 */
function checkService(service, root) {
  const svcDir = join(root, 'services', `${service}-svc`);
  const rolesPath = join(svcDir, 'db', 'roles.sql');
  const migrationsDir = join(svcDir, 'migrations');
  const srcDir = join(svcDir, 'src');
  if (!existsSync(rolesPath) || !statSync(rolesPath).isFile()) throw new FileError(`${service}: db/roles.sql이 없다 (${rolesPath})`);
  if (!existsSync(migrationsDir) || !statSync(migrationsDir).isDirectory()) throw new FileError(`${service}: migrations 폴더가 없다 (${migrationsDir})`);
  if (readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).length === 0) throw new FileError(`${service}: migrations에 .sql 파일이 없다 (${migrationsDir})`);
  if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) throw new FileError(`${service}: src 폴더가 없다 (${srcDir})`);

  const sourceFiles = [];
  (function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts')) sourceFiles.push(path);
    }
  })(srcDir);
  if (sourceFiles.length === 0) throw new FileError(`${service}: src에 .ts 파일이 없다 (${srcDir})`);

  const tables = remainingTables(migrationsDir);
  const violations = [];
  const add = (message) => violations.push(message);
  const rolesRaw = read(rolesPath);
  const rolesClean = stripSqlComments(rolesRaw);
  const rawLines = rolesRaw.split('\n');
  const lineOfOffset = (offset) => rolesClean.slice(0, offset).split('\n').length;
  const appRole = `${service}_app`;

  // ---- roles.sql의 GRANT·REVOKE·금지 꼴 ----
  const appGrants = new Map();
  const grantEntries = [];
  const unused = new Set();
  const exempt = new Set();

  for (const line of rawLines) {
    const unusedMatch = /^--\s*앱이 쓰지 않는 표:\s*(.*)$/.exec(line);
    if (unusedMatch) {
      for (const m of unusedMatch[1].matchAll(/([a-z0-9_.]+)\s*\(([^)]*)\)/g)) unused.add(m[1]);
    }
    const exemptMatch = /^--\s*앱이 하지 않는 일:\s*(.*)$/.exec(line);
    if (exemptMatch) {
      for (const m of exemptMatch[1].matchAll(/([a-z0-9_.]+)\s+(SELECT|INSERT|UPDATE|DELETE)\s*\(([^)]*)\)/gi)) {
        exempt.add(`${m[1]}:${m[2].toUpperCase()}`);
      }
    }
  }

  for (const stmt of topLevelStatements(rolesClean)) {
    const text = stmt.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (/\bALTER\s+DEFAULT\s+PRIVILEGES\b/i.test(text)) add(`위반: ${service}-svc 금지한 문장(ALTER DEFAULT PRIVILEGES): ${text.slice(0, 120)}`);
    if (new RegExp(String.raw`^REVOKE\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+"?${appRole}"?\s*$`, 'i').test(text)) {
      add(`위반: ${service}-svc 주인 확인 없는 REVOKE: ${text.slice(0, 120)}`);
    }
    if (!/^GRANT\b/i.test(text)) continue;
    if (/\bGRANT\s+ALL(?:\s+PRIVILEGES)?\b/i.test(text)) add(`위반: ${service}-svc 금지한 GRANT(ALL): ${text.slice(0, 120)}`);
    if (/\bON\s+ALL\s+TABLES\b/i.test(text)) add(`위반: ${service}-svc 금지한 GRANT(ON ALL TABLES): ${text.slice(0, 120)}`);
    if (/\bTO\s+PUBLIC\b/i.test(text)) add(`위반: ${service}-svc 금지한 GRANT(PUBLIC): ${text.slice(0, 120)}`);
    if (/\bWITH\s+GRANT\s+OPTION\b/i.test(text)) add(`위반: ${service}-svc 금지한 GRANT(WITH GRANT OPTION): ${text.slice(0, 120)}`);

    const m = /^GRANT\s+([\s\S]+?)\s+ON\s+([\s\S]+?)\s+TO\s+([\s\S]+?)\s*$/i.exec(text);
    if (!m) continue;
    const [, privText, objectText, granteeText] = m;
    if (!splitTopLevelComma(granteeText).map(bare).includes(appRole)) continue;
    const kindMatch = /^(?:(TABLE|SEQUENCE|SCHEMA|FUNCTION|ALL)\s+)?([\s\S]+)$/i.exec(objectText.trim());
    const kind = (kindMatch?.[1] ?? 'TABLE').toUpperCase();
    const objectsText = (kindMatch?.[2] ?? objectText).trim();
    if (kind === 'FUNCTION' || kind === 'ALL') continue;
    const given = [];
    for (const token of splitTopLevelComma(privText)) {
      const pm = /^([A-Za-z]+)(?:\s*\(([\s\S]*)\))?$/.exec(token.trim());
      if (!pm) {
        add(`위반: ${service}-svc 읽지 못한 권한 꼴: ${token.trim()}`);
        continue;
      }
      given.push({ name: pm[1].toUpperCase() });
    }
    const endLineText = rawLines[Math.max(0, lineOfOffset(stmt.end) - 1)] ?? '';
    const reasonMatch = /--\s*까닭\s*:(.*)$/.exec(endLineText);
    const reasonValid = reasonMatch !== null && reasonMatch[1].trim().length > 0;
    if (kind === 'SEQUENCE' || kind === 'SCHEMA') {
      for (const { name } of given) {
        if (name !== 'USAGE') add(`위반: ${service}-svc ${objectsText} ${name} 금지한 권한`);
      }
      continue;
    }
    const objectNames = splitTopLevelComma(objectsText).map(bareTable);
    for (const { name } of given) {
      if (!TABLE_PRIVILEGES.has(name) && name !== 'ALL') {
        add(`위반: ${service}-svc ${objectNames.join(',')} ${name} 읽을 수 없는 표 권한`);
        continue;
      }
      if (FORBIDDEN_APP_VERBS.has(name) || name === 'ALL') {
        for (const table of objectNames) add(`위반: ${service}-svc ${table} ${name} 금지한 권한`);
        continue;
      }
      for (const table of objectNames) {
        if (!appGrants.has(table)) appGrants.set(table, new Set());
        appGrants.get(table).add(name);
        grantEntries.push({ table, privilege: name, reasonValid });
        if (table === 'order_event' && (name === 'UPDATE' || name === 'DELETE')) {
          add(`위반: ${service}-svc order_event ${name} 덧붙이기만 하는 표에 금지한 권한`);
        }
      }
    }
  }

  const guarded = new RegExp(
    String.raw`DO\s+\$[A-Za-z0-9_]*\$[\s\S]*?pg_has_role\s*\(\s*'${appRole}'\s*,[\s\S]*?REVOKE\s+ALL(?:\s+PRIVILEGES)?\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+FROM\s+"?${appRole}"?[\s\S]*?\$[A-Za-z0-9_]*\$`,
    'i',
  );
  if (!guarded.test(rolesClean)) add(`위반: ${service}-svc 앱 역할을 거둘 때 주인 확인(pg_has_role)이 있는 DO 블록이 없다`);

  const grantTables = new Set(appGrants.keys());
  for (const table of new Set([...grantTables, ...unused])) {
    const count = (grantTables.has(table) ? 1 : 0) + (unused.has(table) ? 1 : 0);
    if (count > 1) add(`위반: ${service}-svc ${table} 표가 권한과 '앱이 쓰지 않는 표' 가운데 두 곳에 있다`);
    if (!tables.has(table)) add(`위반: ${service}-svc ${table} 마이그레이션에 없는 표다`);
  }
  for (const table of [...tables].sort()) {
    if (!grantTables.has(table) && !unused.has(table)) add(`위반: ${service}-svc ${table} 표가 권한과 '앱이 쓰지 않는 표' 어디에도 없다`);
  }

  // ---- 소스에서 표 × 동사 ----
  const schemaByVar = new Map();
  const parsedSources = [];
  const schemaVars = new Map();
  for (const file of sourceFiles) {
    const rel = relative(svcDir, file).split('\\').join('/');
    const source = read(file);
    parsedSources.push({ file, rel, source });
    for (const m of source.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*pgSchema\s*\(\s*(['"`])([a-z0-9_]+)\2/g)) schemaVars.set(m[1], m[3]);
    for (const m of source.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*pgTable\s*\(\s*(['"`])([a-z0-9_]+)\2/g)) {
      schemaByVar.set(m[1], m[3]);
    }
    for (const m of source.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.table\s*\(\s*(['"`])([a-z0-9_]+)\3/g)) {
      const schema = schemaVars.get(m[2]);
      if (schema) schemaByVar.set(m[1], `${schema}.${m[4]}`);
    }
    for (const m of source.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*idempotencyRecordTable\s*\(/g)) {
      const start = m.index + m[0].length;
      let depth = 1;
      let quote = null;
      let end = start;
      for (; end < source.length && depth > 0; end++) {
        const ch = source[end];
        if (quote) {
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      const names = [...source.slice(start, end).matchAll(/['"`]([a-z][a-z0-9_]*)['"`]/g)].map((x) => x[1]);
      schemaByVar.set(m[1], names.at(-1) ?? 'idempotency_record');
    }
  }
  // pgSchema 선언이 표 정의보다 뒤 파일에 있을 수도 있어 한 번 더 훑는다
  for (const { source } of parsedSources) {
    for (const m of source.matchAll(/(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\.table\s*\(\s*(['"`])([a-z0-9_]+)\3/g)) {
      const schema = schemaVars.get(m[2]);
      if (schema) schemaByVar.set(m[1], `${schema}.${m[4]}`);
    }
  }

  /** table → Map(동사 → 첫 파일) */
  const sourceUsage = new Map();
  const addUsage = (table, verb, file) => {
    if (!table || !tables.has(table)) return;
    if (!sourceUsage.has(table)) sourceUsage.set(table, new Map());
    const verbs = sourceUsage.get(table);
    if (!verbs.has(verb)) verbs.set(verb, file);
  };

  for (const { rel, source } of parsedSources) {
    const { code, literals } = lexSource(source);
    for (const m of code.matchAll(/\.\s*(insert|update|delete|from|leftJoin|innerJoin|rightJoin|fullJoin)\s*\(\s*([A-Za-z_$][\w$]*)\s*/g)) {
      const method = m[1].toLowerCase();
      const table = schemaByVar.get(m[2]);
      if (!table) continue;
      const verb = method === 'insert' ? 'INSERT' : method === 'update' ? 'UPDATE' : method === 'delete' ? 'DELETE' : 'SELECT';
      addUsage(table, verb, rel);
      const end = code.indexOf(';', m.index + m[0].length);
      const tail = code.slice(m.index + m[0].length, end < 0 ? code.length : end);
      if (method === 'insert' && /\bonConflictDoUpdate\b/.test(tail)) {
        addUsage(table, 'UPDATE', rel);
        addUsage(table, 'SELECT', rel);
      }
      if ((method === 'insert' || method === 'update' || method === 'delete') && /\.\s*returning\s*\(/.test(tail)) addUsage(table, 'SELECT', rel);
      if ((method === 'update' || method === 'delete') && /\.\s*where\s*\(/.test(tail)) addUsage(table, 'SELECT', rel);
      if (!['insert', 'update', 'delete'].includes(method) && /\.\s*for\s*\(\s*['"](?:update|share|no key update|key share)['"]/i.test(tail)) {
        addUsage(table, 'UPDATE', rel);
      }
    }
    if (/\bwriteOutbox\s*\(/.test(code)) addUsage('outbox', 'INSERT', rel);
    if (/\bdrizzleHeldEventStore\s*\(/.test(code)) {
      addUsage('held_event', 'SELECT', rel);
      addUsage('held_event', 'INSERT', rel);
    }
    if (/\bheldEventCounts\s*\(/.test(code)) addUsage('held_event', 'SELECT', rel);
    if (/\breprocessHeldEvents\s*\(/.test(code)) {
      addUsage('held_event', 'SELECT', rel);
      addUsage('held_event', 'UPDATE', rel);
    }
    if (/\bdeleteReprocessedHeldEvents\s*\(/.test(code)) {
      addUsage('held_event', 'DELETE', rel);
    }
    for (const m of code.matchAll(/new\s+IdempotencyStore\s*\(/g)) {
      const start = m.index + m[0].length;
      let depth = 1;
      let quote = null;
      let end = start;
      for (; end < code.length && depth > 0; end++) {
        const ch = code[end];
        if (quote) {
          if (ch === quote) quote = null;
          continue;
        }
        if (ch === "'" || ch === '"' || ch === '`') quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      const args = code.slice(start, end);
      const t = /table\s*:\s*['"]([a-z0-9_]+)['"]/.exec(args)?.[1] ?? 'idempotency_record';
      addUsage(t, 'SELECT', rel);
      addUsage(t, 'INSERT', rel);
      addUsage(t, 'UPDATE', rel);
    }

    /** SQL 표 이름 토큰 → 마이그레이션의 표 이름 */
    const resolveToken = (token) => {
      const raw = token.trim();
      if (raw.startsWith('${')) {
        const inner = /^\$\{\s*([A-Za-z_$][\w$]*)\s*\}$/.exec(raw);
        const mapped = inner ? schemaByVar.get(inner[1]) : undefined;
        return mapped && tables.has(mapped) ? mapped : undefined;
      }
      const name = raw.replaceAll('"', '').replace(/^public\./, '');
      if (schemaByVar.has(name)) {
        const mapped = schemaByVar.get(name);
        if (tables.has(mapped)) return mapped;
      }
      if (tables.has(name)) return name;
      return undefined;
    };

    for (const literal of literals) {
      const sql = cleanSqlText(literal.content);
      if (DDL_RE.test(sql)) {
        add(`위반: ${service}-svc 소스에 DDL·금지 문장이 있다 (${rel})`);
      }
      const localTables = new Set();
      const mark = (token, verb) => {
        const table = resolveToken(token);
        if (!table) return undefined;
        localTables.add(table);
        addUsage(table, verb, rel);
        return table;
      };
      for (const m of sql.matchAll(INSERT_RE)) {
        const table = mark(m[1], 'INSERT');
        const end = sql.indexOf(';', m.index + m[0].length);
        const tail = sql.slice(m.index + m[0].length, end < 0 ? sql.length : end);
        if (table && /\bon\s+conflict[\s\S]*?\bdo\s+update\b/i.test(tail)) {
          addUsage(table, 'UPDATE', rel);
          addUsage(table, 'SELECT', rel);
        }
        if (table && /\breturning\b/i.test(tail)) addUsage(table, 'SELECT', rel);
      }
      for (const m of sql.matchAll(UPDATE_RE)) {
        const table = mark(m[1], 'UPDATE');
        const end = sql.indexOf(';', m.index + m[0].length);
        const tail = sql.slice(m.index + m[0].length, end < 0 ? sql.length : end);
        if (table && (/\bwhere\b/i.test(tail) || /\breturning\b/i.test(tail))) addUsage(table, 'SELECT', rel);
      }
      for (const m of sql.matchAll(DELETE_RE)) {
        const table = mark(m[1], 'DELETE');
        const end = sql.indexOf(';', m.index + m[0].length);
        const tail = sql.slice(m.index + m[0].length, end < 0 ? sql.length : end);
        if (table && (/\bwhere\b/i.test(tail) || /\breturning\b/i.test(tail))) addUsage(table, 'SELECT', rel);
      }
      for (const m of sql.matchAll(FROM_RE)) {
        const before = sql.slice(Math.max(0, m.index - 20), m.index);
        if (/\bdelete\s*$/i.test(before)) continue;
        mark(m[1], 'SELECT');
      }
      for (const m of sql.matchAll(JOIN_RE)) mark(m[1], 'SELECT');
      if (/\bfor\s+(?:no\s+key\s+)?update\b|\bfor\s+(?:key\s+)?share\b/i.test(sql)) {
        for (const t of localTables) addUsage(t, 'UPDATE', rel);
      }
    }
  }

  // ---- 소스 문장과 권한 대조 ----
  for (const [table, verbs] of sourceUsage) {
    for (const [verb, file] of verbs) {
      if (exempt.has(`${table}:${verb}`)) continue;
      if (!appGrants.get(table)?.has(verb)) {
        add(`위반: ${service}-svc ${table} ${verb} 권한이 없다 (${file})`);
      }
    }
  }
  for (const entry of grantEntries) {
    if (sourceUsage.get(entry.table)?.has(entry.privilege)) continue;
    if (entry.reasonValid) continue;
    add(`위반: ${service}-svc ${entry.table} ${entry.privilege} 권한에 소스 문장이 없고 같은 줄에 까닭이 없다`);
  }

  return { count: tables.size, violations: [...new Set(violations)] };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(e instanceof FileError ? e.message : String(e));
    return 2;
  }
  const counts = {};
  const lines = [];
  try {
    if (!existsSync(args.root) || !statSync(args.root).isDirectory()) throw new FileError(`없는 저장소 뿌리: ${args.root}`);
    for (const service of SERVICES) {
      const result = checkService(service, args.root);
      counts[service] = result.count;
      for (const v of result.violations) lines.push(v);
    }
  } catch (e) {
    console.error(e instanceof FileError ? e.message : `검사하지 못했다: ${e.message}`);
    return 2;
  }
  for (const service of SERVICES) console.log(`${service}-svc: 표 ${counts[service]}개`);
  for (const line of lines) console.error(line);
  return lines.length > 0 ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
