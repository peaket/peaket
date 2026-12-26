// FE-T36 앱·경로 표 시험: 경로 묶음 이름이 정본 §5.8 표에 있는지, HTML에서 스타일시트를 차례대로 뽑는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APPS, BUILDS, portOf, stylesheetHrefs, serverCommand } from './apps.mjs';
import { loadCssBudgets } from '../lib/canon.mjs';

test('도구 경로마다 적은 경로 묶음 이름이 docs/frontend.md §5.8 표에 있다', () => {
  const budgets = loadCssBudgets();
  for (const app of APPS) for (const p of app.pages) assert.ok(budgets.has(p.row), `${app.name} ${p.path}: §5.8에 '${p.row}' 행이 없다`);
});

test('도구 앱 다섯(웹·파트너·관제·스캐너·포렌식)을 모두 보고 포트가 겹치지 않는다', () => {
  assert.deepEqual(APPS.map((a) => a.name), ['web', 'partner', 'console', 'scanner', 'forensics']);
  const ports = APPS.flatMap((a) => Object.keys(BUILDS).map((b) => portOf(a, b)));
  assert.equal(new Set(ports).size, ports.length);
  // 경로 검사는 운영 빌드(운영과 같은 산출 폴더), 탐침은 PoC 빌드
  // 소비자 웹은 운영처럼 캐시 화면 응답 때 해시 서버를 앞에 두고 Next.js를 안쪽 포트(+1000)에 띄운다(ADR-0193). 파트너는 next start 그대로
  assert.match(serverCommand(APPS[0], 'prod').command, /apps\/web\/server\/start\.mjs --port 4101 --inner-port 5101$/);
  assert.equal(serverCommand(APPS[0], 'prod').env.PEAKET_NEXT_DIST, '.next');
  assert.match(serverCommand(APPS[0], 'poc').command, /start\.mjs --port 4111 --inner-port 5111$/);
  assert.match(serverCommand(APPS[1], 'prod').command, /next start -p 4102$/);
  assert.equal(serverCommand(APPS[0], 'poc').env.PEAKET_NEXT_DIST, '.next-poc');
  assert.match(serverCommand(APPS[3], 'prod').command, /serve\.mjs .*scanner\/dist .*--spa/);
  assert.match(serverCommand(APPS[3], 'prod').command, /--spa index\.html$/);
  // Vite·webpack PoC 빌드(dist-poc)에는 탐침 페이지만 있다(index.html이 없다). 대체 파일은 탐침 페이지다
  for (const app of APPS.filter((a) => a.kind !== 'next')) {
    assert.match(serverCommand(app, 'poc').command, new RegExp(`${app.dir.split('/')[1]}/dist-poc --port \\d+ --spa poc-seed-css\\.html${app.compress ? " --compress" : ""}$`), app.name);
  }
  assert.throws(() => serverCommand(APPS[3], 'other'), /모르는 빌드/);
});

test('도구 HTML에서 스타일시트 링크만 문서 차례대로 뽑는다', () => {
  const html = `<link rel="preload" href="/f.woff2"><link rel="stylesheet" href="/a.css" data-precedence="next"><link href='/b.css?x=1&amp;y=2' rel=stylesheet><link rel="icon" href="/i.ico">`;
  assert.deepEqual(stylesheetHrefs(html), ['/a.css', '/b.css?x=1&y=2']);
  // 줄인 HTML(html-webpack-plugin)은 속성 값의 따옴표를 뺀다
  assert.deepEqual(stylesheetHrefs('<script defer src=/a.js></script><link href=/assets/main.1.css rel=stylesheet><link rel=preload href=/x.css>'), ['/assets/main.1.css']);
  // rel은 낱말 목록이고 data-href 같은 다른 속성은 href가 아니다
  assert.deepEqual(stylesheetHrefs('<link data-href="/no.css" rel="stylesheet alternate" href="/alt.css">'), ['/alt.css']);
});

// Next.js는 next.config.ts의 상대 경로를 앱 폴더가 아니라 프로세스의 작업 폴더에서 찾는다(next/dist/build/next-config-ts/require-hook.js).
// 검사 폴더에서 띄우면 설정이 가져오는 ./src/…를 못 찾아 서버가 뜨지 않는다(2026-12-15 web / reflow)
const CHECKS = fileURLToPath(new URL('../', import.meta.url));

/** next start를 직접 적은 Playwright 설정의 webServer 목록(읽는 것만으로 던지는 설정이 있어 글로 먼저 고른다). @playwright/test는 빈 값으로 잇는다 */
async function webServers() {
  const stub = `data:text/javascript,${encodeURIComponent('export const defineConfig = (c) => c; export const devices = new Proxy({}, { get: () => ({}) });')}`;
  const hooks = registerHooks({ resolve: (spec, ctx, next) => (spec === '@playwright/test' ? { url: stub, shortCircuit: true } : next(spec, ctx)) });
  try {
    const out = [];
    for (const file of readdirSync(CHECKS).filter((f) => /^playwright\..+\.config\.mjs$/.test(f) && readFileSync(join(CHECKS, f), 'utf8').includes('next start'))) {
      const { webServer } = (await import(pathToFileURL(join(CHECKS, file)).href)).default;
      out.push(...[webServer ?? []].flat().map((server) => ({ file, server })));
    }
    return out;
  } finally {
    hooks.deregister();
  }
}

test('도구 Playwright 설정은 Next 앱을 그 앱 폴더에서 띄운다', async () => {
  const servers = (await webServers()).filter(({ server }) => /\bnext start\b/.test(server.command));
  const files = new Set(servers.map(({ file }) => file));
  for (const f of ['playwright.reflow.config.mjs', 'playwright.partner-account-security.config.mjs']) assert.ok(files.has(f), `${f}에서 next start를 찾지 못했다`);
  const nextApps = APPS.filter((a) => a.kind === 'next').map((a) => resolve(CHECKS, '../..', a.dir));
  for (const { file, server } of servers) {
    // Playwright는 cwd를 설정 파일 폴더 기준으로 푼다. pnpm --dir은 그 폴더로 옮겨 가서 띄운다
    const cwd = resolve(CHECKS, server.cwd ?? '.', /^pnpm --dir (\S+) /.exec(server.command)?.[1] ?? '.');
    assert.ok(nextApps.includes(cwd), `${file}: ${cwd}에서 띄운다(${server.command})`);
    assert.match(server.command, /\bnext start -p \d+$/, `${file}: next start에 포트 말고 다른 인자가 있다`);
  }
});
