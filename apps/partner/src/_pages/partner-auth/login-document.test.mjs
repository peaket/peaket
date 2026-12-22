// 로그인 화면은 문서를 새로 열어 간다(ADR-0519 결정 4, ADR-0455와 같은 까닭, docs/frontend.md §5.14.1, SCR-020).
// 브라우저는 문서를 처음 연 주소의 CSP를 끝까지 쓴다. 로그인 화면만 사람 확인의 외부 출처를 받으므로(AS-10), 초대 화면에서 문서를 새로 열지 않고 옮겨 가면
// 사람 확인 창이 막힌다. 잠금 풀기 화면의 두 길은 unlock.test.mjs가 본다. 계획 FEAT-partner-account-security-2026-12-23 AS-10.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ok, open, serverOf, status } from '../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';
import { button, press, says } from '../../shared/lib/render.test.auth.mjs';

const openInvite = (t, hash, routes = {}) =>
  open(t, { pathname: '/invite', hash, server: serverOf(routes), screen: async (load) => (await load('_pages/partner-auth/ui/InvitePage.tsx')).default({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }) });
async function opensLoginDocument(s, name, to = '/login') {
  const node = button(s, name);
  assert.equal(node.getAttribute('data-next-link'), null, `[${name}]이 문서를 새로 열지 않아, 로그인 화면이 이 화면의 CSP를 이어 쓴다`);
  assert.equal((await s.click(node)) ?? s.moves.at(-1), to);
}

test('AS-10 ⑭ 쓸 수 없는 초대 링크 화면의 [로그인 화면으로 돌아가기]는 로그인 문서를 새로 연다', async (t) => {
  await opensLoginDocument(await openInvite(t, ''), '로그인 화면으로 돌아가기');
});

test('AS-10 ⑮ 초대를 마친 화면의 [로그인]은 로그인 문서를 새로 연다', async (t) => {
  const s = await openInvite(t, `#token=${'I'.repeat(43)}`, {
    'POST /v1/partner/auth/invitation-acceptances': ok({ acceptanceStep: 'A'.repeat(43), next: 'COMPLETE', emailMasked: 'ha***@haeoreum.example', role: 'partner_member', promoterName: '해오름컴퍼니', passkeyRequired: false, expiresInSeconds: 1800 }),
    'POST /v1/partner/auth/invitation-completions': status(204),
  });
  await s.until(() => s.buttons('계정 활성화하기').length === 1, '마지막 단계');
  await s.change(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')[0], true);
  await press(s, '계정 활성화하기');
  await says(s, '계정을 활성화했습니다');
  await opensLoginDocument(s, '로그인');
});

test('AS-10 ⑯ 등록 정보 화면의 [로그인하기]는 보던 주소를 싣고 로그인 문서를 새로 연다', async (t) => {
  const id = '0190f3a1-7c2e-7a00-8000-00000000a001';
  const s = await openConsole(t, {
    pathname: `/events/${id}/edit`,
    params: { id },
    module: '_pages/event-wizard/index.ts',
    pick: (m) => m.EditEventPage,
    server: consoleServer({ [`GET /v1/partner/productions/${id}`]: status(401, 'unauthorized'), 'POST /v1/partner/auth/access-tokens': status(401, 'refresh-token-invalid') }),
  });
  await says(s, '로그인이 필요합니다');
  await opensLoginDocument(s, '로그인하기', `/login?next=${encodeURIComponent(`/events/${id}/edit`)}`);
});

/* ---------- 나머지 길은 코드에서 찾는다 ---------- */

const ts = createRequire(new URL('../../../../../packages/config/package.json', import.meta.url))('typescript');
const APP = new URL('../../../', import.meta.url);
/** 시안만 그리는 파일. 시안의 링크는 previewHref로 만들어 따로 빼지 않아도 되지만, 이 카드는 주소를 바로 적는다 */
const PREVIEW_ONLY = new Set(['src/_pages/partner-auth/ui/MustChangeCard.tsx']);
const TO_LOGIN = /routes\.login\(|loginHrefFor\(|['"`]\/login(?![\w-])/;

/** 소스 하나에서 문서를 새로 열지 않고 로그인으로 가는 자리: next/link의 href, renderNextLink의 href, 라우터의 push·replace */
function clientMovesToLogin(source) {
  const file = ts.createSourceFile('x.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const links = new Set();
  const values = new Map();
  const found = [];
  const visit = (node, see) => {
    see(node);
    ts.forEachChild(node, (child) => visit(child, see));
  };
  visit(file, (n) => {
    if (ts.isImportDeclaration(n) && n.moduleSpecifier.text === 'next/link' && n.importClause?.name) links.add(n.importClause.name.text);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) values.set(n.name.text, n.initializer.getText(file));
  });
  const check = (value, at) => {
    const text = ts.isIdentifier(value) ? (values.get(value.text) ?? '') : value.getText(file);
    if (TO_LOGIN.test(text) && !text.includes('previewHref(')) found.push(file.getLineAndCharacterOfPosition(at.getStart(file)).line + 1);
  };
  visit(file, (n) => {
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && links.has(n.tagName.getText(file))) {
      const href = n.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText(file) === 'href')?.initializer;
      if (href) check(ts.isJsxExpression(href) ? href.expression : href, n);
    }
    if (!ts.isCallExpression(n) || n.arguments.length === 0) return;
    const callee = n.expression.getText(file);
    if (/(^|\.)router\.(push|replace)$|^useRouter\(\)\.(push|replace)$/.test(callee)) check(n.arguments[0], n);
    if (callee === 'renderNextLink' && ts.isObjectLiteralExpression(n.arguments[0])) {
      const href = n.arguments[0].properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(file) === 'href');
      if (href) check(href.initializer, n);
    }
  });
  return found;
}

test('AS-10 ⑰ 찾는 법이 next/link·라우터 이동만 잡고 보통 링크와 문서 이동은 잡지 않는다', () => {
  const head = "import Go from 'next/link';\nconst there = routes.login();\nconst seen = previewHref(routes.login(), undefined, keep);\n";
  const lines = (body) => clientMovesToLogin(`${head}export const x = () => { ${body} };\n`).length;
  for (const caught of ['return <Go href={routes.login()}>a</Go>', 'return <Go href="/login" />', 'return <Go href={there}>a</Go>', 'return <Go href={`/login?next=${a}`}>a</Go>', 'router.push(routes.login())', "router.replace('/login')", "renderNextLink({ href: '/login', children: 'a' })"]) assert.equal(lines(caught), 1, caught);
  for (const passed of ['return <a href={routes.login()}>a</a>', 'return <Go href={seen}>a</Go>', 'return <Go href="/login-help">a</Go>', 'window.location.replace(routes.login())', 'router.replace(loginDestination(next))', 'return <Go href={routes.events()}>a</Go>']) assert.equal(lines(passed), 0, passed);
});

test('AS-10 ⑱ 실제 화면의 코드에 문서를 새로 열지 않고 로그인으로 가는 길이 없다(시안은 뺀다)', () => {
  const root = fileURLToPath(APP);
  const files = ['src', 'app'].flatMap((dir) => readdirSync(new URL(`${dir}/`, APP), { recursive: true }).map((f) => `${dir}/${String(f).replaceAll('\\', '/')}`)).filter((f) => /\.tsx?$/.test(f) && !PREVIEW_ONLY.has(f));
  assert.ok(files.length > 100, `읽은 파일이 너무 적다(${files.length}개): ${root}`);
  assert.deepEqual(files.flatMap((f) => clientMovesToLogin(readFileSync(new URL(f, APP), 'utf8')).map((line) => `${f}:${line}`)), []);
});
