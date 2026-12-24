// 운영자 설정 저장소 peaket.console.ui의 로그아웃 정리(docs/frontend.md §3.12·§5.14.4 2번, FE-T34 ③)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const data = new Map([['peaket.console.ui', JSON.stringify({ theme: 'light', singleKey: true, collapsed: ['queue-now'] })], ['other', 'keep']]);
globalThis.window = { localStorage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) } };
const { clearUiPrefs, useUiPrefs } = await import('./theme.ts');

test('FE-T34 ③ 관제 콘솔에서 로그아웃하면 peaket.console.ui를 지우고 화면 값도 처음 값으로 돌린다', () => {
  assert.equal(useUiPrefs.getState().theme, 'light');
  clearUiPrefs();
  assert.equal(data.has('peaket.console.ui'), false);
  assert.equal(data.get('other'), 'keep');
  const { theme, singleKey, collapsed } = useUiPrefs.getState();
  assert.deepEqual({ theme, singleKey, collapsed }, { theme: 'dark', singleKey: false, collapsed: [] });

  // 서버 답을 기다리기 전에 지운다(로그아웃 요청이 실패해도 남지 않게)
  const layout = readFileSync(new URL('../../app/layout/ConsoleLayout.tsx', import.meta.url), 'utf8');
  assert.match(layout, /clearUiPrefs\(\);\s+await endOpsSession\(\);/);
});
