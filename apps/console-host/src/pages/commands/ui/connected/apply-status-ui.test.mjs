// 설정형 명령 카드가 적용 확인(applyStatus) 다섯 값을 서로 다른 배지 글·줄로 그리는지 서버 그리기로 본다(F-02-5 잔여 2026-12-03, C-T54, ASVS v5.0.0-1.2.1).
// 정본: docs/design/d5-screen-blueprint.md §7.3 CMP-036 상태 표(apply-checking·apply-confirmed·apply-unconfirmed(못 미친 파드 수)·outbox-waiting 두 문장, Prometheus에 닿지 못하면 '확인할 수 없음'),
// docs/features/control-tower.md §5 '설정형 명령의 적용 확인'(못 미친 파드 이름과 그 파드의 판), 계획 docs/review/plans/F-02-5.md '잔여 2026-12-03'.
// 카드 상태는 진짜 모델(commandCardState)로 만든다(내부 업무 로직을 가짜로 바꾸지 않는다).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, textOf } from '../../../dashboard/ui/live/live.test.html.mjs';
import { E, commandState } from '../../model/commands.test.fakes.mjs';

register('../../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');

const noop = () => undefined;
const SEEN = Date.parse('2026-11-23T11:00:02.000Z');
const OUTBOX_NOTE = '카프카가 돌아오면 이어 보냅니다. 판매 일시정지와 대체 결제사 전환은 그대로 낼 수 있습니다';

const applyCheck = (applyStatus, over = {}) => ({ kind: 'APPLY_CHECK', applyStatus, ackedCount: 0, targetCount: 0, unackedTargets: [], ...over });
const logLevel = (state, delivery) => commandState({ type: 'LOG_LEVEL', state, params: { service: 'trust-svc', level: 'DEBUG' }, delivery, dryRun: undefined });

async function card(detail) {
  const { commandCardState } = await import('../../model/card-state.ts');
  const { CommandCard } = await import('./CommandCard.tsx');
  const state = commandCardState(detail, { nowMs: SEEN + 60_000, dispatchSeenAtMs: SEEN });
  return renderToString(
    createElement(MemoryRouter, { initialEntries: [`/commands?event=${E}`] }, createElement(CommandCard, { detail, state, role: 'operator', onApprove: noop, onReject: noop, onRetry: noop, onRevert: noop })),
  );
}
/** class에 badge가 든 span마다 보이는 글 */
const badges = (html) => [...html.matchAll(/<span[^>]*class="[^"]*\bbadge\b[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => textOf(m[1]).trim());

test('F025-CARD ④-1 C-T54 ACKED 설정형 명령 카드는 적용 확인 다섯 값마다 다른 배지 글을 보이고, 서버 상태 글(적용 확인)만 홀로 보이지 않는다', async () => {
  const rows = [
    ['OUTBOX_WAITING', '보냄 · 전파 대기'],
    ['CHECKING', '적용 확인 중'],
    ['CONFIRMED', '적용 확인됨'],
    ['UNCONFIRMED', '적용 확인 안 됨'],
    ['UNKNOWN', '확인할 수 없음'],
  ];
  for (const [status, label] of rows) {
    const html = await card(logLevel('ACKED', applyCheck(status, { ackedCount: 1, targetCount: 2, unackedTargets: ['trust-svc-2:-'] })));
    const b = badges(html);
    assert.ok(b.includes(label), `${status}: 배지 ${JSON.stringify(b)}에 '${label}'이 없다`);
    assert.equal(b.includes('적용 확인'), false, `${status}: ack가 아닌데 '적용 확인' 배지가 있다`);
    for (const [other, otherLabel] of rows) if (other !== status) assert.equal(b.includes(otherLabel), false, `${status}에 ${other} 배지가 섞였다`);
  }
});

test('F025-CARD ④-2 C-T54 전파 대기 카드는 d5 두 문장을, 확인 중 카드는 적용 판에 닿은 파드 수를 보인다', async () => {
  const outbox = textOf(await card(logLevel('ACKED', applyCheck('OUTBOX_WAITING'))));
  assert.ok(outbox.includes('보냄 · 전파 대기'));
  assert.ok(outbox.includes(OUTBOX_NOTE));
  const checking = textOf(await card(logLevel('ACKED', applyCheck('CHECKING', { ackedCount: 3, targetCount: 4, unackedTargets: ['trust-svc-4:-'] }))));
  assert.ok(checking.includes('적용 확인 중'));
  assert.match(checking, /3\/4/);
  assert.equal(checking.includes(OUTBOX_NOTE), false);
});

test('F025-CARD ④-3 C-T54 적용 확인 안 됨 카드는 못 미친 파드 수와 파드 이름·판(받지 못했으면 판 없음)을 알림으로 보인다', async () => {
  const html = await card(
    logLevel('ACKED', applyCheck('UNCONFIRMED', { ackedCount: 3, targetCount: 5, unackedTargets: ['trust-svc-7c9d-2:-', 'trust-svc-7c9d-4:1764000000000'] })),
  );
  const text = textOf(html);
  assert.ok(text.includes('적용 확인 안 됨'));
  assert.match(text, /못 미친 파드 2/);
  assert.ok(text.includes('trust-svc-7c9d-2'));
  assert.ok(text.includes('판 없음'));
  assert.ok(text.includes('trust-svc-7c9d-4'));
  assert.ok(text.includes('1764000000000'));
  assert.match(text, /같은 명령을 다시 내지/);
  assert.ok(
    elements(html, 'p').some((p) => p.role === 'alert'),
    '적용 확인 안 됨 줄이 알림(role=alert)이 아니다',
  );
});

test('F025-CARD ④-4 C-T54 되돌림 카드는 되돌림 글과 함께 그 단계의 적용 확인 줄을 보인다', async () => {
  const text = textOf(await card(logLevel('REVERTED', applyCheck('UNCONFIRMED', { ackedCount: 1, targetCount: 2, unackedTargets: ['trust-svc-2:-'] }))));
  assert.ok(text.includes('되돌림'));
  assert.ok(text.includes('적용 확인 안 됨'));
  assert.ok(text.includes('trust-svc-2'));
});

test('F025-CARD ⑤ C-T54 [ASVS v5.0.0-1.2.1] 못 미친 파드 이름의 HTML은 글자로 그려지고 요소가 생기지 않는다', async () => {
  const IMG = '<img src=x onerror=alert(1)>';
  const html = await card(logLevel('ACKED', applyCheck('UNCONFIRMED', { ackedCount: 0, targetCount: 1, unackedTargets: [`${IMG}:-`] })));
  assert.equal(elements(html, 'img').length, 0, 'img 요소가 생겼다');
  assert.doesNotMatch(html, /<[a-z][^<>]*\sonerror=/i);
  assert.ok(textOf(html).includes(IMG));
});
