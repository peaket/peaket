// 팬 웹: 가진 표로 하는 일(입장 QR, 취소, 양도)
import { expectGone, expectText } from '../../lib/expect.mjs';
import { buyFor, MAIN_EVENT, PHONE, press, seedFan, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const QR = 'canvas, svg[role=img], img[alt*=QR], [aria-label*=QR]';
const memberCodeOf = async (fan) => (await fan.client.call('내 프로필', 'GET /v1/identity/profile')).body.memberCode;
const appears = (locator, timeout = 6_000) => locator.waitFor({ timeout }).then(() => true, () => false);
/** 다시 로그인하고 돌아온다. 제공자에는 이미 로그인돼 있어 바로 돌아온다 */
const reauth = async (page, button, back) => {
  const left = page.waitForEvent('framenavigated');
  await page.getByRole('button', { name: button }).filter({ visible: true }).first().click();
  await left;
  await page.waitForURL(back, { timeout: 30_000 });
};
/** 늦게 오는 것을 새로 고치며 기다린다 */
const reloadUntil = async (page, locator, { times = 12, prepare } = {}) => {
  for (let i = 0; i < times; i += 1) {
    if (await appears(locator, 3_000)) return;
    await page.reload();
    await prepare?.();
  }
  await locator.waitFor();
};

export default [
  {
    id: 'W20-cancel',
    app: 'web',
    title: '두 장 가운데 한 장만 취소하고 환급을 확인한다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const jimin = await seedFan(stage, 'jimin');
      const { tickets: [first] } = await buyFor(stage, jimin, event, 2);
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      await recorder.step(a, '마이 티켓의 표에서 예매 취소를 누른다', async (p) => {
        await p.goto(web(`/my/tickets/${first.ticketId}`));
        await p.getByRole('link', { name: /예매 취소/ }).first().click();
        await p.waitForURL(/\/cancel/);
        await expectText(p, '환급 예상액');
      }, { covers: ['web.wallet.actions', 'web.cancel.quote'] });
      await recorder.step(a, '같은 예매의 두 장을 모두 골랐을 때와 한 장만 골랐을 때의 환급액을 견준다', async (p) => {
        const other = p.getByRole('checkbox', { checked: false }).first();
        await other.waitFor();
        const id = await other.getAttribute('id');
        await p.locator(`#${id}`).check({ force: true });
        await expectText(p, '티켓 2장');
        await p.locator(`#${id}`).uncheck({ force: true });
        await expectGone(p, '티켓 2장');
      }, { covers: ['web.cancel.pick'] });
      await recorder.step(a, '취소 시점별 공제율을 편다', async (p) => {
        await p.getByText('이 예매의 취소 시점별 공제율').click();
        await expectText(p, /관람일 10일 전까지/);
      }, { covers: ['web.cancel.fees'] });
      await recorder.step(a, '다시 로그인해 본인임을 확인하면 마지막 확인이 나온다. 이번에는 예매 유지하기를 고른다', async (p) => {
        await reauth(p, '다시 로그인하고 계속', /\/cancel/);
        await expectText(p, '마지막 확인');
        await press(p, '예매 유지하기');
        await expectText(p, '예매를 취소하지 않았습니다');
      }, { covers: ['web.reauth', 'web.cancel.keep'] });
      await recorder.step(a, '다시 확인하고 한 장을 취소한다', async (p) => {
        await reauth(p, '다시 로그인하고 계속', /\/cancel/);
        await expectText(p, '마지막 확인');
        await p.getByRole('button', { name: /예매를 취소하고 .* 환급받습니다/ }).click();
        await p.getByRole('link', { name: /예매·주문 내역에서 진행 상태 보기/ }).waitFor({ timeout: 30_000 });
      }, { covers: ['web.cancel.submit', 'web.cancel.result'] });
      await recorder.step(a, '예매 확인서에서 환급이 끝난 것을 본다', async (p) => {
        await p.getByRole('link', { name: /예매·주문 내역에서 진행 상태 보기/ }).click();
        await p.getByRole('main').getByRole('link', { name: /겨울밤 콘서트/ }).first().click();
        await expectText(p, '예매 확인서');
        await reloadUntil(p, p.getByText(/환불 완료|환급 완료|환급했습니다|돌려드렸습니다/).filter({ visible: true }).first());
      }, { covers: ['web.order.refund'] });
      await recorder.step(a, '취소와 환급 알림이 왔다. 누르면 그 예매로 간다', async (p) => {
        await p.goto(web('/my/notifications'));
        const only = () => p.getByRole('button', { name: '취소·환불' }).click();
        await only();
        const notice = p.getByRole('tabpanel').getByRole('link').first();
        await reloadUntil(p, notice, { prepare: only });
        await notice.click();
        await p.waitForURL((u) => u.pathname !== '/my/notifications');
      }, { covers: ['web.notifications.category', 'web.notifications.open'] });
    },
  },
  {
    id: 'W21-transfer',
    app: 'web',
    title: '표를 친구에게 양도하고, 받은 친구가 돌려준다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const jimin = await seedFan(stage, 'jimin');
      const haneul = await seedFan(stage, 'haneul');
      const { tickets: [ticket] } = await buyFor(stage, jimin, event, 1);
      const code = await memberCodeOf(haneul);
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      const b = await webFan({ recorder, stage }, '하늘', { fan: haneul });
      const findByCode = async (p) => {
        await p.locator('#rc-id').fill(code);
        await press(p, '회원 확인');
      };
      const send = async (p) => {
        await findByCode(p);
        await expectText(p, '본인확인을 마친 피켓 회원입니다');
        await reauth(p, '다시 로그인하고 계속', /\/transfer/);
        if (!(await appears(p.getByRole('button', { name: '양도 요청 보내기' })))) await findByCode(p);
        await press(p, '양도 요청 보내기');
        await expectText(p, '수락 대기');
      };
      await recorder.step(b, '하늘이 계정 설정에서 회원 코드를 복사해 지민에게 알려 준다', async (p) => {
        await p.goto(web('/my/settings'));
        await p.getByRole('button', { name: /회원 코드 .* 복사/ }).click();
        await expectText(p, /복사했습니다/);
      }, { covers: ['web.settings.member-code'] });
      await recorder.step(a, '지민이 표에서 양도하기를 눌러 잘못 적은 코드를 넣으면 찾지 못한다고 한다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}`));
        await p.getByRole('link', { name: /양도하기/ }).first().click();
        await p.locator('#rc-id').fill('ZZZ-ZZZZ');
        await press(p, '회원 확인');
        await p.getByRole('main').getByRole('alert').first().waitFor();
      }, { covers: ['web.transfer.lookup-fail'] });
      await recorder.step(a, '하늘의 코드로 회원을 확인하고, 다시 로그인한 뒤 양도 요청을 보낸다', send, { covers: ['web.transfer.lookup-code', 'web.transfer.send'] });
      await recorder.step(a, '마음이 바뀌어 요청을 철회했다가 다시 보낸다', async (p) => {
        await press(p, '요청 철회');
        await expectText(p, '양도 요청을 철회했습니다');
        await send(p);
      }, { covers: ['web.transfer.withdraw'] });
      await recorder.step(b, '하늘의 마이 티켓에 받은 양도 요청이 떠 있다. 고지를 읽고 받는다', async (p) => {
        await p.goto(web('/my/tickets'));
        await p.getByRole('link', { name: /받은 양도 요청/ }).first().click();
        await expectText(p, '결제한 분만 취소·환불할 수 있습니다');
        await press(p, '받기');
        await p.getByRole('link', { name: '티켓 보기' }).waitFor();
      }, { covers: ['web.offer.list', 'web.offer.accept'] });
      await recorder.step(b, '받은 표는 다시 양도할 수 없고 결제한 사람에게 돌려주기만 할 수 있다', async (p) => {
        await p.getByRole('link', { name: '티켓 보기' }).click();
        await p.getByRole('button', { name: '결제자에게 돌려주기' }).waitFor({ timeout: 30_000 });
        await expectGone(p, '양도하기');
      }, { covers: ['web.wallet.received'] });
      await recorder.step(b, '갈 수 없게 되어 지민에게 돌려준다(구글로 다시 로그인)', async (p) => {
        await p.getByRole('button', { name: '결제자에게 돌려주기' }).click();
        await p.getByRole('dialog').getByRole('button', { name: '돌려주기', exact: true }).click();
        await expectText(p, /돌려주었습니다|이제 내 티켓이 아닙니다/, { timeoutMs: 40_000 });
      }, { covers: ['web.transfer.return'] });
      await recorder.step(a, '지민의 마이 티켓에 표가 돌아왔다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}`));
        await p.getByRole('link', { name: /양도하기/ }).first().waitFor({ timeout: 30_000 });
      }, { covers: ['web.transfer.returned'] });
    },
  },
  {
    id: 'W22-transfer-reject',
    app: 'web',
    title: '휴대폰 번호로 양도를 보냈는데 받는 사람이 거절한다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const jimin = await seedFan(stage, 'jimin');
      const { tickets: [ticket] } = await buyFor(stage, jimin, event, 1);
      const a = await webFan({ recorder, stage }, '지민', { fan: jimin });
      const b = await webFan({ recorder, stage }, '친구(휴대폰)', { device: PHONE });
      const findByPhone = async (p) => {
        await press(p, '휴대폰 번호');
        await p.locator('#rc-id').fill(b.fan.person.phone);
        await press(p, '회원 확인');
      };
      await recorder.step(a, '친구의 휴대폰 번호로 회원을 찾아 양도 요청을 보낸다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}/transfer`));
        await findByPhone(p);
        await expectText(p, '본인확인을 마친 피켓 회원입니다');
        await reauth(p, '다시 로그인하고 계속', /\/transfer/);
        if (!(await appears(p.getByRole('button', { name: '양도 요청 보내기' })))) await findByPhone(p);
        await press(p, '양도 요청 보내기');
        await expectText(p, '수락 대기');
      }, { covers: ['web.transfer.lookup-phone'] });
      await recorder.step(b, '친구는 알림을 눌러 요청을 열고 거절한다', async (p) => {
        await p.goto(web('/my/notifications'));
        const only = () => p.getByRole('button', { name: '양도', exact: true }).click();
        await only();
        const notice = p.getByRole('tabpanel').getByRole('link').first();
        await reloadUntil(p, notice, { prepare: only });
        await notice.click();
        await p.waitForURL(/\/my\/transfers\//);
        await press(p, '거절');
        await expectText(p, /거절(했|됨|된)/);
      }, { covers: ['web.offer.reject'] });
      await recorder.step(a, '지민은 표를 그대로 가지고 있고 다시 양도할 수 있다', async (p) => {
        await p.goto(web(`/my/tickets/${ticket.ticketId}`));
        await p.getByRole('link', { name: /양도하기/ }).first().waitFor({ timeout: 30_000 });
      });
    },
  },
  {
    id: 'W23-entry-qr',
    app: 'web',
    title: '공연장에 가져갈 휴대폰에서 입장 QR을 열고, 인터넷이 끊겨도 보인다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await buyFor(stage, a.fan, event, 2);
      const qr = a.page.locator(QR).filter({ visible: true }).first();
      await recorder.step(a, '휴대폰에서 마이 티켓을 열면 이 휴대폰이 입장 기기가 되고 QR이 나온다', async (p) => {
        await p.goto(web('/my/tickets'));
        await qr.waitFor({ timeout: 40_000 });
      }, { covers: ['web.wallet.qr', 'web.wallet.device-register'] });
      await recorder.step(a, '표 두 장을 한 장씩 크게 보이며 넘긴다', async (p) => {
        await p.getByRole('button', { name: /한 장씩 보이기/ }).click();
        await p.getByRole('button', { name: /다음 표/ }).click();
        await p.getByRole('button', { name: /이전 표/ }).click();
      }, { covers: ['web.wallet.pager'] });
      await recorder.step(a, '인터넷을 끊어도 QR은 그대로이고, 오프라인이라고 알려 준다', async (p) => {
        await a.context.setOffline(true);
        await expectText(p, /오프라인|인터넷/);
        await qr.waitFor();
      }, { covers: ['web.wallet.offline'], dwellMs: 3_000 });
      await recorder.step(a, '다시 연결하고 목록으로 돌아가 표의 할 일(양도, 부가 상품, 취소)을 본다', async (p) => {
        await a.context.setOffline(false);
        await p.getByRole('button', { name: /목록으로 돌아가기/ }).click();
        await p.getByRole('link', { name: /예매 취소/ }).first().waitFor();
      });
      await recorder.step(a, '계정 설정의 입장 기기에서 이 기기를 지우고 다시 등록한다', async (p) => {
        await p.goto(web('/my/settings'));
        const devices = p.getByRole('region', { name: '입장 기기' });
        await devices.scrollIntoViewIfNeeded();
        await devices.getByRole('button', { name: /입장 기기 삭제$/ }).first().click();
        await p.getByRole('dialog', { name: '입장 기기를 삭제할까요?' }).getByRole('button', { name: '삭제', exact: true }).click();
        await expectText(devices, '아직 등록된 입장 기기가 없습니다.');
        await devices.getByRole('button', { name: /이 기기를 (입장 기기로 )?등록/ }).first().click();
        await devices.getByRole('button', { name: /입장 기기 삭제$/ }).first().waitFor();
      }, { covers: ['web.devices.entry-delete', 'web.devices.entry-register'] });
    },
  },
];
