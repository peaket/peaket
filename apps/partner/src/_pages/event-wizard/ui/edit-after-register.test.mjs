// 등록한 공연을 고치고 지우는 화면을 눌러 본다(ADR-0696, d5 §6.4). 바꾼 경계는 네트워크와 브라우저뿐이다.
// 회차 시각·이미지 올리기의 기본 저장은 edit-keep-draft.test.mjs와 edit-save-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offline } from '../../../shared/lib/render.test.harness.mjs';
import { bodies, buttonIn, buttonsIn, byId, eventOf, flat, group, ID, imageOf, isOff, ok, openEdit, press, SAVE, SAVE_ROUND, sent, status, textOf, type } from './wizard.test.screen.mjs';

const { eventId } = eventOf();
const approved = { hasApprovalHistory: true, saleReview: 'APPROVED' };
const ADD = `POST /v1/partner/productions/${ID}/events`;
const REMOVE = `DELETE /v1/partner/productions/${ID}`;
const REMOVE_ROUND = (id) => `DELETE /v1/partner/events/${id}`;
const IMAGE = (method, id) => `${method} /v1/partner/productions/${ID}/images/${id}`;
const noContent = () => new Response(null, { status: 204 });
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'alertdialog')[0];
const dialogTitle = (s) => (dialog(s) ? textOf(dialog(s)) : '');

test('WI-21 화면 ⑤ 승인된 공연의 회차를 바꾸면 저장하기 전에 다시 승인받는다고 묻고, [더 고치기]면 보내지 않고 적은 값이 남는다', async (t) => {
  const s = await openEdit(t, { detail: approved, routes: { [SAVE_ROUND(eventId)]: ok({ eventId, version: 8, pending: true, warnings: [] }) } });
  await s.change(byId(s, 'e-r1-seatAssignment'), 'AUTO');
  await press(s, '1회차 저장');
  assert.match(dialogTitle(s), /판매 승인을 다시 받습니다/);
  await press(s, '더 고치기');
  assert.equal(sent(s, SAVE_ROUND(eventId)).length, 0);
  assert.equal(byId(s, 'e-r1-seatAssignment').value, 'AUTO');
  await press(s, '1회차 저장');
  await press(s, '변경을 저장하고 판매 승인 요청');
  assert.deepEqual(bodies(s, SAVE_ROUND(eventId)), [{ seatAssignment: 'AUTO' }]);
  assert.equal(dialog(s), undefined);
  assert.match(s.text(), /판매 승인을 받으면 공개됩니다/);
});

test('WI-21 화면 ⑥ 승인된 공연의 회차는 실무자에게 읽기만 보이고 까닭을 알린다', async (t) => {
  const s = await openEdit(t, { detail: approved, routes: { 'GET /v1/partner/auth/sessions/me': ok({ displayName: '이실무', emailMasked: 'le***@haeoreum.example', role: 'partner_member', accountKey: 'A'.repeat(22) }) } });
  await s.until(() => /파트너 관리자만 더하거나 고칠 수 있습니다/.test(s.text()), '실무자 안내');
  assert.deepEqual(s.all((n) => n.getAttribute('type') === 'datetime-local'), []);
  assert.equal(isOff(buttonIn(s.tree(), '회차 더하기')), true);
});

test('WI-21 화면 ⑦ 회차를 더하면 앞 회차의 설정으로 보내고, 답을 잃고 다시 보내도 같은 멱등 키다', async (t) => {
  let isLost = true;
  const s = await openEdit(t, {
    detail: { events: [eventOf(1, { perPersonLimit: 2, virtualAccountAllowed: false })] },
    routes: { [ADD]: () => (isLost ? ((isLost = false), offline()) : ok({ eventId: 'new', pending: false, warnings: [] })()) },
  });
  await press(s, '회차 더하기');
  await s.change(byId(s, 'e-add-startsAt'), '2099-12-25T19:00');
  assert.deepEqual([byId(s, 'e-add-endsAt').value, byId(s, 'e-add-entryOpensAt').value], ['2099-12-25T21:00', '2099-12-25T18:00'], '비어 있던 칸은 등록 화면처럼 채운다');
  await press(s, '새 회차 저장');
  assert.equal(sent(s, ADD).length, 0, '오픈 시각이 비면 보내지 않는다');
  await s.change(byId(s, 'e-add-openAt'), '2099-12-11T20:00');
  await press(s, '새 회차 저장');
  await s.until(() => /회차를 더했습니다/.test(s.text()), '더한 회차');
  const calls = sent(s, ADD);
  assert.equal(calls.length, 2);
  assert.equal(new Set(calls.map((c) => c.headers['idempotency-key'])).size, 1);
  assert.deepEqual(bodies(s, ADD)[1], {
    startsAt: '2099-12-25T19:00:00+09:00', endsAt: '2099-12-25T21:00:00+09:00', entryOpensAt: '2099-12-25T18:00:00+09:00', openAt: '2099-12-11T20:00:00+09:00',
    lobbyMinutes: 10, lobbyShuffle: true, openBatch: true, seatAssignment: 'PICK', perPersonLimit: 2, virtualAccountAllowed: false, reentryAllowed: false,
  });
});

test('WI-24 화면 ③ 회차 지우기는 묻고 나서 보내고, 막히면 까닭을 알린다', async (t) => {
  const s = await openEdit(t, { detail: { events: [eventOf(1), eventOf(2)] }, routes: { [REMOVE_ROUND(eventId)]: status(409, 'production-delete-blocked', {}, { reason: 'SALE_POLICY' }) } });
  await press(s, '1회차 지우기');
  assert.equal(sent(s, REMOVE_ROUND(eventId)).length, 0);
  await press(s, '회차 지우기');
  assert.equal(sent(s, REMOVE_ROUND(eventId)).length, 1);
  assert.match(s.alerts(), /판매 정책에서 그 규칙을 먼저 고쳐 주세요/);
});

test('WI-24 화면 ④ 승인된 적이 없는 공연만 지우기가 보이고, 지우면 공연 목록으로 간다', async (t) => {
  const s = await openEdit(t, { routes: { [REMOVE]: noContent } });
  await press(s, '공연 지우기');
  assert.match(dialogTitle(s), /되돌릴 수 없습니다/);
  await s.click(buttonIn(dialog(s), '공연 지우기'));
  assert.equal(sent(s, REMOVE).length, 1);
  await s.until(() => s.moves.at(-1) === 'router:/events', '공연 목록');
  const kept = await openEdit(t, { detail: approved });
  assert.equal(buttonsIn(kept.tree(), '공연 지우기').length, 0);
});

test('WI-22 화면 기획사와 안내 사항도 바뀐 것만 보내고, 비운 안내 사항은 지움으로 보낸다. 기획사는 비워 저장하지 못한다', async (t) => {
  const s = await openEdit(t, { detail: { kopisFields: { producer: '피켓 기획', notice: '옛 안내' } } });
  await type(s, 'e-notice', '');
  await press(s, '저장');
  await type(s, 'e-producer', '새 기획');
  await press(s, /^저장$/);
  assert.deepEqual(bodies(s, SAVE), [{ kopisFields: { notice: null } }, { kopisFields: { producer: '새 기획', notice: null } }]);
  await type(s, 'e-producer', ' ');
  await press(s, /^저장$/);
  assert.equal(sent(s, SAVE).length, 2);
  assert.match(s.described(byId(s, 'e-producer')), /기획사·제작사를 입력해 주세요/);
});

test('WI-25 올라간 이미지의 대체 텍스트·순서·지우기는 누르는 대로 그 이미지의 판으로 저장하고, 포스터는 지울 수 없다', async (t) => {
  const s = await openEdit(t, {
    detail: { images: [imageOf('POSTER', 0), { ...imageOf('DETAIL', 0, '첫 장'), version: 4 }, imageOf('DETAIL', 1, '둘째 장')] },
    routes: { [IMAGE('PATCH', 'DETAIL-0')]: ok({}), [IMAGE('DELETE', 'DETAIL-1')]: noContent },
  });
  const slot = () => group(s, '상세 이미지');
  assert.deepEqual([isOff(buttonIn(slot(), '상세 1 위로')), isOff(buttonIn(slot(), '상세 2 아래로'))], [true, true]);
  await press(s, '상세 1 아래로');
  await press(s, '상세 1 대체 텍스트 고치기');
  await type(s, 'e-alt-DETAIL-0', '  ');
  await press(s, '상세 1 대체 텍스트 저장');
  assert.match(s.described(byId(s, 'e-alt-DETAIL-0')), /대체 텍스트를 적어 주세요/);
  await type(s, 'e-alt-DETAIL-0', ' 출연진 사진 ');
  await press(s, '상세 1 대체 텍스트 저장');
  assert.deepEqual(bodies(s, IMAGE('PATCH', 'DETAIL-0')), [{ order: 1 }, { alt: '출연진 사진' }]);
  assert.deepEqual(sent(s, IMAGE('PATCH', 'DETAIL-0')).map((c) => c.headers['if-match']), ['"4"', '"4"']);
  await press(s, '상세 2 지우기');
  assert.equal(sent(s, IMAGE('DELETE', 'DETAIL-1')).length, 0);
  await press(s, '이미지 지우기');
  assert.equal(sent(s, IMAGE('DELETE', 'DETAIL-1')).length, 1);
  assert.equal(flat(group(s, '포스터')).filter((n) => n.tag === 'button' && /지우기/.test(n.getAttribute('aria-label') ?? '')).length, 0);
});
