// 명령 7 작성 카드의 승인 템플릿 원천 시험(F-03-5 남은 위험 5, F-03-7 T25, 시험 먼저).
// 정본: openapi GET /v1/ops/notice-templates(status=APPROVED, limit≤100)·NoticeTemplatePage,
// docs/features/control-tower.md §3 명령 7, 계획 docs/review/plans/F-03-5.md §4·§5, F-03-7 '명령 7 원천'.
// 가짜는 REST 경계(전역 fetch)만 바꾸고, 목록 해석·본문 만들기는 진짜 모듈을 쓴다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, textOf } from '../../dashboard/ui/live/live.test.html.mjs';
import { E, fakeRest, json, problem } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');

const TEXTS = { ko: '입장이 잠시 늦어집니다', en: 'Entry is delayed', ja: '入場が遅れています', zh: '入场稍晚' };
const APPROVED = { templateId: 'entry-delay', title: '입장 지연 안내', status: 'APPROVED', texts: TEXTS, version: 3 };
const IN_REVIEW = { templateId: 'draft-notice', title: '검토 중 공지', status: 'IN_REVIEW', texts: TEXTS, version: 1 };
const noop = () => undefined;

/** 화면처럼 캐시를 거쳐 읽고 고르기 칸의 상태로 바꾼다 */
async function readState() {
  const { lobbyTemplatesOf, lobbyTemplatesStateOf } = await import('./lobby-templates.ts');
  const { noticeTemplatesQuery } = await import('../../../shared/api/notice-templates-query.ts');
  const { queryClient } = await import('../../../shared/api/query-client.ts');
  queryClient.clear();
  try {
    return lobbyTemplatesStateOf({ data: lobbyTemplatesOf(await queryClient.fetchQuery(noticeTemplatesQuery({ status: 'APPROVED' }))), isError: false });
  } catch {
    return lobbyTemplatesStateOf({ data: undefined, isError: true });
  }
}

async function picker(state, value = '') {
  const mod = await import('../ui/connected/LobbyTemplatePicker.tsx');
  assert.equal(typeof mod.LobbyTemplatePicker, 'function', 'LobbyTemplatePicker.tsx에 LobbyTemplatePicker가 없다');
  return renderToString(createElement(MemoryRouter, null, createElement(mod.LobbyTemplatePicker, { state, value, onChange: noop, onRetry: noop })));
}

test('F-03-5 T18 ① 명령 7은 승인된 템플릿만 목록에서 고르고, 제목·ID·네 언어 존재를 보인다', async () => {
  const api = fakeRest();
  api.install();
  api.on('GET', '/v1/ops/notice-templates', () => json(200, { items: [APPROVED, IN_REVIEW], nextCursor: null }));

  const { lobbyTemplatesOf, lobbyTemplateLabel } = await import('./lobby-templates.ts');
  const state = await readState();
  assert.equal(state.kind, 'ready');
  assert.deepEqual(state.templates.map((t) => t.templateId), ['entry-delay'], '승인된 행만 고른다');

  const sent = api.sent('GET', '/v1/ops/notice-templates');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].query.status, 'APPROVED');
  assert.equal(sent[0].query.limit, '100');

  const label = lobbyTemplateLabel(state.templates[0]);
  assert.match(label, /입장 지연 안내/);
  assert.match(label, /entry-delay/);
  assert.match(label, /네 언어 모두 있음/);

  const missing = lobbyTemplatesOf({ items: [{ ...APPROVED, templateId: 'late-notice', texts: { ...TEXTS, ja: ' ' } }] });
  assert.deepEqual(missing[0].missingLanguages, ['ja']);
  assert.match(lobbyTemplateLabel(missing[0]), /빠진 언어: ja/);
});

test('F-03-5 T18 ② 목록 실패·빈 목록이면 안내를 보이고 자유 입력 대신 선택을 막는다', async () => {
  const api = fakeRest();
  api.install();
  api.on('GET', '/v1/ops/notice-templates', () => problem(503, 'service-unavailable'));

  const { NO_APPROVED_TEMPLATES } = await import('./lobby-templates.ts');
  const failed = await readState();
  assert.equal(failed.kind, 'failed');

  const failedHtml = await picker(failed);
  assert.match(textOf(failedHtml), /목록을 읽지 못했습니다/);
  assert.equal(elements(failedHtml, 'select')[0].disabled, '', '실패하면 고를 수 없다');
  assert.equal(elements(failedHtml, 'input').length, 0, '자유 입력이 남았다');

  const emptyHtml = await picker({ kind: 'ready', templates: [] });
  assert.ok(textOf(emptyHtml).includes(NO_APPROVED_TEMPLATES), '빈 목록 안내');
  assert.equal(elements(emptyHtml, 'select')[0].disabled, '', '빈 목록이면 고를 수 없다');
  assert.equal(elements(emptyHtml, 'input').length, 0, '자유 입력이 남았다');
});

test('F-03-5 T18 ③ 고른 templateId는 계약 본문 { type: LOBBY_BANNER, params: { templateId, eventId? } }에 그대로 들어간다', async () => {
  const { commandBodyOf } = await import('./command-form.ts');
  const { lobbyTemplatesOf } = await import('./lobby-templates.ts');
  const html = await picker({ kind: 'ready', templates: lobbyTemplatesOf({ items: [APPROVED] }) }, 'entry-delay');
  const option = /<option[^>]*value="entry-delay"[^>]*>/.exec(html);
  assert.ok(option, '고른 템플릿 선택지가 없다');
  assert.match(option[0], /selected/, '고른 값이 선택 상태로 남지 않는다');

  assert.deepEqual(commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'PLATFORM', eventId: '', templateId: 'entry-delay', reason: '입장 지연 안내' }), {
    type: 'LOBBY_BANNER',
    reason: '입장 지연 안내',
    params: { templateId: 'entry-delay' },
  });
  assert.deepEqual(commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId: 'entry-delay', reason: '입장 지연 안내' }), {
    type: 'LOBBY_BANNER',
    reason: '입장 지연 안내',
    params: { templateId: 'entry-delay', eventId: E },
  });

  // 목록이 바뀌어도 이미 고른 값은 지우지 않는다(회차 칸도 그대로다)
  const changed = await picker({ kind: 'ready', templates: lobbyTemplatesOf({ items: [{ ...APPROVED, templateId: 'other-notice', title: '다른 공지' }] }) }, 'entry-delay');
  assert.match(textOf(changed), /entry-delay \(지금 승인 목록에 없음\)/);
  assert.match(changed, /<option[^>]*value="entry-delay"[^>]*selected/);
});
