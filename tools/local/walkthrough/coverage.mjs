#!/usr/bin/env node
// 영상이 기능을 빠짐없이 보였는지 대조한다. 기준은 셋이다: 기능 목록(features/<앱>.json), 앱 코드가 부르는 API 동작, 화면 경로.
// 쓰는 법: node tools/local/walkthrough/coverage.mjs [--out <영상 폴더>] [--app <앱>] [--write <결과.md>]   빠진 것이 있으면 끝 코드 1
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const SKIP = new Set(['node_modules', 'dist', '.next', '.turbo', 'gen', 'test', 'scripts', 'preview', 'dev']);
/** queue-room은 경로를 조각으로 잇기 때문에 코드 대신 계약의 대기열 태그로 센다 */
const APPS = {
  web: { dirs: ['apps/web/src', 'apps/web/app'] },
  partner: { dirs: ['apps/partner/src', 'apps/partner/app'] },
  console: { dirs: ['apps/console-host/src', 'apps/widgets'] },
  scanner: { dirs: ['apps/scanner/src'], prefix: '/v1/scanner/' },
  'queue-room': { dirs: ['apps/web/queue-room/src'], prefix: '/v1/queues/' },
};

const shapeOf = (path) => path.replace(/\$?\{[^}]*\}/g, '{}').replace(/\/$/, '');

export function readOperations(text) {
  const ops = new Map();
  for (const [, id, method, path] of text.matchAll(/^\s*\w+: \{operationId: "(\w+)",\s*method: "(\w+)",\s*path: "([^"]+)"/gm)) ops.set(id, { id, method, path });
  return ops;
}

/** 지나간 요청 하나가 계약의 어느 동작인지. 글자가 정해진 칸이 많은 경로가 먼저다 */
export function matcherOf(operations) {
  const rows = [...operations.values()].map((o) => ({ ...o, literal: o.path.replace(/\{[^}]*\}/g, '').length, re: new RegExp(`^${o.path.replace(/[.]/g, '\\.').replace(/\{[^}]*\}/g, '[^/]+')}$`) })).sort((a, b) => b.literal - a.literal);
  return ({ method, path }) => rows.find((r) => r.method === method && r.re.test(path))?.id;
}

function* sources(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* sources(join(dir, e.name)); } else if (/\.(tsx?|mjs)$/.test(e.name) && !/\.test\.|\.fakes|harness/.test(e.name)) yield join(dir, e.name);
  }
}

/**
 * 코드가 쓰는 API 주소. 글자 그대로 쓴 것과, 상수에 앞부분을 두고 이어 붙인 것(`${LIST_URL}/${id}`, LIST_URL + '/' + id)을 함께 찾는다.
 * 이은 주소는 메서드를 알 수 없어 그 주소의 동작을 모두 후보로 본다
 */
export function pathsIn(text) {
  const paths = [...text.matchAll(/[`'"](\/v1\/[^`'"?]*)/g)].map(([, path]) => path);
  for (const [, name, base] of text.matchAll(/\bconst\s+(\w+)(?:\s*:\s*\w+)?\s*=\s*[`'"](\/v1\/[^`'"?]*)[`'"]/g)) {
    for (const [, rest] of text.matchAll(new RegExp(`[\`]\\$\\{${name}\\}([^\`?]*)`, 'g'))) paths.push(`${base}${rest}`);
    for (const [, rest] of text.matchAll(new RegExp(`\\b${name}\\s*\\+\\s*['"](/[^'"?]*)['"]`, 'g'))) paths.push(`${base}${rest.endsWith('/') ? `${rest}{}` : rest}`);
  }
  return paths;
}

function calledBy(app, operations) {
  const byShape = new Map();
  for (const o of operations.values()) byShape.set(shapeOf(o.path), [...(byShape.get(shapeOf(o.path)) ?? []), o.id]);
  const called = new Map();
  const add = (id, file) => called.set(id, called.get(id) ?? file);
  for (const dir of app.dirs) for (const file of sources(join(ROOT, dir))) {
    const text = readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
    const name = relative(ROOT, file).replaceAll('\\', '/');
    for (const [word] of text.matchAll(/\b[a-z]\w{5,}\b/g)) if (operations.has(word)) add(word, name);
    for (const path of pathsIn(text)) for (const id of byShape.get(shapeOf(path)) ?? []) add(id, name);
  }
  if (app.prefix) for (const o of operations.values()) if (o.path.startsWith(app.prefix)) add(o.id, '(계약 경로)');
  return called;
}

function readResults(out) {
  if (!existsSync(out)) return [];
  return readdirSync(out, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(out, d.name, 'result.json'))).map((d) => JSON.parse(readFileSync(join(out, d.name, 'result.json'), 'utf8')));
}

function main() {
  const { values } = parseArgs({ options: { out: { type: 'string', default: join(ROOT, '.cache', 'walkthrough') }, app: { type: 'string' }, write: { type: 'string' } } });
  const operations = readOperations(readFileSync(join(ROOT, 'packages/api-client/src/gen/operations.ts'), 'utf8'));
  const match = matcherOf(operations);
  const results = readResults(resolve(values.out));
  const succeeded = new Set(results.flatMap((r) => r.requests).filter((q) => q.status < 400).map(match).filter(Boolean));
  const shown = new Map();
  for (const r of results) for (const s of r.steps) if (s.ok) for (const id of s.covers) shown.set(id, [...(shown.get(id) ?? []), `${r.id} ${s.no}단계`]);

  const lines = [`# 화면 기능과 영상의 대조(${new Date().toISOString().slice(0, 10)})`, '', `영상 ${results.length}개, 성공 ${results.filter((r) => r.ok).length}개.`];
  let missing = 0;
  for (const [name, app] of Object.entries(APPS)) {
    if (values.app && values.app !== name) continue;
    const file = join(HERE, 'features', `${name}.json`);
    const features = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    const noVideo = features.filter((f) => !shown.has(f.id) && !f.skip);
    const called = calledBy(app, operations);
    const skippedOps = new Set(features.filter((f) => f.skip).flatMap((f) => f.operations ?? []));
    const noCall = [...called].filter(([id]) => !succeeded.has(id) && !skippedOps.has(id));
    missing += noVideo.length + noCall.length + (features.length === 0 ? 1 : 0);
    lines.push('', `## ${name}`, '', `기능 ${features.length}개 가운데 영상 ${features.filter((f) => shown.has(f.id)).length}개, 까닭을 적고 뺀 것 ${features.filter((f) => f.skip).length}개. API 동작 ${called.size}개 가운데 성공 ${[...called.keys()].filter((id) => succeeded.has(id)).length}개.`, '', '| 기능 | 화면 | 영상 |', '| --- | --- | --- |');
    for (const f of features) lines.push(`| ${f.name} | ${f.screen} | ${shown.get(f.id)?.join(', ') ?? (f.skip ? `뺌: ${f.skip}` : '**없음**')} |`);
    if (noCall.length > 0) lines.push('', '영상에서 성공한 적이 없는 API 동작:', '', ...noCall.map(([id, file]) => `- ${operations.get(id).method} ${operations.get(id).path} (${id}, ${file})`));
    console.log(`${name}: 기능 빠짐 ${noVideo.length}/${features.length}, API 빠짐 ${noCall.length}/${called.size}`);
  }
  if (values.write) writeFileSync(values.write, `${lines.join('\n')}\n`);
  process.exitCode = missing > 0 ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
