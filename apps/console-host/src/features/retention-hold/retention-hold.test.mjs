// 보전 표시 화면(openapi /v1/ops/retention-holds*, ADR-0586, FR-044).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../pages/dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { textOf } = await import('../../pages/dashboard/ui/live/live.test.html.mjs');
const { HoldCard } = await import('./HoldCard.tsx');
const { HoldForm } = await import('./HoldForm.tsx');
const m = await import('./model.ts');
const { retentionTargetOf } = await import('../../pages/cs-inbox/model/inquiry-retention.ts');

const raw = (over = {}) => ({ holdId: 'h1', targetKind: 'ORDER', targetId: 't1', reason: 'DISPUTE', documentRef: '2026가합1', note: '소송 중', status: 'ACTIVE', createdBy: 'a', createdAt: '2026-12-25T00:00:00Z', overdue: false, releaseRequestedBy: null, releaseRequestedAt: null, releaseNote: null, releaseConfirmedBy: null, endedAt: null, ...over });
const card = (over, viewer = {}) => renderToString(createElement(HoldCard, { hold: m.holdOf(raw(over)), viewer: { accountId: 'me', role: 'cs_agent', phone: false, ...viewer }, busy: false, onRequest: () => undefined, onConfirm: () => undefined }));

test('V-T32 보전 화면 ① 모르는 상태가 섞인 목록은 읽지 못한 것으로 본다. 줄을 버려 보전하지 않는 것처럼 보이지 않는다', () => {
  assert.equal(m.holdPageOf({ items: [raw()], nextCursor: null }).items.length, 1);
  assert.equal(m.holdPageOf({ items: [raw(), raw({ status: 'NEW' })], nextCursor: null }), null);
  assert.equal(m.holdPageOf({}), null);
});

test('V-T32 보전 화면 ② 풀기 요청은 걸린 표시에만, 확인은 요청하지 않은 commander·cs_lead에게만 보인다', () => {
  assert.match(card({}), /풀기 요청/);
  assert.doesNotMatch(card({}, { role: 'viewer' }), /<button/);
  assert.doesNotMatch(card({}, { phone: true }), /<button/);
  const waiting = { status: 'RELEASE_REQUESTED', releaseRequestedBy: 'other', releaseNote: '판결 확정' };
  assert.match(card(waiting, { role: 'cs_lead' }), /풀기 확인/);
  assert.match(card(waiting, { role: 'commander' }), /풀기 확인/);
  for (const role of ['cs_agent', 'operator']) assert.doesNotMatch(card(waiting, { role }), /<button/);
  assert.doesNotMatch(card({ ...waiting, releaseRequestedBy: 'me' }, { role: 'cs_lead' }), /<button/);
  assert.match(textOf(card(waiting, { role: 'cs_lead' })), /판결 확정.*지워집니다/);
});

test('V-T32 보전 화면 ③ 아직 걸리지 않은 표시와 1년이 지난 표시를 분명히 말한다', () => {
  assert.match(textOf(card({ status: 'SETTING' })), /아직 걸리지 않았습니다/);
  assert.doesNotMatch(card({ status: 'SETTING' }), /<button/);
  assert.match(textOf(card({ overdue: true })), /1년이 지났습니다/);
});

test('V-T32 보전 화면 ④ 번호·사유·근거 문서·까닭이 다 있어야 보내고, 대상을 아는 화면에서는 번호를 묻지 않는다', () => {
  const full = { targetKind: 'ORDER', targetRef: 'M123', reason: 'DISPUTE', documentRef: '2026가합1', note: '소송 중' };
  assert.equal(m.draftIssue(full), null);
  for (const over of [{ targetRef: ' ' }, { targetRef: 'a b' }, { reason: '' }, { documentRef: ' ' }, { note: '' }]) assert.equal(typeof m.draftIssue({ ...full, ...over }), 'string', JSON.stringify(over));
  const form = (target) => renderToString(createElement(HoldForm, { ...(target ? { target } : {}), busy: false, onSubmit: () => undefined }));
  assert.match(form(), /예매번호나 주문 ID/);
  assert.doesNotMatch(form({ kind: 'ORDER', id: 't1' }), /예매번호나 주문 ID/);
});

test('V-T32 보전 화면 ⑤ 이미 지운 기록·본인 확인·닿지 못한 서비스를 다른 말로 알리고, 부정 예매 소명에는 패널을 두지 않는다', () => {
  const say = (type) => m.holdProblemText({ status: 409, type: `https://errors.peaket.dev/${type}` });
  assert.match(say('retention-hold-target-erased'), /이미 지운/);
  assert.match(say('retention-hold-self-release'), /다른 담당자/);
  assert.match(say('retention-hold-unavailable'), /다시 보냅니다/);
  assert.match(m.holdProblemText({ status: 404, type: 'not-found' }), /찾을 수 없습니다/);
  const targetRef = '0194f065-0000-7000-8000-0000000000a1';
  assert.deepEqual(retentionTargetOf({ kind: 'APPEAL', category: 'RECLAIM', targetRef }), { kind: 'APPEAL', id: targetRef });
  assert.equal(retentionTargetOf({ kind: 'APPEAL', category: 'FRAUD_CASE', targetRef }), null);
  assert.equal(retentionTargetOf({ kind: 'INQUIRY', category: 'OTHER', targetRef }), null);
});

test('V-T32 보전 화면 ⑧ 회차 단위 대상은 모든 관객의 기록이 남는다고 걸기 전과 건 뒤에 말한다', () => {
  assert.match(textOf(card({ targetKind: 'ENTRY_RECORD' })), /회차 전체의 입장 기록.*모든 관객/);
  assert.doesNotMatch(textOf(card({})), /모든 관객/);
  for (const targetKind of ['ENTRY_RECORD', 'DATA_REQUEST', 'NOTICE']) assert.match(m.draftIssue({ targetKind, targetRef: '', reason: 'DISPUTE', documentRef: 'a', note: 'b' }), /ID/);
});
