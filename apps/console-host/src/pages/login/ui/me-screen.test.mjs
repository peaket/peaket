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
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { MeD, valsD } = await import('./board-d.tsx');
const { MeM, valsM } = await import('./board-m.tsx');
const { MeT, valsT } = await import('./board-t.tsx');

const prefs = { theme: 'auto', singleKey: false, setTheme: () => undefined, setSingleKey: () => undefined };
const ME = { name: '<img src=x onerror=alert(1)>', email: 'ops@peaket.example', role: 'operator', designations: ['FRAUD_INVESTIGATOR', 'ACCESS_REVIEWER'], connected: true };

function render(component, props) {
  return renderToString(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(MemoryRouter, { initialEntries: ['/me'] }, createElement(component, props))));
}

test('SCR-028 내 계정(데스크톱)은 서버 세션의 이름·이메일·역할·지정을 글자로 그리고 보드의 보안 설정·기기 견본을 그리지 않는다', () => {
  const html = render(MeD, { v: valsD('기본'), prefs, me: ME });
  const text = textOf(html);
  assert.ok(text.includes('<img src=x onerror=alert(1)>'), '이름은 글자 그대로 남는다');
  assert.equal(html.includes('<img src=x'), false, '이름의 태그가 요소가 되지 않는다');
  assert.ok(text.includes('ops@peaket.example'));
  assert.ok(text.includes('operator'));
  assert.ok(text.includes('부정 거래 조사관'));
  assert.ok(text.includes('접속기록 점검자'));
  assert.ok(text.includes('보안 설정과 로그인한 기기'), '실제 보안 설정 자리가 있다(그 안은 account-security.test.mjs가 본다)');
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

test('SCR-028 쓸 수 있는 일은 역할마다 한 줄이고 세 배치에서 같다', async () => {
  const { jobsOf } = await import('./me.ts');
  const roles = ['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'];
  assert.equal(new Set(roles.map(jobsOf)).size, roles.length);
  for (const role of roles) {
    for (const [component, v] of [[MeD, valsD('기본')], [MeT, valsT('기본')], [MeM, valsM('기본')]]) {
      assert.ok(textOf(render(component, { v, prefs, me: { ...ME, role } })).includes(jobsOf(role)), role);
    }
  }
});

test('SCR-028 실제 화면은 세 배치 모두 견본 보안 설정·기기 값과 눌러도 반응 없는 단추를 그리지 않고, 보드는 그대로다', () => {
  const SAMPLE = ['09/30', '10/14', '8개 남음', '이 기기에서 로그아웃', '업무용 노트북', '업무용 휴대폰', '업무용 태블릿', '관제실 단말'];
  for (const [name, component, v] of [
    ['데스크톱', MeD, valsD('기본')],
    ['태블릿', MeT, valsT('기본')],
    ['휴대폰', MeM, valsM('기본')],
  ]) {
    const live = textOf(render(component, { v, prefs, me: ME }));
    for (const s of SAMPLE) assert.equal(live.includes(s), false, `${name} 실제 화면에 견본 '${s}'가 있다`);
    assert.ok(live.includes('화면 테마'), `${name}: 이 브라우저의 화면 설정은 남는다`);
    assert.ok(textOf(render(component, { v, prefs })).includes('8개 남음'), `${name}: 보드 미리보기는 견본을 그린다(시험이 빈 화면을 보고 있지 않다)`);
  }
});
