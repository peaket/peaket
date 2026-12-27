// SCR-046 정산서 수기 조정 요청을 진짜 연결 화면에서 눌러 본다(F-06-3 S3, GAT-290, settlement §4.3·§9).
// 읽은 정산서의 금액으로만 보내는지, 정산서를 바꿨을 때 지우는 것과 남기는 것, 초점, 멱등 키를 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, offline, ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const briefPath = (id) => `/v1/ops/settlements/${id}/approval-brief`;
const adjustPath = (id) => `/v1/ops/settlements/${id}/adjustments`;
const brief = (over = {}) => ({ statementId: 'st-1', status: 'CONFIRMED', grossAmount: 100_000, refundAmount: 1_000, commissionAmount: 9_000, commissionVat: 900, offsetAmount: 0, payoutAmount: 89_100, ...over });
const accepted = done(202, { approvalId: 'ap-new', kind: 'SETTLEMENT_ADJUSTMENT', status: 'PENDING_APPROVAL' });

async function openForm(t, routes = {}, wide = true) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'cs_lead', displayName: '도윤', designations: [] }),
    [`GET ${LIST}`]: ok({ items: [], nextCursor: null }),
    [`GET ${briefPath('st-1')}`]: ok(brief()),
    [`GET ${briefPath('st-2')}`]: ok(brief({ statementId: 'st-2', payoutAmount: 70_000 })),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: 'pages/cs-approvals/index.ts', name: 'ConnectedPage', url: '/cs/approvals', wide });
  await s.until(() => s.text().includes('정산서 수기 조정'), '양식');
  const box = (label) => {
    const field = s.all((n) => n.tag === 'label').find((n) => n.querySelector('span')?.children.join('') === label);
    assert.ok(field, `[${label}] 칸이 없다`);
    return field.querySelectorAll('input,select,textarea')[0];
  };
  return Object.assign(s, {
    box,
    read: async (id) => {
      await s.change(box('정산서 ID'), id);
      await s.click(s.button('불러오기'));
    },
    write: async (amount = '-1,500', note = ' 원장을 다시 셌다 ') => {
      await s.change(box('금액(±)'), amount);
      await s.change(box('근거 메모'), note);
    },
    sent: (id = 'st-1') => server.calls.filter((c) => c.method === 'POST' && c.path === adjustPath(id)).map((c) => ({ body: JSON.parse(c.body), key: c.headers['idempotency-key'] })),
    canSend: () => s.button('조정 요청').props.disabled === false,
  });
}

test('F-06-3 S3 ① 읽은 정산서에만 조정을 한 번 보내고, 만든 뒤에는 단추를 잠그고 목록을 다시 읽는다', async (t) => {
  const sending = held(accepted);
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: sending });
  const lists = s.server.count('GET', LIST);
  assert.equal(s.canSend(), false);
  await s.read(' st-1 ');
  assert.deepEqual(s.all((n) => n.tag === 'td').map((n) => n.children.join('')), ['100,000원', '1,000원', '9,000원', '900원', '0원', '89,100원']);
  await s.write();
  await s.change(s.box('사유'), 'AGREED_DEDUCTION');
  await s.click(s.button('조정 요청'));
  assert.equal(s.canSend(), false);
  sending.release();
  await s.until(() => s.text().includes('조정 요청을 만들었습니다. commander가 승인하면 적용됩니다.'), '알림');
  await s.settle();
  assert.deepEqual(s.sent().map((x) => x.body), [{ amount: -1_500, reasonCode: 'AGREED_DEDUCTION', evidenceNote: '원장을 다시 셌다' }]);
  assert.deepEqual([s.canSend(), s.buttons('상세 열기').length, s.server.count('GET', LIST)], [false, 1, lists + 1]);
});

test('F-06-3 S3 ② 정산서 ID를 바꾸면 앞 정산서의 금액·결과를 지우고 다시 읽을 때까지 잠그며, 적던 금액·메모는 남긴다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: accepted, [`POST ${adjustPath('st-2')}`]: accepted });
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  await s.change(s.box('정산서 ID'), 'st-2');
  assert.deepEqual([s.all((n) => n.tag === 'td').length, s.canSend(), s.buttons('상세 열기').length, s.text().includes('조정 요청을 만들었습니다')], [0, false, 0, false]);
  assert.deepEqual([s.box('금액(±)').value, s.box('근거 메모').value], ['-1,500', ' 원장을 다시 셌다 ']);
  await s.click(s.button('불러오기'));
  assert.ok(s.text().includes('70,000원'));
  await s.click(s.button('조정 요청'));
  assert.equal(s.sent('st-2').length, 1);
  assert.notEqual(s.sent('st-1')[0].key, s.sent('st-2')[0].key);
});

test('F-06-3 S3 ③ 같은 정산서를 다시 누르면 다시 읽지 않고, 늦게 온 앞 정산서의 금액은 보이지 않는다', async (t) => {
  const late = held(ok(brief()));
  const s = await openForm(t, { [`GET ${briefPath('st-1')}`]: late });
  await s.read('st-1');
  assert.ok(s.text().includes('정산서를 불러오는 중…'));
  assert.equal(s.button('불러오기').props.disabled, true);
  await s.read('st-2');
  late.release();
  await s.settle();
  assert.deepEqual([s.text().includes('70,000원'), s.text().includes('89,100원')], [true, false]);
  await s.click(s.button('불러오기'));
  assert.equal(s.server.count('GET', briefPath('st-2')), 1);
});

test('F-06-3 S3 ④ 빈 정산서 ID는 묻지 않고 그 칸에 초점을 둔다', async (t) => {
  const s = await openForm(t);
  await s.read('  ');
  assert.ok(s.alerts().includes('정산서 ID를 1~64자로 넣어 주세요'));
  assert.equal(s.focused(), s.box('정산서 ID'));
  assert.equal(s.server.calls.filter((c) => c.path.includes('/settlements/')).length, 0);
});

test('F-06-3 S3 ⑤ 읽지 못한 정산서는 까닭과 [다시 불러오기]를 보이고, 다시 읽으면 보낼 수 있다', async (t) => {
  for (const [name, answer, text] of [['없음', status(404, 'not-found'), '정산서를 찾지 못했습니다. 정산서 ID를 확인해 주세요'], ['다른 정산서', ok(brief({ statementId: 'st-9' })), '정산서 금액 항목을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요']]) {
    await t.test(name, async (t1) => {
      const s = await openForm(t1, { [`GET ${briefPath('st-1')}`]: answer });
      await s.read('st-1');
      assert.ok(s.alerts().includes(text));
      assert.equal(s.canSend(), false);
      s.server.routes[`GET ${briefPath('st-1')}`] = ok(brief());
      await s.click(s.button('[다시 불러오기]'));
      assert.deepEqual([s.alerts(), s.canSend()], ['', true]);
    });
  }
});

test('F-06-3 S3 ⑥ 조정할 수 없는 상태는 까닭을 단추에 잇고 보내지 않는다', async (t) => {
  const s = await openForm(t, { [`GET ${briefPath('st-1')}`]: ok(brief({ status: 'PAID' })) });
  await s.read('st-1');
  assert.equal(s.described(s.button('조정 요청')), '지급을 요청한 정산서는 조정할 수 없습니다');
  assert.equal(s.canSend(), false);
  await s.write();
  s.button('조정 요청').props.onClick();
  await s.settle();
  assert.deepEqual(s.sent(), []);
});

test('F-06-3 S3 ⑦ 틀린 금액·빈 메모는 보내지 않고 그 칸에 초점을 둔다', async (t) => {
  const s = await openForm(t);
  await s.read('st-1');
  await s.write('0', '메모');
  await s.click(s.button('조정 요청'));
  assert.equal(s.alerts(), '금액은 0이 아닌 정수(안전 정수)로 적어 주세요');
  assert.equal(s.focused(), s.box('금액(±)'));
  await s.write('1000', '  ');
  await s.click(s.button('조정 요청'));
  assert.equal(s.alerts(), '근거 메모를 1~2,000자로 적어 주세요');
  assert.equal(s.focused(), s.box('근거 메모'));
  await s.change(s.box('근거 메모'), '가'.repeat(2_001));
  assert.equal(s.box('근거 메모').value.length, 2_000);
  assert.deepEqual(s.sent(), []);
});

test('F-06-3 S3 ⑧ 5xx 뒤 같은 초안은 같은 멱등 키로, 고친 초안은 새 키로 보낸다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: status(500) });
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  assert.equal(s.alerts(), '조정 요청을 처리하지 못했습니다. 다시 확인해 주세요');
  s.server.routes[`POST ${adjustPath('st-1')}`] = status(503, 'settlement-dependency-unavailable');
  await s.click(s.button('조정 요청'));
  assert.equal(s.alerts(), '정산 서비스에 연결하지 못했습니다. 잠시 뒤 같은 요청으로 다시 시도해 주세요');
  await s.write('-1,600');
  s.server.routes[`POST ${adjustPath('st-1')}`] = accepted;
  await s.click(s.button('조정 요청'));
  const [first, again, other] = s.sent().map((x) => x.key);
  assert.equal(first, again);
  assert.notEqual(first, other);
  assert.equal(s.server.count('GET', briefPath('st-1')), 1);
});

test('F-06-3 S3 ⑨ 서버의 정산서 상태가 바뀌었으면(409) 정산서를 다시 읽어 그 상태로 막는다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: status(409, 'settlement-adjustment-not-allowed') });
  await s.read('st-1');
  await s.write();
  s.server.routes[`GET ${briefPath('st-1')}`] = ok(brief({ status: 'SCHEDULED' }));
  await s.click(s.button('조정 요청'));
  await s.settle();
  assert.equal(s.server.count('GET', briefPath('st-1')), 2);
  assert.ok(s.text().includes('지급을 요청한 정산서는 조정할 수 없습니다'));
  assert.equal(s.canSend(), false);
});

test('F-06-3 S3 ⑩ 받았다는 답을 읽지 못하면 다시 보내지 못하게 잠그고 목록을 보라고 알린다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: done(202, { approvalId: 'ap-new', kind: 'PAYOUT_BATCH', status: 'PENDING_APPROVAL' }) });
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  assert.equal(s.alerts(), '요청은 접수됐을 수 있습니다. 목록을 새로 고쳐 확인해 주세요.');
  assert.deepEqual([s.canSend(), s.buttons('상세 열기').length], [false, 0]);
});

test('GAT-290 ① 휴대폰에는 양식 대신 안내만 있다', async (t) => {
  const s = await openForm(t, {}, false);
  assert.ok(s.text().includes('정산서 수기 조정 요청은 태블릿이나 데스크톱에서 합니다'));
  assert.equal(s.buttons('불러오기').length, 0);
});

/** st-1의 조정을 보내 놓고 답이 오기 전에 st-2를 읽은 화면 */
async function moveWhileSending(t, answer) {
  const late = held(answer);
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: late });
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  await s.read('st-2');
  late.release();
  await s.until(() => s.canSend(), '늦은 답');
  return s;
}

for (const [name, answer] of [['성공', accepted], ['거절', status(409, 'settlement-adjustment-pending')]]) {
  test(`F-06-3 S3 ⑪ 보내는 동안 정산서를 바꾸면, 늦은 ${name}을 새 정산서의 결과로 알리지 않고 금액을 지우지 않는다`, async (t) => {
    const s = await moveWhileSending(t, answer);
    assert.deepEqual([s.text().includes('조정 요청을 만들었습니다'), s.buttons('상세 열기').length, s.alerts(), s.text().includes('70,000원')], [false, 0, '', true]);
  });
}

test('F-06-3 S3 ⑫ 처리 중인 조정이 있다는 거절(409)의 까닭은 정산서를 다시 읽은 뒤에도 남는다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: status(409, 'settlement-adjustment-pending') });
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  await s.until(() => s.server.count('GET', briefPath('st-1')) === 2 && s.canSend(), '다시 읽기');
  assert.ok(s.alerts().includes('이미 처리 중인 조정이 있습니다'));
});

test('F-06-3 S3 ⑬ 답을 듣지 못하면 처리하지 못했다고 적지 않고 정산서와 승인 목록을 다시 읽는다', async (t) => {
  const s = await openForm(t, { [`POST ${adjustPath('st-1')}`]: offline });
  const lists = s.server.count('GET', LIST);
  await s.read('st-1');
  await s.write();
  await s.click(s.button('조정 요청'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다') && s.server.count('GET', briefPath('st-1')) === 2, '모름');
  assert.ok(s.server.count('GET', LIST) > lists);
});
