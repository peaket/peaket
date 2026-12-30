// 명령 화면이 '명령이 한 일'을 보이는 자리: 명령 4·5의 효과 줄(C-T33), 셀 수 없는 대역 차단의 승인 안내(ADR-0678 결정 4), 사후 검토 보고서의 영향(C-T10 ②), 대시보드에서 고른 명령 열기(C-T52).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { ok, openConsolePage, serverOf, textOf } from '../../../shared/lib/test-render.mjs';
import { C1, E, commandState, dryRunKillSwitch } from '../model/commands.test.fakes.mjs';

const COMMANDS = '/v1/ops/commands';
const effect = (over = {}) => ({
  appliedAt: new Date().toISOString(),
  measuredAt: new Date().toISOString(),
  before: { blockedRatio: 0.012, passRate: 0.94, objections: 0 },
  after: { blockedRatio: 0.31, passRate: 0.71, objections: 8 },
  isBlockingPeople: true,
  ...over,
});
/** 방금 건 대역 차단 */
const block = (over = {}) => commandState({ commandId: C1, type: 'BLOCK_ASN_IP', state: 'ACKED', ackedAt: new Date(Date.now() - 60_000).toISOString(), delivery: null, dryRun: null, ...over });

async function openCommands(t, { command = block(), url = `/commands/${C1}?event=${E}`, role = 'commander' } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'acc-me', role, displayName: '수진', designations: [] }),
    [`GET ${COMMANDS}`]: ok({ items: [command], nextCursor: null }),
    [`GET ${COMMANDS}/${command.commandId}`]: ok(command),
    'POST /v1/ops/command-dry-runs': ok(dryRunKillSwitch()),
  });
  return openConsolePage(t, { server, module: 'pages/commands/ui/ConnectedPage.tsx', name: 'ConnectedPage', url });
}
const strip = (s) => s.all((n) => n.getAttribute('aria-label') === '건 명령의 효과')[0];

test('C-T33 방금 건 대역 차단을 열면 앞뒤 값과 경고를 보이고, 막은 요청은 세지 않는다고 알린다', async (t) => {
  const s = await openCommands(t, { command: block({ effect: effect() }) });
  await s.until(() => strip(s), '효과 줄');
  const text = textOf(strip(s));
  assert.match(text, /차단이 사람을 막고 있을 수 있습니다/);
  assert.match(text, /추가 검증 통과율 94\.0% → 71\.0%/);
  assert.match(text, /이의 제기 0건 → 8건/);
  assert.match(text, /막은 요청은 서버에 오기 전에 끊겨 이 숫자에 없습니다/);
});

test('C-T33 지표를 읽지 못했으면 0으로 그리지 않는다', async (t) => {
  const unread = await openCommands(t, { command: block({ effect: null }) });
  await unread.until(() => strip(unread), '효과 줄');
  assert.match(textOf(strip(unread)), /효과를 읽지 못했습니다\. 0이라는 뜻이 아닙니다/);
  assert.doesNotMatch(textOf(strip(unread)), /0\.0%|0건/);
});

test('C-T33 건 지 10분이 지난 명령에는 효과 줄이 없다', async (t) => {
  const s = await openCommands(t, { command: block({ ackedAt: new Date(Date.now() - 11 * 60_000).toISOString(), effect: effect() }) });
  await s.until(() => s.all((n) => n.tag === 'article').length > 0, '명령 카드');
  assert.equal(strip(s), undefined);
});

test('C-T52 대시보드의 안내에서 고른 명령의 작성 판이 열린다', async (t) => {
  const s = await openCommands(t, { url: `/commands?event=${E}&compose=PG_FALLBACK` });
  await s.until(() => s.all((n) => n.id === 'cmd-form-reason').length === 1, '작성 판');
  assert.ok(s.text().includes('대체 결제사 전환'));
});

test('C-T52 주소에 모르는 명령 이름이 오면 작성 판을 열지 않는다', async (t) => {
  const s = await openCommands(t, { url: `/commands?event=${E}&compose=constructor` });
  await s.until(() => s.all((n) => n.id === 'h-cmd').length === 1, '명령 목록');
  assert.equal(s.all((n) => n.id === 'cmd-form-reason').length, 0);
});

test('C-T6 대역 차단의 모의 결과는 셀 수 없다고 밝히고, 두 번째 승인자가 볼 것을 적는다', async () => {
  const { DryRunPanel, dryRunView } = await import('../../../entities/command/index.ts');
  const unavailable = (...keys) => keys.map((key) => ({ key, source: 'not-wired', reason: 'source-not-wired' }));
  const draw = (raw) => renderToString(createElement(DryRunPanel, { view: dryRunView({ approvalMode: 'TWO', reauthRequired: true, ...raw }) })).replace(/<[^>]*>/g, '');
  const text = draw({ unavailable: unavailable('requests5m', 'entryAttempts5m') });
  assert.match(text, /이 대역에서 오는 요청이 몇 건인지는 셀 수 없습니다/);
  assert.match(text, /사유에 이 대역을 막는 근거/);
  assert.match(text, /대역이 근거보다 넓지 않은가/);
  assert.doesNotMatch(text, /세지 못한 값|아직 없습니다/);
  assert.doesNotMatch(draw({ unavailable: unavailable('waiting') }), /셀 수 없습니다/, '다른 명령에는 없다');
});

test('C-T10 사후 검토 보고서는 서버가 센 영향을 글로 보이고, 바뀐 회차가 없으면 그렇다고 적는다', async () => {
  const { impactLinesOf } = await import('../model/post-review.ts');
  const stop = { stopped: true, stopDurationSec: null };
  assert.deepEqual(
    impactLinesOf({ ...stop, admissionTargets: [{ eventId: E, before: 1500, after: 1000 }], errorBudget: [{ journey: 'payment_confirm', allowed: 12, usedBefore: 3, usedAfter: 9 }], preTurnAdmissions: 0, etaRatioP90: 1.34 }),
    [
      { label: '동시 예매 인원 변화', texts: ['1,500명 → 1,000명'] },
      { label: '허용한 실패 가운데 쓴 건수', texts: ['결제 확정 3건 → 9건(허용 12건)'] },
      { label: '차례 전 입장', texts: ['0건'] },
      { label: '예상 대기 시간 오차', texts: ['열에 아홉은 처음 보인 예상의 1.3배 안에 들어감'] },
    ],
  );
  assert.deepEqual(impactLinesOf({ ...stop, completedPayments: 1234, admissionTargets: [] }), [
    { label: '정지 동안 끝난 결제', texts: ['1,234건'] },
    { label: '동시 예매 인원 변화', texts: ['바뀐 회차 없음'] },
  ]);
  assert.deepEqual(impactLinesOf(stop), []);
});
