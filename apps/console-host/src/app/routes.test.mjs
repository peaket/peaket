// 관제 경로 표와 메뉴가 맞는지(d5 §2). 메뉴 주소는 모두 경로 표에 있고, 메일 링크 화면은 셸 밖에서 로그인 없이 열린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isProtectedConsolePath } from '../../scripts/access-gate.mjs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const router = read('./router.tsx');
const nav = read('../shared/config/nav.ts');
const shell = router.slice(router.indexOf('const shellScreens'), router.indexOf('registerScreenPreloads('));
const outside = router.slice(router.indexOf('const routes'));

test('SCR-047 SCR-048 메뉴 주소는 견본 ID가 아니라 경로 표에 있는 목록 주소다', () => {
  const paths = new Set([...shell.matchAll(/path: '([^']+)'/g)].map((m) => `/${m[1]}`));
  const hrefs = [...nav.matchAll(/href: '([^'#]+)'/g)].map((m) => m[1]);
  assert.ok(hrefs.length > 15);
  for (const href of hrefs) assert.ok(paths.has(href.split('?')[0]), href);
  assert.doesNotMatch(nav, /lumen/);
});

test('SCR-030 위 상태 바의 내 승인 대기와 휴대폰 탭의 승인은 같은 주소로 간다', () => {
  const [, fromBar] = /MY_APPROVALS_HREF = '([^']+)'/.exec(read('../entities/command/index.ts'));
  const [, fromTab] = /key: 'approvals', label: '승인', href: '([^']+)'/.exec(nav);
  assert.equal(fromTab, fromBar);
});

test('SCR-028 초대 수락·잠금 해제는 셸 밖 경로이고 로그인하지 않아도 열린다', () => {
  for (const p of ['invite', 'unlock']) {
    assert.match(outside, new RegExp(`path: '${p}'`));
    assert.equal(isProtectedConsolePath(`/${p}`), false, p);
  }
  for (const p of ['/invite/x', '/unlocked', '/dashboard', '/sale-reviews', '/cancellations']) assert.equal(isProtectedConsolePath(p), true, p);
});

test('SCR-028 초대 메일의 링크 경로는 화면 경로와 같다', () => {
  const dispatch = read('../../../../services/identity-svc/src/modules/admin/application/dispatch-admin-notices.ts');
  assert.match(dispatch, /\/invite#token=\$\{token\}/);
  assert.match(dispatch, /\/unlock#token=\$\{token\}/);
});
