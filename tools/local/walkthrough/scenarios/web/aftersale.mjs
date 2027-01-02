// 팬 웹: 공연이 바뀌거나 끝난 뒤의 일(회차 취소의 환불과 배상, 연기 환급, 가상계좌, 후기, 추가 검증)
import { approveEventChange, judgeEventChange, requestEventChange, waitForEventChange } from '../../../flows/lib/event-change.mjs';
import { loginAdmin, reauthAdmin, signOutAdmin } from '../../../flows/lib/admin.mjs';
import { solidPng } from '../../../flows/lib/event.mjs';
import { createFan } from '../../../flows/lib/fan.mjs';
import { postponeEvent } from '../../../flows/lib/postponement.mjs';
import { lit } from '../../../flows/lib/stage.mjs';

import { expectGone, expectText } from '../../lib/expect.mjs';
import { answerAgency, buyFor, choosePay, enterSeats, goCheckout, holdSeats, MAIN_EVENT, openEvent, openPayWindow, PHONE, press, reloadUntil, seedFan, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const DAY = 24 * 60 * 60_000;
/** 흉내 송금은 끝 네 자리가 0000이면 실패한다. 실제 계좌가 아니다 */
const ACCOUNT = { bank: '신한', number: '110123456789', holder: '김지민' };
const won = (n) => new RegExp(`₩${n.toLocaleString('ko-KR')}`);

/** 취소와 연기에 나오는 사람들. 화면에는 보이지 않는다 */
async function decisionMakers(stage, cleanup) {
  const people = {};
  for (const key of ['stella-admin', 'sujin', 'second-commander']) { people[key] = await loginAdmin(stage, key); cleanup(() => signOutAdmin(people[key])); }
  return { partner: people['stella-admin'], judge: people.sujin, approver: people['second-commander'] };
}

/** 시험 회차의 시각만 앞당겨 한 시간 전에 끝난 공연으로 만든다 */
function endEvent(stage, eventId) {
  const hoursAgo = (n) => lit(new Date(Date.now() - n * 60 * 60_000).toISOString());
  stage.write('core', `update event set open_at = ${hoursAgo(120)}, entry_opens_at = ${hoursAgo(4)}, starts_at = ${hoursAgo(3)}, ends_at = ${hoursAgo(1)} where id = ${lit(eventId)};`);
}

/** 은행과 계좌번호, 예금주. prefix는 칸 id의 앞부분이다 */
async function fillAccount(page, prefix) {
  await page.locator(`#${prefix}-bank`).click();
  await page.getByRole('option', { name: new RegExp(ACCOUNT.bank) }).first().click();
  await page.locator(`#${prefix}-acct`).fill(ACCOUNT.number);
  await page.locator(`#${prefix}-name`).fill(ACCOUNT.holder);
}

export default [
  {
    id: 'W50-event-cancelled',
    app: 'web',
    title: '공연이 취소되어 전액 환불받고, 배상금 받을 계좌를 넣는다',
    async run({ recorder, stage, cleanup }) {
      const { partner, judge, approver } = await decisionMakers(stage, cleanup);
      const event = await openEvent(stage, { title: '취소될 공연' });
      const jimin = await seedFan(stage, 'jimin');
      const { paid } = await buyFor(stage, jimin, event, 1);
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      await recorder.step(a, '예매한 공연이 마이 티켓에 있다', async (p) => { await p.goto(web('/my/tickets')); await expectText(p, '취소될 공연', { timeoutMs: 40_000 }); });
      const { requestId } = await requestEventChange(partner, event.eventId, { kind: 'CANCEL', reason: '출연자 사정으로 공연을 열 수 없습니다', faultOpinion: 'ORGANIZER' });
      await judgeEventChange(judge, requestId, 'ORGANIZER');
      await approveEventChange(approver, requestId, { reauthToken: await reauthAdmin(stage, approver, 'APPROVAL') });
      await waitForEventChange(judge, requestId, 'COMPLETED');
      await recorder.step(a, '공연이 취소되었다는 알림을 받고 예매 확인서를 연다', async (p) => {
        await p.goto(web('/my/notifications'));
        const only = () => p.getByRole('button', { name: '취소·환불' }).click();
        await only();
        const notice = p.getByRole('tabpanel').getByRole('link').first();
        await reloadUntil(p, notice, { prepare: only });
        await p.goto(web(`/my/orders/${paid.orderId}`));
        await expectText(p, /배상금/, { timeoutMs: 40_000 });
      }, { covers: ['web.notifications.event-cancelled', 'web.order.compensation'] });
      await recorder.step(a, '산 값은 전액 환급되고, 따로 주는 배상금은 받을 계좌를 넣어야 한다', async (p) => {
        await p.getByRole('link', { name: /배상금 계좌 입력하기/ }).click();
        await p.waitForURL(/\/my\/compensations\//);
        await expectText(p, won(Math.ceil(paid.amount / 10)));
      }, { covers: ['web.compensation.open'] });
      await recorder.step(a, '계좌를 적고 송금을 요청하면 먼저 다시 로그인한다', async (p) => {
        await fillAccount(p, 'cp');
        await press(p, '송금 요청');
        await p.waitForURL(/\/my\/compensations\//, { timeout: 40_000 });
        await p.locator('#cp-acct').waitFor();
      }, { covers: ['web.compensation.reauth'] });
      await recorder.step(a, '계좌는 저장하지 않으므로 한 번 더 적고 송금을 요청한다', async (p) => {
        await fillAccount(p, 'cp');
        await press(p, '송금 요청');
        await expectText(p, '송금을 요청했습니다');
      }, { covers: ['web.compensation.request'] });
      await recorder.step(a, '잠시 뒤 배상금이 지급되었다고 나온다', async (p) => reloadUntil(p, p.getByText('이미 지급된 배상금입니다').first(), { times: 20 }), { covers: ['web.compensation.paid'] });
      await recorder.step(a, '취소된 공연의 상세에는 취소되었다고 나오고 예매할 수 없다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await expectText(p, /취소/);
        await expectGone(p, '예매하기');
      }, { covers: ['web.detail.cancelled'] });
    },
  },
  {
    id: 'W51-postponed',
    app: 'web',
    title: '공연이 연기되어 공제 없이 환급받는다',
    async run({ recorder, stage, cleanup }) {
      const { partner, judge, approver } = await decisionMakers(stage, cleanup);
      const event = await openEvent(stage, { title: '미뤄질 공연', schedule: { saleMs: 3 * DAY } });
      const jimin = await seedFan(stage, 'jimin');
      const { tickets: [ticket], paid } = await buyFor(stage, jimin, event, 1);
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      await recorder.step(a, '연기 전에는 취소하면 수수료를 뗀다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}/cancel`));
        await expectText(p, '환급 예상액');
      });
      const request = await postponeEvent({ stage, partner, judge, approver, eventId: event.eventId, newStartsAt: new Date(Date.parse(event.startsAt) + 7 * DAY).toISOString(), fanNoticeReason: '태풍으로 공연을 일주일 미룹니다' });
      await waitForEventChange(judge, request.requestId, 'REFUND_WINDOW');
      await recorder.step(a, '공연이 일주일 미뤄지자 취소 화면이 공제 없는 전액 환급으로 바뀐다', async (p) => {
        await p.reload();
        await reloadUntil(p, p.getByText(/공연 일정이 .*으로 바뀌었습니다/).first());
        await expectText(p, won(paid.amount));
      }, { covers: ['web.postponed.notice'] });
      await recorder.step(a, '다시 로그인해 환급을 신청한다', async (p) => {
        await press(p, '다시 로그인하고 계속');
        await expectText(p, '마지막 확인', { timeoutMs: 40_000 });
        await p.getByRole('button', { name: /환급받습니다/ }).click();
        await p.getByRole('link', { name: /예매·주문 내역에서 진행 상태 보기/ }).waitFor({ timeout: 30_000 });
      }, { covers: ['web.postponed.refund'] });
    },
  },
  {
    id: 'W52-virtual-account',
    app: 'web',
    title: '가상계좌로 사서 입금하고, 취소할 때 환불 계좌를 넣는다',
    waitsFor: '흉내 결제사의 가상계좌(held-platform, dev-deposit.mjs)',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const jimin = await seedFan(stage, 'jimin');
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      await recorder.step(a, '좌석을 고르고 주문 화면에서 가상계좌를 고른다', async (p) => {
        await enterSeats(p, event);
        await holdSeats(p, 1);
        await goCheckout(p);
        await openPayWindow(p, { method: '가상계좌' });
      }, { covers: ['web.pay.virtual-account'] });
      await recorder.step(a, '입금할 계좌와 기한이 나온다. 계좌번호를 복사한다', async (p) => {
        await choosePay(p);
        await expectText(p, '입금하면 예매가 확정됩니다', { timeoutMs: 45_000 });
        await press(p, '가상계좌 번호 복사');
        await expectText(p, '계좌번호를 복사했습니다');
      }, { covers: ['web.result.deposit'] });
      const orderId = new URL(a.page.url()).searchParams.get('order');
      await recorder.step(a, '입금하기 전에는 주문 내역에 입금 대기로 보인다', async (p) => {
        await p.goto(web(`/my/orders/${orderId}`));
        await expectText(p, /입금/);
      }, { covers: ['web.order.awaiting-deposit'] });
      const { depositWaiting } = await import('../../../dev-deposit.mjs');
      await depositWaiting({ orderId, secretKey: stage.env('pgSimulator').PG_SIMULATOR_SECRET_KEY });
      await recorder.step(a, '입금하자 예매가 확정되고 표가 나온다', async (p) => reloadUntil(p, p.getByRole('link', { name: /티켓 보기/ }).first()), { covers: ['web.order.deposited'] });
      await recorder.step(a, '취소하려면 환불받을 계좌가 필요하다. 다시 로그인하고 계좌를 넣는다', async (p) => {
        await p.getByRole('link', { name: /티켓 보기/ }).first().click();
        await p.getByRole('link', { name: /예매 취소/ }).first().click();
        await press(p, '다시 로그인하고 계속');
        await expectText(p, '마지막 확인', { timeoutMs: 40_000 });
        await p.getByRole('combobox', { name: /은행/ }).click();
        await p.getByRole('option', { name: new RegExp(ACCOUNT.bank) }).first().click();
        await p.getByRole('textbox', { name: /계좌번호/ }).fill(ACCOUNT.number);
        await p.getByRole('textbox', { name: /예금주/ }).fill(ACCOUNT.holder);
        await p.getByRole('button', { name: /환급받습니다/ }).click();
        await p.getByRole('link', { name: /예매·주문 내역에서 진행 상태 보기/ }).waitFor({ timeout: 30_000 });
      }, { covers: ['web.cancel.account'] });
    },
  },
  {
    id: 'W53-review',
    app: 'web',
    title: '공연을 보고 후기를 쓰고, 고치고, 지운다',
    async run({ recorder, stage }) {
      const event = await openEvent(stage, { title: '보고 온 공연' });
      const a = await webFan({ recorder, stage }, '관람한 팬');
      const b = await webFan({ recorder, stage }, '다른 팬(휴대폰)', { device: PHONE });
      await buyFor(stage, a.fan, event, 1);
      await recorder.step(a, '공연이 끝나기 전에는 후기를 쓸 수 없다고 알려 준다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('link', { name: '후기 쓰기' }).click();
        await p.getByRole('dialog').getByText(/공연이 끝난 뒤/).first().waitFor();
      }, { covers: ['web.review.not-ended'] });
      // 공연이 끝나기를 하루 기다리지 않게 이 시험 회차의 시각만 앞당긴다
      endEvent(stage, event.eventId);
      await recorder.step(a, '공연을 보고 와서 별점 없이 등록하려 하면 빠진 것을 알려 준다', async (p) => {
        await p.goto(web(`/events/${event.eventId}?review=new`));
        const dialog = p.getByRole('dialog');
        await dialog.getByRole('textbox', { name: /후기/ }).waitFor();
        await press(dialog, '등록');
        await expectText(dialog, /등록하기 전에 .*고쳐 주세요/);
      }, { covers: ['web.review.errors'] });
      await recorder.step(a, '별 다섯 개와 글을 적고 사진을 붙여 등록한다', async (p) => {
        const dialog = p.getByRole('dialog');
        await dialog.locator('#rw-rating label').last().click();
        await dialog.getByRole('textbox', { name: /후기/ }).fill('무대가 가까워 표정까지 보였습니다. 겨울에 또 보고 싶습니다.');
        await dialog.locator('input[type=file]').setInputFiles({ name: 'stage.png', mimeType: 'image/png', buffer: solidPng(1_200, 800, [88, 66, 124]) });
        await dialog.getByRole('img').or(dialog.getByRole('button', { name: /사진.*(지우기|삭제|빼기)/ })).first().waitFor({ timeout: 40_000 });
        await press(dialog, '등록');
        await expectText(p, /등록했습니다|무대가 가까워/);
      }, { covers: ['web.review.write', 'web.review.photo'] });
      await recorder.step(b, '다른 팬이 후기 전체보기에서 정렬을 바꾸고 신고한다', async (p) => {
        await p.goto(web(`/events/${event.eventId}?reviews=all`));
        const dialog = p.getByRole('dialog').first();
        await expectText(dialog, '무대가 가까워');
        await dialog.getByRole('button', { name: /후기 신고/ }).click();
        const report = p.getByRole('dialog').last();
        await report.getByRole('radio').first().check({ force: true });
        await report.getByRole('button', { name: /신고/ }).last().click();
        await expectText(p, /신고/);
      }, { covers: ['web.review.list', 'web.review.report'] });
      await recorder.step(a, '쓴 후기를 고친다', async (p) => {
        await p.goto(web(`/events/${event.eventId}?reviews=all`));
        await p.getByRole('button', { name: /게시물 .* 수정/ }).first().click();
        const box = p.getByRole('dialog').last().getByRole('textbox', { name: /후기/ });
        await box.fill('무대가 가까워 표정까지 보였습니다. 음향도 좋았습니다.');
        await press(p.getByRole('dialog').last(), '고치기');
        await expectText(p, '음향도 좋았습니다');
      }, { covers: ['web.review.edit'] });
      await recorder.step(a, '마음이 바뀌어 지운다. 한 번 더 물어본다', async (p) => {
        await p.goto(web(`/events/${event.eventId}?reviews=all`));
        await p.getByRole('button', { name: /게시물 .* 삭제/ }).first().click();
        await press(p, '그대로 두기');
        await p.getByRole('button', { name: /게시물 .* 삭제/ }).first().click();
        await press(p, '지우기');
        await expectGone(p, '음향도 좋았습니다');
      }, { covers: ['web.review.delete'] });
    },
  },
  {
    id: 'W55-hidden-review',
    app: 'web',
    title: '신고된 후기가 가려지고, 쓴 사람은 까닭을 계정 설정에서 본다',
    async run({ recorder, stage, cleanup }) {
      const agent = await loginAdmin(stage, 'daeun');
      cleanup(() => signOutAdmin(agent));
      const event = await openEvent(stage, { title: '후기가 가려진 공연' });
      const a = await webFan({ recorder, stage }, '후기를 쓴 팬');
      await buyFor(stage, a.fan, event, 1);
      endEvent(stage, event.eventId);
      const { body: written } = await a.fan.client.call('후기 쓰기', `POST /v1/events/${event.eventId}/reviews`, { headers: { 'idempotency-key': crypto.randomUUID() }, body: { rating: 3, body: '표 싸게 팝니다. 연락 주세요.' }, expected: [201] });
      const reporter = await createFan(stage, 'reporter');
      await reporter.client.call('후기 신고', `POST /v1/reviews/${written.reviewId}/reports`, { headers: { 'idempotency-key': crypto.randomUUID() }, body: { reason: 'SCALPING' }, expected: [201, 202, 204] });
      await agent.client.call('후기 가리기', `POST /v1/ops/reviews/${written.reviewId}/moderation`, { body: { action: 'BLOCK', reason: '표를 되파는 글', violation: 'SCALPING' } });
      await recorder.step(a, '계정 설정의 가려진 내 후기에 그 후기와 까닭이 있다', async (p) => {
        await p.goto(web('/my/settings'));
        const hidden = p.getByRole('region', { name: '가려진 내 후기' });
        await hidden.scrollIntoViewIfNeeded();
        await expectText(hidden, '후기가 가려진 공연');
      }, { covers: ['web.review.hidden'] });
      await recorder.step(a, '받아들일 수 없으면 문의로 이의를 낼 수 있다', async (p) => {
        await p.getByRole('region', { name: '가려진 내 후기' }).getByRole('link', { name: '문의하기' }).click();
        await p.waitForURL(/\/help\/inquiries\/new/);
      });
    },
  },
  {
    id: 'W56-refund-account',
    app: 'web',
    title: '가상계좌로 산 공연이 취소되어 환불받을 계좌를 따로 넣는다',
    waitsFor: '흉내 결제사의 가상계좌(held-platform, dev-deposit.mjs)',
    async run({ recorder, stage, cleanup }) {
      const { partner, judge, approver } = await decisionMakers(stage, cleanup);
      const event = await openEvent(stage, { title: '가상계좌로 산 공연', schedule: { saleMs: 4 * DAY } });
      const jimin = await seedFan(stage, 'jimin');
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      await recorder.step(a, '가상계좌로 표를 산다', async (p) => {
        await enterSeats(p, event);
        await holdSeats(p, 1);
        await goCheckout(p);
        await openPayWindow(p, { method: '가상계좌' });
      });
      await recorder.step(a, '입금 안내를 받는다', async (p) => { await choosePay(p); await expectText(p, '입금하면 예매가 확정됩니다', { timeoutMs: 45_000 }); });
      const orderId = new URL(a.page.url()).searchParams.get('order');
      const { depositWaiting } = await import('../../../dev-deposit.mjs');
      await depositWaiting({ orderId, secretKey: stage.env('pgSimulator').PG_SIMULATOR_SECRET_KEY });
      await recorder.step(a, '입금을 마쳐 예매가 확정되었다', async (p) => { await p.goto(web(`/my/orders/${orderId}`)); await reloadUntil(p, p.getByRole('link', { name: /티켓 보기/ }).first()); });
      const { requestId } = await requestEventChange(partner, event.eventId, { kind: 'CANCEL', reason: '출연자 사정으로 공연을 열 수 없습니다', faultOpinion: 'ORGANIZER' });
      await judgeEventChange(judge, requestId, 'ORGANIZER');
      await approveEventChange(approver, requestId, { reauthToken: await reauthAdmin(stage, approver, 'APPROVAL') });
      await recorder.step(a, '공연이 취소되었다. 가상계좌로 냈으므로 돌려받을 계좌를 넣어야 한다', async (p) => {
        const link = p.getByRole('link', { name: '환불 계좌 입력하기' }).first();
        await reloadUntil(p, link, { times: 20 });
        await link.click();
        await p.waitForURL(/\/my\/refunds\//);
      }, { covers: ['web.refund-account'] });
      for (const [title, done] of [['계좌를 적고 환급을 요청하면 먼저 다시 로그인한다', false], ['한 번 더 적고 환급을 요청한다', true]]) {
        await recorder.step(a, title, async (p) => {
          await fillAccount(p, 'rf');
          await p.getByRole('form').or(p.locator('form')).getByRole('button', { name: /환급|환불|요청/ }).last().click();
          if (done) await expectText(p, /요청했습니다|접수했습니다/); else await p.locator('#rf-acct').waitFor();
        }, { covers: done ? ['web.refund-account'] : [] });
      }
    },
  },
  {
    id: 'W54-extra-check',
    app: 'web',
    title: '의심스러운 접속이라 추가 검증을 받고 줄에 선다',
    waitsFor: '접속 통신망을 정하는 게이트웨이 대역(held-platform, dev-network.mjs)',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const fan = await createFan(stage, 'suspect');
      const { networksFileOf, setNetwork } = await import('../../../dev-network.mjs');
      const file = networksFileOf(stage.serverRoot);
      setNetwork(file, fan.accountId, 'hosting');
      cleanup(async () => setNetwork(file, fan.accountId, 'home'));
      const a = await webFan({ recorder, stage }, '데이터센터에서 접속한 팬', { fan });
      await recorder.step(a, '줄을 서려 하니 사람인지 한 번 더 확인한다고 한다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('button', { name: /예매하기/ }).first().click();
        await p.waitForURL(/\/verify/, { timeout: 55_000 });
      }, { covers: ['web.extra-check.open'] });
      await recorder.step(a, '사람 확인 도구 사용에 동의하고 확인을 마친다', async (p) => {
        const consent = p.getByRole('group', { name: '사람 확인 도구 동의' });
        if (await consent.waitFor({ timeout: 8_000 }).then(() => true, () => false)) await consent.getByRole('button').first().click();
        await p.getByRole('group', { name: '사람 확인 심층 챌린지' }).or(p.getByRole('button', { name: '휴대폰 본인확인 다시 하기' })).first().waitFor();
      }, { covers: ['web.extra-check.consent', 'web.extra-check.challenge'] });
      await recorder.step(a, '왜 확인하는지 궁금하면 같은 화면에서 설명과 재검토를 신청한다', async (p) => {
        await p.locator('#ap-text').fill('집에서 접속했는데 왜 추가 확인이 필요한지 알고 싶습니다.');
        await press(p, '재검토 신청하기');
        await p.locator('#ap-text').waitFor({ state: 'hidden' });
      }, { covers: ['web.extra-check.appeal'] });
      const again = a.page.getByRole('button', { name: '휴대폰 본인확인 다시 하기' });
      if (await again.waitFor({ timeout: 20_000 }).then(() => true, () => false)) {
        const agency = await recorder.popup(a, '본인확인 창', () => recorder.step(a, '휴대폰 본인확인을 다시 하라고 한다', async () => again.click(), { covers: ['web.extra-check.reverify'] }));
        await recorder.step(agency, '기관 창에서 본인확인을 마친다', async (p) => answerAgency(p, { person: fan.person.key, phone: fan.person.phone }));
      }
      await recorder.step(a, '검증을 통과하면 순번을 잃지 않고 좌석 화면으로 간다', async (p) => p.waitForURL(/\/seats|\/queue\/[^/]+$/, { timeout: 55_000 }), { covers: ['web.extra-check.passed'] });
    },
  },
];
