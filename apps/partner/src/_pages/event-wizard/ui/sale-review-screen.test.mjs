// 판매 승인 요청 화면의 확인 창과 거절 알림을 눌러 본다(SCR-021 5단계, S-T41 ⑫, 계획 FEAT-partner-wizard-input-2026-12-22 WI-11·WI-17).
// 콘솔 레이아웃 아래에 실제 화면을 열고, 열린 창의 수·서버로 간 요청·초점이 있는 곳을 본다. 규칙과 문구는 model/sale-review-live.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, isOff, nameOf, ok, status, textOf } from '../../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../../shared/lib/render.test.console.mjs';

const ID = '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11';
const PATH = `/v1/partner/productions/${ID}/sale-review`;
const [READ, SEND, CANCEL] = ['GET', 'POST', 'DELETE'].map((method) => `${method} ${PATH}`);
/** 승인된 적이 있고 변경이 반려된 공연: 요청과 변경 취소 버튼이 함께 있다 */
const REVIEW = {
  title: '겨울 연주회', saleReview: 'REJECTED', rejectionReason: '연락처 확인 필요', hasApprovalHistory: true, submittedAt: '2026-12-20T00:00:00Z',
  seller: { legalName: '해오름컴퍼니', representative: '한하늘', address: '서울 마포구', phone: '02-000-0000', email: 'help@haeoreum.example', businessRegNo: '000-00-00000', mailOrderReportNo: '제2026-서울마포-0000호', exemptionBasis: null },
  events: [{ eventId: ID, openAt: '2099-12-10T11:00:00.000Z', startsAt: '2099-12-24T10:00:00.000Z', scale: 'SMALL' }],
};
const FILLED = { 'f-payout-bankCode': '020', 'f-payout-accountNumber': '110-02-003000', 'f-payout-holderName': '한하늘', 'f-wheelchair-confirmed': true };
const byId = (s, id) => s.all((n) => n.id === id)[0];

/** 보낼 수 있게 칸을 채운 화면 */
async function openReview(t, routes = {}) {
  const s = await openConsole(t, { pathname: `/events/${ID}/sale-review`, params: { id: ID }, module: '_pages/event-wizard/index.ts', pick: (m) => m.SaleReviewPage, server: consoleServer({ [READ]: ok(REVIEW), ...routes }) });
  await s.until(() => s.buttons('판매 승인 요청').length === 1 && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '요청 버튼과 내 세션');
  await s.settle();
  for (const [id, value] of Object.entries(FILLED)) await s.change(byId(s, id), value);
  return s;
}
const dialogs = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true');
const inside = (s, name) => {
  const found = dialogs(s).flatMap(flat).filter((n) => n.tag === 'button' && nameOf(n) === name);
  assert.equal(found.length, 1, `창 안에 [${name}] 버튼이 하나가 아니다: ${dialogs(s).map(textOf).join(' / ')}`);
  return found[0];
};
/** 창 밖(화면 아래)의 버튼 */
const outside = (s, name) => s.buttons(name).find((b) => !b.closest('[aria-modal]'));
const escape = (s) => s.key('Escape');
/** 창을 감싼 어두운 바깥 */
const pressOutside = (s) => s.click(dialogs(s)[0].parent);

for (const [n, open, back, send, sending, route, title] of [
  ['①', '판매 승인 요청', '돌아가서 고치기', '판매 승인 요청 보내기', '보내는 중…', SEND, /판매 승인을 요청합니다/],
  ['②', '변경 취소', '닫기', '변경 취소', '취소하는 중…', CANCEL, /변경 요청을 취소합니다/],
]) {
  test(`SA-06 13-${n} S-T41 ⑫ [${open}] 확인 창은 Esc·바깥 누름·[${back}]로 닫은 뒤에도 다시 열리고, 닫는 동안 적은 값이 남으며 아무것도 보내지 않는다`, async (t) => {
    const s = await openReview(t);
    assert.match(s.alerts(), /반려 사유\s*연락처 확인 필요/);
    for (const [how, close] of [['Esc', escape], ['바깥 누름', pressOutside], [back, () => s.click(inside(s, back))], ['Esc 두 번째', escape]]) {
      await s.click(outside(s, open));
      assert.equal(dialogs(s).length, 1, `${how}(으)로 닫기 전에 창이 열리지 않았다`);
      assert.match(textOf(dialogs(s)[0]), title);
      await close(s);
      assert.equal(dialogs(s).length, 0, `${how}(으)로 닫히지 않는다`);
    }
    await s.click(outside(s, open));
    assert.equal(dialogs(s).length, 1, '닫은 뒤 다시 열리지 않는다');
    for (const [id, value] of Object.entries(FILLED).filter(([, v]) => v !== true)) assert.equal(byId(s, id).value, value, id);
    assert.deepEqual(s.server.writes(), []);
  });

  test(`SA-06 14-${n} S-T41 ⑫ [${send}]를 보내는 중에는 창이 닫히지 않고 한 번만 보내며, 끝나면 닫힌다`, async (t) => {
    const answer = held(status(500));
    const s = await openReview(t, { [route]: answer });
    await s.click(outside(s, open));
    await s.click(inside(s, send));
    assert.deepEqual(s.server.writes(), [route]);
    await escape(s);
    await pressOutside(s);
    assert.equal(isOff(inside(s, back)), true);
    await s.click(inside(s, back));
    assert.equal(dialogs(s).length, 1, '보내는 중에 닫혔다');
    await s.click(inside(s, sending));
    assert.deepEqual(s.server.writes(), [route]);
    answer.release();
    await s.until(() => dialogs(s).length === 0, '답을 받은 뒤 창이 닫힘');
    assert.deepEqual(s.server.writes(), [route]);
  });
}

/** 요청(또는 변경 취소)을 보내 거절당한 뒤의 알림 */
async function refused(t, route, answer) {
  const s = await openReview(t, { [route]: answer });
  await s.click(outside(s, route === SEND ? '판매 승인 요청' : '변경 취소'));
  await s.click(inside(s, route === SEND ? '판매 승인 요청 보내기' : '변경 취소'));
  await s.until(() => dialogs(s).length === 0 && s.focused()?.getAttribute('role') === 'alert', '까닭 알림으로 옮긴 초점');
  return { s, alert: s.focused(), links: flat(s.focused()).filter((n) => n.tag === 'a') };
}

for (const [name, type, more, why] of [
  ['WI-11 화면 ② 이미지가 없어', 'sale-review-images-missing', { missing: ['POSTER'] }, /포스터/],
  ['WI-17 화면 ③ 오픈 시각이 지나', 'sale-review-open-passed', { eventIds: [ID] }, /오픈 시각/],
  ['WI-23 화면 ① 기획사가 없어', 'sale-review-producer-missing', {}, /기획사/],
]) {
  test(`${name} 거절되면 초점이 까닭 알림으로 가고, 알림의 [등록 정보 고치기]는 문서를 새로 여는 링크다`, async (t) => {
    const { alert, links } = await refused(t, SEND, status(422, type, {}, more));
    assert.match(textOf(alert), why);
    assert.deepEqual(links.map((a) => [nameOf(a), a.getAttribute('href'), a.getAttribute('data-next-link')]), [['등록 정보 고치기', `/events/${ID}/edit`, null]]);
  });
}

test('SA-06 15 S-T41 ⑫ 등록 정보에서 풀 수 없는 거절도 초점이 까닭 알림으로 가지만 [등록 정보 고치기]는 없다', async (t) => {
  for (const [route, code, type] of [
    [SEND, 422, 'validation-failed'],
    [SEND, 409, 'production-suspended'],
    [SEND, 403, 'about:blank'],
    [SEND, 500, 'about:blank'],
    [CANCEL, 409, 'sale-review-conflict'],
  ]) {
    await t.test(`${route.split(' ')[0]} ${code} ${type}`, async (t2) => {
      const { alert, links } = await refused(t2, route, status(code, type));
      assert.ok(textOf(alert).trim().length > 0);
      assert.deepEqual(links, []);
    });
  }
});
