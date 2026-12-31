// 유보석·초대권 저장소의 계약 시험(ADR-0710·0712). 메모리 구현(단위)과 purchase DB 구현(통합)이 같은 묶음을 지난다.
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { InvitationListAccess } from '../src/modules/reserved-seats/domain/invitation-access.js';
import type { InvitationStore, ReservationReason, ReservedSeatStore } from '../src/modules/reserved-seats/index.js';
import { spot } from './reserved-seats-world.js';

export interface ReservedSeatStoreStage {
  readonly reservations: ReservedSeatStore;
  readonly invitations: InvitationStore;
  /** 결제 중인 주문이 그 좌석을 쓴다. 이미 쓰이는 좌석이면 거짓 */
  sellOnline(eventId: string, seatId: string): Promise<boolean>;
  openSale(eventId: string): Promise<void>;
  openBoxOffice(eventId: string): Promise<void>;
  cancelEvent(eventId: string): Promise<void>;
  accesses(eventId: string): Promise<InvitationListAccess[]>;
}

const NOW = Date.parse('2026-12-27T10:00:00.000Z');
const actor = { accountId: '0194f065-0000-7000-8000-00000000a0a1' };
const staff = { accountId: '0194f065-0000-7000-8000-00000000a0a2', deviceId: 'device-1' };
const accessOf = (eventId: string) => (count: number): InvitationListAccess => ({ eventKey: randomUUID(), sourceService: 'purchase-svc', actorAccountId: actor.accountId, actorRole: 'partner_admin', action: 'LIST', targetKind: 'INVITATION_LIST', promoterId: randomUUID(), eventId, pageLimit: Math.max(1, count), targetCount: count, sourceIp: '203.0.113.7', occurredAt: new Date(NOW).toISOString() });

export function reservedSeatStoreContract(stage: () => Promise<ReservedSeatStoreStage>): void {
  /** 한 회차의 유보와 초대를 짧게 부른다 */
  async function onEvent() {
    const s = await stage();
    const eventId = randomUUID();
    const place = (numbers: readonly number[], q: { reason?: ReservationReason; releaseAtMs?: number; nowMs?: number } = {}) => {
      const seats = numbers.map((n) => ({ reservationId: randomUUID(), spot: spot(n) }));
      const placed = s.reservations.place({ eventId, seats, reason: q.reason ?? 'GUEST', actor, nowMs: q.nowMs ?? NOW, ...(q.releaseAtMs !== undefined ? { releaseAtMs: q.releaseAtMs } : {}) });
      return { ids: seats.map((x) => x.reservationId), placed };
    };
    const hold = (reservationIds: readonly string[], storeHeld = true) => s.reservations.hold({ eventId, reservationIds, storeHeld, actor, nowMs: NOW });
    const reserve = async (numbers: readonly number[], q: Parameters<typeof place>[1] & { storeHeld?: boolean } = {}): Promise<string[]> => {
      const { ids, placed } = place(numbers, q);
      expect(await placed).toEqual({ ok: true });
      expect(await hold(ids, q.storeHeld)).toEqual({ ok: true });
      return ids;
    };
    const release = (reservationIds: readonly string[]) => s.reservations.release({ eventId, reservationIds, actor, nowMs: NOW });
    const invite = (reservationIds: readonly string[], limit = 10) => s.invitations.create({ eventId, invitations: reservationIds.map((reservationId) => ({ invitationId: randomUUID(), reservationId })), recipient: { name: '홍길동', phoneLast4: '1234' }, limit, personalDataUntilMs: NOW + 1_000, actor, nowMs: NOW });
    const issued = async (reservationId: string): Promise<string> => {
      const created = await invite([reservationId]);
      if (typeof created === 'string') throw new Error(created);
      const { invitationId } = created[0]!;
      expect(await s.invitations.saveTicket({ invitationId, generation: 1, ticketId: randomUUID(), nowMs: NOW })).toBe(true);
      return invitationId;
    };
    const numbers = async () => (await s.reservations.list(eventId)).map((r) => r.spot.index);
    return { ...s, eventId, place, hold, reserve, release, invite, issued, numbers };
  }

  test('RS-T2 ① 유보한 좌석은 온라인에서 팔리지 않고, 팔리는 좌석은 유보되지 않는다. 풀면 다시 팔린다', async () => {
    const s = await onEvent();
    const [id] = await s.reserve([1]);
    expect(await s.sellOnline(s.eventId, spot(1).seatId)).toBe(false);
    expect(await s.sellOnline(s.eventId, spot(2).seatId)).toBe(true);
    const { ids, placed } = s.place([2, 3]);
    expect(await placed).toEqual({ ok: true });
    expect(await s.hold(ids)).toEqual({ ok: false, seatIds: [spot(2).seatId] });
    expect(await s.numbers()).toEqual([1]);
    expect(await s.sellOnline(s.eventId, spot(3).seatId)).toBe(true);
    expect(await s.release([id!])).toEqual([{ reservationId: id, eventId: s.eventId, spot: spot(1) }]);
    expect(await s.sellOnline(s.eventId, spot(1).seatId)).toBe(true);
  });

  test('RS-T3 ⑯ 결제 중이거나 팔렸거나 다시 유보한 좌석을 뺀 나머지만 팔리지 않은 좌석이다', async () => {
    const s = await onEvent();
    await s.reserve([1]);
    await s.sellOnline(s.eventId, spot(2).seatId);
    const unsold = await s.reservations.unsoldSeatIds(s.eventId, [1, 2, 3].map((n) => spot(n).seatId));
    expect([...unsold]).toEqual([spot(3).seatId]);
  });

  test('RS-T20 ① 유보석은 구역과 등급마다 세고, 푼 좌석과 결제 중인 좌석은 유보에도 판매에도 세지 않는다', async () => {
    const s = await onEvent();
    const other = await onEvent();
    const [, second] = await s.reserve([1, 2, 3]);
    await s.release([second!]);
    await s.sellOnline(s.eventId, spot(4).seatId);
    expect(await s.reservations.seatCounts([s.eventId, other.eventId])).toEqual([
      { eventId: s.eventId, soldSeats: 0, reserved: [{ sectionId: 'S1', tierId: 'R', seats: 2 }] },
      { eventId: other.eventId, soldSeats: 0, reserved: [] },
    ]);
  });

  test('RS-T1 ⑫ 이미 유보했거나 유보하는 중인 좌석은 다시 적지 않고, 회차가 다르면 적는다', async () => {
    const s = await onEvent();
    await s.reserve([1]);
    await s.place([2]).placed;
    expect(await s.place([1, 2, 3]).placed).toEqual({ ok: false, seatIds: [spot(1).seatId, spot(2).seatId] });
    const other = await onEvent();
    expect(await other.place([1]).placed).toEqual({ ok: true });
  });

  test('RS-T4 ⑪ 되돌리기는 유보하는 중인 줄만 끝내고, 되돌린 유보는 끝까지 하지 못한다', async () => {
    const s = await onEvent();
    const held = await s.reserve([1]);
    const { ids, placed } = s.place([2], { nowMs: NOW - 61_000 });
    await placed;
    expect(await s.reservations.stalePlacements(NOW - 60_000, 100_000)).toContain(ids[0]);
    expect((await s.reservations.abandon({ reservationIds: [...held, ...ids], nowMs: NOW })).map((r) => r.reservationId)).toEqual(ids);
    expect(await s.hold(ids)).toMatchObject({ ok: false });
    expect(await s.numbers()).toEqual([1]);
    expect(await s.reservations.stalePlacements(NOW - 60_000, 100_000)).not.toContain(ids[0]);
  });

  test('RS-T4 ⑫ 좌석 저장소와 어긋난 줄은 맞출 때까지 남고, 켤 줄은 판매를 연 뒤에만 나온다', async () => {
    const s = await onEvent();
    const [before] = await s.reserve([1], { storeHeld: false });
    const [released] = await s.reserve([2]);
    await s.release([released!]);
    const unsynced = async () => (await s.reservations.unsynced({ beforeMs: NOW + 1, limit: 100, eventId: s.eventId })).map((r) => [r.reservationId, r.shouldHold]);
    expect(await unsynced()).toEqual([[released, false]]);
    await s.openSale(s.eventId);
    expect(new Map((await unsynced()) as [string, boolean][])).toEqual(new Map([[before!, true], [released!, false]]));
    await s.reservations.postponeSync([before!], NOW + 5);
    expect(await unsynced()).toEqual([[released, false]]);
    await s.reservations.markSynced([released!]);
    expect(await unsynced()).toEqual([]);
    expect(await s.reservations.oldestUnsyncedAt()).toBeLessThanOrEqual(NOW);
  });

  test('RS-T3 ⑫ 풀 때 초대권이 나간 좌석, 이미 푼 좌석, 다른 회차의 유보가 섞이면 하나도 풀지 않는다', async () => {
    const s = await onEvent();
    const other = await onEvent();
    const [a, b, c] = await s.reserve([1, 2, 3]);
    await s.invite([a!]);
    expect(await s.release([a!, b!])).toBe('INVITED');
    await s.release([c!]);
    expect(await s.release([b!, c!])).toBe('GONE');
    expect(await s.release([b!, ...(await other.reserve([1]))])).toBe('GONE');
    expect(await s.numbers()).toEqual([1, 2]);
  });

  test('RS-T6 ⑩ 시각이 된 회차만 알리고, 초대권이 나간 좌석은 빼고 정한 수씩 푼다', async () => {
    const s = await onEvent();
    const ids = await s.reserve([1, 2, 3], { releaseAtMs: NOW + 1_000 });
    await s.reserve([4], { releaseAtMs: NOW + 1_001 });
    await s.invite([ids[1]!]);
    const releaseDue = (limit: number) => s.reservations.releaseMatching({ eventId: s.eventId, match: { dueByMs: NOW + 1_000 }, cause: 'SCHEDULED', limit, nowMs: NOW });
    expect(await s.reservations.dueEvents(NOW + 999, 1_000)).not.toContain(s.eventId);
    expect(await s.reservations.dueEvents(NOW + 1_000, 1_000)).toContain(s.eventId);
    expect(await releaseDue(1)).toHaveLength(1);
    expect(await releaseDue(5)).toHaveLength(1);
    expect(await s.numbers()).toEqual([2, 4]);
    expect(await s.reservations.dueEvents(NOW + 1_000, 1_000)).not.toContain(s.eventId);
  });

  test('RS-T7 ⑩ 매표소가 열린 회차에서 고른 까닭의 유보석만 푼다', async () => {
    const s = await onEvent();
    await s.reserve([1], { reason: 'PROMOTER' });
    await s.reserve([2], { reason: 'GROUP' });
    expect(await s.reservations.boxOfficeEvents(['PROMOTER'], 1_000)).not.toContain(s.eventId);
    await s.openBoxOffice(s.eventId);
    expect(await s.reservations.boxOfficeEvents(['PROMOTER'], 1_000)).toContain(s.eventId);
    await s.reservations.releaseMatching({ eventId: s.eventId, match: { reasons: ['PROMOTER'] }, cause: 'BOX_OFFICE', limit: 10, nowMs: NOW });
    expect(await s.numbers()).toEqual([2]);
    expect(await s.reservations.boxOfficeEvents(['PROMOTER'], 1_000)).not.toContain(s.eventId);
  });

  test('RS-T6 ⑪ 시각을 바꾸고 지운다', async () => {
    const s = await onEvent();
    const ids = await s.reserve([1]);
    const change = { eventId: s.eventId, reservationIds: ids, actor, nowMs: NOW };
    expect(await s.reservations.reschedule({ ...change, releaseAtMs: NOW + 7 })).toEqual([expect.objectContaining({ reservationId: ids[0], releaseAtMs: NOW + 7 })]);
    await s.reservations.reschedule(change);
    expect((await s.reservations.list(s.eventId))[0]).not.toHaveProperty('releaseAtMs');
  });

  test('RS-T10 ⑩ 발행하면 자동으로 풀 시각이 지워지고, 같은 좌석에 두 장은 없으며 상한을 넘지 않는다', async () => {
    const s = await onEvent();
    const [a, b, c] = await s.reserve([1, 2, 3], { releaseAtMs: NOW + 1_000 });
    expect(await s.invite([a!, b!], 2)).toEqual([expect.objectContaining({ status: 'ISSUING', spot: spot(1), recipient: { name: '홍길동', phoneLast4: '1234' } }), expect.objectContaining({ spot: spot(2) })]);
    expect(await s.invite([a!], 9)).toBe('INVITED');
    expect(await s.invite([c!], 2)).toBe('LIMIT');
    expect((await s.reservations.list(s.eventId)).map((r) => [r.invited, r.releaseAtMs])).toEqual([[true, undefined], [true, undefined], [false, NOW + 1_000]]);
    expect(await s.invite(await s.reserve([4], { reason: 'EQUIPMENT' }))).toBe('NOT_INVITABLE');
  });

  test('RS-T10 ⑪ 표를 기다리는 초대권은 때가 되면 한 번만 잡히고, 다시 뽑은 세대가 아닌 표는 적지 않는다', async () => {
    const s = await onEvent();
    const [a] = await s.reserve([1]);
    const [created] = (await s.invite([a!])) as Exclude<Awaited<ReturnType<typeof s.invite>>, string>;
    const { invitationId } = created!;
    const claim = async (nowMs: number) => (await s.invitations.claimIssuing({ nowMs, holdMs: 15_000, limit: 1_000 })).filter((i) => i.invitationId === invitationId);
    expect(await claim(NOW + 14_999)).toEqual([]);
    expect(await claim(NOW + 15_000)).toEqual([expect.objectContaining({ checkAttempts: 1 })]);
    expect(await claim(NOW + 15_000)).toEqual([]);
    expect(await s.invitations.saveTicket({ invitationId, generation: 2, ticketId: randomUUID(), nowMs: NOW })).toBe(false);
    const ticketId = randomUUID();
    expect(await s.invitations.saveTicket({ invitationId, generation: 1, ticketId, nowMs: NOW })).toBe(true);
    expect(await s.invitations.find({ eventId: s.eventId, invitationId })).toMatchObject({ status: 'ISSUED', ticketId });
    expect(await s.invitations.find({ eventId: randomUUID(), invitationId })).toBeUndefined();
  });

  test('RS-T11 ⑩ 인쇄 시각은 처음 것을 두고, 다시 뽑으면 세대가 오르며 표 번호와 인쇄 시각이 비고, 옛 세대로는 끝내지 못한다', async () => {
    const s = await onEvent();
    const [a] = await s.reserve([1]);
    const invitationId = await s.issued(a!);
    const read = () => s.invitations.find({ eventId: s.eventId, invitationId });
    expect(await s.invitations.confirmPrint({ invitationId, actor: staff, nowMs: NOW + 1 })).toBe(true);
    expect(await s.invitations.confirmPrint({ invitationId, actor: staff, nowMs: NOW + 2 })).toBe(true);
    expect(await read()).toMatchObject({ printedAtMs: NOW + 1 });
    const next = { invitationId, from: 1, detail: 'LOST', actor: staff, nowMs: NOW };
    expect([await s.invitations.nextGeneration(next), await s.invitations.nextGeneration(next)]).toEqual([true, false]);
    const reissuing = await read();
    expect(reissuing).toMatchObject({ status: 'ISSUING', issueGeneration: 2 });
    expect(reissuing).not.toHaveProperty('ticketId');
    expect(reissuing).not.toHaveProperty('printedAtMs');
    await s.invitations.saveTicket({ invitationId, generation: 2, ticketId: randomUUID(), nowMs: NOW });
    const end = { invitationId, status: 'RECLAIMED' as const, actor, nowMs: NOW + 9 };
    expect([await s.invitations.end({ ...end, generation: 1 }), await s.invitations.end({ ...end, generation: 2 })]).toEqual([false, true]);
    expect(await read()).toMatchObject({ status: 'RECLAIMED', endedAtMs: NOW + 9 });
    expect(await s.invitations.activeCount(s.eventId)).toBe(0);
    expect(await s.release([a!])).toHaveLength(1);
  });

  test('RS-T14 ⑩ 취소가 확정된 회차의 살아 있는 표만 준다', async () => {
    const s = await onEvent();
    const [a, b] = await s.reserve([1, 2]);
    const invitationId = await s.issued(a!);
    await s.invite([b!]);
    const mine = async () => (await s.invitations.ofCancelledEvents(1_000)).filter((i) => i.eventId === s.eventId).map((i) => i.invitationId);
    expect(await mine()).toEqual([]);
    await s.cancelEvent(s.eventId);
    expect(await s.reservations.eventCancelled(s.eventId)).toBe(true);
    expect(await mine()).toEqual([invitationId]);
  });

  test('RS-T15 ⑩ 목록을 보면 접속기록이 함께 남고, 이름을 지우면 이름과 번호가 비고 초대권은 남는다', async () => {
    const s = await onEvent();
    const [a] = await s.reserve([1]);
    await s.issued(a!);
    expect(await s.invitations.listRecorded(s.eventId, accessOf(s.eventId))).toEqual([expect.objectContaining({ recipient: { name: '홍길동', phoneLast4: '1234' } })]);
    expect(await s.accesses(s.eventId)).toEqual([expect.objectContaining({ targetKind: 'INVITATION_LIST', targetCount: 1 })]);
    expect(await s.invitations.personalDataDue(NOW + 999, 1_000)).not.toContain(s.eventId);
    expect(await s.invitations.personalDataDue(NOW + 1_000, 1_000)).toContain(s.eventId);
    await s.invitations.keepPersonalDataUntil(s.eventId, NOW + 2_000);
    expect(await s.invitations.personalDataDue(NOW + 1_000, 1_000)).not.toContain(s.eventId);
    expect(await s.invitations.clearPersonalData(s.eventId, NOW)).toBe(1);
    const [cleared] = await s.invitations.active(s.eventId);
    expect(cleared).toMatchObject({ status: 'ISSUED' });
    expect(cleared).not.toHaveProperty('recipient');
    expect(await s.invitations.personalDataDue(NOW + 9_000, 1_000)).not.toContain(s.eventId);
  });
}
