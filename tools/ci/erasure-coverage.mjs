#!/usr/bin/env node
// 행을 지우는 표마다 '파기 기록을 남기는지, 남길 필요가 없는지, 아직 빠졌는지'가 정해져 있는지 본다(ADR-0555, FR-044, V-T32).
// 서비스 원본에서 지우는 문장(delete from 표, .delete(표), 파티션 떼기)을 찾아 tools/ci/erasure-coverage.json과 견준다.
// 쓰는 법: node tools/ci/erasure-coverage.mjs  (빠진 목록을 보이고, 정해지지 않은 표가 있으면 끝 코드 1)
// 칸만 비우는 파기(update … set 칸 = null)는 글로 가려낼 수 없어 보지 않는다. 그런 자리는 gaps의 notDetected에 손으로 적는다.
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const COVERAGE_FILE = 'tools/ci/erasure-coverage.json';
const snake = (name) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** 원본 글에서 지우는 표 이름을 찾는다. drizzle 표는 가져온 이름(notificationJob)을 표 이름(notification_job)으로 바꾼다 */
export function deletedTables(text) {
  const code = text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');
  const found = new Set();
  for (const m of code.matchAll(/\bdelete\s+from\s+(?:"?retention"?\.)?"?([a-z_][a-z0-9_]*)"?/gi)) found.add(m[1].toLowerCase());
  for (const m of code.matchAll(/(?:\btx|\bdb|\.db)\s*\.delete\(\s*([A-Za-z][A-Za-z0-9]*)\s*\)/g)) found.add(snake(m[1]));
  // 상수로 둔 파티션 표: { table: 'x', key: 'timestamptz' }
  if (/dropMonthlyPartitions\(/.test(code)) for (const m of code.matchAll(/table:\s*'([a-z_]+)',\s*key:/g)) found.add(m[1]);
  return found;
}

/** 서비스 → 지우는 표 → 그 파일들 */
export function scanDeletes(root = ROOT) {
  const out = {};
  for (const file of globSync('services/*/src/**/*.ts', { cwd: root }).map((f) => f.replaceAll('\\', '/')).sort()) {
    const service = file.split('/')[1];
    for (const table of deletedTables(readFileSync(join(root, file), 'utf8'))) ((out[service] ??= {})[table] ??= []).push(file);
  }
  return out;
}

/** 플랫폼 목록(ERASURE_TARGETS)의 원본 글에서 서비스별 대상 이름을 읽는다 */
export function targetNames(root = ROOT) {
  const text = readFileSync(join(root, 'packages/platform/src/erasure.ts'), 'utf8');
  const body = text.slice(text.indexOf('export const ERASURE_TARGETS'), text.indexOf('/** 파기 기록 하나'));
  const out = {};
  let service;
  for (const line of body.split('\n')) {
    const s = /^ {2}'([a-z-]+)': \{/.exec(line);
    if (s) { service = s[1]; out[service] = []; continue; }
    const t = /^ {4}'?([a-z-]+)'?: \{/.exec(line);
    if (t) out[service].push(t[1]);
  }
  return out;
}

/** 기록하는 자리: recordErasure·eraseAndRecord를 부르는 파일에 적힌 대상 이름 */
export function recordedTargets(root = ROOT) {
  const found = new Set();
  const targets = targetNames(root);
  for (const file of globSync('services/*/src/**/*.ts', { cwd: root })) {
    const text = readFileSync(join(root, file), 'utf8');
    if (!/\b(?:recordErasure|eraseAndRecord)\(/.test(text)) continue;
    const service = file.replaceAll('\\', '/').split('/')[1];
    for (const t of targets[service] ?? []) if (text.includes(`'${t}'`)) found.add(`${service} ${t}`);
  }
  return found;
}

export function checkCoverage({ deletes, coverage, targets, recorded }) {
  const errors = [];
  for (const [service, tables] of Object.entries(deletes)) {
    for (const [table, files] of Object.entries(tables)) {
      if (!coverage.tables[service]?.[table]) errors.push(`${service} ${table}: 지우는데 정해 둔 것이 없다(${files[0]}). 기록하거나 까닭을 적는다`);
    }
  }
  for (const [service, tables] of Object.entries(coverage.tables)) {
    for (const [table, value] of Object.entries(tables)) {
      if (!deletes[service]?.[table]) errors.push(`${service} ${table}: 더는 지우지 않는데 목록에 남았다`);
      const [kind, ...rest] = value.split(': ');
      const why = rest.join(': ');
      if (kind === 'target' ? !why.split(', ').every((t) => targets[service]?.includes(t)) : !(['none', 'gap'].includes(kind) && why.length > 3)) errors.push(`${service} ${table}: '${value}'를 읽지 못했다(target: 대상 | none: 까닭 | gap: 까닭)`);
    }
  }
  for (const [service, names] of Object.entries(targets)) for (const t of names) if (!recorded.has(`${service} ${t}`)) errors.push(`${service} ${t}: 다시 지울 대상인데 기록하는 자리가 없다`);
  const gaps = [
    ...Object.entries(coverage.tables).flatMap(([service, tables]) => Object.entries(tables).filter(([, v]) => v.startsWith('gap: ')).map(([table, v]) => `${service} ${table}: ${v.slice(5)}`)),
    ...Object.entries(coverage.notDetected).map(([what, why]) => `${what}: ${why}`),
  ];
  return { errors, gaps };
}

export const loadCoverage = (root = ROOT) => JSON.parse(readFileSync(join(root, COVERAGE_FILE), 'utf8'));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { errors, gaps } = checkCoverage({ deletes: scanDeletes(), coverage: loadCoverage(), targets: targetNames(), recorded: recordedTargets() });
  console.log(`파기 기록이 빠진 곳 ${gaps.length}\n${gaps.map((g) => `- ${g}`).join('\n')}`);
  if (errors.length) { console.error(`정해지지 않은 것 ${errors.length}\n${errors.map((e) => `- ${e}`).join('\n')}`); process.exitCode = 1; }
}
