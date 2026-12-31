// 오프라인 배너의 마지막 동기화 시각(SCR-013, docs/features/offline-gate.md §1·§3)
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { test } from 'node:test';
import { FAN_API, fanServer, open } from '../../../shared/lib/test-render.mjs';
import { saveLastSyncedAt } from '../store.ts';

process.env.NEXT_PUBLIC_API_ORIGIN = FAN_API;

test('SCR-013 화면을 연 뒤에 받은 목록의 시각을 보인다. 지난 방문의 시각이 아니다', async (t) => {
  t.after(() => (globalThis.navigator.onLine = true));
  await saveLastSyncedAt(Date.parse('2026-12-31T19:01:00.000Z'));
  const s = await open(t, {
    pathname: '/my/tickets',
    server: fanServer({}),
    env: { NODE_ENV: 'development' }, // 서비스 워커 등록은 이 시험의 일이 아니다
    screen: async () => createElement((await import('./OfflineBanner.tsx')).OfflineBanner),
  });
  await saveLastSyncedAt(Date.parse('2026-12-31T19:30:00.000Z'));
  globalThis.navigator.onLine = false;
  window.dispatchEvent(new Event('offline'));
  await s.until(() => s.text().includes('04:30'), '방금 받은 시각');
});
