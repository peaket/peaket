// 알림(이메일·웹 푸시·알림함)이 여는 웹 주소에 실제 화면이 있는지 본다(N-T20, N-T28, docs/features/notify.md §3.5).
// 알림 원본에 적힌 경로를 글자로 뽑아 apps/web/app의 라우트와 견준다. 없는 주소를 보내면 고객이 404를 본다.
// 실행(저장소 뿌리): node --test tools/ci/notify-links.test.mjs
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const walk = (dir, pick) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name), pick) : pick(e.name) ? [join(dir, e.name)] : []));
const code = (f) => readFileSync(f, 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');

/** 라우트 → 정규식. (묶음)은 주소에 없고 [칸]은 한 토막이다 */
const APP = join(ROOT, 'apps', 'web', 'app');
// [locale]로 시작하는 라우트는 같은 화면의 다른 언어판이라 뺀다(넣으면 '/아무거나'가 첫 화면의 언어로 읽힌다)
const ROUTES = walk(APP, (n) => n === 'page.tsx').filter((f) => !f.includes('[locale]')).map((f) => {
  const parts = f.slice(APP.length + 1).split(/[\\/]/).slice(0, -1).filter((p) => !/^\(.*\)$/.test(p));
  return new RegExp(`^/${parts.map((p) => (/^\[.*\]$/.test(p) ? '[^/]+' : p)).join('/')}$`);
});
/** 대기실은 Next 라우트가 아니라 따로 배포하는 앱(apps/web/queue-room)이 같은 출처에서 연다 */
const QUEUE_ROOM = /^\/queue\/[^/]+$/;
const opens = (path) => QUEUE_ROOM.test(path) || ROUTES.some((r) => r.test(path));

/** 원본 글 → 여는 경로. `${…}`는 한 토막으로 본다 */
export function linksIn(text) {
  const out = new Set();
  const add = (p) => out.add(p.replace(/\$\{[^}]*\}/g, 'x').replace(/\/$/, ''));
  // 받은 주소를 견주는 글(`raw === '/my'`)은 보내는 주소가 아니다
  // '/my/…'처럼 따옴표나 백틱으로 시작하는 경로(끝이 /면 앞부분 허용 목록이라 화면 주소가 아니다)
  for (const m of text.matchAll(/(?<!=== )['"`](\/(?:my|help|events|productions|policy|support|queue)(?:\/[^'"`\s]*)?)['"`]/g)) if (!m[1].endsWith('/')) add(m[1]);
  // 출처 뒤에 붙이는 경로: `${withoutTrailingSlash(…publicOrigin…)}/help`, `${input.publicOrigin.replace(…)}/my/orders/…`. API 출처(publicApiOrigin)는 화면 주소가 아니다
  for (const m of text.matchAll(/(?:withoutTrailingSlash\([^`]*?publicOrigin[^`]*?\)|publicOrigin\.replace\([^`]*?\))\}(\/[^`\s]*)`/g)) if (m[1] !== '/policy') add(m[1]);
  // 이어 붙이는 정책 문서: `${policyBase}/terms`
  for (const m of text.matchAll(/\$\{policyBase\}(\/[a-z-]+)/g)) add(`/policy${m[1]}`);
  return out;
}

test('N-T20 N-T28 알림이 여는 웹 주소마다 소비자 웹에 화면이 있다', () => {
  const found = new Map();
  for (const f of walk(join(ROOT, 'services', 'core-svc', 'src', 'modules', 'notify'), (n) => n.endsWith('.ts'))) for (const p of linksIn(code(f))) found.set(p, f.slice(ROOT.length + 1).replaceAll('\\', '/'));
  for (const known of ['/my/likes', '/help', '/my/orders/x', '/policy/terms', '/policy/dispute', '/my/appeals/x', '/my/transfers/x']) assert.ok(found.has(known), `${known}를 뽑지 못했다(뽑는 규칙을 고친다)`);
  assert.deepEqual([...found].filter(([p]) => !opens(p)).map(([p, f]) => `${p} (${f})`), []);
});

test('N-T28 정책 문서 주소는 실제로 있는 문서다', () => {
  const slugs = [...readFileSync(join(ROOT, 'apps', 'web', 'src', 'entities', 'policy-doc', 'model.ts'), 'utf8').matchAll(/^ {4}slug: '([a-z-]+)'/gm)].map((m) => m[1]);
  const mail = linksIn(code(join(ROOT, 'services', 'core-svc', 'src', 'modules', 'notify', 'templates', 'booking-confirmed', 'index.ts')));
  const used = [...mail].filter((p) => p.startsWith('/policy/')).map((p) => p.slice('/policy/'.length));
  assert.ok(used.length >= 2);
  assert.deepEqual(used.filter((s) => !slugs.includes(s)), []);
});

test('없는 화면으로 가는 주소를 잡는다', () => {
  assert.deepEqual([...linksIn('customerCenterUrl: `${withoutTrailingSlash(this.#publicOrigin())}/support`')], ['/support']);
  assert.deepEqual([...linksIn('`${withoutTrailingSlash(this.d.publicApiOrigin)}/v1/opt-out`')], []);
  assert.equal(opens('/support'), false);
  assert.equal(opens('/my/orders'), true);
});
