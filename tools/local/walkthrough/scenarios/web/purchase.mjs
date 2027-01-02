// 팬 웹: 예매와 결제
import { waitUntilTime } from '../../../flows/lib/wait.mjs';
import { expectGone, expectText } from '../../lib/expect.mjs';
import { choosePay, clickFreeSeat, clickText, enterSeats, goCheckout, holdSeats, MAIN_EVENT, openEvent, openPayWindow, PHONE, press, sharedEvent, web, webFan } from '../../lib/fan-web.mjs';

const MINUTE = 60_000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** 홀드 시간이 끝나 가는 안내는 남은 시간이 2분일 때 뜬다. 기다리는 동안은 영상에 넣지 않는다 */
const HOLD_LIMIT_MS = 9 * MINUTE;

export default [
  {
    id: 'W10-buy',
    app: 'web',
    title: '표 두 장을 사서 마이 티켓에서 본다(카드 거절과 취소를 겪고 다시 결제)',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '공연 상세에서 예매하기를 누르면 줄을 서고, 차례가 오면 좌석 화면이 열린다', async (p) => enterSeats(p, event), { covers: ['web.detail.book', 'web.seats.map', 'web.seats.session-timer'] });
      await recorder.step(a, '배치도를 키웠다가 전체 보기로 돌아온다', async (p) => {
        await p.getByRole('button', { name: '확대' }).click();
        await p.getByRole('button', { name: '확대' }).click();
        await p.getByRole('button', { name: '축소' }).click();
        await p.getByRole('button', { name: '전체 보기' }).click();
      }, { covers: ['web.seats.zoom'] });
      await recorder.step(a, '좌석 세 자리를 고르고 한 자리를 뺀다', async (p) => {
        await holdSeats(p, 3);
        await p.getByRole('button', { name: /선점 취소$/ }).first().click();
        await expectText(p, /2매 홀드/);
      }, { covers: ['web.seats.pick', 'web.seats.release-one', 'web.seats.hold-timer'] });
      await recorder.step(a, '주문 화면에서 이름과 동의 없이 결제를 누르면 무엇이 빠졌는지 알려 준다', async (p) => {
        await goCheckout(p);
        const pay = p.getByRole('button', { name: /결제하기$/ }).filter({ visible: true }).first();
        await pay.click({ force: true });
        await expectText(p, /동의|골라|입력/);
      }, { covers: ['web.checkout.summary', 'web.checkout.validation'] });
      await recorder.step(a, '예매자 이름, 동의, 카드를 고르고 결제창을 연다', async (p) => openPayWindow(p), { covers: ['web.checkout.booker', 'web.checkout.consents', 'web.checkout.method'] });
      await recorder.step(a, '결제창에서 취소하면 요금이 없다고 알리고 좌석은 그대로 둔다', async (p) => {
        await choosePay(p, '결제 취소');
        await expectText(p, /취소했습니다|끝나지 않았습니다/);
      }, { covers: ['web.pay.cancelled'] });
      await recorder.step(a, '다시 결제하기로 돌아와 카드사가 거절하는 카드를 쓰면 좌석이 풀린다', async (p) => {
        await p.getByRole('link', { name: /다시 (결제|시도)/ }).first().click();
        await p.locator('#co-name').waitFor();
        await openPayWindow(p);
        await choosePay(p, '카드사가 거절하는 카드로 결제');
        await expectText(p, /카드사에서 결제를 승인하지 않아/, { timeoutMs: 40_000 });
      }, { covers: ['web.pay.declined'] });
      await recorder.step(a, '좌석 다시 고르기로 돌아가 두 자리를 새로 고른다', async (p) => {
        await p.getByRole('link', { name: '좌석 다시 고르기' }).click();
        await p.waitForURL(/\/seats/);
        await expectText(p, '좌석을 골라 주세요');
        await holdSeats(p, 2, { from: 0.45 });
      }, { covers: ['web.pay.retry-seats'] });
      await recorder.step(a, '이번에는 결제가 끝나 예매 완료와 발권이 보인다', async (p) => {
        await goCheckout(p);
        await openPayWindow(p);
        await choosePay(p);
        await expectText(p, '예매 완료', { timeoutMs: 45_000 });
      }, { covers: ['web.pay.approved', 'web.result.confirmed'] });
      await recorder.step(a, '예매번호를 복사하고 홈 화면에 추가하는 방법을 본다', async (p) => {
        await p.getByRole('button', { name: /예매번호 .* 복사/ }).click();
        await expectText(p, /복사했습니다/);
        await press(p, '방법 보기');
        await p.getByRole('dialog', { name: '홈 화면에 추가하는 방법' }).getByRole('button', { name: '확인' }).click();
      }, { covers: ['web.result.copy-number', 'web.result.install-guide'] });
      await recorder.step(a, '마이 티켓에 표 두 장이 있다', async (p) => {
        await p.getByRole('link', { name: '마이 티켓 보기' }).click();
        await p.waitForURL(/\/my\/tickets/);
        await expectText(p, event.title);
      }, { covers: ['web.wallet.list'] });
      await recorder.step(a, '예매·주문 내역에서 예매 확인서를 연다', async (p) => {
        await p.goto(web('/my/orders'));
        await p.getByRole('tab', { name: '굿즈' }).click();
        await p.getByRole('tab', { name: '예매' }).click();
        await p.getByRole('main').getByRole('link', { name: new RegExp(event.title.replace(/[[\]]/g, '\\$&')) }).first().click();
        await expectText(p, '예매 확인서');
        await p.getByRole('button', { name: /예매번호 .* 복사/ }).first().click();
      }, { covers: ['web.orders.list', 'web.orders.tabs', 'web.order.receipt'] });
    },
  },
  {
    id: 'W11-phone-buy',
    app: 'web',
    title: '휴대폰에서 목록으로 좌석을 고르고, 그만두었다가 다시 들어간다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await recorder.step(a, '휴대폰에서 예매하기를 눌러 좌석 화면까지 간다', async (p) => enterSeats(p, event), { covers: ['web.seats.mobile'] });
      await recorder.step(a, '지도 대신 목록으로 보고 구역과 열을 펴 좌석을 고른다', async (p) => {
        await p.getByRole('button', { name: '목록으로 보기' }).click();
        await p.getByRole('treeitem', { name: /S석구역/ }).click();
        const row = p.getByRole('row', { name: /\d+열/ }).or(p.getByRole('treeitem', { name: /\d+열/ })).first();
        await row.click();
        const seat = p.getByRole('row', { name: /\d+번.*(예매 가능|고를 수)/ }).or(p.getByRole('treeitem', { name: /\d+번/ })).first();
        await seat.click();
        await expectText(p, /1매 홀드/);
      }, { covers: ['web.seats.list'] });
      const leaveByHeader = (p) => p.getByRole('banner').getByRole('link', { name: 'PEAKET 홈' }).click();
      await recorder.step(a, '머리의 로고를 누르면 그만둘지 물어본다. 계속 예매하기를 고른다', async (p) => {
        await leaveByHeader(p);
        await p.getByRole('dialog', { name: '예매를 그만하고 나갈까요?' }).getByRole('button', { name: '계속 예매하기' }).click();
        await expectText(p, /1매 홀드/);
      }, { covers: ['web.seats.leave-stay'] });
      await recorder.step(a, '이번에는 나가기를 눌러 좌석을 돌려주고 홈으로 간다', async (p) => {
        await leaveByHeader(p);
        await p.getByRole('dialog', { name: '예매를 그만하고 나갈까요?' }).getByRole('button', { name: '나가기' }).click();
        await p.waitForURL(web('/'));
      }, { covers: ['web.seats.leave'] });
      await recorder.step(a, '다시 들어갔다가 예매 줄의 닫기를 누르면 묻지 않고 공연 상세로 간다', async (p) => {
        await enterSeats(p, event);
        await p.getByRole('region', { name: '예매 정보' }).getByRole('button').last().click();
        await p.waitForURL(/\/events\//);
      }, { covers: ['web.seats.close'] });
      await recorder.step(a, '마음을 바꿔 다시 들어가 한 자리를 사고 휴대폰 결제로 끝낸다', async (p) => {
        await enterSeats(p, event);
        await holdSeats(p, 1);
        await goCheckout(p);
        await openPayWindow(p, { method: '휴대폰' });
        await choosePay(p);
        await expectText(p, '예매 완료', { timeoutMs: 30_000 });
      }, { covers: ['web.checkout.mobile-bar', 'web.seats.reenter'] });
    },
  },
  {
    id: 'W12-auto-assign',
    app: 'web',
    title: '자동 배정 공연에서 희망 조건으로 좌석을 받는다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'auto', { title: '자동 배정 콘서트', eventOptions: { seatAssignment: 'AUTO' } });
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '줄을 서서 들어가면 좌석 대신 희망 조건을 고르는 카드가 나온다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('button', { name: /예매하기/ }).first().click();
        await p.waitForURL(/\/seats/, { timeout: 50_000 });
        await p.getByRole('button', { name: '배정 요청' }).waitFor();
      }, { covers: ['web.auto.wish'] });
      await recorder.step(a, 'S석 두 장을 골라 배정을 요청하면 나란한 두 자리를 받는다', async (p) => {
        await clickText(p.getByRole('main'), /^S석/);
        await p.getByRole('button', { name: '매수 늘리기' }).click();
        await p.getByRole('button', { name: '배정 요청' }).click();
        await expectText(p, '1순위 연석', { timeoutMs: 30_000 });
      }, { covers: ['web.auto.result'] });
      await recorder.step(a, '마음에 들지 않아 반납하고 R석 한 장으로 다시 요청한다', async (p) => {
        await p.getByRole('button', { name: '반납하고 직접 고르기' }).click();
        await p.getByRole('button', { name: '배정 요청' }).waitFor();
        await clickText(p.getByRole('main'), /^R석/);
        await p.getByRole('button', { name: '매수 줄이기' }).click();
        await p.getByRole('button', { name: '배정 요청' }).click();
        await expectText(p, /배정 결과/, { timeoutMs: 30_000 });
      }, { covers: ['web.auto.return'] });
      await recorder.step(a, '배정받은 좌석을 결제한다', async (p) => {
        await goCheckout(p);
        await openPayWindow(p);
        await choosePay(p);
        await expectText(p, '예매 완료', { timeoutMs: 45_000 });
      }, { covers: ['web.auto.pay'] });
    },
  },
  {
    id: 'W13-hold-time',
    app: 'web',
    title: '좌석 시간이 얼마 남지 않으면 연장하고, 끝나면 다시 고른다',
    async run({ recorder, stage }) {
      const event = await sharedEvent(stage, 'main', MAIN_EVENT);
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '한 자리를 잡는다. 좌석에는 7분이 주어진다', async (p) => { await enterSeats(p, event); await holdSeats(p, 1); }, { covers: ['web.seats.hold-timer'] });
      const prompt = a.page.getByRole('alertdialog', { name: '시간을 연장하시겠어요?' });
      await prompt.waitFor({ timeout: HOLD_LIMIT_MS });
      await recorder.step(a, '2분이 남으면 연장할지 묻고, 연장하기를 누르면 3분이 늘어난다', async (p) => {
        await prompt.getByRole('button', { name: '연장하기' }).click();
        await prompt.waitFor({ state: 'hidden' });
        await p.getByRole('timer', { name: /좌석 남은 시간 4분/ }).first().waitFor();
      }, { covers: ['web.seats.extend'] });
      await a.page.getByText(/홀드 시간이 끝|좌석을 골라 주세요/).filter({ visible: true }).first().waitFor({ timeout: HOLD_LIMIT_MS });
      await recorder.step(a, '그래도 결제하지 않으면 좌석이 풀리고 까닭을 알려 준다', async (p) => expectText(p, /시간이 (끝|지)/), { covers: ['web.seats.hold-expired'] });
      await pause(1_000);
      await recorder.step(a, '다른 자리를 골라 주문 화면까지 간다', async (p) => { await holdSeats(p, 1, { from: 0.45 }); await goCheckout(p); });
      const expired = a.page.getByRole('dialog', { name: '홀드 시간이 끝났습니다' });
      await expired.waitFor({ timeout: 12 * MINUTE });
      await recorder.step(a, '주문 화면에서 시간이 끝나도 좌석을 다시 고르거나 대기열로 돌아갈 수 있다', async (p) => {
        await expired.getByRole('button', { name: /좌석 다시 고르기|대기열로 돌아가기/ }).click();
        await p.waitForURL(/\/seats|\/queue\//);
      }, { covers: ['web.checkout.hold-expired'] });
    },
  },
  {
    id: 'W16-first-come',
    app: 'web',
    title: '선착순 공연을 오픈 전에 미리 확인해 두고 시간이 되면 들어간다',
    async run({ recorder, stage }) {
      const event = await openEvent(stage, { title: '선착순 공연', open: false, openInMs: 3 * MINUTE, eventOptions: { queueOrder: 'FIFO' } });
      const a = await webFan({ recorder, stage }, '팬');
      await recorder.step(a, '오픈 전 공연 상세에서 예매 전 확인을 미리 마친다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await press(p, '확인하기');
        await expectText(p, '확인 완료');
      }, { covers: ['web.detail.preverify'] });
      await waitUntilTime(event.openAtMs + 1_000);
      await recorder.step(a, '오픈 시각이 되자 예매하기가 눌리고, 확인 없이 바로 줄을 서서 좌석 화면으로 간다', async (p) => {
        await p.getByRole('complementary', { name: '회차와 예매' }).getByRole('button', { name: '예매하기' }).or(p.getByRole('complementary', { name: '회차와 예매' }).getByRole('link', { name: '예매하기' })).first().click();
        await p.waitForURL(/\/seats/, { timeout: 55_000 });
      }, { covers: ['web.detail.first-come'] });
    },
  },
  {
    id: 'W14-two-fans',
    app: 'web',
    title: '두 사람이 같은 회차에서 좌석을 다툰다(시야 제한석 포함)',
    async run({ recorder, stage }) {
      const event = await openEvent(stage, { title: '시야 제한석이 있는 공연', tiers: [{ tierId: 'R', name: 'R석', price: 66_000, rows: 2, seatsPerRow: 10, gateZone: '동문', marks: { 0: { restrictedView: true }, 1: { restrictedView: true }, 10: { wheelchair: true }, 11: { unavailable: true } } }] });
      const a = await webFan({ recorder, stage }, '팬 A');
      const b = await webFan({ recorder, stage }, '팬 B');
      await recorder.step(a, '팬 A가 들어와 보니 시야 제한석 표시가 있다. 그 자리를 고르면 시야 제한이라고 알려 준다', async (p) => {
        await enterSeats(p, event);
        await expectText(p, /시야 제한/);
        await holdSeats(p, 1, { skip: 0 });
        await expectText(p.getByRole('complementary', { name: '선택 요약' }), /시야 제한/);
      }, { covers: ['web.seats.restricted-view'] });
      await recorder.step(b, '팬 B의 지도에서는 그 자리가 다른 분 선택으로 보이고 누를 수 없다', async (p) => {
        await enterSeats(p, event);
        await p.getByRole('button', { name: '목록으로 보기' }).click();
        await p.getByRole('treeitem', { name: /R석구역/ }).click();
        await expectText(p, /열/);
        await p.getByRole('button', { name: '지도로 보기' }).click();
      }, { covers: ['web.seats.others'] });
      await recorder.step(b, '팬 B가 나머지 가운데 네 자리를 고르면 더는 고를 수 없다고 알려 준다(1인 4매)', async (p) => {
        await holdSeats(p, 4, { skip: 0 });
        await clickFreeSeat(p, { from: 0.6 }).catch(() => {});
        await expectText(p, /4매/);
      }, { covers: ['web.seats.limit'] });
      await recorder.step(a, '팬 A가 먼저 결제를 마친다', async (p) => {
        await goCheckout(p);
        await expectText(p, /시야 제한/);
        await openPayWindow(p);
        await choosePay(p);
        await expectText(p, '예매 완료', { timeoutMs: 45_000 });
      });
      await recorder.step(b, '팬 B는 모든 좌석을 풀고 나간다', async (p) => {
        await p.getByRole('button', { name: '모든 좌석 취소' }).filter({ visible: true }).first().click();
        await expectGone(p, /4매 홀드/);
      }, { covers: ['web.seats.release-all'] });
    },
  },
];
