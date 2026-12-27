// 회차 취소·연기의 확인 창을 Esc나 바깥 누름으로 닫은 뒤에도 다시 열 수 있다(SCR-044, d5 §6.12). 계획 FEAT-partner-merch-screens-2026-12-23 MS-20.
// 콘솔의 /events/[id]/cancellation을 실제로 연다. 창이 혼자 닫히고 화면이 그것을 모르면 [요청 보내기]를 눌러도 열리지 않는다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, nameOf, ok } from '../../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, dialog, dialogs, fieldName, press, says } from '../../../shared/lib/render.test.auth.mjs';
import { asked, CANCELLATION, DETAIL, detailOf, NOT_REQUESTED, openEvent, R1, select } from '../../../shared/lib/render.test.event.mjs';

const OPEN = '요청 보내기';
const SEND = '취소 요청 보내기';
const POST = `POST /v1/partner/events/${R1}/cancellation`;
const SENT = done(202, { requestId: '0190f3a1-7c2e-7a00-8000-00000000c001', eventId: R1, kind: 'CANCEL', status: 'REQUESTED' });
const BODY = { kind: 'CANCEL', reason: '출연진 부상으로 공연할 수 없습니다', evidenceRef: '진단서 12번', faultOpinion: 'ORGANIZER' };

const only = (found) => {
  assert.equal(found.length, 1);
  return found[0];
};
const kind = (s) => only(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && fieldName(s, n) === '취소'));
const reason = (s) => only(s.shown((n) => n.tag === 'textarea'));
const evidence = (s) => only(s.shown((n) => n.tag === 'input' && /증빙 참조/.test(fieldName(s, n))));
const fault = (s) => select(s, /귀책 의견/);
const typed = (s) => ({ kind: kind(s).props.checked === true ? 'CANCEL' : null, reason: reason(s).value, evidenceRef: evidence(s).value, faultOpinion: fault(s).value });

/** 칸을 모두 적은 화면 */
async function openFilled(t, answer = SENT) {
  const s = await openEvent(t, 'cancellation', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf()), [CANCELLATION(R1)]: NOT_REQUESTED, [POST]: answer } });
  await says(s, '아직 요청이 없습니다');
  await s.check(kind(s));
  await s.change(reason(s), BODY.reason);
  await s.change(evidence(s), BODY.evidenceRef);
  await s.change(fault(s), BODY.faultOpinion);
  assert.deepEqual(typed(s), BODY);
  return s;
}
const CLOSE = { Esc: (s) => s.key('Escape'), '바깥 누름': (s) => s.click(dialog(s).parent) };
const outsideButton = (s) => only(s.shown((n) => n.tag === 'button' && !n.closest('[aria-modal]') && nameOf(n) === OPEN));

for (const [i, [how, close]] of Object.entries(CLOSE).entries()) {
  test(`MS-20 ${'①②'[i]} 확인 창을 ${how}(으)로 닫은 뒤에도 거듭 다시 열린다. 적은 값이 남고, 보내면 요청은 한 번만 간다`, async (t) => {
    const s = await openFilled(t);
    for (let turn = 1; turn <= 2; turn += 1) {
      await s.click(outsideButton(s));
      assert.equal(dialogs(s).length, 1, `${turn}번째로 열리지 않는다`);
      await close(s);
      assert.equal(dialogs(s).length, 0, `${how}(으)로 닫히지 않는다`);
      assert.deepEqual(typed(s), BODY, '창을 닫았더니 적은 값이 바뀌었다');
    }
    assert.deepEqual(s.server.writes(), [], '닫기만 했는데 보냈다');
    await s.click(outsideButton(s));
    assert.equal(dialogs(s).length, 1, '닫은 뒤 다시 열리지 않는다');
    await press(s, SEND, dialog(s));
    await says(s, '요청을 보냈습니다');
    assert.equal(dialogs(s).length, 0);
    assert.equal(asked(s, POST), 1);
    assert.deepEqual(await bodyOf(s.server.calls.find((c) => c.method === 'POST'), 'CreatePartnerEventCancellationBody'), BODY);
  });

  test(`MS-20 ${'③④'[i]} 보내는 중에는 ${how}(으)로 닫히지 않는다. 답이 오면 닫히고 요청은 한 번뿐이다`, async (t) => {
    const answer = held(SENT);
    const s = await openFilled(t, answer);
    await s.click(outsideButton(s));
    await press(s, SEND, dialog(s));
    assert.equal(asked(s, POST), 1);
    for (let turn = 0; turn < 2; turn += 1) {
      await close(s);
      assert.equal(dialogs(s).length, 1, `보내는 중인데 ${how}(으)로 닫혔다`);
    }
    // 창 안의 버튼을 다시 눌러도 한 번이다
    for (const b of s.shown((n) => n.tag === 'button' && dialog(s).contains(n))) await s.click(b);
    assert.equal(dialogs(s).length, 1);
    answer.release();
    await says(s, '요청을 보냈습니다');
    assert.equal(dialogs(s).length, 0);
    assert.equal(asked(s, POST), 1);
    assert.equal(alertsShown(s), '');
  });

  test(`MS-20 ${'⑤⑥'[i]} 보내기에 실패한 뒤 다시 연 창도 ${how}(으)로 닫고 다시 열 수 있다. 다시 보내면 같은 멱등 키다`, async (t) => {
    const s = await openFilled(t, done(500, { type: 'about:blank', title: '오류', status: 500 }));
    await s.click(outsideButton(s));
    await press(s, SEND, dialog(s));
    await s.until(() => alertsShown(s) !== '', '실패');
    if (dialogs(s).length === 0) await s.click(outsideButton(s));
    await close(s);
    assert.equal(dialogs(s).length, 0, '답이 온 뒤에도 닫히지 않는다');
    s.server.routes[POST] = SENT;
    await s.click(outsideButton(s));
    await press(s, SEND, dialog(s));
    await says(s, '요청을 보냈습니다');
    const keys = s.server.calls.filter((c) => c.method === 'POST').map((c) => c.headers['idempotency-key']);
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
  });
}
