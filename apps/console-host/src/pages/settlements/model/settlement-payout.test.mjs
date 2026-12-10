// J-T32 ⑤~⑦ SCR-049 미수금 단추의 순수 모델 시험(F-07-15-scr049, settlement §7·§13, d5 §7.10·§9.2, ADR-0448).
// 구현 전에는 새 함수(receivableActions·receivableDueAt·receivableFormError·receivableResult·receivableProblem·receivableKeyAfter)가
// 없어 TypeError로 실패한다. 가져오기 실패가 아니라 부르는 자리에서 실패해야 한다(계획 §4.2).
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../../dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

// register 뒤에 읽어야 board.test.resolve.mjs가 api-client 원본 .ts 안의 확장자 없는 가져오기를 푼다.
const { ApiError } = await import('@peaket/api-client');
const model = await import('./settlement-payout.ts');

/** 미수금 한 줄. 칸 이름은 model/settlement-payout.ts `ReceivableRow`와 openapi `Receivable`을 따른다 */
const row = (over = {}) => ({
  receivableId: 'rec-1',
  promoterId: 'promoter-1',
  pg: 'TOSS',
  cause: 'REFUND_AFTER_PAYOUT',
  amount: 500_000,
  remaining: 445_000,
  status: 'OPEN',
  createdAt: '2026-11-01T00:00:00.000Z',
  ...over,
});

const NOW = new Date('2026-12-09T00:00:00.000Z');
const PAST = '2026-11-01T00:00:00.000Z';
const DUE_SOON = '2026-12-01T00:00:00.000Z';

const LABELS = {
  GUARANTEE: '보증으로 충당',
  BILLING: '청구',
  COLLECTION: '회수 기록',
  WRITE_OFF: '손실 처리',
};

test('J-T32 ⑤ OPEN은 보증으로 충당·청구, BILLED는 회수 기록·손실 처리, 끝난 미수금은 단추가 없다', () => {
  const cases = [
    ['OPEN', 445_000, ['GUARANTEE', 'BILLING']],
    ['BILLED', 445_000, ['COLLECTION', 'WRITE_OFF']],
    ['OFFSET', 445_000, []],
    ['GUARANTEE', 445_000, []],
    ['CLOSED', 445_000, []],
    ['WRITTEN_OFF', 445_000, []],
    ['SOMETHING_NEW', 445_000, []],
  ];
  for (const [status, remaining, kinds] of cases) {
    const r = row({ status, remaining });
    const first = model.receivableActions(r, 'commander', NOW);
    const second = model.receivableActions(r, 'commander', NOW);
    assert.deepEqual(
      first.map((v) => ({ kind: v.kind, label: v.label })),
      kinds.map((kind) => ({ kind, label: LABELS[kind] })),
      `${status} 동작이 d5 §7.10과 다르다`,
    );
    assert.deepEqual(second, first, `${status}를 두 번째 불러도 같아야 한다`);
  }

  // 남은 금액이 0인 OPEN은 끝난 줄과 같이 동작이 없다.
  assert.deepEqual(model.receivableActions(row({ status: 'OPEN', remaining: 0 }), 'commander', NOW), []);
});

test('J-T32 ⑤ 발생 유예 전 OPEN 단추는 비활성과 청구할 수 있는 날을 보이고, 발생일이 없거나 틀리면 켜 둔다', () => {
  const createdAt = '2026-11-09T12:00:00.000Z';
  const dueIso = '2026-12-09T12:00:00.000Z';
  const due = model.receivableDueAt(createdAt);
  assert.ok(due instanceof Date, 'receivableDueAt이 Date를 주지 않는다');
  assert.equal(due.toISOString(), dueIso, '유예는 발생 30일이다(settlement §7)');
  for (const bad of [undefined, '', 'not-a-date']) {
    assert.equal(model.receivableDueAt(bad), null, `${String(bad)}는 유예를 셈하지 않는다`);
  }

  // 경계: 유예 1ms 전은 막고, 정각은 연다.
  const justBefore = new Date(Date.parse(dueIso) - 1);
  const early = model.receivableActions(row({ createdAt }), 'commander', justBefore);
  assert.deepEqual(early.map((v) => v.kind), ['GUARANTEE', 'BILLING']);
  for (const view of early) {
    assert.equal(view.disabled, true, `${view.kind}가 유예 전에 켜져 있다`);
    assert.equal(view.reason, 'not-due');
    assert.equal(Date.parse(view.dueAt), Date.parse(dueIso), `${view.kind}의 청구할 수 있는 날이 틀리다`);
  }

  const onDue = model.receivableActions(row({ createdAt }), 'commander', new Date(dueIso));
  for (const view of onDue) {
    assert.equal(view.disabled, false, `${view.kind}가 유예 정각에 막혀 있다`);
    assert.equal(view.reason, null);
    assert.equal(view.dueAt, null);
  }

  // 발생일이 없거나 틀리면 유예를 판정하지 않고 켜 둔다(ADR-0448 A3, d5 §7.10 '없으면 단추를 켜 두고 409 문구').
  for (const bad of [undefined, '', 'not-a-date']) {
    for (const view of model.receivableActions(row({ createdAt: bad }), 'commander', justBefore)) {
      assert.equal(view.disabled, false, `createdAt=${String(bad)}일 때 ${view.kind}가 막혀 있다`);
      assert.equal(view.reason, null);
      assert.equal(view.dueAt, null);
    }
  }

  // 발생일은 KST 날짜로 보인다. 2026-12-08T15:30Z는 KST 12월 9일 00:30이다.
  assert.match(model.formatDayKst('2026-12-08T15:30:00.000Z'), /2026[^\d]{1,3}12[^\d]{1,3}9/);
  assert.match(model.formatDayKst('2026-12-08T14:59:59.999Z'), /2026[^\d]{1,3}12[^\d]{1,3}8/);
});

test('J-T32 ⑤ viewer·operator에게 네 단추는 숨기지 않고 비활성과 commander 이유를 보인다', () => {
  for (const role of ['viewer', 'operator', 'cs_agent', 'cs_lead', undefined, null]) {
    for (const status of ['OPEN', 'BILLED']) {
      const views = model.receivableActions(row({ status, createdAt: PAST }), role, NOW);
      assert.equal(views.length, 2, `${String(role)} ${status} 단추를 숨겼다`);
      for (const view of views) {
        assert.equal(view.disabled, true, `${String(role)} ${view.kind}가 켜져 있다`);
        assert.equal(view.reason, 'role');
      }
    }
    // 권한 이유가 유예 이유보다 먼저다.
    const dueViews = model.receivableActions(row({ createdAt: DUE_SOON }), role, NOW);
    for (const view of dueViews) assert.equal(view.reason, 'role', `${String(role)}에서 유예 이유가 권한 이유를 가린다`);
  }

  // 실행 문구는 d5 §7.10·§9.2 그대로다.
  const commanderOpen = model.receivableActions(row({ createdAt: PAST }), 'commander', NOW);
  assert.deepEqual(commanderOpen.map((v) => v.kind), ['GUARANTEE', 'BILLING']);
  for (const view of commanderOpen) assert.equal(view.disabled, false);
  const commanderBilled = model.receivableActions(row({ status: 'BILLED', createdAt: PAST }), 'commander', NOW);
  assert.deepEqual(commanderBilled.map((v) => v.kind), ['COLLECTION', 'WRITE_OFF']);
  for (const view of commanderBilled) assert.equal(view.disabled, false);

  const viewer = model.receivableActions(row({ status: 'BILLED', createdAt: PAST }), 'viewer', NOW);
  assert.equal(viewer.length, 2);
  for (const view of viewer) assert.equal(view.reason, 'role');
});

test('J-T32 ⑥ 회수 금액은 1원~남은 금액, 사유는 1~2,000자 밖이면 칸 오류를 돌려준다', () => {
  const amountText = '회수 금액은 1원부터 남은 금액까지입니다';
  const reasonText = '사유를 1~2,000자로 적어 주세요';
  const remaining = 500_000;
  const form = (over = {}) => ({ reason: '회수 사유', amount: '1', ...over });
  const amountError = { field: 'amount', text: amountText };
  const reasonError = { field: 'reason', text: reasonText };

  for (const amount of ['', '0', String(remaining + 1), '1.5']) {
    assert.deepEqual(model.receivableFormError('COLLECTION', remaining, form({ amount })), amountError, `금액 '${amount}'`);
  }
  for (const amount of ['1', String(remaining), '1,000']) {
    assert.equal(model.receivableFormError('COLLECTION', remaining, form({ amount })), null, `금액 '${amount}'`);
  }

  // 회수일 때만 금액을 본다.
  for (const kind of ['GUARANTEE', 'BILLING', 'WRITE_OFF']) {
    assert.equal(model.receivableFormError(kind, remaining, form({ amount: '' })), null, `${kind}가 금액을 본다`);
  }

  for (const reason of ['', '   ']) {
    assert.deepEqual(model.receivableFormError('COLLECTION', remaining, form({ reason })), reasonError, `사유 '${reason}'`);
  }
  assert.equal(model.receivableFormError('COLLECTION', remaining, form({ reason: '가' })), null, '1자는 받는다');
  assert.equal(model.receivableFormError('COLLECTION', remaining, form({ reason: '  사유  ' })), null, '앞뒤 공백은 trim한다');
  assert.equal(model.receivableFormError('COLLECTION', remaining, form({ reason: '가'.repeat(2_000) })), null, '2,000자는 받는다');
  assert.deepEqual(model.receivableFormError('COLLECTION', remaining, form({ reason: '가'.repeat(2_001) })), reasonError, '2,001자는 거른다');

  // 요청 본문: 보증·청구·손실은 trim한 사유만, 회수는 쉼표를 뺀 정수 금액과 trim한 사유를 보낸다(계획 §3.2·§3.3).
  const bodyForm = { reason: '  회수 사유  ', amount: '1,000' };
  assert.deepEqual(model.receivableBody('GUARANTEE', bodyForm), { reason: '회수 사유' }, '보증 본문');
  assert.deepEqual(model.receivableBody('BILLING', bodyForm), { reason: '회수 사유' }, '청구 본문');
  assert.deepEqual(model.receivableBody('WRITE_OFF', bodyForm), { reason: '회수 사유' }, '손실 본문');
  assert.deepEqual(model.receivableBody('COLLECTION', bodyForm), { amount: 1_000, reason: '회수 사유' }, '회수 본문');
});

test('J-T32 ⑥ 성공 응답은 그 줄의 남은 금액·단계를 바꾸고 동작별 알림 글을 만든다', () => {
  const base = row({ remaining: 445_000, status: 'OPEN' });
  const cases = [
    ['GUARANTEE', { collection: { amount: 120_000 }, receivable: { remaining: 325_000, status: 'OPEN' } }, 325_000, 'OPEN', '보증으로 ₩120,000을 충당했습니다'],
    ['BILLING', { amount: 445_000, remainingAfter: 445_000, receivable: { remaining: 445_000, status: 'BILLED' } }, 445_000, 'BILLED', '청구했습니다'],
    ['COLLECTION', { amount: 100_000, remainingAfter: 345_000, receivable: { remaining: 345_000, status: 'BILLED' } }, 345_000, 'BILLED', '₩100,000을 회수로 기록했습니다'],
    ['WRITE_OFF', { amount: 445_000, remainingAfter: 0, receivable: { remaining: 0, status: 'WRITTEN_OFF' } }, 0, 'WRITTEN_OFF', '손실로 처리했습니다'],
  ];
  for (const [kind, data, remaining, status, notice] of cases) {
    const result = model.receivableResult(kind, base, data);
    assert.ok(result, `${kind} 응답을 읽지 못했다`);
    assert.equal(result.notice, notice, `${kind} 알림 글이 d5 §7.10과 다르다`);
    assert.deepEqual(result.row, { ...base, remaining, status }, `${kind}가 그 줄의 남은 금액·단계를 다시 그리지 않는다`);
    // 발생일·원인·파트너는 응답에 없어도 그대로 둔다.
    assert.equal(result.row.createdAt, base.createdAt);
    assert.equal(result.row.cause, base.cause);
    assert.equal(result.row.promoterId, base.promoterId);
  }

  // 보증은 남은 금액이 0이면 CLOSED, 남으면 OPEN이다(payment-svc collectGuarantee).
  // 동작 종류(GUARANTEE)를 상태로 옮겨 적으면 안 된다.
  const fullBase = row({ remaining: 120_000, status: 'OPEN' });
  const full = model.receivableResult('GUARANTEE', fullBase, {
    collection: { amount: 120_000 },
    receivable: { remaining: 0, status: 'CLOSED' },
  });
  assert.ok(full, '전액 보증 응답을 읽지 못했다');
  assert.deepEqual(full.row, { ...fullBase, remaining: 0, status: 'CLOSED' }, '전액 보증이 줄을 CLOSED로 닫지 않는다');
  assert.equal(full.notice, '보증으로 ₩120,000을 충당했습니다');

  // 응답 모양이 틀리면 null이다(페이지는 목록을 다시 읽는다).
  for (const broken of [null, {}, { receivable: {} }, { receivable: { remaining: 10 } }, { receivable: { remaining: '10', status: 'BILLED' } }]) {
    assert.equal(model.receivableResult('BILLING', base, broken), null, `${JSON.stringify(broken)}를 읽어 버렸다`);
  }
});

test('J-T32 ⑥ 같은 내용의 다시 시도는 같은 멱등 키를 쓰고 끝난 시도·키 재사용 422 뒤에는 새 키를 쓴다', () => {
  const keep = [
    { status: 0 },
    { status: 503, type: 'payout-dependency-unavailable' },
    { status: 403, type: 'reauth-required' },
    { status: 422, type: 'invalid-receivable-amount' },
    { status: 422, type: 'invalid-receivable-action' },
  ];
  for (const attempt of keep) {
    assert.equal(model.receivableKeyAfter('key-1', attempt), 'key-1', `${JSON.stringify(attempt)}에서 키를 버렸다`);
  }

  const fresh = [
    { status: 200 },
    { status: 409, type: 'receivable-billing-not-due' },
    { status: 403, type: 'approval-role-required' },
    { status: 404, type: 'not-found' },
    { status: 422, type: 'idempotency-key-reused' },
  ];
  for (const attempt of fresh) {
    assert.equal(model.receivableKeyAfter('key-1', attempt), null, `${JSON.stringify(attempt)}에서 같은 키를 남겼다`);
  }
});

test('J-T32 ⑦ 409·422·403·503 오류마다 d5 §9.2 문구와 다시 읽기·닫기·초점을 정한다', () => {
  const apiError = (status, type, title = '요청을 처리하지 못했습니다') =>
    new ApiError(status, { type: `https://peaket.example/problems/${type}`, title, status }, null);

  const notOpen = '열린 미수금이 아닙니다. 목록을 다시 불러왔습니다';
  const notBilled = '청구된 미수금이 아닙니다. 목록을 다시 불러왔습니다';
  const dueLater = '발생 30일이 지나야 할 수 있습니다';
  const cases409 = [
    ['receivable-billing-not-due', dueLater],
    ['guarantee-not-due', dueLater],
    ['receivable-not-open', notOpen],
    ['guarantee-not-open', notOpen],
    ['receivable-not-billed', notBilled],
    ['guarantee-capacity-exhausted', '계약 보증 한도를 모두 썼습니다. 청구로 넘어갈 수 있습니다'],
    ['guarantee-contract-missing', '지금 계약 조건이 없어 보증으로 충당할 수 없습니다'],
  ];
  for (const [type, text] of cases409) {
    assert.deepEqual(
      model.receivableProblem(apiError(409, type)),
      { text, reload: true, close: true, focus: null },
      `409 ${type}`,
    );
  }

  assert.deepEqual(
    model.receivableProblem(apiError(422, 'invalid-receivable-amount')),
    { text: '회수 금액은 1원부터 남은 금액까지입니다', reload: false, close: false, focus: 'amount' },
  );
  assert.deepEqual(
    model.receivableProblem(apiError(422, 'invalid-receivable-action')),
    { text: '사유를 1~2,000자로 적어 주세요', reload: false, close: false, focus: 'reason' },
  );
  assert.deepEqual(
    model.receivableProblem(apiError(422, 'idempotency-key-reused')),
    {
      text: '같은 요청 번호로 다른 내용을 보냈습니다. 대화상자를 닫고 다시 열어 주세요',
      reload: false,
      close: true,
      focus: null,
    },
  );

  assert.deepEqual(
    model.receivableProblem(apiError(403, 'reauth-required')),
    { text: '다시 인증해 주세요', reload: false, close: false, focus: null },
  );
  // commander가 아닌 403의 close는 정본이 정하지 않는다(닫아도 되고 남겨도 된다). 글·다시 읽기·초점만 정본을 따른다.
  const role = model.receivableProblem(apiError(403, 'approval-role-required'));
  assert.equal(role.text, '미수금 보증 충당·청구·회수·손실은 commander가 합니다');
  assert.equal(role.reload, false);
  assert.equal(role.focus, null);
  assert.equal(typeof role.close, 'boolean');
  assert.deepEqual(
    model.receivableProblem(apiError(503, 'payout-dependency-unavailable')),
    {
      text: '정산 서버에 잠시 닿지 못했습니다. 같은 대화상자에서 다시 시도해 주세요',
      reload: false,
      close: false,
      focus: null,
    },
  );

  // 모르는 오류는 서버 제목으로 알린다. close는 정본이 정하지 않아 모양만 본다.
  const unknown = model.receivableProblem(apiError(500, 'internal-error', '일시적인 오류입니다'));
  assert.equal(unknown.text, '일시적인 오류입니다');
  assert.equal(unknown.reload, false);
  assert.equal(unknown.focus, null);
  assert.equal(typeof unknown.close, 'boolean');
});

test('F07P ⑤ 콘솔 모델은 파트너 이름을 다듬어 담고 없으면 파트너 ID로 대신 보인다', () => {
  // 이름이 있으면 이름, null·없음이면 promoterId다. 표와 대화상자가 같은 함수를 쓴다(계획 §3.4).
  assert.equal(model.receivablePartnerLabel(row({ promoterName: '피켓 공연' })), '피켓 공연', '이름이 있는데 ID를 보인다');
  assert.equal(model.receivablePartnerLabel(row({ promoterName: null })), 'promoter-1', 'null인데 promoterId로 대신하지 않는다');
  assert.equal(model.receivablePartnerLabel(row({ promoterName: undefined })), 'promoter-1', '칸이 없는데 promoterId로 대신하지 않는다');

  // mapReceivable은 문자열이면 trim하고, 빈 문자열·공백·없음·비문자열은 null이다.
  assert.equal(model.mapReceivable(row({ promoterName: '  피켓 공연  ' })).promoterName, '피켓 공연', '앞뒤 공백을 지우지 않았다');
  for (const value of ['', '   ', null, undefined, 42, true, { legalName: '피켓 공연' }, ['피켓 공연']]) {
    assert.equal(model.mapReceivable(row({ promoterName: value })).promoterName, null, `promoterName=${JSON.stringify(value) ?? 'undefined'}`);
  }
  // 옛 응답(칸 없음)도 null이다.
  assert.equal(model.mapReceivable(row()).promoterName, null, '칸이 없는데 null로 읽지 않는다');

  // 동작 성공 결과는 그 줄을 복사해 쓰므로 이름이 그대로 남는다(§3.4).
  const base = row({ promoterName: '피켓 공연', remaining: 445_000, status: 'OPEN' });
  const result = model.receivableResult('BILLING', base, { amount: 445_000, remainingAfter: 445_000, receivable: { remaining: 445_000, status: 'BILLED' } });
  assert.ok(result, '청구 응답을 읽지 못했다');
  assert.equal(result.row.promoterName, '피켓 공연', '동작 결과가 파트너 이름을 지웠다');
  assert.equal(result.row.promoterId, 'promoter-1');
});

test('F07C ⑥ 콘솔 모델은 다음 쪽을 이어 붙이며 같은 미수금을 두 번 그리지 않고 같은 커서 반복을 멈춘다', () => {
  const first = row({ receivableId: 'rec-1', remaining: 111_000 });
  const current = [first];

  // 겹치는 receivableId는 지금 그린 줄을 그대로 두고, 새 줄만 뒤에 붙인다.
  const page = {
    items: [
      row({ receivableId: 'rec-1', remaining: 999_000 }),
      row({ receivableId: 'rec-2', promoterId: 'promoter-2', createdAt: '2026-11-02T00:00:00.000Z' }),
      row({ receivableId: 'rec-2', promoterId: 'promoter-2' }),
      row({ receivableId: 'rec-3', promoterId: 'promoter-3', status: 'BILLED' }),
    ],
    nextCursor: 'c2',
  };
  const appended = model.appendReceivablePage(current, page, null);
  assert.deepEqual(appended.rows.map((r) => r.receivableId), ['rec-1', 'rec-2', 'rec-3'], '겹치거나 같은 쪽에 두 번 온 미수금을 한 번만 그리지 않았다');
  assert.equal(appended.rows[0], first, '이미 그린 줄을 새 쪽 값으로 바꿨다');
  assert.equal(appended.rows[1].createdAt, '2026-11-02T00:00:00.000Z');
  assert.equal(appended.rows[2].status, 'BILLED');
  assert.equal(appended.nextCursor, 'c2');
  assert.equal(appended.repeated, false);
  assert.deepEqual(current, [first], '이어 붙이기가 지금 목록을 바꿨다');
  assert.equal(current.length, 1);

  // nextCursor의 null·빈 문자열·없음·문자열 아닌 값은 모두 null이다(끝을 항목 수로 판정하지 않는다).
  for (const nextCursor of [null, '', undefined, 7]) {
    const end = model.appendReceivablePage(current, { items: [], nextCursor }, null);
    assert.equal(end.nextCursor, null, `nextCursor=${String(nextCursor)}를 null로 닫지 않았다`);
    assert.equal(end.repeated, false);
    assert.deepEqual(end.rows, current);
  }

  // 방금 보낸 커서와 같은 nextCursor가 오면 더 부를 수 없게 repeated로 알린다(guidelines §3, 계획 §3.5).
  const repeated = model.appendReceivablePage(current, { items: [], nextCursor: 'c1' }, 'c1');
  assert.equal(repeated.repeated, true, '같은 커서 반복을 멈추지 않았다');
  assert.deepEqual(repeated.rows, current, '같은 커서 반복인데 목록을 바꿨다');

  // 다른 커서면 계속 읽는다.
  const next = model.appendReceivablePage(current, { items: [row({ receivableId: 'rec-2' })], nextCursor: 'c3' }, 'c2');
  assert.equal(next.repeated, false);
  assert.equal(next.nextCursor, 'c3');
});
