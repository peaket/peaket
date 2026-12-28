// SCR-031 감사 화면의 눌러 보는 시험(F-03-7, C-T39, ADR-0606). 진짜 연결 화면을 열고 서버 대역이 받은 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isOff, nameOf, ok, done, openConsolePage, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const COMMANDS = '/v1/ops/commands';
const CHECKPOINTS = '/v1/ops/audit-checkpoints';
const CP = '8d1b2c3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e';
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
  assert.ok(s.text().includes('상세는 operator·commander만 볼 수 있습니다'));
  assert.equal(s.server.count('GET', `${COMMANDS}/cmd-1`), 0);
  assert.equal(s.buttons('검증 묶음 내보내기').length, 0);
  assert.ok(s.text().includes('검증 묶음은 commander만 내보낼 수 있습니다'), '까닭이 늘 보인다');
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
  assert.ok(s.text().includes('파트너 콘솔의 정산·명단 화면') && rows(s).length === 0);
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
  await s.until(() => s.alerts().includes('검증 묶음은 commander만 내보낼 수 있습니다'), '거절 글');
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
