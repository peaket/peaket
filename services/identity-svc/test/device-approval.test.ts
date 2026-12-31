// 기기 승인 로그인 시험(BUILD_ORDER GAT-220, identity §6.1, offline-gate §6.1, RFC 8628, I-T22).
// 기기 코드 발급·승인 화면·승인/거부·토큰 폴링을 메모리 저장소와 가짜 기기 원장으로 본다.
import { readFileSync } from 'node:fs';
import { fakeClock, type DpopReplayStore } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import { MemoryDeviceAuthorizations, MemoryDeviceApprovalLimits } from '../src/modules/session/adapters/memory-device-authorizations.js';
import { MemoryStaffAssignmentStore } from '../src/modules/session/adapters/memory-staff-assignment-store.js';
import { DeviceApprovals } from '../src/modules/session/application/device-approvals.js';
import { PollScannerToken } from '../src/modules/session/application/poll-scanner-token.js';
import { DeviceAuthorizationError, StartDeviceAuthorization } from '../src/modules/session/application/start-device-authorization.js';
import { type DeviceAuthorizationRecord, newUserCode, USER_CODE_ALPHABET } from '../src/modules/session/domain/device-approval.js';
import { type DeviceAuthorizationStore, type ScannerDeviceLookupAnswer, type ScannerDeviceRegistry, ScannerRegistryUnavailable, type TokenSigner } from '../src/modules/session/domain/ports.js';

const NOW = Date.parse('2026-11-14T03:00:00.000Z');
const HOUR = 3_600_000;
const EVENT = '0190f3a1-7c2e-7a00-8000-000000000001';
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000003';
const OTHER = '0190f3a1-7c2e-7a00-8000-000000000004';
const ADMIN = '0190f3a1-7c2e-7a00-8000-000000000005';
const DEVICE = '0190f3a1-7c2e-7a00-8000-000000000006';
const P1 = '0190f3a1-7c2e-7a00-8000-000000000007';
const P2 = '0190f3a1-7c2e-7a00-8000-000000000008';
const JKT = 'A'.repeat(43);

class FakeRegistry implements ScannerDeviceRegistry {
  answer: ScannerDeviceLookupAnswer = { found: true, deviceId: DEVICE, status: 'ACTIVE', name: '동문-03', promoterId: P1 };
  calls = 0;
  async byThumbprint(): Promise<ScannerDeviceLookupAnswer> {
    this.calls += 1;
    return this.answer;
  }
}

class FakeSigner implements TokenSigner {
  readonly issuer = 'https://identity.peaket.example';
  async access(): Promise<{ token: string; expiresAt: number }> {
    throw new Error('not used');
  }
  async staffAccess(): Promise<{ token: string; expiresAt: number }> {
    throw new Error('not used');
  }
  async reauth(): Promise<{ token: string; expiresAt: number }> {
    throw new Error('not used');
  }
  async staff(c: { expiresAtMs: number }): Promise<{ token: string; expiresAt: number }> {
    return { token: `staff-token-${c.expiresAtMs}`, expiresAt: c.expiresAtMs };
  }
}

class FakeReplay implements DpopReplayStore {
  async claim(): Promise<boolean> {
    return true;
  }
}

function world() {
  const clock = fakeClock({ now: NOW });
  const assignments = new MemoryStaffAssignmentStore();
  assignments.accounts.set(ACCOUNT, { verified: true, status: 'ACTIVE' });
  assignments.assignments.set('a-1', {
    id: 'a-1',
    accountId: ACCOUNT,
    status: 'ASSIGNED',
    eventId: EVENT,
    role: 'gate_staff',
    promoterId: P1,
    invitedBy: ADMIN,
    validFromMs: NOW - HOUR,
    validUntilMs: NOW + 2 * HOUR,
  });
  const store = new MemoryDeviceAuthorizations(() => clock.now());
  const limits = new MemoryDeviceApprovalLimits();
  const registry = new FakeRegistry();
  const start = new StartDeviceAuthorization(registry, store, limits, clock);
  let n = 0;
  const approvals = new DeviceApprovals(store, assignments, limits, clock, () => `ss-${++n}`);
  const signer = new FakeSigner();
  const poll = new PollScannerToken(store, registry, signer, clock);
  return { clock, assignments, store, limits, registry, start, approvals, poll, signer };
}

async function started(w: ReturnType<typeof world>) {
  const r = await w.start.run({ jkt: JKT });
  return { ...r, hash: (await w.store.findByUserCode(r.userCode))!.deviceCodeHash };
}

beforeEach(() => {
  process.env.PEAKET_SCANNER_APPROVAL_URL = 'https://scanner.peaket.example/staff/approve';
});

describe('기기 승인 코드 발급 [GAT-220, I-T22]', () => {
  test('I-T37 ① ACTIVE 기기만 코드를 받고, 기기당 시간당 10회로 제한한다 [ASVS v5.0.0-2.1.3] [ASVS v5.0.0-6.6.3] [ASVS v5.0.0-7.2.3]', async () => {
    const w = world();
    const r = await w.start.run({ jkt: JKT });
    expect(r.userCode).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(r.deviceCode).toHaveLength(43);
    expect(r.verificationUriComplete).toBe(`https://scanner.peaket.example/staff/approve#code=${encodeURIComponent(r.userCode)}`);
    expect(r.expiresIn).toBe(300);
    expect(r.interval).toBe(5);
    expect(await w.store.findByUserCode(r.userCode)).toMatchObject({ deviceId: DEVICE, deviceName: '동문-03', promoterId: P1, jkt: JKT, status: 'PENDING' });

    for (let i = 0; i < 9; i++) await w.start.run({ jkt: JKT });
    await expect(w.start.run({ jkt: JKT })).rejects.toMatchObject({ code: 'RATE_LIMITED' });

    w.registry.answer = { found: true, deviceId: DEVICE, status: 'REVOKED', name: '동문-03', promoterId: P1 };
    await expect(w.start.run({ jkt: JKT })).rejects.toMatchObject({ code: 'DEVICE_REVOKED' });
  });

  test('[ASVS v5.0.0-6.5.3] [ASVS v5.0.0-6.5.4] 확인 코드는 서로 다른 20자에서 여덟 자를 고르고(34비트), 기본 난수는 Node crypto다', () => {
    expect(new Set(USER_CODE_ALPHABET).size).toBe(20);
    expect(Math.log2(20 ** 8)).toBeGreaterThan(20);
    // 난수가 준 자리의 글자를 그대로 쓴다: 자리마다 스무 글자가 모두 나올 수 있다
    for (let at = 0; at < 20; at++) expect(newUserCode((max) => (expect(max).toBe(20), at))).toBe(`${USER_CODE_ALPHABET[at]!.repeat(4)}-${USER_CODE_ALPHABET[at]!.repeat(4)}`);
    const codes = Array.from({ length: 2_000 }, () => newUserCode());
    expect(new Set(codes).size).toBe(2_000);
    const source = readFileSync(new URL('../src/modules/session/domain/device-approval.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/import \{[^}]*\brandomInt\b[^}]*\} from 'node:crypto'/);
    expect(source).not.toMatch(/Math\.random/);
  });

  test('미등록 기기와 만료된 코드는 거절한다', async () => {
    const w = world();
    w.registry.answer = { found: false };
    await expect(w.start.run({ jkt: JKT })).rejects.toBeInstanceOf(DeviceAuthorizationError);
    w.registry.answer = { found: true, deviceId: DEVICE, status: 'ACTIVE', name: '동문-03', promoterId: P1 };
    const s = await started(w);
    w.clock.advance(5 * 60_000 + 1);
    expect(await w.store.findByUserCode(s.userCode)).toBeNull();
  });
});

describe('기기 승인 화면·승인 [GAT-220, I-T22]', () => {
  test('그 기기 파트너 회차의 유효 배정만 보인다 [ASVS v5.0.0-6.3.2]', async () => {
    const w = world();
    const s = await started(w);
    const view = await w.approvals.lookup({ userCode: s.userCode.toLowerCase().replace('-', ' '), accountId: ACCOUNT });
    expect(view).toMatchObject({ deviceName: '동문-03', userCode: s.userCode, canProxy: false });
    expect(view.assignments).toEqual([expect.objectContaining({ assignmentId: 'a-1', eventId: EVENT, role: 'gate_staff' })]);

    await expect(w.approvals.lookup({ userCode: s.userCode, accountId: OTHER })).rejects.toMatchObject({ code: 'STAFF_ASSIGNMENT_MISSING' });

    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, promoterId: P2 });
    await expect(w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT })).rejects.toMatchObject({ code: 'OTHER_PARTNER_DEVICE' });

    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, promoterId: P1, validUntilMs: NOW - 1 });
    await expect(w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT })).rejects.toMatchObject({ code: 'OUTSIDE_STAFF_HOURS' });
  });

  test('근무 창 밖 승인은 OUTSIDE_STAFF_HOURS다', async () => {
    const w = world();
    const s = await started(w);
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, validUntilMs: NOW - 1 });
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' })).rejects.toMatchObject({ code: 'OUTSIDE_STAFF_HOURS' });
  });

  test('I-T57 ① 승인하면 세션을 만들고 이전 세션을 끝낸 뒤 토큰을 준다 [ASVS v5.0.0-6.3.3] [ASVS v5.0.0-7.2.2] [ASVS v5.0.0-7.2.4]', async () => {
    const w = world();
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });

    expect(w.assignments.sessions.get('ss-1')).toMatchObject({
      scannerSessionId: 'ss-1',
      assignmentId: 'a-1',
      deviceId: DEVICE,
      role: 'gate_staff',
      proxy: false,
      terminatedAt: null,
    });
    const token = await w.poll.run({ deviceCode: s.deviceCode, jkt: JKT });
    // staff 칸(ADR-0521 결정 6)의 값은 scanner-token-staff.test.ts(O-T54 SW-14)가 본다. 그 밖의 칸은 셋뿐이다
    const { staff: _staff, ...grant } = token as typeof token & { staff?: unknown };
    expect(grant).toEqual({ access_token: `staff-token-${NOW + 2 * HOUR}`, token_type: 'DPoP', expires_in: 7200 });

    const second = await started(w);
    await w.approvals.decide({ userCode: second.userCode, accountId: ACCOUNT, sessionId: 'fan-session-2', decision: 'APPROVE' });
    expect(w.assignments.sessions.get('ss-1')!.terminatedAt).toBe(NOW);
  });

  test('대리 승인은 책임자만 되고 세션 역할은 gate_staff로 낮춘다 [ASVS v5.0.0-6.1.3] [ASVS v5.0.0-6.3.4]', async () => {
    const w = world();
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, role: 'gate_lead' });
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', proxy: true });
    expect(w.assignments.sessions.get('ss-1')).toMatchObject({ role: 'gate_staff', proxy: true });

    const w2 = world();
    const s2 = await started(w2);
    await expect(w2.approvals.decide({ userCode: s2.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', proxy: true })).rejects.toMatchObject({
      code: 'PROXY_NOT_ALLOWED',
    });
  });

  test('BX-T9 ① 매표 담당이 승인하면 매표 담당 세션이 생기고, 대리 승인은 거절돼 세션이 남지 않는다', async () => {
    const w = world();
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, role: 'box_office' });
    const s = await started(w);
    const view = await w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT });
    expect(view.canProxy).toBe(false);
    expect(view.assignments.map((a) => a.role)).toEqual(['box_office']);

    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', proxy: true })).rejects.toMatchObject({ code: 'PROXY_NOT_ALLOWED' });
    expect(w.assignments.sessions.size).toBe(0);

    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    expect([...w.assignments.sessions.values()].map((x) => [x.role, x.proxy])).toEqual([['box_office', false]]);
  });

  test('BX-T9 ② 책임자 배정과 매표 배정을 함께 가진 사람도 매표 배정으로는 대리 승인하지 못하고, 책임자 배정의 대리는 검표 담당 세션이다', async () => {
    const w = world();
    const mine = w.assignments.assignments.get('a-1')!;
    w.assignments.assignments.set('a-1', { ...mine, role: 'gate_lead' });
    w.assignments.assignments.set('a-box', { ...mine, id: 'a-box', eventId: '0190f3a1-7c2e-7a00-8000-000000000002', role: 'box_office' });
    const s = await started(w);
    const view = await w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT });
    expect(view.canProxy).toBe(true);
    expect(Object.fromEntries(view.assignments.map((a) => [a.assignmentId, a.role]))).toEqual({ 'a-1': 'gate_lead', 'a-box': 'box_office' });

    const approve = (assignmentId: string) => w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', assignmentId, proxy: true });
    await expect(approve('a-box')).rejects.toMatchObject({ code: 'PROXY_NOT_ALLOWED' });
    await approve('a-1');
    expect([...w.assignments.sessions.values()].map((x) => [x.assignmentId, x.role, x.proxy])).toEqual([['a-1', 'gate_staff', true]]);
  });

  test('거부·만료·너무 잦은 폴링은 OAuth 오류로 답한다', async () => {
    const w = world();
    const pending = await started(w);
    await expect(w.poll.run({ deviceCode: pending.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'authorization_pending' });
    await expect(w.poll.run({ deviceCode: pending.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'slow_down' });

    const denied = await started(w);
    await w.approvals.decide({ userCode: denied.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'DENY' });
    await expect(w.poll.run({ deviceCode: denied.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'access_denied' });

    const expired = await started(w);
    w.clock.advance(5 * 60_000 + 1);
    await expect(w.poll.run({ deviceCode: expired.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'expired_token' });
  });

  test('I-T39 ③ I-T57 ② 다른 키 지문과 승인 뒤 폐기는 토큰을 주지 않는다 [ASVS v5.0.0-6.6.2] [ASVS v5.0.0-10.1.2]', async () => {
    const w = world();
    const s = await started(w);
    await expect(w.poll.run({ deviceCode: s.deviceCode, jkt: 'B'.repeat(43) })).rejects.toMatchObject({ code: 'expired_token' });

    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    w.registry.answer = { found: true, deviceId: DEVICE, status: 'REVOKED', name: '동문-03', promoterId: P1 };
    await expect(w.poll.run({ deviceCode: s.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'device_revoked' });
  });

  test('I-T57 ③ 토큰을 줄 때 기기 원장이 답하지 않으면 토큰 없이 닿지 못함으로 끝나고, 되살아나면 같은 승인으로 토큰을 받는다', async () => {
    const w = world();
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    const byThumbprint = w.registry.byThumbprint.bind(w.registry);
    w.registry.byThumbprint = async () => {
      throw new ScannerRegistryUnavailable(new Error('UNAVAILABLE'));
    };
    // 받는 층이 503 scanner-auth-unavailable로 옮긴다(scanner-sign-out-http.test.ts)
    await expect(w.poll.run({ deviceCode: s.deviceCode, jkt: JKT })).rejects.toBeInstanceOf(ScannerRegistryUnavailable);
    w.registry.byThumbprint = byThumbprint;
    expect(await w.poll.run({ deviceCode: s.deviceCode, jkt: JKT })).toMatchObject({ token_type: 'DPoP' });
  });

  test('I-T37 ② 실패한 승인은 계정당 10분 5회로 제한한다 [ASVS v5.0.0-6.1.1] [ASVS v5.0.0-6.6.3]', async () => {
    const w = world();
    const s = await started(w);
    // 첫 거부는 성공이라 세지 않는다. 뒤의 다섯은 이미 처리된 코드라 실패다
    for (let i = 0; i < 6; i++) {
      await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'DENY' }).catch(() => undefined);
    }
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'DENY' })).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  test('I-T37 ②-1 I-T101 성공한 조회와 승인은 세지 않아 책임자가 스캐너 여러 대를 이어서 켠다. 틀린 코드는 성공이 섞여도 다섯 번까지다', async () => {
    const w = world();
    const approve = async () => {
      const s = await started(w);
      await w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT });
      await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    };
    const guess = () => w.approvals.lookup({ userCode: 'BCDF-GHJK', accountId: ACCOUNT });
    for (let i = 0; i < 4; i++) await approve();
    for (let i = 0; i < 4; i++) await expect(guess()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await approve();
    await expect(guess()).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(guess()).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  test('배정이 둘 이상이면 assignmentId를 요구하고 두 번째 승인은 ALREADY_HANDLED다 [ASVS v5.0.0-2.3.1]', async () => {
    const w = world();
    w.assignments.assignments.set('a-2', {
      id: 'a-2',
      accountId: ACCOUNT,
      status: 'ASSIGNED',
      eventId: '0190f3a1-7c2e-7a00-8000-000000000002',
      role: 'gate_lead',
      promoterId: P1,
      invitedBy: ADMIN,
      validFromMs: NOW - HOUR,
      validUntilMs: NOW + 2 * HOUR,
    });
    const s = await started(w);
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' })).rejects.toMatchObject({
      code: 'ASSIGNMENT_REQUIRED',
    });
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', assignmentId: 'a-2' });
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE', assignmentId: 'a-2' })).rejects.toMatchObject({
      code: 'ALREADY_HANDLED',
    });
  });

  test('I-T23 ② AZ-T13 기기 코드는 만료 시각과 같아도 만료이고, 배정은 유효 끝과 같아도 유효하다 [ASVS v5.0.0-6.5.5]', async () => {
    const w = world();
    const s = await started(w);
    const rec = w.store.byHash.get(s.hash)!;
    rec.expiresAtMs = NOW;
    expect(await w.store.findByUserCode(s.userCode)).toBeNull();

    const s2 = await started(w);
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, validUntilMs: NOW });
    await expect(w.approvals.lookup({ userCode: s2.userCode, accountId: ACCOUNT })).resolves.toBeDefined();
  });

  test('I-T23 ① R-622 M5-08 근무 시작 전 배정은 승인(lookup·decide)에서 OUTSIDE_STAFF_HOURS이고 세션을 만들지 않는다', async () => {
    const w = world();
    const s = await started(w);
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, validFromMs: NOW + 1 });
    await expect(w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT })).rejects.toMatchObject({ code: 'OUTSIDE_STAFF_HOURS' });
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' })).rejects.toMatchObject({
      code: 'OUTSIDE_STAFF_HOURS',
    });
    expect(w.assignments.sessions.size).toBe(0);
    expect(w.store.byHash.get(s.hash)!.status).toBe('PENDING');

    // 경계: validFrom과 정확히 같은 시각이면 승인할 수 있다.
    w.assignments.assignments.set('a-1', { ...w.assignments.assignments.get('a-1')!, validFromMs: NOW });
    await expect(w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' })).resolves.toBeUndefined();
    expect(w.assignments.sessions.get('ss-1')).toMatchObject({ assignmentId: 'a-1', terminatedAt: null });
  });
});

/** save가 처음 한 번 거절되는 저장소. 사용자 코드 재시도가 저장 호출을 두 번 하는지 센다 */
class RecordingSaveStore {
  readonly saved: DeviceAuthorizationRecord[] = [];
  async save(r: DeviceAuthorizationRecord): Promise<unknown> {
    this.saved.push(r);
    return this.saved.length > 1;
  }
  async findByUserCode(): Promise<null> {
    return null;
  }
  async get(): Promise<null> {
    return null;
  }
  async approve(): Promise<boolean> {
    return false;
  }
  async deny(): Promise<boolean> {
    return false;
  }
  async notePoll(): Promise<{ result: 'EXPIRED' }> {
    return { result: 'EXPIRED' };
  }
}

describe('C2-06 사용자 확인 코드 색인 원자성', () => {
  test('C2-06 ① 같은 사용자 코드 색인은 두 번째 저장을 거절하고 첫 레코드·색인을 그대로 둔다', async () => {
    const w = world();
    const first = await w.start.run({ jkt: JKT });
    const hashFirst = (await w.store.findByUserCode(first.userCode))!.deviceCodeHash;
    const secondHash = 'b'.repeat(64);
    const saved = await w.store.save({
      deviceCodeHash: secondHash,
      userCode: first.userCode,
      deviceId: 'dev-2',
      deviceName: '서문-01',
      promoterId: P1,
      jkt: JKT,
      status: 'PENDING',
      createdAtMs: NOW,
      expiresAtMs: NOW + 300_000,
      intervalSec: 5,
    });
    expect(saved).toBe(false);
    expect((await w.store.findByUserCode(first.userCode))!.deviceCodeHash).toBe(hashFirst);
    expect(await w.store.get(secondHash)).toBeNull();
  });

  test('C2-06 ② 사용자 코드가 한 번 겹치면 새 코드로 다시 저장한다', async () => {
    const clock = fakeClock({ now: NOW });
    const registry = new FakeRegistry();
    const store = new RecordingSaveStore();
    const limits = new MemoryDeviceApprovalLimits();
    const start = new StartDeviceAuthorization(registry, store as unknown as DeviceAuthorizationStore, limits, clock);
    const r = await start.run({ jkt: JKT });
    expect(store.saved).toHaveLength(2);
    expect(store.saved[1]!.userCode).toBe(r.userCode);
  });
});

describe('C2-07 첫 토큰 발급 뒤 기기 코드 파기', () => {
  test('C2-07 ① 첫 토큰 발급이 기기 코드와 색인을 지우고 두 번째 폴링은 expired_token이다 [ASVS v5.0.0-6.5.1]', async () => {
    const w = world();
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    await w.poll.run({ deviceCode: s.deviceCode, jkt: JKT });
    expect(w.store.byHash.has(s.hash)).toBe(false);
    expect(w.store.byUserCode.has(s.userCode)).toBe(false);
    await expect(w.poll.run({ deviceCode: s.deviceCode, jkt: JKT })).rejects.toMatchObject({ code: 'expired_token' });
  });

  test('C2-07 ② 승인 뒤 동시 폴링 두 개 중 하나만 토큰을 받는다', async () => {
    const w = world();
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    const results = await Promise.allSettled([
      w.poll.run({ deviceCode: s.deviceCode, jkt: JKT }),
      w.poll.run({ deviceCode: s.deviceCode, jkt: JKT }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { code?: string }).code).toBe('expired_token');
  });
});

describe('I-T38 스캐너 세션 수와 교대', () => {
  test('I-T38 ① 같은 계정으로 둘째 기기를 승인하면 첫 기기 세션이 끝난다 [ASVS v5.0.0-7.1.2]', async () => {
    const w = world();
    const first = await started(w);
    await w.approvals.decide({ userCode: first.userCode, accountId: ACCOUNT, sessionId: 'fan-session-1', decision: 'APPROVE', assignmentId: 'a-1' });
    expect(w.assignments.sessions.get('ss-1')).toMatchObject({ deviceId: DEVICE, terminatedAt: null });

    w.registry.answer = { ...w.registry.answer, deviceId: '0190f3a1-7c2e-7a00-8000-000000000009' };
    const second = await started(w);
    await w.approvals.decide({ userCode: second.userCode, accountId: ACCOUNT, sessionId: 'fan-session-2', decision: 'APPROVE', assignmentId: 'a-1' });
    expect(w.assignments.sessions.get('ss-1')!.terminatedAt).toBe(NOW);
    expect(w.assignments.sessions.get('ss-2')).toMatchObject({ deviceId: '0190f3a1-7c2e-7a00-8000-000000000009', terminatedAt: null });
  });

  test('I-T38 ② 같은 기기에서 다른 스태프가 승인하면 이전 스태프 세션이 끝난다(교대) [ASVS v5.0.0-7.1.2] [ASVS v5.0.0-7.2.4]', async () => {
    const w = world();
    w.assignments.accounts.set(OTHER, { verified: true, status: 'ACTIVE' });
    w.assignments.assignments.set('a-2', {
      id: 'a-2',
      accountId: OTHER,
      status: 'ASSIGNED',
      eventId: EVENT,
      role: 'gate_staff',
      promoterId: P1,
      invitedBy: ADMIN,
      validFromMs: NOW - HOUR,
      validUntilMs: NOW + 2 * HOUR,
    });

    const first = await started(w);
    await w.approvals.decide({ userCode: first.userCode, accountId: ACCOUNT, sessionId: 'fan-session-1', decision: 'APPROVE', assignmentId: 'a-1' });
    expect(w.assignments.sessions.get('ss-1')).toMatchObject({ deviceId: DEVICE, terminatedAt: null });

    const second = await started(w);
    await w.approvals.decide({ userCode: second.userCode, accountId: OTHER, sessionId: 'fan-session-2', decision: 'APPROVE', assignmentId: 'a-2' });
    expect(w.assignments.sessions.get('ss-1')!.terminatedAt).toBe(NOW);
    expect(w.assignments.sessions.get('ss-2')).toMatchObject({ deviceId: DEVICE, terminatedAt: null });
    expect([...w.assignments.sessions.values()].filter((s) => s.terminatedAt === null)).toHaveLength(1);
  });
});

describe('I-T89 ⑥ 승인이 만든 스캐너 세션의 기기 이름(BUILD_ORDER F-05-7, ADR-0362 결정 6)', () => {
  test('I-T89 ⑥ 승인한 세션의 device_name은 승인 요청의 기기 이름이고 내 배정의 activeScannerDeviceName이 같은 이름이다', async () => {
    const w = world();
    // 기기 원장 이름은 시험이 정한 값(코드의 목업 이름과 다르게)
    w.registry.answer = { found: true, deviceId: DEVICE, status: 'ACTIVE', name: '서문-14', promoterId: P1 };
    const s = await started(w);
    await w.approvals.decide({ userCode: s.userCode, accountId: ACCOUNT, sessionId: 'fan-session', decision: 'APPROVE' });
    expect(w.assignments.sessions.get('ss-1')).toMatchObject({ scannerSessionId: 'ss-1', deviceName: '서문-14', terminatedAt: null });
    expect(await w.assignments.listLiveScannerSessions({ accountId: ACCOUNT, nowMs: NOW })).toEqual([
      { scannerSessionId: 'ss-1', deviceName: '서문-14', eventId: EVENT, role: 'gate_staff', proxy: false, approvedAtMs: NOW, expiresAtMs: NOW + 2 * HOUR, lastSeenAtMs: null },
    ]);
    const mine = await w.assignments.listSelf({ accountId: ACCOUNT, limit: 10, nowMs: NOW });
    expect(mine.items).toEqual([expect.objectContaining({ assignmentId: 'a-1', status: 'ASSIGNED', activeScannerDeviceName: '서문-14' })]);
  });

  test('I-T89 ⑥ 다른 기기로 교대하면 끝난 이전 세션은 살아 있는 목록에서 빠지고 배정의 기기 이름은 새 기기다', async () => {
    const w = world();
    w.registry.answer = { found: true, deviceId: DEVICE, status: 'ACTIVE', name: '서문-14', promoterId: P1 };
    const first = await started(w);
    await w.approvals.decide({ userCode: first.userCode, accountId: ACCOUNT, sessionId: 'fan-session-1', decision: 'APPROVE' });
    w.registry.answer = { found: true, deviceId: '0190f3a1-7c2e-7a00-8000-00000000000a', status: 'ACTIVE', name: '북문-02', promoterId: P1 };
    const second = await started(w);
    await w.approvals.decide({ userCode: second.userCode, accountId: ACCOUNT, sessionId: 'fan-session-2', decision: 'APPROVE' });
    const live = await w.assignments.listLiveScannerSessions({ accountId: ACCOUNT, nowMs: NOW });
    expect(live.map((x) => [x.scannerSessionId, x.deviceName])).toEqual([['ss-2', '북문-02']]);
    const mine = await w.assignments.listSelf({ accountId: ACCOUNT, limit: 10, nowMs: NOW });
    expect(mine.items.map((x) => x.activeScannerDeviceName)).toEqual(['북문-02']);
    // 세션이 끝나면(유효 끝 정각) 배정의 기기 이름도 없다
    const ended = await w.assignments.listSelf({ accountId: ACCOUNT, limit: 10, nowMs: NOW + 2 * HOUR });
    expect(ended.items.map((x) => x.activeScannerDeviceName)).toEqual([null]);
  });

  test('I-T89 ⑥ 기기 이름 없이 만든 옛 세션(0038 전)은 null이다', async () => {
    const w = world();
    await w.assignments.createScannerSession({ scannerSessionId: 'ss-old', assignmentId: 'a-1', deviceId: DEVICE, accountId: ACCOUNT, approvedBySession: 'fan-old', role: 'gate_staff', proxy: false, approvedAtMs: NOW, expiresAtMs: NOW + HOUR });
    expect((await w.assignments.listLiveScannerSessions({ accountId: ACCOUNT, nowMs: NOW })).map((x) => x.deviceName)).toEqual([null]);
    expect((await w.assignments.listSelf({ accountId: ACCOUNT, limit: 10, nowMs: NOW })).items.map((x) => x.activeScannerDeviceName)).toEqual([null]);
  });
});

describe('I-T62 ④ 승인 조회는 파트너 이름을 얻으려는 내부 호출을 하지 않는다', () => {
  test('I-T62 ④ 승인 조회는 파트너 이름을 얻으려는 내부 호출을 하지 않는다: 기기 원장 호출 0건이고 응답에 파트너 이름 칸이 없다', async () => {
    const w = world();
    const s = await started(w);
    const callsAfterStart = w.registry.calls;
    const view = await w.approvals.lookup({ userCode: s.userCode, accountId: ACCOUNT });
    expect(w.registry.calls).toBe(callsAfterStart);
    // 칸은 넷뿐이다(partnerName·sellerName·eventTitle 없음, open-items 78번)
    expect(Object.keys(view).sort()).toEqual(['assignments', 'canProxy', 'deviceName', 'userCode']);
    for (const a of view.assignments) expect(a).not.toHaveProperty('partnerName');
    expect(JSON.stringify(view)).not.toMatch(/partnerName|sellerName|eventTitle/);
  });
});
