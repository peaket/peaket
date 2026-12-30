// 스태프 배정 저장소의 계약: 메모리 대역(test/)과 실제 PostgreSQL(test-int/)이 같은 답을 준다(I-T99~I-T101, ADR-0686).
import { randomUUID } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { FollowEventSchedule } from '../src/modules/session/application/follow-event-schedule.js';
import { STAFF_VALID_AFTER_MS, STAFF_VALID_BEFORE_MS, type CoreEventOwner, type StaffAssignmentStore, type StaffRole } from '../src/modules/session/domain/staff.js';

export interface StaffStoreWorld {
  readonly store: StaffAssignmentStore;
  addAccount(accountId: string, email: string): Promise<void>;
}

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-31T05:00:00.000Z');
const PROMOTER = randomUUID();

export function staffAssignmentStoreContract(name: string, world: () => StaffStoreWorld): void {
  /** 계정을 만들고 초대를 수락한다. 수락한 답을 준다 */
  async function person() {
    const accountId = randomUUID();
    const email = `${accountId}@example.com`;
    await world().addAccount(accountId, email);
    return { accountId, email };
  }
  async function invite(eventId: string, email: string, o: { role?: StaffRole; validFromMs?: number; validUntilMs?: number } = {}) {
    const assignmentId = randomUUID();
    const tokenHash = randomUUID().replaceAll('-', '').repeat(2);
    const created = await world().store.createInvitations([
      { assignmentId, eventId, promoterId: PROMOTER, role: o.role ?? 'gate_staff', email, tokenHash, expiresAtMs: NOW + 24 * HOUR, invitedBy: randomUUID(), validFromMs: o.validFromMs ?? NOW - HOUR, validUntilMs: o.validUntilMs ?? NOW + 6 * HOUR },
    ]);
    expect(created.result).toBe('OK');
    return { assignmentId, tokenHash };
  }
  const accept = (tokenHash: string, who: { accountId: string; email: string }, nowMs = NOW) => world().store.acceptInvitation({ tokenHash, ...who, consentVersion: 'v1', nowMs });
  async function assign(eventId: string, who: { accountId: string; email: string }, o: Parameters<typeof invite>[2] = {}) {
    const { assignmentId, tokenHash } = await invite(eventId, who.email, o);
    expect((await accept(tokenHash, who)).result).toBe('OK');
    return assignmentId;
  }
  const login = async (i: { assignmentId: string; accountId: string; deviceId: string; proxy: boolean; atMs: number }) => {
    const scannerSessionId = randomUUID();
    await world().store.createScannerSession({ scannerSessionId, assignmentId: i.assignmentId, deviceId: i.deviceId, accountId: i.accountId, approvedBySession: randomUUID(), role: i.proxy ? 'gate_staff' : 'gate_lead', proxy: i.proxy, approvedAtMs: i.atMs, expiresAtMs: NOW + 6 * HOUR, deviceName: i.proxy ? '대리-01' : '책임자-01' });
    return scannerSessionId;
  };
  const isLive = async (id: string) => (await world().store.findScannerSession(id))?.terminatedAt === null;

  describe(`스태프 배정 저장소 계약(${name})`, () => {
    test(`I-T99 ① 해제한 스태프를 같은 회차에 다시 초대하면 새 역할로 수락한다(${name})`, async () => {
      const eventId = randomUUID();
      const who = await person();
      const first = await assign(eventId, who, { role: 'gate_staff' });
      await world().store.revokeAssignment({ assignmentId: first, nowMs: NOW });
      const again = await invite(eventId, who.email, { role: 'gate_lead' });
      expect(await accept(again.tokenHash, who)).toMatchObject({ result: 'OK', assignment: { assignmentId: again.assignmentId, role: 'gate_lead', status: 'ASSIGNED' } });
    });

    test(`I-T99 ② 유효 시간이 끝나 종료된 배정이 있어도 다시 맡고, 맡고 있는 동안의 두 번째 수락은 막는다(${name})`, async () => {
      const eventId = randomUUID();
      const who = await person();
      await assign(eventId, who, { validUntilMs: NOW + HOUR });
      const second = await invite(eventId, who.email);
      expect((await accept(second.tokenHash, who)).result).toBe('ASSIGNMENT_EXISTS');
      await world().store.expireDueAssignments(NOW + 2 * HOUR);
      expect((await accept(second.tokenHash, who, NOW + 2 * HOUR)).result).toBe('OK');
    });

    test(`I-T100 ① 회차를 연기하면 초대와 배정의 유효 시간이 새 시각을 따라가고, 해제한 배정과 다른 회차는 그대로다(${name})`, async () => {
      const [postponed, other] = [randomUUID(), randomUUID()];
      const [staff, invited, revoked, elsewhere] = [await person(), await person(), await person(), await person()];
      const assigned = await assign(postponed, staff, { role: 'box_office' });
      const pending = (await invite(postponed, invited.email)).assignmentId;
      const released = await assign(postponed, revoked);
      await world().store.revokeAssignment({ assignmentId: released, nowMs: NOW });
      const untouched = await assign(other, elsewhere);

      const WEEK = 7 * 24 * HOUR;
      const starts = NOW + WEEK;
      const events: Record<string, CoreEventOwner> = {
        [postponed]: { promoterId: PROMOTER, startsAtMs: starts, endsAtMs: starts + 2 * HOUR, entryOpensAtMs: starts - HOUR },
      };
      await new FollowEventSchedule(world().store, { find: async (id) => events[id] }).run();

      const hoursOf = async (id: string) => {
        const a = (await world().store.findAssignmentById(id))!;
        return [a.validFromMs, a.validUntilMs];
      };
      const moved = [starts - HOUR - STAFF_VALID_BEFORE_MS, starts + 2 * HOUR + STAFF_VALID_AFTER_MS];
      const old = [NOW - HOUR, NOW + 6 * HOUR];
      expect([await hoursOf(assigned), await hoursOf(pending), await hoursOf(released), await hoursOf(untouched)]).toEqual([moved, moved, old, old]);
      // 같은 값을 다시 쓰지 않는다
      expect(await world().store.moveStaffHours({ eventId: postponed, validFromMs: moved[0]!, validUntilMs: moved[1]! })).toBe(0);
    });

    test(`I-T101 책임자가 남의 기기를 대리로 켜도 본인 스캐너와 앞서 켠 기기가 로그인된 채로 남는다(${name})`, async () => {
      const lead = await person();
      const assignmentId = await assign(randomUUID(), lead, { role: 'gate_lead' });
      const [myDevice, staffDevice, otherStaffDevice] = [randomUUID(), randomUUID(), randomUUID()];
      const mine = await login({ assignmentId, accountId: lead.accountId, deviceId: myDevice, proxy: false, atMs: NOW });
      const firstProxy = await login({ assignmentId, accountId: lead.accountId, deviceId: staffDevice, proxy: true, atMs: NOW + 1 });
      const secondProxy = await login({ assignmentId, accountId: lead.accountId, deviceId: otherStaffDevice, proxy: true, atMs: NOW + 2 });
      expect([await isLive(mine), await isLive(firstProxy), await isLive(secondProxy)]).toEqual([true, true, true]);
      // 내 배정에는 본인이 로그인한 기기만 적는다
      expect((await world().store.listSelf({ accountId: lead.accountId, limit: 10, nowMs: NOW })).items[0]!.activeScannerDeviceName).toBe('책임자-01');

      // 본인이 다른 기기로 옮기면 앞 본인 세션만 끝난다. 같은 기기를 다시 켜면 그 기기의 앞 세션이 끝난다
      const moved = await login({ assignmentId, accountId: lead.accountId, deviceId: randomUUID(), proxy: false, atMs: NOW + 3 });
      const reopened = await login({ assignmentId, accountId: lead.accountId, deviceId: staffDevice, proxy: true, atMs: NOW + 4 });
      expect([await isLive(mine), await isLive(firstProxy), await isLive(secondProxy), await isLive(moved), await isLive(reopened)]).toEqual([false, false, true, true, true]);
    });
  });
}
