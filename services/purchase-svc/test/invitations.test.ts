// 초대권의 규칙과 차례(ADR-0712, docs/features/reserved-seats.md §5·§6).
import { beforeEach, describe, expect, test } from 'vitest';
import { maskedName, type ReservedSeatProblem } from '../src/modules/reserved-seats/index.js';
import { ENDS_AT, ENTRY_OPENS_AT, EVENT, PROMOTER, STARTS_AT } from './box-office-world.js';
import { ADMIN, DAY, LEAD, ON_SALE, type ReservedSeatsWorld, reservedSeatsWorld } from './reserved-seats-world.js';

const refusal = (type: ReservedSeatProblem['type'], detail?: string) => expect.objectContaining<Partial<ReservedSeatProblem>>({ type, ...(detail !== undefined ? { detail } : {}) });
const VIEWER = { accountId: ADMIN.accountId, role: 'partner_admin', promoterId: PROMOTER, clientIp: '203.0.113.7' };

let w: ReservedSeatsWorld;
beforeEach(() => {
  w = reservedSeatsWorld();
});
const invited = async (numbers: readonly number[], name?: string) => w.invite(await w.reserve(numbers), name);
const statusOf = async (invitationId: string) => (await w.parts.invitations.list(EVENT, VIEWER)).find((i) => i.invitationId === invitationId)?.status;

describe('발행', () => {
  test('RS-T10 ① 유보석마다 표가 하나씩 나오고, 좌석은 유보인 채로 남으며 자동으로 풀 시각이 지워진다', async () => {
    const seats = await w.reserve([1, 2], { releaseAtMs: ON_SALE + DAY });
    const invitations = await w.invite(seats);
    expect(invitations.map((i) => [i.status, i.spot.label, i.recipient])).toEqual([1, 2].map((n) => ['ISSUED', `R구역 1열 ${n}번`, { name: '홍길동', phoneLast4: '1234' }]));
    expect(new Set(invitations.map((i) => i.ticketId)).size).toBe(2);
    expect((await w.reservations.list(EVENT)).map((s) => [s.invited, s.releaseAtMs])).toEqual([[true, undefined], [true, undefined]]);
  });

  test('RS-T10 ② 티켓 서비스가 답하지 않으면 만드는 중으로 두고, 실행기가 이어서 하나만 만든다', async () => {
    w.tickets.down = true;
    const [waiting] = await invited([1]);
    expect(waiting).toMatchObject({ status: 'ISSUING' });
    w.at(ON_SALE + 1_000);
    await w.runner();
    w.tickets.down = false;
    w.at(ON_SALE + 60_000);
    await w.runner();
    expect(await statusOf(waiting!.invitationId)).toBe('ISSUED');
    expect([...w.tickets.issued.keys()]).toEqual([`${waiting!.invitationId}/1`]);
  });

  test('RS-T10 ③ 한 회차에 살아 있는 초대권은 좌석의 10%까지고, 거두면 다시 발행할 수 있다', async () => {
    w.catalog.totalSeats = 29;
    const [first] = await invited([1, 2]);
    const [third] = await w.reserve([3]);
    await expect(w.invite([third!])).rejects.toEqual(refusal('invitation-limit-exceeded'));
    await w.reclaim(first!.invitationId);
    await expect(w.invite([third!])).resolves.toHaveLength(1);
  });

  test('RS-T10 ④ 장비 자리와 다른 예매처 몫, 이미 초대권이 나간 좌석에는 발행하지 않는다', async () => {
    for (const [n, reason] of (['EQUIPMENT', 'OTHER_OUTLET'] as const).entries()) {
      await expect(w.invite(await w.reserve([n], { reason }))).rejects.toEqual(refusal('invitation-not-allowed'));
    }
    const seats = await w.reserve([5]);
    await w.invite(seats);
    await expect(w.invite(seats)).rejects.toEqual(refusal('reserved-seat-invited'));
  });
});

describe('현장에서 주기', () => {
  test('RS-T11 ① 확인하기 전에는 같은 표를 다시 주고, 확인한 뒤에는 책임자가 다시 뽑아야 새 표가 나온다', async () => {
    const [i] = await invited([1]);
    const first = await w.parts.tickets.print(i!.invitationId, LEAD);
    expect(first).toMatchObject({ label: 'R구역 1열 1번', tierName: 'R석', gateZone: '서문', price: 0 });
    expect(await w.parts.tickets.print(i!.invitationId, LEAD)).toEqual(first);
    await w.parts.tickets.confirmPrint(i!.invitationId, LEAD);
    await expect(w.parts.tickets.print(i!.invitationId, LEAD)).rejects.toEqual(refusal('invitation-state-conflict'));
    const second = await w.parts.tickets.reissue(i!.invitationId, LEAD, 'LOST');
    expect(second.ticketId).not.toBe(first.ticketId);
    expect([...w.tickets.voided]).toEqual([`${i!.invitationId}/1`]);
  });

  test('BX-T32 ③ 시야 제한 좌석의 초대권이면 종이에 적을 값을 준다', async () => {
    w.catalog.restrictedView.add(2);
    const marks = [];
    for (const i of await invited([1, 2])) marks.push((await w.parts.tickets.print(i.invitationId, LEAD)).restrictedView);
    expect(marks).toEqual([undefined, true]);
  });

  test('RS-T11 ② 입장한 표는 다시 뽑지 않고, 다시 뽑다 멈추면 같은 세대를 잇는다', async () => {
    const [entered, stuck] = await invited([1, 2]);
    for (const i of [entered!, stuck!]) await w.parts.tickets.confirmPrint(i.invitationId, LEAD);
    w.tickets.entered.add(`${entered!.invitationId}/1`);
    await expect(w.parts.tickets.reissue(entered!.invitationId, LEAD, 'LOST')).rejects.toEqual(refusal('invitation-state-conflict', '이미 입장한 표입니다'));
    const issue = w.tickets.issue.bind(w.tickets);
    w.tickets.issue = async (q) => {
      w.tickets.down = true;
      return issue(q);
    };
    await expect(w.parts.tickets.reissue(stuck!.invitationId, LEAD, 'LOST')).rejects.toEqual(refusal('dependency-unavailable'));
    w.tickets.issue = issue;
    w.tickets.down = false;
    await w.parts.tickets.reissue(stuck!.invitationId, LEAD, 'LOST');
    expect([...w.tickets.issued.keys()].filter((k) => k.startsWith(stuck!.invitationId))).toEqual([`${stuck!.invitationId}/1`, `${stuck!.invitationId}/2`]);
  });

  test('RS-T11 ③ 다른 회차의 스태프에게는 없는 초대권이다', async () => {
    const [i] = await invited([1]);
    await expect(w.parts.tickets.print(i!.invitationId, { ...LEAD, eventId: '0194f065-0000-7000-8000-0000000000e2' })).rejects.toEqual(refusal('not-found'));
  });
});

describe('거두기와 회차 변경', () => {
  test('RS-T13 ① 입장 시작 전에는 거두고, 좌석은 유보석으로 남아 풀 수 있다. 다시 거둬도 같다', async () => {
    const seats = await w.reserve([1]);
    const [i] = await w.invite(seats);
    expect(await w.reclaim(i!.invitationId)).toMatchObject({ status: 'RECLAIMED' });
    expect(await w.reclaim(i!.invitationId)).toMatchObject({ status: 'RECLAIMED' });
    expect([...w.tickets.voided]).toEqual([`${i!.invitationId}/1`]);
    expect(w.isTaken(1)).toBe(true);
    expect(await w.release(seats)).toBe(1);
  });

  test('RS-T13 ② 입장이 시작됐거나, 입장했거나, 표를 만드는 중이면 거두지 않는다', async () => {
    const [entered] = await invited([1]);
    w.tickets.entered.add(`${entered!.invitationId}/1`);
    await expect(w.reclaim(entered!.invitationId)).rejects.toEqual(refusal('invitation-not-reclaimable'));
    w.tickets.down = true;
    const [issuing] = await invited([2]);
    await expect(w.reclaim(issuing!.invitationId)).rejects.toEqual(refusal('invitation-not-reclaimable'));
    w.tickets.down = false;
    const [ready] = await invited([3]);
    w.at(ENTRY_OPENS_AT);
    await expect(w.reclaim(ready!.invitationId)).rejects.toEqual(refusal('invitation-not-reclaimable'));
    expect(w.tickets.voided.size).toBe(0);
  });

  test('RS-T14 ① 회차가 취소되면 표를 모두 무효로 하고 끝낸다. 티켓 서비스가 답할 때까지 되풀이한다', async () => {
    const [i] = await invited([1]);
    w.tables.cancelledEvents.add(EVENT);
    w.tickets.down = true;
    await w.runner();
    expect(await statusOf(i!.invitationId)).toBe('ISSUED');
    w.tickets.down = false;
    await w.runner();
    expect(await statusOf(i!.invitationId)).toBe('EVENT_CANCELLED');
    expect([...w.tickets.voided]).toEqual([`${i!.invitationId}/1`]);
  });

  test('RS-T14 ② 회차가 연기되면 초대권을 그대로 두고, 이름은 새 날짜에서 1개월 뒤 지운다', async () => {
    await invited([1]);
    w.owners.info = { promoterId: PROMOTER, endsAtMs: ENDS_AT + 60 * DAY };
    w.catalog.times = { ...w.catalog.times, eventStartsAtMs: STARTS_AT + 60 * DAY };
    w.at(ENDS_AT + 32 * DAY);
    await w.runner();
    expect((await w.parts.invitations.list(EVENT, VIEWER))[0]).toMatchObject({ status: 'ISSUED', recipient: { name: '홍길동' } });
    w.at(ENDS_AT + 91 * DAY + 1);
    await w.untilPurge();
    expect((await w.parts.invitations.list(EVENT, VIEWER))[0]).not.toHaveProperty('recipient');
  });
});

describe('개인정보', () => {
  test('RS-T15 ① [ASVS v5.0.0-14.2.4] 목록을 볼 때마다 이름 없이 접속기록이 하나씩 남는다', async () => {
    await invited([1, 2]);
    await w.parts.invitations.list(EVENT, VIEWER);
    await w.parts.invitations.list(EVENT, VIEWER);
    expect(w.tables.accesses).toHaveLength(2);
    expect(w.tables.accesses[0]).toMatchObject({ action: 'LIST', targetKind: 'INVITATION_LIST', promoterId: PROMOTER, eventId: EVENT, targetCount: 2, actorRole: 'partner_admin', sourceIp: '203.0.113.7' });
    expect(JSON.stringify(w.tables.accesses)).not.toContain('홍길동');
  });

  test('RS-T15 ② [ASVS v5.0.0-16.5.3] 접속지를 모르면 이름을 주지 않는다', async () => {
    await invited([1]);
    await expect(w.parts.invitations.list(EVENT, { ...VIEWER, clientIp: '' })).rejects.toThrow('접속지');
    expect(w.tables.accesses).toEqual([]);
  });

  test('RS-T16 ① 회차가 끝나고 31일이 지나기 전에는 두고, 지나면 이름과 번호를 지운다', async () => {
    await invited([1]);
    w.at(ENDS_AT + 31 * DAY - 1);
    await w.runner();
    expect((await w.parts.invitations.list(EVENT, VIEWER))[0]?.recipient).toEqual({ name: '홍길동', phoneLast4: '1234' });
    w.at(ENDS_AT + 31 * DAY);
    await w.untilPurge();
    expect((await w.parts.invitations.list(EVENT, VIEWER))[0]).not.toHaveProperty('recipient');
  });

  test.each([['홍길동', '홍*동'], ['남궁민수', '남**수'], ['김솔', '김*'], ['솔', '솔'], [' 김솔 ', '김*']])('RS-T15 ③ 현장에는 %s을 %s로 가려 보인다', (name, masked) => {
    expect(maskedName(name)).toBe(masked);
  });
});
