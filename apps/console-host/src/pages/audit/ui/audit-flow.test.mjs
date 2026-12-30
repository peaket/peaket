// SCR-031 감사 화면의 눌러 보는 시험(F-03-7, C-T39, ADR-0606). 진짜 연결 화면을 열고 서버 대역이 받은 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isOff, nameOf, ok, done, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const COMMANDS = '/v1/ops/commands';
const CHECKPOINTS = '/v1/ops/audit-checkpoints';
const CP = '8d1b2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
const ALERTS = '/v1/ops/alert-records';
const DOWNLOADS = '/v1/ops/download-records';
const LEDGER = '/v1/ops/audit-records';
const BUNDLE = `${CHECKPOINTS}/${CP}/verification-bundles`;
const NOW = Date.parse('2026-12-27T03:00:00.000Z');
const HOUR = 3_600_000;
const SECOND = 1_000;
const ago = (ms) => new Date(NOW - ms).toISOString();

const command = (commandId, over = {}) => ({
  commandId,
  type: 'KILL_SWITCH',
  state: 'PENDING_APPROVAL',
  reason: `${commandId} 사유`,
  requestedBy: { adminAccountId: 'acc-1', displayName: null, role: 'commander' },
  approvals: [],
  createdAt: ago(10 * SECOND),
  ...over,
});
const LIST = [command('cmd-1'), command('cmd-2', { type: 'BOT_LEVEL', createdAt: ago(8 * SECOND) }), command('cmd-old', { createdAt: ago(3 * 24 * HOUR) })];

const CP_OLD = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const checkpoint = (over = {}) => ({ checkpointId: CP, no: 7, fromSeq: 41, toSeq: 80, signed: true, ...over });
const record = (seq, over = {}) => ({ seq, recordType: 'COMMAND_CREATED', createdAt: ago(10 * SECOND), checkpoint: checkpoint(), ...over });
/** 명령마다의 감사 기록. cmd-old의 체크포인트는 목록(최근 20개)에 없다 */
const RECORDS = {
  'cmd-1': [record(52), record(57, { recordType: 'COMMAND_APPROVED' })],
  'cmd-2': [record(63)],
  'cmd-old': [record(5, { checkpoint: checkpoint({ checkpointId: CP_OLD, no: 1, fromSeq: 1, toSeq: 9 }) })],
};
const detailOf = (c, auditRecords = RECORDS[c.commandId]) => ({ ...c, reason: `${c.commandId} 상세 사유`, auditRecords });

const auditServer = (role = 'commander', routes = {}) =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '수진', designations: [] }),
    [`GET ${COMMANDS}`]: ok({ items: LIST, nextCursor: null }),
    ...Object.fromEntries(LIST.map((c) => [`GET ${COMMANDS}/${c.commandId}`, ok(detailOf(c))])),
    [`GET ${CHECKPOINTS}`]: ok({ items: [{ checkpointId: CP, fromSeq: 41, toSeq: 80, no: 7, reason: '일 체크포인트', createdAt: ago(9 * SECOND), publishedAt: ago(9 * SECOND), signature: 'sig' }] }),
    [`GET ${CHECKPOINTS}/${CP}/verification`]: ok({ valid: true }),
    [`GET ${ALERTS}`]: ok({ items: [], hasMore: false }),
    [`GET ${DOWNLOADS}`]: ok({ items: [], nextCursor: null }),
    ...routes,
  });

async function openAudit(t, server, over = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const s = await openConsolePage(t, { server, module: 'pages/audit/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/audit', ...over });
  await s.until(() => !s.text().includes('불러오는 중') && !s.text().includes('확인하는 중') && server.count('GET', `${CHECKPOINTS}/${CP}/verification`) === 1, '읽기');
  await s.settle();
  return s;
}
/** 표의 줄(머리글은 뺀다) */
const rows = (s) => s.all((n) => n.tag === 'tr' && n.querySelector('td'));
/** 그 줄의 상세 열기 단추 */
const row = (s, reason) => rows(s).find((n) => textOf(n).includes(reason))?.querySelector('button');
const field = (s, label) => {
  const [box] = s.all((n) => n.tag === 'label' && textOf(n).startsWith(label));
  return flat(box).find((n) => ['select', 'input'].includes(n.tag));
};
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog')[0];
const inDialog = (s, name) => flat(dialog(s)).find((n) => n.tag === 'button' && nameOf(n) === name);
const reasonOf = (s) => s.all((n) => n.id === 'audit-export-reason')[0];
const recordRadios = (s) => s.all((n) => n.tag === 'input' && n.getAttribute('name') === 'audit-record');
const recordRadio = (s, seq) => recordRadios(s).find((n) => n.getAttribute('value') === String(seq));
const pick = (s, seq) => s.change(recordRadio(s, seq), true);
const player = (s) => s.all((n) => n.getAttribute('aria-labelledby') === 'replay-h')[0];
const elapsed = (s) => textOf(flat(player(s)).find((n) => n.getAttribute('aria-live') !== null));
const slider = (s) => flat(player(s)).find((n) => n.getAttribute('type') === 'range');

test('F-03-7 T20-1 viewer가 기록을 고르면 상세를 묻지 않고 볼 수 있는 역할만 알리며, 검증 묶음 단추 대신 까닭을 보인다', async (t) => {
  const s = await openAudit(t, auditServer('viewer'));
  await s.click(row(s, 'cmd-1'));
  assert.ok(s.text().includes('상세는 운영자·총괄 책임자만 볼 수 있습니다'));
  assert.equal(s.server.count('GET', `${COMMANDS}/cmd-1`), 0);
  assert.equal(s.buttons('검증 묶음 내보내기').length, 0);
  assert.ok(s.text().includes('검증 묶음은 총괄 책임자만 내보낼 수 있습니다'), '까닭이 늘 보인다');
});

test('F-03-7 T20-2 다른 기록을 고르면 그 상세로 바뀌고, 앞 기록의 늦은 상세가 덮지 않는다', async (t) => {
  const slow = held(ok({ ...LIST[0], reason: 'cmd-1 상세 사유' }));
  const s = await openAudit(t, auditServer('operator', { [`GET ${COMMANDS}/cmd-1`]: slow }));
  await s.click(row(s, 'cmd-1'));
  await s.click(row(s, 'cmd-2'));
  assert.ok(s.text().includes('cmd-2 상세 사유'));
  slow.release();
  await s.settle();
  assert.ok(s.text().includes('cmd-2 상세 사유') && !s.text().includes('cmd-1 상세 사유'));
  assert.equal(row(s, 'cmd-2').getAttribute('aria-current'), 'true');
});

test('F-03-7 T20-3 상세를 읽지 못하면 알리고 목록은 그대로 둔다', async (t) => {
  const s = await openAudit(t, auditServer('operator', { [`GET ${COMMANDS}/cmd-1`]: status(404, 'not-found') }));
  await s.click(row(s, 'cmd-1'));
  assert.ok(s.alerts().includes('명령 상세를 읽지 못했습니다'));
  assert.equal(rows(s).length, 2);
});

test('F-03-7 T20-4 기간·행위자·종류·검색은 표와 리플레이에 함께 걸리고, 탭을 다녀와도 거르기와 고른 기록이 남으며 다시 묻지 않는다', async (t) => {
  const s = await openAudit(t, auditServer());
  assert.equal(rows(s).length, 2, '처음은 최근 24시간이다');
  await s.change(field(s, '기간'), 'all');
  assert.equal(rows(s).length, 3);
  await s.change(field(s, '행위자'), 'SYSTEM');
  assert.equal(rows(s).length, 0);
  await s.change(field(s, '행위자'), 'HUMAN');
  await s.change(field(s, '종류'), 'KILL_SWITCH');
  assert.equal(rows(s).length, 2);
  await s.change(field(s, '검색'), 'cmd-1');
  assert.equal(rows(s).length, 1);
  assert.ok(textOf(player(s)).includes('2개 사건'), '접수 하나와 체크포인트 하나');
  await s.click(row(s, 'cmd-1'));
  await s.click(s.button('명단 다운로드 기록'));
  await s.until(() => s.text().includes('내려받은 기록이 없습니다'), '빈 다운로드 기록');
  assert.equal(rows(s).length, 0);
  await s.click(s.button('감사 로그'));
  assert.deepEqual([field(s, '기간').value, field(s, '종류').value, field(s, '검색').value], ['all', 'KILL_SWITCH', 'cmd-1']);
  assert.equal(row(s, 'cmd-1').getAttribute('aria-current'), 'true');
  assert.deepEqual([s.server.count('GET', COMMANDS), s.server.count('GET', `${COMMANDS}/cmd-1`)], [1, 1]);
});

test('F-03-7 T20-5 재생은 다른 탭에 있는 동안에도 흐르고 마지막 사건에서 멈추며, 위치를 옮기면 멈춘다', async (t) => {
  const s = await openAudit(t, auditServer());
  const pass = async (ms) => {
    t.mock.timers.tick(ms);
    await s.settle();
  };
  assert.ok(elapsed(s).startsWith('00:00:02 /'), '처음 위치(지금)는 마지막 사건으로 잘라 보인다');
  await s.click(s.button('처음으로'));
  await s.click(s.button('재생'));
  await pass(SECOND);
  assert.ok(elapsed(s).startsWith('00:00:01 /'), elapsed(s));
  await s.change(slider(s), NOW - 10 * SECOND);
  assert.ok(s.button('재생'), '옮기면 멈춘다');
  await pass(SECOND);
  assert.ok(elapsed(s).startsWith('00:00:00 /'));
  await s.change(flat(player(s)).find((n) => n.tag === 'select'), 10);
  await s.click(s.button('재생'));
  await s.click(s.button('명단 다운로드 기록'));
  await pass(500);
  await s.click(s.button('감사 로그'));
  assert.ok(elapsed(s).startsWith('00:00:02 /'), `열 배로 0.5초: ${elapsed(s)}`);
  assert.ok(s.button('재생'), '끝에서 멈춘다');
  await s.click(s.button('재생'));
  assert.ok(elapsed(s).startsWith('00:00:00 /'), '끝에서 누르면 처음부터 다시 재생한다');
  assert.ok(s.button('일시정지'));
});

test('F-03-7 T20-6 C-T39 검증 묶음은 적은 사유로 한 번만 보내고, 거절되면 창과 사유가 남으며, 받으면 파일로 내려받고 알린다', async (t) => {
  const denied = held(status(403, 'forbidden'));
  const s = await openAudit(t, auditServer('commander', { [`POST ${BUNDLE}`]: denied }));
  await s.click(row(s, 'cmd-1'));
  await pick(s, 57);
  await s.click(s.button('검증 묶음 내보내기'));
  assert.ok(isOff(inDialog(s, '검증 묶음 내보내기')), '사유가 없으면 보내지 못한다');
  await s.change(reasonOf(s), '  분쟁 자료 요청  ');
  await s.click(inDialog(s, '검증 묶음 내보내기'));
  await s.click(inDialog(s, '내보내는 중…'));
  assert.ok(isOff(inDialog(s, '닫기')) && isOff(reasonOf(s)));
  denied.release();
  await s.until(() => s.alerts().includes('검증 묶음은 총괄 책임자만 내보낼 수 있습니다'), '거절 글');
  assert.equal(reasonOf(s).value, '  분쟁 자료 요청  ');
  s.server.routes[`POST ${BUNDLE}`] = done(201, { checkpointId: CP, record: '글' });
  await s.click(inDialog(s, '검증 묶음 내보내기'));
  await s.until(() => s.text().includes('검증 묶음을 내보냈습니다'), '알림');
  assert.equal(dialog(s), undefined);
  assert.deepEqual(s.downloads.map((d) => d.name), [`peaket-audit-bundle-${CP}-57.json`]);
  const sent = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(sent.map((c) => [c.path, JSON.parse(c.body)]), Array(2).fill([BUNDLE, { reason: '분쟁 자료 요청', seq: 57 }]));
});

test('F-03-7 T20-7 휴대폰 배치에는 리플레이가 없고, 고른 기록은 목록 대신 상세로 열리며, 검증 묶음은 태블릿이나 데스크톱에서 하라고 알린다', async (t) => {
  const s = await openAudit(t, auditServer(), { wide: false });
  assert.equal(player(s), undefined);
  assert.equal(s.all((n) => n.tag === 'table').length, 0);
  await s.click(s.buttons('판매 일시정지')[0]);
  assert.equal(s.buttons('검증 묶음 내보내기').length, 0);
  assert.match(s.text(), /검증 묶음 내보내기는 태블릿이나 데스크톱에서 합니다/);
  await s.click(s.button('목록으로'));
  assert.equal(s.buttons('판매 일시정지').length, 1);
});

test('F-03-7 T20-8 내용이 같은 새로 고침도 받은 시각을 바꿔, 게시하지 못한 채 6시간이 지난 공개 앵커를 지연으로 바꾼다', async (t) => {
  const unpublished = { checkpointId: CP, fromSeq: 41, toSeq: 80, no: 7, reason: 'DAILY:2026-12-27', createdAt: ago(9 * SECOND), publishedAt: null };
  const s = await openAudit(t, auditServer('commander', { [`GET ${CHECKPOINTS}`]: ok({ items: [unpublished] }) }));
  assert.ok(s.text().includes('게시 대기'));
  t.mock.timers.setTime(NOW + 7 * HOUR);
  await s.click(s.button('새로 고침'));
  await s.until(() => s.text().includes('6시간 넘게'), '앵커 지연');
});

test('SCR-031 ⑤ 검증 결과를 읽지 못하면 검증됨이라고 적지 않는다', async (t) => {
  const s = await openAudit(t, auditServer('commander', { [`GET ${CHECKPOINTS}/${CP}/verification`]: status(403, 'forbidden') }));
  assert.ok(s.text().includes('검증 결과 모름'));
  assert.equal(s.text().includes('감사 체인 검증됨'), false);
});

test('SCR-031 ⑥ 공개 체크포인트만 서버에 묻고, 100건이 넘는 기록은 커서로 이어 읽는다', async (t) => {
  const page = (req) => (new URLSearchParams(req.query).get('cursor') === 'next-1' ? ok({ items: [command('cmd-3')], nextCursor: null }) : ok({ items: LIST.slice(0, 2), nextCursor: 'next-1' }))(req);
  const s = await openAudit(t, auditServer('operator', { [`GET ${COMMANDS}`]: page }));
  const [checkpoints] = s.server.calls.filter((c) => c.path === CHECKPOINTS);
  assert.equal(new URLSearchParams(checkpoints.query).get('publicOnly'), 'true');
  assert.equal(rows(s).length, 2);
  await s.click(s.button('더 오래된 기록 보기'));
  await s.until(() => rows(s).length === 3, '다음 쪽');
  assert.equal(s.buttons('더 오래된 기록 보기').length, 0);
});

test('C-T39 T20-9 어느 단추로 다시 열어도 앞 시도의 오류가 없고, 내보낸 뒤의 창은 앞 사유를 비운다', async (t) => {
  const s = await openAudit(t, auditServer('commander', { [`POST ${BUNDLE}`]: status(409) }));
  await s.click(row(s, 'cmd-2'));
  await pick(s, 63);
  await s.click(s.button('검증 묶음 내보내기'));
  await s.change(reasonOf(s), '분쟁 자료');
  await s.click(inDialog(s, '검증 묶음 내보내기'));
  await s.until(() => s.alerts() !== '', '오류');
  await s.key('Escape');
  await s.click(s.button('검증 묶음 내보내기'));
  assert.equal(s.alerts(), '');
  assert.equal(reasonOf(s).value, '분쟁 자료', '보내지 못한 사유는 남는다');
  s.server.routes[`POST ${BUNDLE}`] = done(201, {});
  await s.click(inDialog(s, '검증 묶음 내보내기'));
  await s.until(() => !dialog(s), '내보냄');
  await s.click(s.button('검증 묶음 내보내기'));
  assert.equal(reasonOf(s).value, '');
});

test('C-T39 T20-10 고른 기록마다 그 기록의 번호와 체크포인트가 나가고, 최근 체크포인트 목록에 없는 오래된 기록도 낸다', async (t) => {
  const routes = Object.fromEntries([CP, CP_OLD].map((id) => [`POST ${CHECKPOINTS}/${id}/verification-bundles`, done(201, {})]));
  const s = await openAudit(t, auditServer('commander', routes));
  await s.change(field(s, '기간'), 'all');
  for (const [commandId, seq] of [['cmd-1', 52], ['cmd-1', 57], ['cmd-2', 63], ['cmd-old', 5]]) {
    await s.click(row(s, commandId));
    await pick(s, seq);
    await s.click(s.button('검증 묶음 내보내기'));
    assert.ok(textOf(dialog(s)).includes(`#${seq}`), '보내기 전에 고른 기록을 보인다');
    await s.change(reasonOf(s), '분쟁 자료');
    await s.click(inDialog(s, '검증 묶음 내보내기'));
    await s.until(() => !dialog(s), '내보냄');
  }
  const sent = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(sent.map((c) => [c.path, JSON.parse(c.body).seq]), [[BUNDLE, 52], [BUNDLE, 57], [BUNDLE, 63], [`${CHECKPOINTS}/${CP_OLD}/verification-bundles`, 5]]);
  assert.deepEqual(s.downloads.map((d) => d.name), [`peaket-audit-bundle-${CP}-52.json`, `peaket-audit-bundle-${CP}-57.json`, `peaket-audit-bundle-${CP}-63.json`, `peaket-audit-bundle-${CP_OLD}-5.json`]);
});

test('C-T39 T20-11 기록을 고르지 않았거나 다른 명령으로 옮기면 내보내기를 막고 까닭을 보인다', async (t) => {
  const s = await openAudit(t, auditServer());
  const blocked = (why) => {
    assert.ok(s.text().includes(why), why);
    assert.ok(isOff(s.button('검증 묶음 내보내기')));
  };
  await s.click(row(s, 'cmd-1'));
  blocked('내보낼 감사 기록을 고르세요');
  await pick(s, 52);
  assert.ok(!isOff(s.button('검증 묶음 내보내기')));
  await s.click(row(s, 'cmd-2'));
  blocked('내보낼 감사 기록을 고르세요');
  await s.click(row(s, 'cmd-1'));
  blocked('내보낼 감사 기록을 고르세요');
});

for (const [name, auditRecords, seq, why] of [
  ['번호를 받지 못함', undefined, null, '감사 기록 번호를 받지 못해'],
  ['덮는 공개 체크포인트 없음', [record(90, { checkpoint: null })], 90, '이 기록을 묶은 공개 체크포인트가 아직 없습니다'],
  ['서명 전 체크포인트', [record(90, { checkpoint: checkpoint({ no: 8, fromSeq: 81, toSeq: 95, signed: false }) })], 90, '이 기록을 묶은 체크포인트가 아직 서명되지 않았습니다'],
]) {
  test(`C-T39 T20-12 ${name}: 다른 기록으로 대신하지 않고 까닭을 보이며 막는다`, async (t) => {
    const s = await openAudit(t, auditServer('commander', { [`GET ${COMMANDS}/cmd-1`]: ok({ ...LIST[0], auditRecords }) }));
    await s.click(row(s, 'cmd-1'));
    if (seq !== null) await pick(s, seq);
    assert.ok(s.text().includes(why), s.text());
    assert.ok(isOff(s.button('검증 묶음 내보내기')));
  });
}

test('C-T39 T20-13 새로 고침은 고른 명령의 상세도 다시 읽어, 그사이 서명된 체크포인트로 내보낼 수 있게 한다', async (t) => {
  const s = await openAudit(t, auditServer('commander', { [`GET ${COMMANDS}/cmd-1`]: ok(detailOf(LIST[0], [record(52, { checkpoint: checkpoint({ signed: false }) })])) }));
  await s.click(row(s, 'cmd-1'));
  await pick(s, 52);
  assert.ok(isOff(s.button('검증 묶음 내보내기')));
  s.server.routes[`GET ${COMMANDS}/cmd-1`] = ok(detailOf(LIST[0], [record(52)]));
  await s.click(s.button('새로 고침'));
  await s.until(() => !isOff(s.button('검증 묶음 내보내기')), '고른 기록이 남고 단추가 열림');
});

const alertRecord = (alertId, startedAgo, endedAgo, over = {}) => ({ alertId, status: endedAgo === undefined ? 'firing' : 'resolved', startsAt: ago(startedAgo), ...(endedAgo === undefined ? {} : { endsAt: ago(endedAgo) }), severity: 'SEV1', title: '결제 승인 실패율이 높음', kind: 'slo', ...over });
/** 8분 동안의 사고: 경보 → 2분 뒤 판매 일시정지 → 8분에 풀림 */
const INCIDENT = {
  [`GET ${ALERTS}`]: ok({ items: [alertRecord('fp-1', 10 * 60 * SECOND, 2 * 60 * SECOND)], hasMore: false }),
  [`GET ${COMMANDS}`]: ok({ items: [command('cmd-1', { state: 'ACKED', createdAt: ago(8 * 60 * SECOND), ackedAt: ago(8 * 60 * SECOND) })], nextCursor: null }),
  [`GET ${CHECKPOINTS}`]: ok({ items: [] }),
};
async function openIncident(t, role = 'operator', routes = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: NOW });
  const s = await openConsolePage(t, { server: auditServer(role, { ...INCIDENT, ...routes }), module: 'pages/audit/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/audit' });
  await s.until(() => !s.text().includes('불러오는 중') && !s.text().includes('확인하는 중'), '읽기');
  await s.settle();
  return s;
}
const inPlayer = (s, match) => flat(player(s)).filter(match);
const facts = (s) => inPlayer(s, (n) => n.tag === 'dd').map((n) => textOf(n));
const bars = (s) => inPlayer(s, (n) => n.tag === 'button' && (n.getAttribute('class') ?? '').startsWith('replay-bar'));
const points = (s) => inPlayer(s, (n) => n.tag === 'button' && n.getAttribute('class') === 'replay-point');
const eventButtons = (s) => inPlayer(s, (n) => n.tag === 'li' && n.querySelector('button')).map((n) => n.querySelector('button'));

test('SCR-031 ⑩-1 리플레이는 경보 막대·명령 점·사건 목록을 잇고, 어느 것을 눌러도 그 시각에 걸려 있던 경보와 명령을 보인다', async (t) => {
  const s = await openIncident(t);
  const [asked] = s.server.calls.filter((c) => c.path === ALERTS);
  const period = new URLSearchParams(asked.query);
  assert.deepEqual([period.get('from'), period.get('to')], [ago(24 * HOUR), ago(0)], '고른 기간의 경보를 묻는다');
  assert.equal(eventButtons(s).length, 4, '경보 시작·접수·적용 확인·경보 풀림');
  assert.deepEqual(facts(s), ['0건', '1건 판매 일시정지'], '끝에서는 경보가 풀렸다');

  await s.click(bars(s)[0]);
  assert.deepEqual(facts(s), ['1건 SEV1 결제 승인 실패율이 높음', '0건']);
  assert.ok(textOf(eventButtons(s)[0]).includes('경보 시작') && eventButtons(s)[0].getAttribute('aria-current') === 'true', '목록도 그 사건으로 옮긴다');

  await s.click(points(s).find((n) => nameOf(n).startsWith('판매 일시정지 적용 확인')));
  assert.deepEqual(facts(s), ['1건 SEV1 결제 승인 실패율이 높음', '1건 판매 일시정지']);
  assert.match(slider(s).getAttribute('aria-valuetext'), /걸려 있는 경보 1건, 적용 중인 명령 1건$/);

  await s.click(eventButtons(s)[3]);
  assert.deepEqual(facts(s), ['0건', '1건 판매 일시정지']);
});

test('SCR-031 ⑩-2 WCAG-2.1.1 사건 목록은 탭 차례에 하나만 들고, 화살표로 다음 사건의 시각으로 옮긴다', async (t) => {
  const s = await openIncident(t);
  await s.click(s.button('처음으로'));
  const tabStops = () => eventButtons(s).map((n) => n.getAttribute('tabindex'));
  assert.deepEqual(tabStops(), ['0', '-1', '-1', '-1']);
  eventButtons(s)[0].props.onKeyDown({ key: 'End', preventDefault() {} });
  await s.settle();
  assert.deepEqual(tabStops(), ['-1', '-1', '-1', '0']);
  assert.ok(elapsed(s).startsWith('00:08:00 /'), elapsed(s));
  assert.ok([...bars(s), ...points(s)].every((n) => n.getAttribute('tabindex') === '-1'), '그림의 지름길은 탭 차례에 없다');
});

test('SCR-031 ⑩-3 경보를 받지 못하면 명령만으로 재생하고 빠졌다고 알리며, 다시 읽을 수 있다', async (t) => {
  const s = await openIncident(t, 'operator', { [`GET ${ALERTS}`]: status(403, 'forbidden') });
  assert.ok(textOf(player(s)).includes('볼 수 있어 명령만 보입니다'));
  assert.equal(eventButtons(s).length, 2);
  s.server.routes[`GET ${ALERTS}`] = INCIDENT[`GET ${ALERTS}`];
  await s.click(s.button('새로 고침'));
  await s.until(() => eventButtons(s).length === 4, '경보가 들어옴');
});

test('SCR-031 ⑩-4 사건이 없으면 무엇을 고르면 보이는지 알리고, CS에게는 지난 경보를 묻지 않는다', async (t) => {
  const s = await openIncident(t, 'cs_agent', { [`GET ${COMMANDS}`]: ok({ items: [], nextCursor: null }) });
  assert.ok(textOf(player(s)).includes('이 기간에 재생할 사건이 없습니다') && textOf(player(s)).includes('‘최근 7일’이나 ‘전체’'));
  assert.equal(s.server.count('GET', ALERTS), 0);
});

const EVENT = '0194f065-0000-7000-8000-0000000000d1';
const downloadRecord = (recordId, over = {}) => ({ recordId, occurredAt: ago(HOUR), adminAccountId: 'acc-partner-778899', actorRole: 'partner_admin', promoterId: 'p-1', targetKind: 'ATTENDEE_LIST', eventId: EVENT, reason: '현장 명단 대조', targetCount: 1200, format: 'XLSX', ...over });

test('SCR-031 ⑪-1 명단 다운로드 기록은 누가 언제 무엇을 몇 명분 왜 받았는지 사람이 읽는 글로 보이고, 더 보기로 이어 읽는다', async (t) => {
  const page = (req) =>
    (new URLSearchParams(req.query).get('cursor') === 'next-1'
      ? ok({ items: [downloadRecord('r-2', { targetKind: 'SHIPPING_LIST', eventId: null, targetCount: 40, format: 'CSV', reason: '송장 만들기', actorRole: 'partner_member' })], nextCursor: null })
      : ok({ items: [downloadRecord('r-1')], nextCursor: 'next-1' }))(req);
  const s = await openAudit(t, auditServer('operator', { [`GET ${DOWNLOADS}`]: page }));
  assert.equal(s.server.count('GET', DOWNLOADS), 0, '탭을 열기 전에는 묻지 않는다');
  await s.click(s.button('명단 다운로드 기록'));
  await s.until(() => rows(s).length === 1, '첫 쪽');
  const cells = () => rows(s).map((r) => flat(r).filter((n) => n.tag === 'td').map((n) => textOf(n)));
  assert.deepEqual(cells()[0].filter((_, i) => i !== 3), ['2026.12.27(일) 11:00:00 KST', '계정 …778899 파트너 관리자', '예매자 명단', '1,200명', '엑셀', '현장 명단 대조']);
  await s.click(s.button('더 보기'));
  await s.until(() => rows(s).length === 2, '다음 쪽');
  assert.deepEqual(cells()[1].slice(1), ['계정 …778899 파트너 실무자', '굿즈 배송 명단', '—', '40건', 'CSV', '송장 만들기']);
  assert.equal(s.buttons('더 보기').length, 0);
});

test('SCR-031 ⑪-2 고른 회차의 기록만 묻고, 모든 회차로 바꾸면 회차 없이 다시 묻는다', async (t) => {
  const s = await openAudit(t, auditServer('commander'), { url: `/audit?event=${EVENT}` });
  await s.click(s.button('명단 다운로드 기록'));
  await s.until(() => s.text().includes('이 회차의 명단을 내려받은 사람이 없습니다'), '빈 회차');
  await s.change(field(s, '회차'), 'all');
  await s.until(() => s.server.count('GET', DOWNLOADS) === 2, '다시 물음');
  const asked = s.server.calls.filter((c) => c.path === DOWNLOADS).map((c) => new URLSearchParams(c.query).get('eventId'));
  assert.deepEqual(asked, [EVENT, null]);
});

test('SCR-031 ⑪-3 ASVS-8.2.1 볼 수 없는 역할에게는 묻지 않고 까닭을 보인다', async (t) => {
  const s = await openAudit(t, auditServer('viewer'));
  await s.click(s.button('명단 다운로드 기록'));
  assert.ok(s.text().includes('운영자·총괄 책임자만 볼 수 있습니다'));
  assert.equal(s.server.count('GET', DOWNLOADS), 0);
});

test('SCR-031 ⑪-4 다운로드 기록을 읽지 못하면 없다고 적지 않고 다시 시도하게 한다', async (t) => {
  const s = await openAudit(t, auditServer('operator', { [`GET ${DOWNLOADS}`]: status(400, 'invalid-query') }));
  await s.click(s.button('명단 다운로드 기록'));
  await s.until(() => s.alerts().includes('명단 다운로드 기록을 읽지 못했습니다'), '오류');
  assert.equal(s.text().includes('내려받은 기록이 없습니다'), false);
  s.server.routes[`GET ${DOWNLOADS}`] = ok({ items: [downloadRecord('r-1')], nextCursor: null });
  await s.click(s.button('다시 시도'));
  await s.until(() => rows(s).length === 1, '다시 읽음');
});

test('SCR-031 ⑫ 회차를 고르지 않았으면 모든 회차를 보고 있다고 적고, 그 자리에서 고르면 그 회차의 기록과 경보만 다시 묻는다', async (t) => {
  const { setLiveEvent } = await import('../../../shared/api/live/index.ts');
  setLiveEvent(null);
  t.after(() => setLiveEvent(null));
  const chosen = { eventId: EVENT, title: 'LUMEN 콘서트', status: 'SCHEDULED', openAt: ago(40 * 24 * HOUR), saleEndsAt: ago(2 * HOUR), startsAt: '2026-12-28T09:00:00Z' };
  const s = await openAudit(t, auditServer('commander', { 'GET /v1/ops/events': ok({ items: [chosen], hasMore: false }) }));
  assert.ok(s.text().includes('모든 회차의 경보와 명령이 함께 보입니다'));
  await s.click(s.button(/모든 회차와 전체 명령$/));
  await s.click(s.button(/^LUMEN 콘서트/));
  await s.until(() => s.server.count('GET', COMMANDS) === 2 && s.server.count('GET', ALERTS) === 2, '다시 물음');
  for (const path of [COMMANDS, ALERTS]) {
    const asked = s.server.calls.filter((c) => c.path === path).map((c) => new URLSearchParams(c.query).get('eventId'));
    assert.deepEqual(asked, [null, EVENT], path);
  }
  assert.ok(!s.text().includes('모든 회차의 경보와 명령이 함께 보입니다'));
});

const ledgerRow = (seq, over = {}) => ({ seq, recordedAt: ago(seq * SECOND), recordType: 'APPROVAL_APPROVED', category: 'APPROVAL', recordId: `00000000-0000-4000-8000-0000000000${seq}`, actorKind: 'PERSON', actorId: 'acc-7777777', actorRole: 'commander', reason: null, ...over });
const LEDGER_ROWS = [ledgerRow(41, { reason: '영수증 확인함' }), ledgerRow(40, { recordType: 'BRAND_NEW_RECORD', category: 'ACCOUNT', actorKind: 'SYSTEM', actorId: null, actorRole: null })];

async function openLedger(t, role = 'commander', routes = {}) {
  const s = await openAudit(t, auditServer(role, { [`GET ${LEDGER}`]: ok({ items: LEDGER_ROWS, nextCursor: null }), ...routes }));
  await s.click(s.button('모든 기록'));
  await s.until(() => !s.text().includes('감사 원장을 불러오는 중'), '감사 원장');
  return s;
}
const lastCall = (s, method, path) => s.server.calls.filter((c) => c.method === method && c.path === path).at(-1);
const lastQuery = (s) => Object.fromEntries(new URLSearchParams(lastCall(s, 'GET', LEDGER).query));

test('SCR-031 ⑤-3 모든 기록은 최근 이레를 묻고, 명령이 아닌 기록의 이름과 한 사람을 보이며, 모르는 기록은 안쪽 이름 대신 종류로 적는다', async (t) => {
  const s = await openLedger(t);
  assert.deepEqual([lastQuery(s).from, lastQuery(s).to], ['2026-12-20T15:00:00.000Z', '2026-12-27T15:00:00.000Z']);
  assert.equal(rows(s).length, 2);
  assert.ok(textOf(rows(s)[0]).includes('승인') && textOf(rows(s)[0]).includes('영수증 확인함'));
  assert.ok(textOf(rows(s)[1]).includes('관리 계정 기록') && textOf(rows(s)[1]).includes('시스템'));
  assert.ok(!s.text().includes('BRAND_NEW_RECORD'));
});

test('SCR-031 ⑤-4 한 사람을 누르면 그 사람의 기록만 다시 묻고, 31일을 넘는 기간은 묻지 않고 까닭을 보인다', async (t) => {
  const s = await openLedger(t);
  await s.click(rows(s)[0].querySelector('button'));
  assert.equal(lastQuery(s).actorId, 'acc-7777777');
  const asked = s.server.count('GET', LEDGER);
  await s.change(field(s, '시작 날짜'), '2026-11-01');
  assert.ok(s.alerts().includes('한 번에 31일까지'));
  assert.equal(s.server.count('GET', LEDGER), asked);
  assert.ok(isOff(s.button('이 조건으로 내보내기')));
});

test('SCR-031 ④-4 총괄 책임자는 사유를 적어 고른 조건으로 내보내고 파일을 받는다', async (t) => {
  const s = await openLedger(t, 'commander', { 'POST /v1/ops/audit-record-exports': done(201, { version: 1, exportId: CP, exportedAt: ago(0), from: ago(HOUR), to: ago(0), records: [{ seq: 41, recordJson: '{}', prevHash: '', recordSha256: 'ab' }] }) });
  await s.change(field(s, '종류'), 'APPROVAL');
  await s.click(s.button('이 조건으로 내보내기'));
  assert.ok(isOff(inDialog(s, '원장 내보내기')), '사유가 비면 낼 수 없다');
  await s.change(s.all((n) => n.id === 'ledger-export-reason')[0], ' 감독기관 제출 ');
  await s.click(inDialog(s, '원장 내보내기'));
  await s.until(() => s.text().includes('감사 기록 1건을 내보냈습니다'), '내보내기');
  assert.deepEqual(JSON.parse(lastCall(s, 'POST', '/v1/ops/audit-record-exports').body), { from: '2026-12-20T15:00:00.000Z', to: '2026-12-27T15:00:00.000Z', category: 'APPROVAL', reason: '감독기관 제출' });
  assert.deepEqual(s.downloads.map((d) => d.name), ['peaket-audit-records-2026-12-21-2026-12-27.json']);
});

test('SCR-031 ①-6 열람자에게는 모든 기록을 묻지 않고 볼 수 있는 역할만 알린다', async (t) => {
  const viewer = await openLedger(t, 'viewer');
  assert.equal(viewer.server.count('GET', LEDGER), 0);
  assert.ok(viewer.text().includes('운영자·총괄 책임자만 볼 수 있습니다'));
});

test('SCR-031 ①-7 운영자는 목록을 보고, 내보내기는 까닭만 보인다', async (t) => {
  const s = await openLedger(t, 'operator');
  assert.equal(rows(s).length, 2);
  assert.equal(s.buttons('이 조건으로 내보내기').length, 0);
  assert.ok(s.text().includes('감사 원장은 총괄 책임자만 내보낼 수 있습니다'));
});

const ORDER = '00000000-0000-4000-8000-00000000aaaa';
const TRAIL = {
  order: { orderId: ORDER, bookingNo: '2026122700001', accountId: 'fan-1', eventId: 'event-1', status: 'CONFIRMED', amount: 150_000, createdAt: ago(8 * SECOND), failureReason: null, seats: [{ seatId: 'seat-000001', seatLabel: 'A구역 3열 16번', tierName: 'R석', unitPrice: 150_000, ticketId: null }] },
  statusChanges: [
    { seq: 1, fromStatus: null, toStatus: 'CREATED', cause: 'T1', actorKind: 'FAN', actorId: 'fan-1', occurredAt: ago(8 * SECOND) },
    { seq: 2, fromStatus: 'APPROVED', toStatus: 'CONFIRMED', cause: 'T18', actorKind: 'SYSTEM', actorId: null, occurredAt: ago(5 * SECOND) },
  ],
  paymentAttempts: [{ pg: 'TOSS', status: 'ACCEPTED', createdAt: ago(7 * SECOND), acceptedAt: ago(6 * SECOND) }],
  cancellations: [],
  seatUses: [
    { seatId: 'seat-000001', seatLabel: 'A구역 3열 16번', kind: 'HOLD', status: 'EXPIRED', accountId: 'rival-9', orderId: null, occurredAt: ago(60 * SECOND), expiresAt: ago(30 * SECOND) },
    { seatId: 'seat-000001', seatLabel: 'A구역 3열 16번', kind: 'HOLD', status: 'RELEASED', accountId: 'fan-1', orderId: null, occurredAt: ago(20 * SECOND), expiresAt: ago(0) },
  ],
};
async function openOrderTab(t, routes) {
  const s = await openAudit(t, auditServer('viewer', routes));
  await s.click(s.button('주문 이력'));
  return s;
}
const findOrder = async (s, typed) => {
  await s.change(field(s, '예매번호나 주문 ID'), typed);
  await s.click(s.button('이력 찾기'));
};

test('SCR-031 ③-7 예매번호를 붙여 넣으면 먼저 잡았던 다른 사람부터 예매 확정까지 시각 차례로 보인다', async (t) => {
  const s = await openOrderTab(t, { 'GET /v1/ops/order-trails/2026122700001': ok(TRAIL) });
  await findOrder(s, ' 20261227-00001 ');
  await s.until(() => rows(s).length > 0, '주문 이력');
  const lines = rows(s).map(textOf);
  assert.equal(lines.length, 5);
  assert.ok(lines[0].includes('A구역 3열 16번 좌석을 잡음') && lines[0].includes('시간이 지나 풀림') && lines[0].includes('다른 사람'));
  assert.ok(lines[1].includes('놓음') && lines[1].includes('예매한 사람'));
  assert.ok(lines[2].includes('주문을 만듦'));
  assert.ok(lines[3].includes('토스페이먼츠') && lines[3].includes('결제를 접수함'));
  assert.ok(lines[4].includes('주문 상태: 예매 확정') && lines[4].includes('시스템'));
});

test('SCR-031 ③-8 번호 모양이 아니면 묻지 않고 알리며, 없는 주문과 읽지 못한 것을 다르게 말한다', async (t) => {
  const s = await openOrderTab(t, { 'GET /v1/ops/order-trails/2026122799999': status(503, 'order-trail-unavailable') });
  await findOrder(s, '12345');
  assert.ok(s.alerts().includes('예매번호는 숫자 13자리입니다'));
  assert.equal(s.server.calls.filter((c) => c.path.startsWith('/v1/ops/order-trails')).length, 0);
  await findOrder(s, '2026122700002');
  await s.until(() => s.text().includes('그 번호의 주문이 없습니다'), '없는 주문');
  await findOrder(s, '2026122799999');
  await s.until(() => s.alerts().includes('주문 이력을 읽지 못했습니다'), '읽지 못함');
});
