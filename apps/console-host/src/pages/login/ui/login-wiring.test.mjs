// SCR-028 배선 시험: 실제 경로는 서버를 부르고, 보드는 ?state= 미리보기에만 남으며,
// 역할을 주소로 바꾸는 퍼블리싱 경로(?role=)는 미리보기 밖에서 동작하지 않는다.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const READ = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
/** 로그인 화면을 이루는 파일 전부: 연결 화면에서 이 폴더의 부품과 화면 훅(model/use-*)을 따라가 이어 읽는다. 부품을 나눠도 같은 것을 본다 */
function loginSource() {
  const texts = new Map();
  const follow = (url) => {
    if (texts.has(url.href)) return;
    const text = readFileSync(url, 'utf8');
    texts.set(url.href, text);
    for (const [, spec] of text.matchAll(/from '(\.{1,2}\/[^']+)'/g)) {
      const name = spec.split('/').pop();
      if (/^[A-Z]/.test(name)) follow(new URL(`../ui/${name}.tsx`, import.meta.url));
      else if (name.startsWith('use-')) follow(new URL(`../model/${name}.ts`, import.meta.url));
    }
  };
  follow(new URL('./ConnectedLogin.tsx', import.meta.url));
  assert.ok(texts.size > 1, '화면의 부품을 하나도 따라가지 못했다');
  return [...texts.values()].join('\n');
}

test('SCR-028 로그인·내 계정 실제 경로는 연결 화면을, ?state= 미리보기는 보드를 그린다', () => {
  const page = READ('./Page.tsx');
  assert.match(page, /__PREVIEW__ && params\.get\('state'\) !== null \? <LoginBoard \/> : <ConnectedLogin \/>/);
  assert.match(page, /__PREVIEW__ && params\.get\('state'\) !== null \? <MeBoard \/> : <ConnectedMe \/>/);
  assert.ok(page.includes("from './ConnectedLogin'"));
  assert.ok(page.includes("from './ConnectedMe'"));
});

test('SCR-028 로그인 연결 화면은 계약의 두 단계와 세션 읽기만 부르고, 보드의 예시 계정을 싣지 않는다', () => {
  const screen = loginSource();
  assert.match(screen, /await submitPassword\(/, '1단계를 실제로 부른다');
  assert.match(screen, /await completeLogin\(/, '2단계·세션·이동을 실제로 부른다');
  assert.equal(screen.includes('sujin@ops.peaket.example'), false, '보드의 예시 이메일을 실제 경로에 남기지 않는다');
  assert.equal(screen.includes('example-passphrase-01'), false, '보드의 예시 비밀번호를 실제 경로에 남기지 않는다');
  assert.equal(screen.includes('localStorage'), false);
  assert.equal(screen.includes('sessionStorage'), false);
});

test('SCR-028 내 계정 연결 화면은 서버 세션을 읽어 호스트 저장소에 넣고, 401이면 로그인으로 보낸다', () => {
  const screen = READ('./ConnectedMe.tsx');
  assert.ok(screen.includes('useOpsSession()'));
  assert.ok(screen.includes('setSession'));
  assert.ok(screen.includes('operatorOfSession'));
  assert.ok(screen.includes('notice=expired'), '401은 세션이 끝난 안내로 로그인에 보낸다');
  const model = READ('../model/login.ts');
  assert.ok(model.includes("from '@/shared/api'"), '생성 클라이언트를 공용 클라이언트로 꽂는다');
  assert.ok(model.includes('createOpsAuthSession'));
  assert.ok(model.includes('await readNewOpsSession()'), '로그인 직후에는 늘 새로 읽는다');
});

test('SCR-028 셸은 서버 세션을 읽어 이름·역할을 채우고, ?role=은 미리보기에서만 적용한다', () => {
  const layout = READ('../../../app/layout/ConsoleLayout.tsx');
  assert.ok(layout.includes('useOpsSession('));
  assert.ok(layout.includes('operatorOfSession'));
  assert.ok(layout.includes('endOpsSession'), '로그아웃은 서버 세션을 끝낸다');
  assert.match(layout, /if \(!previewState\) return;[\s\S]{0,200}setSession\(null\);[\s\S]{0,80}if \(isRole\(roleParam\)\)/, '역할 주소 덮어쓰기는 미리보기에서만');
  assert.match(layout, /if \(!previewState\) return;\s*if \(isDesignationChoice\(designationParam\)\)/);
});
