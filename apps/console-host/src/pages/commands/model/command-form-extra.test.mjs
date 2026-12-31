// SCR-030 나머지 운영 명령(2·4·5·8·9·11·12)의 본문·막힘 시험(F-03-7 T15·T16, 시험 먼저).
// 정본: docs/api/openapi.yaml Command.params 설명(ADMISSION_PAUSE {eventId}, BLOCK_ASN_IP {cidrs, asns, expiresAt}, BOT_LEVEL {level, reassessMode}, PG_ASSIGN {eventId, primaryPg, fallbackPg}),
// docs/features/control-tower.md §3 표(권한·승인·안전 범위)·§12 휴대폰(11만 허용), docs/design/d5-screen-blueprint.md §7.3.
// 구현 전 트리에는 새 명령 갈래가 없어 본문이 null이 되거나 가져오기부터 실패한다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { E } from './commands.test.fakes.mjs';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);

const load = () => import('./command-form.ts');

test('F-03-7 T15-1 명령 2는 ADMISSION_PAUSE {eventId}만 싣고, 회차가 없으면 null이다', async () => {
  const { commandBodyOf } = await load();
  assert.deepStrictEqual(commandBodyOf({ kind: 'ADMISSION_PAUSE', eventId: E, reason: ' 잠시 멈춤 ' }), { type: 'ADMISSION_PAUSE', reason: '잠시 멈춤', params: { eventId: E } });
  assert.equal(commandBodyOf({ kind: 'ADMISSION_PAUSE', eventId: '', reason: '사유' }), null);
  assert.equal(commandBodyOf({ kind: 'ADMISSION_PAUSE', eventId: E, reason: '  ' }), null);
});

test('F-03-7 T15-2 명령 4는 CIDR·ASN을 나눠 싣고 만료가 필수이며, 둘 중 하나만 있어도 되고 둘 다 없으면 null이다', async () => {
  const { commandBodyOf } = await load();
  const body = commandBodyOf({
    kind: 'BLOCK_ASN_IP',
    cidrsText: '203.0.113.0/24\n198.51.100.0/24, 192.0.2.0/24',
    asnsText: '64500, 64501',
    expiresAt: '2026-11-24T11:00:00.000Z',
    reason: '공격 대역 차단',
  });
  assert.deepStrictEqual(body, {
    type: 'BLOCK_ASN_IP',
    reason: '공격 대역 차단',
    params: { cidrs: ['203.0.113.0/24', '198.51.100.0/24', '192.0.2.0/24'], asns: [64500, 64501], expiresAt: '2026-11-24T11:00:00.000Z' },
  });
  assert.equal(commandBodyOf({ kind: 'BLOCK_ASN_IP', cidrsText: '  ', asnsText: ' ', expiresAt: '2026-11-24T11:00:00.000Z', reason: '사유' }), null);
  assert.equal(commandBodyOf({ kind: 'BLOCK_ASN_IP', cidrsText: '203.0.113.0/24', asnsText: 'abc', expiresAt: '2026-11-24T11:00:00.000Z', reason: '사유' }), null);
  assert.equal(commandBodyOf({ kind: 'BLOCK_ASN_IP', cidrsText: '203.0.113.0/24', asnsText: '64500', expiresAt: '', reason: '사유' }), null);
  // 대역만 싣는 좁은 차단이 operator 1인 명령이다. ASN이 있으면 늘 2인이라 억지로 채우게 하면 안 된다(ops-svc blockListsOf는 하나만 있어도 받는다)
  const only = (over) => commandBodyOf({ kind: 'BLOCK_ASN_IP', cidrsText: '', asnsText: '', expiresAt: '2026-11-24T11:00:00.000Z', reason: '사유', ...over })?.params;
  assert.deepStrictEqual(only({ cidrsText: '203.0.113.0/24' }), { cidrs: ['203.0.113.0/24'], expiresAt: '2026-11-24T11:00:00.000Z' });
  assert.deepStrictEqual(only({ asnsText: 'AS64500' }), { asns: [64500], expiresAt: '2026-11-24T11:00:00.000Z' });
});

test('F-03-7 T15-3 명령 5는 BOT_LEVEL {level, reassessMode?}이고, 재평가 모드는 고를 때만 싣는다', async () => {
  const { commandBodyOf } = await load();
  assert.deepStrictEqual(commandBodyOf({ kind: 'BOT_LEVEL', level: 'AGGRESSIVE', reassessMode: 'SHADOW', reason: '매크로 급증' }), {
    type: 'BOT_LEVEL',
    reason: '매크로 급증',
    params: { level: 'AGGRESSIVE', reassessMode: 'SHADOW' },
  });
  const bare = commandBodyOf({ kind: 'BOT_LEVEL', level: 'STANDARD', reason: '기본으로' });
  assert.deepStrictEqual(bare, { type: 'BOT_LEVEL', reason: '기본으로', params: { level: 'STANDARD' } });
  assert.equal(Object.hasOwn(bare.params, 'reassessMode'), false);
  assert.equal(commandBodyOf({ kind: 'BOT_LEVEL', level: 'EXTREME', reason: '사유' }), null);
});

test('F-03-7 T15-4 명령 8·9는 LOG_LEVEL {service, level}·FEATURE_OFF {flag}로 만들고(내리는 INFO는 서버가 받지 않는다), 명령 11은 params 없이 보낸다', async () => {
  const { commandBodyOf } = await load();
  assert.deepStrictEqual(commandBodyOf({ kind: 'LOG_LEVEL', service: 'ops-svc', level: 'DEBUG', reason: '원인 확인' }), { type: 'LOG_LEVEL', reason: '원인 확인', params: { service: 'ops-svc', level: 'DEBUG' } });
  assert.equal(commandBodyOf({ kind: 'LOG_LEVEL', service: ' ', level: 'DEBUG', reason: '사유' }), null);
  assert.equal(commandBodyOf({ kind: 'LOG_LEVEL', service: 'ops-svc', level: 'INFO', reason: '사유' }), null);
  assert.deepStrictEqual(commandBodyOf({ kind: 'FEATURE_OFF', flag: 'reviews', reason: '장애 격리' }), { type: 'FEATURE_OFF', reason: '장애 격리', params: { flag: 'reviews' } });
  assert.equal(commandBodyOf({ kind: 'FEATURE_OFF', flag: '', reason: '사유' }), null);
  const stop = commandBodyOf({ kind: 'AUTOMATION_STOP', reason: '자동 조절 폭주' });
  assert.deepStrictEqual(stop, { type: 'AUTOMATION_STOP', reason: '자동 조절 폭주' });
  assert.equal(Object.hasOwn(stop, 'params'), false);
});

test('F-03-7 T15-5 명령 12는 PG_ASSIGN {eventId, primaryPg, fallbackPg?}이고 기본·대체가 같으면 null이다', async () => {
  const { commandBodyOf } = await load();
  assert.deepStrictEqual(commandBodyOf({ kind: 'PG_ASSIGN', eventId: E, primaryPg: 'TOSS', fallbackPg: 'PORTONE', reason: '결제사 지정' }), {
    type: 'PG_ASSIGN',
    reason: '결제사 지정',
    params: { eventId: E, primaryPg: 'TOSS', fallbackPg: 'PORTONE' },
  });
  const one = commandBodyOf({ kind: 'PG_ASSIGN', eventId: E, primaryPg: 'PORTONE', reason: '결제사 지정' });
  assert.deepStrictEqual(one, { type: 'PG_ASSIGN', reason: '결제사 지정', params: { eventId: E, primaryPg: 'PORTONE' } });
  assert.equal(Object.hasOwn(one.params, 'fallbackPg'), false);
  assert.equal(commandBodyOf({ kind: 'PG_ASSIGN', eventId: E, primaryPg: 'TOSS', fallbackPg: 'TOSS', reason: '사유' }), null);
  assert.equal(commandBodyOf({ kind: 'PG_ASSIGN', eventId: '', primaryPg: 'TOSS', reason: '사유' }), null);
});

test('F-03-7 T15-6 명령 7은 LOBBY_BANNER {templateId, eventId?}이고, 승인 템플릿 ID 꼴이 아니면 null이다', async () => {
  const { commandBodyOf } = await load();
  assert.deepStrictEqual(commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId: ' entry-delay ', reason: '입장 지연 안내' }), {
    type: 'LOBBY_BANNER',
    reason: '입장 지연 안내',
    params: { templateId: 'entry-delay', eventId: E },
  });
  const all = commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'PLATFORM', eventId: '', templateId: 'notice-1', reason: '전체 공지' });
  assert.deepStrictEqual(all, { type: 'LOBBY_BANNER', reason: '전체 공지', params: { templateId: 'notice-1' } });
  assert.equal(Object.hasOwn(all.params, 'eventId'), false, '전체 회차는 회차 칸을 싣지 않는다');
  for (const templateId of ['', 'Entry-Delay', 'a', 'entry delay', 'entry_delay']) {
    assert.equal(commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId, reason: '사유' }), null, templateId);
  }
  assert.equal(commandBodyOf({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId: 'entry-delay', reason: '  ' }), null);
});

test('F-03-7 T16-1 명령 2·4·7·8·9·12는 operator 이상, 5·6·11은 commander만, 휴대폰은 11만 살아 있다', async () => {
  const { commandAvailability } = await load();
  const operatorKinds = ['ADMISSION_PAUSE', 'BLOCK_ASN_IP', 'LOBBY_BANNER', 'LOG_LEVEL', 'FEATURE_OFF', 'PG_ASSIGN'];
  for (const kind of operatorKinds) {
    assert.deepEqual(commandAvailability({ role: 'operator', layout: 'desktop', kind }), { canRequest: true }, kind);
    assert.deepEqual(commandAvailability({ role: 'commander', layout: 'tablet', kind }), { canRequest: true }, kind);
    const viewer = commandAvailability({ role: 'viewer', layout: 'desktop', kind });
    assert.equal(viewer.canRequest, false, `viewer ${kind}`);
    assert.ok(viewer.reason.length > 0);
    const phone = commandAvailability({ role: 'commander', layout: 'phone', kind });
    assert.equal(phone.canRequest, false, `phone ${kind}`);
    assert.match(phone.reason, /태블릿이나 데스크톱/);
  }
  assert.deepEqual(commandAvailability({ role: 'commander', layout: 'desktop', kind: 'AUTOMATION_STOP' }), { canRequest: true });
  assert.deepEqual(commandAvailability({ role: 'commander', layout: 'phone', kind: 'AUTOMATION_STOP' }), { canRequest: true }, '휴대폰도 안전 쪽 조치인 11은 낼 수 있다');
  // 서버(ops-svc COMMAND_ROLE_POLICY)가 commander의 요청만 받는 명령. 열어 두면 누를 때마다 403이다
  for (const kind of ['AUTOMATION_STOP', 'BOT_LEVEL', 'ENTRY_DEGRADED', 'STATE_DEGRADED', 'STATE_MIRROR_FIXED', 'SOLD_OUT_STATIC']) {
    const operator = commandAvailability({ role: 'operator', layout: 'desktop', kind });
    assert.equal(operator.canRequest, false, kind);
    assert.match(operator.reason, /총괄 책임자만/, kind);
    assert.deepEqual(commandAvailability({ role: 'commander', layout: 'desktop', kind }), { canRequest: true }, kind);
  }
});

test('F-03-7 T16-2 명령 10(TAKEDOWN)은 명령 작성 카드가 아니라 법정 조치 통보 경로로만 낸다', async () => {
  const { COMMAND_NAMES } = await load();
  assert.equal(Object.hasOwn(COMMAND_NAMES, 'TAKEDOWN'), false, '명령 10은 /compliance 통보 상세에서만 낸다');
  assert.equal(Object.hasOwn(COMMAND_NAMES, 'LOBBY_BANNER'), true, '명령 7은 대기실 공지 작성 카드가 있다');
  assert.ok(Object.hasOwn(COMMAND_NAMES, 'AUTOMATION_STOP'));
  assert.ok(Object.hasOwn(COMMAND_NAMES, 'PG_ASSIGN'));
});

test('SCR-030 ① 명령 6의 나머지 네 모드는 계약 칸(mode·expiresAt·scope·eventIds)만 싣는다', async () => {
  const { commandBodyOf } = await load();
  const params = (draft) => commandBodyOf({ reason: '대기열 과부하', ...draft })?.params;
  assert.deepStrictEqual(params({ kind: 'ENTRY_DEGRADED', expiresAt: '2026-11-24T11:00:00.000Z' }), { mode: 'ENTRY_DEGRADED', expiresAt: '2026-11-24T11:00:00.000Z' });
  assert.equal(params({ kind: 'ENTRY_DEGRADED', expiresAt: '' }), undefined, '만료가 없으면 서버가 거절한다');
  assert.deepStrictEqual(params({ kind: 'STATE_DEGRADED', scope: 'EVENT', eventId: E }), { mode: 'STATE_DEGRADED', scope: 'EVENT', eventIds: [E] });
  assert.deepStrictEqual(params({ kind: 'STATE_DEGRADED', scope: 'PLATFORM', eventId: E }), { mode: 'STATE_DEGRADED', scope: 'PLATFORM' });
  assert.deepStrictEqual(params({ kind: 'STATE_MIRROR_FIXED' }), { mode: 'STATE_MIRROR_FIXED' });
  assert.deepStrictEqual(params({ kind: 'SOLD_OUT_STATIC' }), { mode: 'SOLD_OUT_STATIC' });
});

test('SCR-030 ② 대기실 공지는 회차 하나를 골랐는데 회차가 비었으면 전체 회차로 새지 않는다', async () => {
  const { commandBodyOf, missingOf } = await load();
  const draft = { kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: '', templateId: 'entry-delay', reason: '지연' };
  assert.equal(commandBodyOf(draft), null);
  assert.deepEqual(missingOf(draft), ['대상 회차']);
  const { scope: _none, ...unscoped } = draft;
  assert.equal(commandBodyOf(unscoped), null, '범위를 정하지 않은 것을 전체로 읽지 않는다');
  assert.deepStrictEqual(commandBodyOf({ ...draft, scope: 'PLATFORM', eventId: E }).params, { templateId: 'entry-delay' });
});

test('SCR-030 ⑰-5 고른 회차를 풀면 쓰던 명령의 회차도 비어 앞 회차로 나가지 않고, 쓰던 사유는 남는다', async () => {
  const { withDraftEvent, commandBodyOf, missingOf } = await load();
  const drafts = [
    { kind: 'ADMISSION_PAUSE', eventId: E, reason: '숨 고르기' },
    { kind: 'KILL_SWITCH', scope: 'EVENT', eventId: E, reason: '숨 고르기' },
  ];
  for (const draft of drafts) {
    const cleared = withDraftEvent(draft, null);
    assert.equal(commandBodyOf(cleared), null, draft.kind);
    assert.deepEqual(missingOf(cleared), ['대상 회차'], draft.kind);
    assert.equal(cleared.reason, '숨 고르기');
  }
  const platform = { kind: 'KILL_SWITCH', scope: 'PLATFORM', eventId: E, reason: '전체 정지' };
  assert.deepStrictEqual(commandBodyOf(withDraftEvent(platform, null)).params, { scope: 'PLATFORM' });
  const global = { kind: 'LOG_LEVEL', service: 'queue-svc', level: 'DEBUG', reason: '원인 찾기' };
  assert.deepStrictEqual(withDraftEvent(global, E), global);
});

test('SCR-030 ⑰-6 명령마다 회차 하나에만 거는지, 전체에도 걸 수 있는지, 늘 전체인지 정해져 있다', async () => {
  const { COMMAND_NAMES, commandTargetOf } = await load();
  const by = (target) => Object.keys(COMMAND_NAMES).filter((kind) => commandTargetOf(kind) === target).sort();
  assert.deepEqual(by('EVENT'), ['ADMISSION_PAUSE', 'ADMISSION_TARGET', 'PG_ASSIGN']);
  assert.deepEqual(by('EVENT_OR_ALL'), ['KILL_SWITCH', 'LOBBY_BANNER', 'PG_FALLBACK', 'STATE_DEGRADED']);
  assert.deepEqual(by('ALL'), ['AUTOMATION_STOP', 'BLOCK_ASN_IP', 'BOT_LEVEL', 'ENTRY_DEGRADED', 'FEATURE_OFF', 'LOG_LEVEL', 'PG_ENTRY_RELEASE', 'SOLD_OUT_STATIC', 'STATE_MIRROR_FIXED']);
});

test('C-T80 ⑧ 다음 안내 시각은 골랐을 때만 싣고, 지난 시각은 다시 고르게 한다', async () => {
  const { commandBodyOf, missingOf } = await import('./command-form.ts');
  const draft = (nextNoticeAt) => ({ kind: 'LOBBY_BANNER', scope: 'EVENT', eventId: E, templateId: 'entry-delay', nextNoticeAt, reason: '지연' });
  const later = new Date(Date.now() + 20 * 60_000).toISOString();
  assert.deepEqual(commandBodyOf(draft(later)).params, { templateId: 'entry-delay', eventId: E, nextNoticeAt: later });
  assert.equal('nextNoticeAt' in commandBodyOf(draft('')).params, false);
  assert.deepEqual(missingOf(draft(new Date(Date.now() - 1).toISOString())), ['아직 지나지 않은 다음 안내 시각']);
});
