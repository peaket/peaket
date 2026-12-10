// SCR-028 /me의 계정 칸은 서버 세션(GET /v1/ops/auth/sessions/me)의 이름·역할·지정을 그린다.
// 보드(?state= 미리보기)는 기본값(BOARD_ME)을 그대로 쓰고, 실제 경로만 me를 넘긴다.
// 실행: pnpm --filter @peaket/console-host test
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../dashboard/ui/live/live.test.html.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');
const { MeD, valsD } = await import('./board-d.tsx');
const { MeM, valsM } = await import('./board-m.tsx');
const { MeT, valsT } = await import('./board-t.tsx');

const prefs = { theme: 'auto', singleKey: false, setTheme: () => undefined, setSingleKey: () => undefined };
const ME = { name: '<img src=x onerror=alert(1)>', email: 'ops@peaket.example', role: 'operator', designations: ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER'], connected: true };

function render(component, props) {
  return renderToString(createElement(MemoryRouter, { initialEntries: ['/me'] }, createElement(component, props)));
}

test('SCR-028 내 계정(데스크톱)은 서버 세션의 이름·이메일·역할·지정을 글자로 그리고 보안 설정 예시를 밝힌다', () => {
  const html = render(MeD, { v: valsD('기본'), prefs, me: ME });
  const text = textOf(html);
  assert.ok(text.includes('<img src=x onerror=alert(1)>'), '이름은 글자 그대로 남는다');
  assert.equal(html.includes('<img src=x'), false, '이름의 태그가 요소가 되지 않는다');
  assert.ok(text.includes('ops@peaket.example'));
  assert.ok(text.includes('operator'));
  assert.ok(text.includes('부정 거래 조사관'));
  assert.ok(text.includes('접속기록 점검자'));
  assert.ok(text.includes('계정 API에 연결하지 않았습니다'), '아직 연결하지 않은 보안 설정·기기를 밝힌다');
  assert.equal(text.includes('수진'), false, '보드의 사람을 쓰지 않는다');
});

test('SCR-028 내 계정(태블릿·휴대폰)도 같은 서버 세션 값을 그린다', () => {
  for (const [component, v] of [
    [MeT, valsT('기본')],
    [MeM, valsM('기본')],
  ]) {
    const text = textOf(render(component, { v, prefs, me: ME }));
    assert.ok(text.includes('ops@peaket.example'));
    assert.ok(text.includes('operator'));
    assert.ok(text.includes('부정 거래 조사관'));
  }
});
