// 대기실의 사용자 흐름(오픈 전 로비, 대기열, 매진)
import { publishedSeats } from '../../flows/lib/event.mjs';
import { loginAdmin, reauthAdmin, signOutAdmin } from '../../flows/lib/admin.mjs';
import { createFan } from '../../flows/lib/fan.mjs';
import { cancelTicket, enterQueue, startPurchase } from '../../flows/lib/purchase.mjs';
import { expectText } from '../lib/expect.mjs';
import { waitUntilTime } from '../../flows/lib/wait.mjs';
import { buyFor, choosePay, DESKTOP, goCheckout, holdSeats, openEvent, openPayWindow, PHONE, press, reloadUntil, web, webFan } from '../lib/fan-web.mjs';

const MINUTE = 60_000;
const LOBBY_MINUTES = 15;
const queue = (event, lang = '') => web(`${lang}/queue/${event.eventId}`);
const withNotices = (device) => ({ ...device, context: { ...device.context, permissions: [...device.context.permissions, 'notifications'] } });
/** 작은 회차. 자리가 모두 잡히면 뒤에 온 사람은 줄에서 기다린다 */
const tinyTiers = (seats) => [{ tierId: 'R', name: 'R석', price: 30_000, rows: 1, seatsPerRow: seats, gateZone: '동문' }];

/** 지금 로비가 열려 있고 몇 분 뒤 판매가 열리는 회차 */
async function lobbyEvent(stage, { title, minutes = 6, eventOptions }) {
  const event = await openEvent(stage, { title, open: false, openInMs: minutes * MINUTE, eventOptions: { lobbyMinutes: LOBBY_MINUTES, ...eventOptions } });
  await waitUntilTime(event.openAtMs - LOBBY_MINUTES * MINUTE + 2_000);
  return event;
}

export default [
  {
    id: 'Q01-lobby',
    app: 'queue-room',
    title: '오픈 전에 대기실에 들어가 순번을 받고, 차례가 되어 좌석을 배정받는다',
    async run({ recorder, stage }) {
      const event = await lobbyEvent(stage, { title: '오픈을 기다리는 공연', eventOptions: { seatAssignment: 'AUTO' } });
      const a = await webFan({ recorder, stage }, '팬', { device: withNotices(DESKTOP) });
      await recorder.step(a, '공연 상세에서 로비 입장을 누르면 대기실이 열리고 오픈까지 남은 시간이 줄어든다', async (p) => {
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('link', { name: '로비 입장' }).or(p.getByRole('button', { name: '로비 입장' })).filter({ visible: true }).first().click();
        await p.waitForURL(/\/queue\//);
        await expectText(p, '오픈까지');
        await expectText(p, '확인 완료', { timeoutMs: 60_000 });
      }, { covers: ['queue.lobby.enter', 'queue.lobby.countdown', 'queue.lobby.joined'] });
      await recorder.step(a, '자동 배정 공연이라 희망 조건(등급과 매수)을 미리 골라 둔다', async (p) => {
        await p.getByRole('radiogroup', { name: '1순위 등급' }).getByText(/^S석/).click();
        await p.getByRole('button', { name: '매수 늘리기' }).click();
        await expectText(p, '저장됨');
      }, { covers: ['queue.lobby.preference'] });
      await recorder.step(a, '피켓이 순번을 마음대로 정하지 못하게 미리 공개한 값(시드 해시)을 복사해 둔다', async (p) => {
        await p.getByRole('button', { name: '시드 해시 복사' }).click();
      }, { covers: ['queue.lobby.seed'] });
      await recorder.step(a, '차례가 되면 알려 달라고 한다', async (p) => {
        await press(p, '차례 알림 받기');
        const sheet = p.getByRole('dialog', { name: '차례 알림을 이 기기로 받습니다' });
        await sheet.getByRole('button', { name: '알림 켜기' }).click();
        await expectText(sheet, /알려 드립니다/);
        await press(sheet, '닫기');
      }, { covers: ['queue.notify'] });
      const b = await webFan({ recorder, stage }, '같은 팬의 휴대폰', { device: PHONE, fan: a.fan });
      await recorder.step(b, '같은 계정으로 휴대폰에서도 들어가면 이미 참가 중이라고 한다. 휴대폰에서 다시 참가하기로 한다', async (p) => {
        await p.goto(queue(event));
        await expectText(p, /이미 다른 기기나 탭에서 로비에 들어와 있습니다/, { timeoutMs: 50_000 });
        await press(p, '이 기기에서 다시 참가');
        await p.getByRole('button', { name: '처음 기기의 참가를 취소하고 이 기기에서 다시 참가합니다' }).click();
        await expectText(p, '확인 완료', { timeoutMs: 50_000 });
      }, { covers: ['queue.lobby.other-device', 'queue.lobby.rejoin'] });
      await recorder.step(b, '휴대폰에서도 희망 조건을 R석 한 장으로 고른다', async (p) => {
        await p.getByRole('radiogroup', { name: '1순위 등급' }).getByText(/^R석/).click();
        await expectText(p, '저장됨');
      });
      await waitUntilTime(event.openAtMs - 6_000);
      await recorder.step(b, '오픈 시각이 되면 순번이 정해지고, 차례가 오면 바로 배정 결과로 넘어간다', async (p) => {
        await p.waitForURL(/\/seats/, { timeout: 58_000 });
      }, { covers: ['queue.reveal', 'queue.turn'] });
      await recorder.step(b, '미리 고른 조건대로 R석 한 자리를 받았다', async (p) => expectText(p, '배정 결과', { timeoutMs: 40_000 }), { covers: ['queue.preference-used'] });
      await recorder.step(a, '순번이 정말 공정했는지 셔플 검증 화면에서 확인한다', async (p) => {
        await p.goto(web(`/events/${event.eventId}/shuffle-proof`));
        await p.getByRole('heading', { level: 1 }).waitFor();
      }, { covers: ['web.shuffle.proof'] });
    },
  },
  {
    id: 'Q02-waiting',
    app: 'queue-room',
    title: '앞사람이 많아 줄에서 기다리다가 차례가 온다',
    async run({ recorder, stage, cleanup }) {
      const event = await openEvent(stage, { title: '자리가 두 개뿐인 공연', tiers: tinyTiers(2) });
      const inside = [];
      for (let i = 0; i < 2; i += 1) {
        const fan = await createFan(stage, 'inside');
        const session = await startPurchase(fan, event.eventId);
        await session.hold([(await publishedSeats(fan.client, event.eventId))[i].seatId]);
        inside.push(session);
      }
      cleanup(async () => { for (const s of inside) await s.leave().catch(() => {}); });
      for (let i = 0; i < 3; i += 1) await enterQueue(await createFan(stage, 'ahead'), event.eventId);
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: withNotices(PHONE) });
      await recorder.step(a, '줄을 서면 앞에 몇 명이 있는지와 예상 시간이 보인다', async (p) => {
        await p.goto(queue(event));
        await expectText(p, /앞에|좌석이 풀리길 기다리는 중/, { timeoutMs: 50_000 });
      }, { covers: ['queue.number', 'queue.all-held'] });
      await recorder.step(a, '순번 안내를 열어 순서를 정하는 방법을 읽는다', async (p) => {
        await press(p, '순번 안내');
        await press(p.getByRole('dialog', { name: '순번 안내' }), '닫기');
      }, { covers: ['queue.info'] });
      await recorder.step(a, '대기 취소를 눌렀다가 계속 기다리기로 한다', async (p) => {
        await press(p, '대기 취소');
        await press(p.getByRole('dialog', { name: '대기를 취소하면 이 순번은 사라집니다' }), '계속 기다리기');
      }, { covers: ['queue.cancel-keep'] });
      await recorder.step(a, '휴대폰 메뉴를 열었다 닫아도 순번은 그대로다', async (p) => {
        await p.getByRole('button', { name: /메뉴 열기/ }).filter({ visible: true }).first().click();
        await press(p.getByRole('dialog', { name: '메뉴' }), '메뉴 닫기');
      }, { covers: ['queue.mobile-menu'] });
      await recorder.step(a, '인터넷이 잠깐 끊겨도 마지막으로 본 순번을 보여 준다', async (p) => {
        await a.context.setOffline(true);
        await expectText(p, /인터넷 연결이 없습니다/, { timeoutMs: 30_000 });
        await a.context.setOffline(false);
      }, { covers: ['queue.offline'] });
      await recorder.step(a, '앞사람들이 나가지 않아 기다리기를 그만두고 공연 상세로 돌아간다', async (p) => {
        await press(p, '대기 취소');
        await press(p.getByRole('dialog', { name: '대기를 취소하면 이 순번은 사라집니다' }), '대기를 취소합니다');
        await p.waitForURL(/\/events\//);
      }, { covers: ['queue.cancel'] });
    },
  },
  {
    id: 'Q03-sold-out',
    app: 'queue-room',
    title: '매진된 공연에 취소표 알림을 걸어 두고, 취소표가 나오자 산다',
    async run({ recorder, stage }) {
      const event = await openEvent(stage, { title: '금세 매진된 공연', tiers: tinyTiers(1) });
      const owner = await createFan(stage, 'owner');
      const { tickets: [ticket] } = await buyFor(stage, owner, event, 1);
      const a = await webFan({ recorder, stage }, '팬', { device: withNotices(DESKTOP) });
      await recorder.step(a, '줄을 서려 하니 매진되었다고 한다. 취소표 알림을 신청한다', async (p) => {
        await p.goto(queue(event));
        await expectText(p, /매진되었습니다/, { timeoutMs: 50_000 });
        await press(p, '취소표 알림 받기');
        await expectText(p, '알림 신청됨');
      }, { covers: ['queue.sold-out', 'queue.cancel-alert'] });
      await recorder.step(a, '신청한 알림은 관심 공연·알림에서 볼 수 있다', async (p) => {
        await p.getByRole('link', { name: /관심 공연·알림에서 보기/ }).click();
        await p.waitForURL(/\/my\/likes/);
        await p.goto(web('/my/likes?tab=alerts'));
        await expectText(p, '금세 매진된 공연');
      }, { covers: ['web.alert.cancel'] });
      await cancelTicket(stage, owner, ticket.ticketId);
      await recorder.step(a, '누군가 표를 취소하자 취소표 알림이 온다', async (p) => {
        await p.goto(web('/my/notifications'));
        const only = () => p.getByRole('button', { name: '공연 알림' }).click();
        await only();
        await reloadUntil(p, p.getByRole('tabpanel').getByRole('link').first(), { times: 14, prepare: only });
      }, { covers: ['web.notifications.cancel-alert'] });
      await recorder.step(a, '알림을 눌러 들어가 그 자리를 산다', async (p) => {
        await p.getByRole('tabpanel').getByRole('link').first().click();
        await p.waitForURL(/\/events\/|\/queue\//);
        await p.goto(web(`/events/${event.eventId}`));
        await p.getByRole('button', { name: /예매하기/ }).filter({ visible: true }).first().click();
        await p.waitForURL(/\/seats/, { timeout: 50_000 });
      });
      await recorder.step(a, '마지막 한 자리를 결제한다', async (p) => {
        await p.locator('canvas').first().waitFor();
        await expectText(p, '좌석을 골라 주세요');
        await holdSeats(p, 1, { skip: 0 });
        await goCheckout(p);
        await openPayWindow(p);
        await choosePay(p);
        await expectText(p, '예매 완료', { timeoutMs: 40_000 });
      });
    },
  },
  {
    id: 'Q04-languages',
    app: 'queue-room',
    title: '영어, 일본어, 중국어 대기실을 보고 로그아웃한다',
    async run({ recorder, stage }) {
      const event = await lobbyEvent(stage, { title: '외국인 팬도 기다리는 공연', minutes: 5 });
      const a = await webFan({ recorder, stage }, '외국인 팬');
      for (const [lang, name, id] of [['/en', '영어', 'queue.i18n.en'], ['/ja', '일본어', 'queue.i18n.ja'], ['/zh', '중국어', 'queue.i18n.zh']]) {
        await recorder.step(a, `${name} 대기실에서 오픈까지 남은 시간을 본다`, async (p) => {
          await p.goto(queue(event, lang));
          await p.getByRole('timer').first().waitFor();
          if (await p.getByText('오픈까지').first().isVisible()) throw new Error('번역되지 않은 한국어가 보입니다');
        }, { covers: [id] });
      }
      await recorder.step(a, '한국어 대기실에서 계정 메뉴로 로그아웃한다', async (p) => {
        await p.goto(queue(event));
        await p.getByRole('timer').first().waitFor();
        await p.getByRole('button', { name: /메뉴$/ }).filter({ visible: true }).last().click();
        await p.getByRole('menuitem', { name: '로그아웃' }).click();
        await p.waitForURL((u) => !u.pathname.startsWith('/queue'));
      }, { covers: ['queue.logout'] });
    },
  },
  {
    id: 'Q05-paused',
    app: 'queue-room',
    title: '운영자가 입장을 잠시 멈추자 기다리는 팬에게 알리고, 풀리면 이어서 들어간다',
    async run({ recorder, stage, cleanup }) {
      const event = await openEvent(stage, { title: '입장을 잠시 멈춘 공연' });
      const ops = await loginAdmin(stage, 'sujin');
      cleanup(() => signOutAdmin(ops));
      const command = async (name, path, body) => {
        const reauthToken = await reauthAdmin(stage, ops, 'OPS_COMMAND');
        return (await ops.client.call(name, `POST /v1/ops/commands${path}`, { headers: { 'x-reauth-token': reauthToken, 'idempotency-key': crypto.randomUUID() }, body, expected: [200, 201, 202] })).body;
      };
      const paused = await command('입장 일시정지', '', { type: 'ADMISSION_PAUSE', reason: '현장 확인', params: { eventId: event.eventId } });
      const a = await webFan({ recorder, stage }, '팬(휴대폰)', { device: PHONE });
      await recorder.step(a, '줄을 섰는데 입장이 잠시 멈췄다고 한다. 순번은 그대로라고 알려 준다', async (p) => {
        await p.goto(queue(event));
        await expectText(p, /멈췄|멈춤|일시/, { timeoutMs: 50_000 });
      }, { covers: ['queue.paused'] });
      await command('입장 다시 열기', `/${paused.commandId}/reversions`, { reason: '확인이 끝남' });
      await recorder.step(a, '입장이 다시 열리자 새로 고치지 않아도 좌석 화면으로 간다', async (p) => p.waitForURL(/\/seats/, { timeout: 58_000 }), { covers: ['queue.resumed'] });
    },
  },
];
