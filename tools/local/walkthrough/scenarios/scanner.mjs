// 현장 스캐너와 스태프 휴대폰의 사용자 흐름
import { revokeDevice } from '../../flows/lib/scanner.mjs';
import { saleEndsAtMs } from '../../flows/lib/box-office.mjs';
import { createFan } from '../../flows/lib/fan.mjs';
import { loginAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { publishedSeats } from '../../flows/lib/event.mjs';
import { buySeats } from '../../flows/lib/orders.mjs';
import { simulatorOf } from '../../flows/lib/payment.mjs';
import { URLS } from '../../flows/lib/stage.mjs';
import { waitFor, waitUntilTime } from '../../flows/lib/wait.mjs';
import { expectText } from '../lib/expect.mjs';
import { buyFor, openEvent, PHONE, press, reloadUntil, sharedEvent, web, webFan } from '../lib/fan-web.mjs';
import { approvalLinkOf, holdUp, inviteStaff, newEnrollment, placeDevice, rememberApproval, scannerActor, staffPhone, takeAway } from '../lib/scanner-web.mjs';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const QR = 'canvas, svg[role=img], img[alt*=QR], [aria-label*=QR] svg, [aria-label*=QR] canvas';
/** 입장이 몇 시간 안이라 현장 스태프가 로그인할 수 있는 회차 */
const GATE_EVENT = { title: '오늘 입장하는 공연', minLeftMs: 20 * MINUTE, schedule: { saleMs: 2 * HOUR } };
const scanner = (path) => `${URLS.scannerWeb}${path}`;

async function crew(stage, cleanup, keys = ['stella-admin', 'sujin']) {
  const admins = {};
  for (const key of keys) { admins[key] = await loginAdmin(stage, key); cleanup(() => signOutAdmin(admins[key])); }
  return { partner: admins['stella-admin'], commander: admins.sujin };
}

/** 기기를 등록하고 스태프의 휴대폰으로 승인받아 스캔할 수 있게 한다. 과정을 보이지 않는 흐름의 준비다 */
export async function readyScanner({ recorder, stage, cleanup }, { partner, commander, event, role, name, zone = '동문', phone }) {
  const enrollment = await newEnrollment(commander, event.promoterId, name);
  cleanup(() => revokeDevice(commander, enrollment));
  if (zone) await placeDevice(partner, event.eventId, enrollment, zone);
  const device = await scannerActor({ recorder }, name);
  rememberApproval(device);
  const link = await inviteStaff(stage, partner, event.eventId, phone.staff, role);
  const inviteToken = new URLSearchParams(new URL(link).hash.slice(1)).get('token');
  const { body: invitation } = await phone.staff.client.call('초대 내용', 'POST /v1/staff-invitation-lookups', { body: { inviteToken } });
  await phone.staff.client.call('초대 수락', 'POST /v1/staff-invitation-acceptances', { body: { inviteToken, consentCollection: true, consentProvision: true, consentVersion: invitation.consents.consentVersion } });
  await recorder.step(device, `${name}에 등록 코드를 넣고 로그인 QR을 띄운다`, async (p) => {
    await p.goto(scanner('/enroll'));
    await p.getByRole('textbox', { name: '등록 코드' }).fill(enrollment.code);
    await press(p, '기기 등록');
    await expectText(p, /확인 코드|로그인/);
    await p.goto(scanner('/login'));
    await expectText(p, /승인 기다리는 중/);
  });
  await recorder.step(phone, `${phone.name}에서 그 기기의 로그인을 승인한다`, async (p) => approve(p, approvalLinkOf(device), new RegExp(event.title.slice(-4))));
  await recorder.step(device, '목록을 다 받으면 근무를 시작한다', async (p) => startShift(p, { isPlaced: Boolean(zone) }));
  return { device, enrollment };
}

async function approve(page, link, round) {
  await page.goto(link);
  await expectText(page, '스캐너 승인');
  const pick = page.getByRole('combobox');
  if (await pick.waitFor({ timeout: 4_000 }).then(() => true, () => false)) { await pick.click(); await page.getByRole('option', { name: round }).first().click(); }
  await page.getByRole('button', { name: /에 로그인 승인$/ }).click();
  await expectText(page, /승인했습니다/);
}

async function startShift(page, { isPlaced = true } = {}) {
  await expectText(page, /로그인했습니다|근무 준비/, { timeoutMs: 40_000 });
  if (!/\/setup/.test(page.url())) await page.getByRole('link', { name: /근무 준비/ }).first().click();
  if (!isPlaced) return expectText(page, /배치를 요청하세요|이 기기를 배치하세요/);
  const start = page.getByRole('button', { name: '스캔 시작' });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => /스캔 시작/.test(b.textContent) && b.getAttribute('aria-disabled') !== 'true' && !b.disabled));
  await start.click();
  return page.waitForURL(/\/scan/);
}

export default [
  {
    id: 'S01-gate',
    app: 'scanner',
    title: '새 스태프가 초대를 받아 스캐너로 로그인하고, 관객의 QR을 찍어 들여보낸다',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'gate', GATE_EVENT);
      const { partner, commander } = await crew(stage, cleanup);
      const fan = await webFan({ recorder, stage }, '관객(휴대폰)', { device: PHONE });
      const seats = await publishedSeats(fan.fan.client, event.eventId);
      const east = seats.filter((s) => s.tierId === event.tiers[0].tierId);
      const at = Math.floor(Math.random() * (east.length - 1));
      await buySeats({ simulator: simulatorOf(stage), fan: fan.fan, event, seats: [east[at]] });
      const phone = await staffPhone({ recorder, stage }, '스태프(휴대폰)');
      const link = await inviteStaff(stage, partner, event.eventId, phone.staff, 'gate_staff');
      const enrollment = await newEnrollment(commander, event.promoterId, '동문 1번 스캐너');
      cleanup(() => revokeDevice(commander, enrollment));
      const device = await scannerActor({ recorder }, '스캐너');
      rememberApproval(device);

      await recorder.step(phone, '초대 메일의 링크를 열면 어느 공연의 어떤 일인지와 개인정보 제공 내용이 나온다', async (p) => {
        await p.goto(link);
        await expectText(p, event.title);
      }, { covers: ['web.staff.invitation'] });
      await recorder.step(phone, '두 가지에 동의하고 초대를 수락한다', async (p) => {
        await p.getByText('수집·이용에 동의합니다', { exact: false }).first().click();
        await p.getByText('파트너 제공에 동의합니다', { exact: false }).first().click();
        await press(p, '초대 수락하기');
        await p.getByRole('link', { name: '내 현장 배정 보기' }).waitFor();
      }, { covers: ['web.staff.accept'] });
      await recorder.step(phone, '내 현장 배정에서 일할 회차를 확인한다', async (p) => {
        await p.getByRole('link', { name: '내 현장 배정 보기' }).click();
        await expectText(p, event.title);
      }, { covers: ['web.staff.home'] });
      await recorder.step(device, '새 스캐너에 잘못된 등록 코드를 넣으면 거절하고, 받은 코드를 넣으면 등록된다', async (p) => {
        await p.goto(scanner('/enroll'));
        const box = p.getByRole('textbox', { name: '등록 코드' });
        await box.fill('AAAA-BBBB-CCCC');
        await press(p, '기기 등록');
        await p.getByRole('alert').first().waitFor();
        const again = p.getByRole('button', { name: '등록 코드 다시 넣기' });
        if (await again.isVisible()) await again.click();
        await box.fill(enrollment.code);
        await press(p, '기기 등록');
        await p.getByRole('link', { name: /로그인/ }).or(p.getByText('승인 기다리는 중')).first().waitFor();
      }, { covers: ['scanner.enroll', 'scanner.enroll-error'] });
      await recorder.step(device, '로그인 화면에 QR과 확인 코드가 뜬다. 아이디와 비밀번호는 넣지 않는다', async (p) => {
        await p.goto(scanner('/login'));
        await expectText(p, /승인 기다리는 중/);
      }, { covers: ['scanner.login'] });
      await recorder.step(phone, '휴대폰으로 그 QR을 열어 확인 코드가 같은지 보고 승인한다', async (p) => approve(p, approvalLinkOf(device), new RegExp(event.title.slice(-4))), { covers: ['web.staff.approve'] });
      await recorder.step(device, '스캐너가 로그인되고, 아직 배치되지 않아 스캔을 시작할 수 없다', async (p) => startShift(p, { isPlaced: false }), { covers: ['scanner.setup-unplaced'] });
      await placeDevice(partner, event.eventId, enrollment, '동문');
      await recorder.step(device, '파트너가 동문에 배치하자 목록을 받고 스캔을 시작한다', async (p) => {
        await press(p, '배치 다시 확인하기');
        await startShift(p);
      }, { covers: ['scanner.setup', 'scanner.setup-start'] });
      const qr = fan.page.locator(QR).filter({ visible: true }).first();
      await recorder.step(fan, '관객이 마이 티켓에서 입장 QR을 연다', async (p) => {
        await p.goto(web('/my/tickets'));
        await qr.waitFor({ timeout: 50_000 });
      });
      await recorder.step(device, '관객의 QR을 찍으면 통과와 좌석이 크게 나온다', async (p) => {
        await holdUp(device, qr);
        await expectText(p, '통과');
      }, { covers: ['scanner.scan-pass'], dwellMs: 1_500 });
      await takeAway(device);
      await recorder.step(device, '같은 QR을 다시 대면 이미 입장했다고 거부한다', async (p) => {
        await p.waitForTimeout(3_000);
        await holdUp(device, qr);
        await expectText(p, '거부');
      }, { covers: ['scanner.scan-reject'], dwellMs: 1_500 });
      await takeAway(device);
      await recorder.step(device, '인터넷이 끊겨도 판정은 계속한다. 동기화 화면에서 올리지 못한 기록 수를 본다', async (p) => {
        await device.context.setOffline(true);
        await expectText(p, /판정은 이 기기의 목록으로 계속합니다|오프라인/);
        await p.getByRole('link', { name: /동기화|업로드/ }).first().click();
        await expectText(p, '업로드 대기');
      }, { covers: ['scanner.offline', 'scanner.sync'] });
      await recorder.step(device, '연결되면 지금 동기화를 눌러 기록을 올린다', async (p) => {
        await device.context.setOffline(false);
        await p.waitForTimeout(2_000);
        await press(p, '지금 동기화');
        await expectText(p, /0건/);
      }, { covers: ['scanner.sync-now'] });
      await recorder.step(phone, '근무가 끝나 내 현장 배정에서 그 스캐너를 로그아웃시킨다', async (p) => {
        await p.goto(`${URLS.staffWeb}/staff`);
        await p.getByRole('button', { name: /로그아웃$/ }).first().click();
        await expectText(p.getByRole('dialog'), '스캐너에서 로그아웃');
      }, { covers: ['web.staff.scanner-logout'] });
    },
  },
  {
    id: 'S02-lead',
    app: 'scanner',
    title: '현장 책임자가 기기를 배치하고, QR이 열리지 않는 관객을 예외로 들여보낸다',
    async run({ recorder, stage, cleanup }) {
      const event = await sharedEvent(stage, 'gate', GATE_EVENT);
      const { partner, commander } = await crew(stage, cleanup);
      const guest = await createFan(stage, 'guest');
      const { tickets: [ticket] } = await buyFor(stage, guest, event, 1);
      const phone = await staffPhone({ recorder, stage }, '책임자(휴대폰)');
      const { device } = await readyScanner({ recorder, stage, cleanup }, { partner, commander, event, role: 'gate_lead', name: '책임자 스캐너', phone, zone: '동문' });
      await recorder.step(device, '현장 관리에서 이 회차의 기기와 준비 상태를 본다', async (p) => {
        await p.getByRole('link', { name: '현장 관리' }).click();
        await expectText(p, '이 회차 기기');
      }, { covers: ['scanner.manage-devices'] });
      await recorder.step(device, '이 스캐너를 서문으로 옮겨 배치한다', async (p) => {
        await p.getByRole('combobox', { name: '기기' }).selectOption({ label: '책임자 스캐너' });
        await p.getByRole('combobox', { name: '구역' }).selectOption('서문');
        await p.getByRole('combobox', { name: '모드' }).selectOption({ index: 1 }).catch(() => {});
        await p.getByRole('button', { name: /배치합니다$/ }).click();
        await expectText(p, /서문/);
      }, { covers: ['scanner.manage-place'] });
      await recorder.step(device, '이상 표시, 부스, 내 예외 통과 탭을 차례로 본다', async (p) => {
        for (const name of ['이상 표시', '부스', '내 예외 통과']) await p.getByRole('tab', { name: new RegExp(name) }).click();
        await expectText(p, '내가 한 예외 통과가 없습니다.');
      }, { covers: ['scanner.manage-flags', 'scanner.manage-booth', 'scanner.manage-mine'] });
      await recorder.step(device, '스캔 화면의 예외 통과에서 좌석으로 표를 찾고 사유를 골라 들여보낸다', async (p) => {
        await p.getByRole('link', { name: /스캔으로 돌아가기/ }).first().click();
        await p.getByRole('button', { name: '예외 통과' }).click();
        await p.getByRole('searchbox', { name: /좌석 표시 검색/ }).fill(ticket.seatLabel);
        await p.getByRole('radio').first().check({ force: true });
        await p.getByRole('combobox', { name: /사유/ }).selectOption({ index: 1 });
        await p.getByRole('textbox', { name: /메모/ }).fill('휴대폰이 꺼져 예매 확인서로 확인함');
        await p.getByRole('button', { name: '예외 통과 기록' }).click();
        await expectText(p, '통과');
      }, { covers: ['scanner.override'] });
      await recorder.step(device, '확인 스캔을 켜면 다음 한 번은 입장 기록을 남기지 않는다고 알려 준다', async (p) => {
        await p.getByRole('button', { name: '확인 스캔' }).click();
        await expectText(p, /확인 스캔: 다음 한 번만/);
      }, { covers: ['scanner.verify-scan'] });
      await recorder.step(device, '방금 한 예외 통과가 내 예외 통과에 사후 검토 대기로 남았다', async (p) => {
        await p.getByRole('link', { name: '현장 관리' }).click();
        await p.getByRole('tab', { name: '내 예외 통과' }).click();
        await reloadUntil(p, p.getByText('검토 대기').filter({ visible: true }).first(), { prepare: () => p.getByRole('tab', { name: '내 예외 통과' }).click() });
      }, { covers: ['scanner.manage-mine'] });
    },
  },
  {
    id: 'S03-box-office',
    app: 'scanner',
    title: '공연 당일 매표소를 열고 남은 좌석을 팔아 종이 표를 준다',
    async run({ recorder, stage, cleanup }) {
      const { partner, commander } = await crew(stage, cleanup);
      const event = await openEvent(stage, { title: '매표소가 있는 공연', schedule: { saleMs: 7 * MINUTE, entryAfterSaleMs: HOUR } });
      await partner.client.call('매표소 켜기', `PUT /v1/partner/events/${event.eventId}/box-office`, { body: { enabled: true } });
      const booker = await createFan(stage, 'booker');
      const order = await buyFor(stage, booker, event, 2);
      const invited = await inviteGuest(partner, event, booker);
      const simulator = simulatorOf(stage);
      const leadPhone = await staffPhone({ recorder, stage }, '책임자(휴대폰)');
      const sellerPhone = await staffPhone({ recorder, stage }, '매표 담당(휴대폰)');
      const { device: lead } = await readyScanner({ recorder, stage, cleanup }, { partner, commander, event, role: 'gate_lead', name: '책임자 기기', phone: leadPhone });
      const { device: seller } = await readyScanner({ recorder, stage, cleanup }, { partner, commander, event, role: 'box_office', name: '매표소 기기', phone: sellerPhone });
      const seatButton = (p, n) => p.locator('button[aria-pressed]').filter({ hasText: /\d+열 \d+번|\d+-\d+/ }).nth(n);
      const tap = async (result) => {
        const waiting = await waitFor('단말기에 뜬 결제', async () => (await simulator.onsiteWaiting()).at(-1), { timeoutMs: 30_000 });
        await simulator.tapOnsite(waiting.paymentKey, result);
      };
      await recorder.step(lead, '온라인 판매가 끝나기 전에는 매표소를 열 수 없다', async (p) => {
        await p.getByRole('link', { name: '매표소' }).first().click();
        await expectText(p, /열 수 없습니다|부터 열 수 있고/);
      }, { covers: ['scanner.office-blocked'] });
      await waitUntilTime(saleEndsAtMs(event) + 30_000);
      await recorder.step(lead, '온라인 판매가 끝나자 책임자가 매표소를 연다', async (p) => {
        await p.reload();
        const open = p.getByRole('button', { name: '매표소 열기' });
        await reloadUntil(p, open, { times: 15 });
        await open.click();
        await p.getByRole('button', { name: '매표소 닫기' }).waitFor();
      }, { covers: ['scanner.office-open'] });
      await recorder.step(seller, '매표 담당이 등급을 고르고 두 자리를 잡는다', async (p) => {
        await p.goto(scanner('/box-office'));
        await p.getByRole('group', { name: '등급' }).getByRole('button', { name: /^S석/ }).click();
        await seatButton(p, 0).click();
        await seatButton(p, 1).click();
        await press(p, '2석 잡기');
        await p.getByRole('button', { name: /단말기로 .* 결제/ }).waitFor();
      }, { covers: ['scanner.sale-seats'] });
      await recorder.step(seller, '단말기에 금액을 보낸다. 손님의 카드가 거절되면 다른 카드를 대라고 알려 준다', async (p) => {
        await p.getByRole('button', { name: /단말기로 .* 결제/ }).click();
        await expectText(p, /단말기에 카드를 대/);
        await tap('DECLINE');
        await expectText(p, /카드가 거절됐습니다/);
      }, { covers: ['scanner.sale-declined'] });
      await recorder.step(seller, '다른 카드로 결제되면 표를 인쇄하고 모두 나왔다고 확인한다', async (p) => {
        await tap('APPROVE');
        await p.getByRole('button', { name: /표 2장 인쇄/ }).click();
        await p.getByRole('dialog').getByRole('button', { name: '모두 나왔습니다' }).click();
        await expectText(p, /표를 뽑았습니다/);
      }, { covers: ['scanner.sale-print'] });
      await recorder.step(lead, '손님이 표를 잃어버려 책임자가 다시 뽑는다. 앞 종이는 쓸 수 없게 된다', async (p) => {
        await p.reload();
        await p.getByRole('button', { name: /S석|₩88,000|88,000/ }).first().click();
        await press(p, '표 다시 뽑기');
        const dialog = p.getByRole('dialog', { name: '표를 다시 뽑을까요?' });
        await dialog.getByRole('radio').first().check({ force: true });
        await press(dialog, '새 표 만들기');
        await p.getByRole('dialog').getByRole('button', { name: '모두 나왔습니다' }).click();
      }, { covers: ['scanner.sale-reissue'] });
      await recorder.step(lead, '손님 사정으로 판매를 취소하면 종이를 돌려받고 카드로 돌려준다', async (p) => {
        await press(p, '판매 취소');
        const dialog = p.getByRole('dialog', { name: '이 판매를 취소할까요?' });
        await dialog.getByRole('radio').last().check({ force: true });
        await dialog.getByRole('checkbox').check({ force: true });
        await press(dialog, '판매 취소');
        await expectText(p, /돌려줬습니다|돌려주는 중입니다/, { timeoutMs: 40_000 });
      }, { covers: ['scanner.sale-cancel'] });
      await recorder.step(seller, '초대권 손님의 이름과 전화번호 뒤 네 자리를 확인하고 표를 뽑는다', async (p) => {
        await p.goto(scanner('/invitations'));
        await p.getByRole('textbox').fill(invited.phoneLast4);
        await p.getByRole('button', { name: /표 뽑기$/ }).first().click();
        await p.getByRole('dialog').getByRole('button', { name: '모두 나왔습니다' }).click();
      }, { covers: ['scanner.invitation-print'] });
      await recorder.step(seller, '휴대폰이 고장 난 예매자를 예매번호로 찾는다. 이름이 다르면 찾지 못한다', async (p) => {
        await p.goto(scanner('/paper-exchange'));
        const boxes = p.getByRole('textbox');
        const fill = async (name) => { await boxes.nth(0).fill(order.paid.bookingNumber); await boxes.nth(1).fill(name); await boxes.nth(2).fill(booker.person.phone.slice(-4)); await press(p, '예매 찾기'); };
        await fill('다른 사람');
        await p.getByRole('alert').first().waitFor();
        await fill('흐름 시험');
        await expectText(p, '예매자 정보가 맞습니다');
      }, { covers: ['scanner.exchange-lookup'] });
      await recorder.step(seller, '신분증을 확인하고 두 장을 종이 표로 바꿔 준다', async (p) => {
        await p.getByText('신분증의 이름과 얼굴을 눈으로 확인했습니다').click();
        await p.getByRole('button', { name: /종이 표 \d장 뽑기/ }).click();
        await p.getByRole('dialog').getByRole('button', { name: '모두 나왔습니다' }).click();
        await press(p, '다음 손님');
      }, { covers: ['scanner.exchange'] });
      await recorder.step(lead, '마지막으로 책임자가 매표소를 닫는다', async (p) => {
        await p.goto(scanner('/box-office'));
        await press(p, '매표소 닫기');
        await p.getByRole('button', { name: '매표소 다시 열기' }).waitFor();
      }, { covers: ['scanner.office-close'] });
    },
  },
];

/** 유보석 한 자리에 초대권을 낸다 */
async function inviteGuest(partner, event, fan) {
  const seat = (await publishedSeats(fan.client, event.eventId)).at(-1);
  const path = `/v1/partner/events/${event.eventId}`;
  const { body: reserved } = await partner.client.call('좌석 유보', `POST ${path}/reserved-seats`, { body: { seatIds: [seat.seatId], reason: 'GUEST' }, expected: [201] });
  const phoneLast4 = '4321';
  await partner.client.call('초대권 발행', `POST ${path}/invitations`, { body: { reservationIds: [reserved.items[0].reservationId], recipientName: '초대 손님', recipientPhoneLast4: phoneLast4 }, expected: [201] });
  return { phoneLast4 };
}
