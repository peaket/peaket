// 초대권 창구(ADR-0712, docs/features/reserved-seats.md §5.2·§11 RS-T11). 서버의 규칙을 흉내 낸 창구 서버에 진짜 InvitationDesk를 붙인다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invitationTicketNotices } from '../src/features/box-office/model/box-office-text.ts';
import { type InvitationApi, InvitationDesk } from '../src/features/invitation/model/invitation-desk.ts';
import { foundInvitations, invitationStatusOf } from '../src/features/invitation/model/invitation-text.ts';
import { type BoxOfficeInfo, type PaperTicket, ScannerApiError, type ScannerInvitation } from '../src/shared/api/client.ts';

const NOW = '2026-12-31T09:00:00.000Z';
const guest = (n: number, over: Partial<ScannerInvitation> = {}): ScannerInvitation => ({ invitationId: `inv-${n}`, recipientMasked: '홍*동', recipientPhoneLast4: `000${n}`, seatLabel: `R구역 1열 ${n}번`, tierName: 'R석', ready: true, ...over });
const conflict = () => new ScannerApiError(409, 'invitation-state-conflict', '지금 상태에서는 표를 뽑을 수 없습니다');

/** 처음 인쇄를 확인하기 전까지만 표를 주고, 다시 뽑으면 QR이 바뀐다 */
class InvitationServer implements InvitationApi {
  items = [guest(1), guest(2)];
  generation = 1;
  /** 다음 확인을 처리한 뒤 답만 잃는다 */
  losesAnswer = false;

  boxOffice = async (): Promise<BoxOfficeInfo> => ({ eventId: 'ev-1', status: 'DISABLED', opensAt: NOW, closesAt: NOW, maxSeatsPerSale: 4, unsettledCount: 0 });
  invitations = async () => this.items;
  invitationTickets = async (id: string) => {
    if (this.#find(id).printedAt !== undefined) throw conflict();
    return this.#papers(id);
  };
  confirmInvitationPrint = async (id: string) => {
    this.items = this.items.map((i) => (i.invitationId === id ? { ...i, printedAt: NOW } : i));
    if (this.losesAnswer) throw new TypeError('fetch failed');
    return this.#find(id);
  };
  reissueInvitation = async (id: string) => {
    this.items = this.items.map((i) => (i.invitationId === id ? { ...i, printedAt: undefined } : i));
    this.generation += 1;
    return this.#papers(id);
  };
  #find = (id: string): ScannerInvitation => {
    const found = this.items.find((i) => i.invitationId === id);
    if (!found) throw new ScannerApiError(404, 'not-found', '찾을 수 없습니다');
    return found;
  };
  #papers = (id: string): PaperTicket[] => [{ ticketId: id, seatLabel: this.#find(id).seatLabel, tierName: 'R석', price: 0, gateZone: '동문', qr: `QR-${id}-${this.generation}` }];
}

async function stage() {
  const server = new InvitationServer();
  const desk = new InvitationDesk({ api: server, eventId: 'ev-1', endIfRefused: () => false });
  await desk.refresh();
  return { server, desk };
}

test('RS-T11 ⑪ 매표소 판매를 켜지 않은 회차에서도 표를 뽑고, 다 나왔다고 확인하면 표를 준 것으로 바뀐다', async () => {
  const { desk } = await stage();
  await desk.print('inv-1');
  assert.deepEqual(desk.snapshot().printing?.tickets.map((t) => [t.qr, t.price]), [['QR-inv-1-1', 0]]);
  await desk.confirmPrinted();
  const { printing, items, notice } = desk.snapshot();
  assert.deepEqual([printing, items[0]?.printedAt, notice?.text], [undefined, NOW, '표를 건네주세요']);
});

test('RS-T11 ⑫ 인쇄 확인의 답을 잃으면 표를 화면에 남기고, 실패했다고 말하지 않는다', async () => {
  const { desk, server } = await stage();
  await desk.print('inv-1');
  server.losesAnswer = true;
  await desk.confirmPrinted();
  const { printing, notice } = desk.snapshot();
  assert.deepEqual([printing?.invitationId, notice?.tone], ['inv-1', 'warning']);
  assert.match(notice?.text ?? '', /답을 받지 못했습니다/);
});

test('RS-T11 ⑬ 그사이 다른 창구가 준 표는 뽑지 못한다고 알리고 목록을 새로 읽는다. 다시 뽑으면 새 표가 온다', async () => {
  const { desk, server } = await stage();
  await server.confirmInvitationPrint('inv-1');
  await desk.print('inv-1');
  assert.match(desk.snapshot().notice?.text ?? '', /지금 표를 뽑을 수 없습니다/);
  assert.deepEqual([desk.snapshot().printing, desk.snapshot().items[0]?.printedAt], [undefined, NOW]);
  await desk.reissue('inv-1', 'LOST');
  assert.equal(desk.snapshot().printing?.tickets[0]?.qr, 'QR-inv-1-2');
});

test('RS-T11 ⑭ 좌석이나 번호로 찾고, 상태를 이름으로 보인다. 표의 안내에는 영수증이 없다', () => {
  const items = [guest(1), guest(2, { recipientPhoneLast4: undefined })];
  const seatsOf = (words: string) => foundInvitations(items, words).map((i) => i.invitationId);
  assert.deepEqual([seatsOf(''), seatsOf('0001'), seatsOf('1열2번'), seatsOf('9999')], [['inv-1', 'inv-2'], ['inv-1'], ['inv-2'], []]);
  assert.deepEqual([invitationStatusOf({ ready: false }).label, invitationStatusOf({ ready: true }).label, invitationStatusOf({ ready: true, printedAt: NOW }).label], ['표 만드는 중', '표 주기 전', '표를 줌']);
  assert.ok(invitationTicketNotices().every((n) => !n.includes('영수증')));
});
