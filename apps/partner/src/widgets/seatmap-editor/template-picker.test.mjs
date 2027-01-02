// 좌석맵 템플릿 고르기의 읽는 중·실패·0개·있음(SCR-022, d5 §6.5, ADR-0520 결정 1). 계획 FEAT-partner-event-truth-2026-12-23 ET-10.
// 에디터가 여는 대화상자 부품을 그대로 연다. 에디터의 캔버스(Konva)는 이 도우미가 그리지 못한다.
import assert from 'node:assert/strict';
import { QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { test } from 'node:test';
import { held, ok, open, status } from '../../shared/lib/render.test.harness.mjs';
import { alertsShown, buttons, contractOf, everSaid, press, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, PRODUCTION } from '../../shared/lib/render.test.event.mjs';
import { consoleServer } from '../../shared/lib/render.test.console.mjs';

const TEMPLATES = 'GET /v1/partner/seatmap-templates';
const NONE = /템플릿이 없습니다/;
const HALL = { templateId: '0190f3a1-7c2e-7a00-8000-00000000d001', code: 'HALL', name: '콘서트홀(합창석)', family: 'HALL', defaultCapacity: 2000, levelCount: 3, sectionCount: 12, summary: '1층과 합창석', variants: [], schematicUrl: 'https://static.peaket.example/templates/HALL.svg', version: 1 };

const openPicker = (t, answer) =>
  open(t, {
    pathname: `/events/${PRODUCTION}/seatmap`,
    server: consoleServer({ [TEMPLATES]: answer }),
    screen: async (load) => {
      const { partnerQueryClient } = await load('shared/api/query-client.ts');
      const { TemplatePicker } = await load('widgets/seatmap-editor/ui/TemplatePicker.tsx');
      return createElement(QueryClientProvider, { client: partnerQueryClient() }, createElement('main', null, createElement(TemplatePicker, { productionId: PRODUCTION, onClose() {}, onCreated() {} })));
    },
  });

test('ET-10 ① 읽는 중과 실패를 없다고 하지 않고, 까닭과 다시 읽기를 준다. 다시 읽으면 템플릿이 보인다', async (t) => {
  (await contractOf('GetPartnerSeatmapTemplates200')).parse({ items: [HALL] });
  const answer = held(status(500));
  const s = await openPicker(t, answer);
  await says(s, /불러오는 중|읽는 중/);
  answer.release();
  await s.until(() => alertsShown(s) !== '', '실패');
  assert.match(alertsShown(s), /템플릿/);
  assert.equal(everSaid(s, '템플릿이 없습니다'), false, '읽지 못했는데 없다고 했다');
  s.server.routes[TEMPLATES] = ok({ items: [HALL] });
  await press(s, /다시/);
  await says(s, HALL.name);
  assert.equal(alertsShown(s), '');
  assert.equal(asked(s, TEMPLATES), 2);
});

test('ET-10 ② 정말 0개일 때만 없다고 한다', async (t) => {
  const s = await openPicker(t, ok({ items: [] }));
  await says(s, NONE);
  assert.equal(alertsShown(s), '');
  assert.equal(buttons(s, /다시/).length, 0);
});

test('SCR-022-template 고른 템플릿의 이름을 에디터에 넘겨, 무엇으로 시작했고 무엇을 고칠지 알린다', async (t) => {
  const LAYOUT = { canvas: { width: 100, height: 100 }, sections: [{ sectionId: '1', name: 'A', shape: { kind: 'POLYGON', points: [[0, 0], [90, 0], [90, 90]] }, seats: [] }] };
  const names = [];
  const s = await open(t, {
    pathname: `/events/${PRODUCTION}/seatmap`,
    server: consoleServer({ [TEMPLATES]: ok({ items: [HALL] }), [`GET /v1/partner/seatmap-templates/${HALL.templateId}`]: ok({ ...HALL, layout: LAYOUT }), [`POST /v1/partner/productions/${PRODUCTION}/seatmap`]: ok(LAYOUT) }),
    screen: async (load) => {
      const { partnerQueryClient } = await load('shared/api/query-client.ts');
      const { TemplatePicker } = await load('widgets/seatmap-editor/ui/TemplatePicker.tsx');
      return createElement(QueryClientProvider, { client: partnerQueryClient() }, createElement('main', null, createElement(TemplatePicker, { productionId: PRODUCTION, onClose() {}, onCreated: (_layout, _etag, name) => names.push(name) })));
    },
  });
  await says(s, HALL.name);
  await press(s, new RegExp(HALL.name.replace(/[()]/g, '\\$&')));
  await press(s, '이 템플릿으로 만들기');
  await s.until(() => names.length > 0, '만들기');
  assert.deepEqual(names, [HALL.name]);
});
