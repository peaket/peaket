// 기기 승인 화면 조회와 승인·거부(SCR-051, RFC 8628 §5.4, identity §6.1, I-T22).
// 배정은 그 기기의 배정 파트너 회차의 것만 보인다. 파트너가 다르면 other-partner-device, 유효 시간 밖이면 outside-staff-hours다.
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { normalizeUserCode, type ApprovedScannerSession, type DeviceAuthorizationRecord } from '../domain/device-approval.js';
import { DEVICE_APPROVAL_LIMITS, DEVICE_AUTHORIZATIONS, type DeviceApprovalLimits, type DeviceAuthorizationStore } from '../domain/ports.js';
import { STAFF_ASSIGNMENT_STORE, ScannerSessionConflict, StaffAccountInactive, type StaffAssignmentRecord, type StaffAssignmentStore, type StaffRole } from '../domain/staff.js';
import { defaultScannerSessionId, NEW_SCANNER_SESSION_ID, type NewScannerSessionId } from './start-device-authorization.js';

export class DeviceApprovalError extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND'
      | 'STAFF_ASSIGNMENT_MISSING'
      | 'OTHER_PARTNER_DEVICE'
      | 'OUTSIDE_STAFF_HOURS'
      | 'ACCOUNT_INACTIVE'
      | 'ASSIGNMENT_REQUIRED'
      | 'ASSIGNMENT_NOT_ALLOWED'
      | 'PROXY_NOT_ALLOWED'
      | 'RATE_LIMITED'
      | 'ALREADY_HANDLED'
      | 'APPROVAL_CONFLICT',
    readonly retryAfterMs?: number,
  ) {
    super(`기기 승인 오류: ${code}`);
    this.name = 'DeviceApprovalError';
  }
}

export interface DeviceApprovalAssignmentView {
  assignmentId: string;
  eventId: string;
  role: StaffRole;
  status: 'ASSIGNED';
  validFrom: string;
  validUntil: string;
}

export interface DeviceApprovalView {
  deviceName: string;
  userCode: string;
  assignments: DeviceApprovalAssignmentView[];
  /** 대리 승인을 할 수 있는가(현장 책임자만). 대리로 승인하면 세션 역할이 gate_staff가 된다. 매표 담당 세션은 대리로 만들지 못한다(ADR-0648) */
  canProxy: boolean;
}

const viewOf = (a: StaffAssignmentRecord): DeviceApprovalAssignmentView => ({
  assignmentId: a.assignmentId,
  eventId: a.eventId,
  role: a.role,
  status: 'ASSIGNED',
  validFrom: new Date(a.validFromMs).toISOString(),
  validUntil: new Date(a.validUntilMs).toISOString(),
});

const inWindow = (a: StaffAssignmentRecord, now: number): boolean => a.validFromMs <= now && a.validUntilMs >= now;

/** 승인에 쓸 배정: 고른 것이 있으면 그것, 없으면 하나뿐일 때만 그 하나 */
function chooseAssignment(active: readonly StaffAssignmentRecord[], assignmentId: string | undefined): StaffAssignmentRecord {
  if (assignmentId !== undefined) {
    const picked = active.find((a) => a.assignmentId === assignmentId);
    if (!picked) throw new DeviceApprovalError('ASSIGNMENT_NOT_ALLOWED');
    return picked;
  }
  const only = active.length === 1 ? active[0] : undefined;
  if (!only) throw new DeviceApprovalError('ASSIGNMENT_REQUIRED');
  return only;
}

export interface DeviceDecision {
  userCode: unknown;
  accountId: string;
  sessionId: string;
  decision: 'APPROVE' | 'DENY';
  assignmentId?: string;
  proxy?: boolean;
}

@Injectable()
export class DeviceApprovals {
  constructor(
    @Inject(DEVICE_AUTHORIZATIONS) private readonly store: DeviceAuthorizationStore,
    @Inject(STAFF_ASSIGNMENT_STORE) private readonly assignments: StaffAssignmentStore,
    @Inject(DEVICE_APPROVAL_LIMITS) private readonly limits: DeviceApprovalLimits,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(NEW_SCANNER_SESSION_ID) private readonly newId: NewScannerSessionId,
  ) {}

  /** 승인 화면에 보일 기기 이름·확인 코드·이 기기 파트너 회차의 내 배정. 하나도 없으면 403이다 */
  lookup(i: { userCode: unknown; accountId: string }): Promise<DeviceApprovalView> {
    return this.#countingFailures(i.accountId, (now) => this.#lookup(i, now));
  }

  async #lookup(i: { userCode: unknown; accountId: string }, now: number): Promise<DeviceApprovalView> {
    const auth = await this.#authorizationOf(i);
    const active = await this.#activeAssignments(i.accountId, auth, now);
    return {
      deviceName: auth.deviceName,
      userCode: auth.userCode,
      assignments: active.map(viewOf),
      canProxy: active.some((a) => a.role === 'gate_lead'),
    };
  }

  /** 승인·거부. 승인하면 같은 기기·같은 계정의 이전 세션을 끝내고 새 스캐너 세션을 만든다 */
  decide(i: DeviceDecision): Promise<void> {
    return this.#countingFailures(i.accountId, (now) => this.#decide(i, now));
  }

  async #decide(i: DeviceDecision, now: number): Promise<void> {
    const auth = await this.#authorizationOf(i);
    if (auth.status !== 'PENDING') throw new DeviceApprovalError('ALREADY_HANDLED');

    if (i.decision === 'DENY') {
      // 거부는 배정을 보지 않는다(이미 있는 요청을 닫는 일이라 배정이 없어도 안전하다)
      const denied = await this.store.deny(auth.deviceCodeHash, now);
      if (!denied) throw new DeviceApprovalError('ALREADY_HANDLED');
      return;
    }

    const active = await this.#activeAssignments(i.accountId, auth, now);
    const chosen = chooseAssignment(active, i.assignmentId);

    const proxy = i.proxy === true;
    if (proxy && chosen.role !== 'gate_lead') throw new DeviceApprovalError('PROXY_NOT_ALLOWED');
    const role: StaffRole = proxy ? 'gate_staff' : chosen.role;
    const approved: ApprovedScannerSession = {
      scannerSessionId: this.newId(),
      assignmentId: chosen.assignmentId,
      accountId: i.accountId,
      eventId: chosen.eventId,
      role,
      proxy,
      approvedBySession: i.sessionId,
      validFromMs: chosen.validFromMs,
      expiresAtMs: chosen.validUntilMs,
    };
    await this.#createScannerSession(approved, auth, now);
    const ok = await this.store.approve({ deviceCodeHash: auth.deviceCodeHash, approved, nowMs: now });
    if (!ok) {
      // 승인을 적지 못했다(다른 사람이 먼저 처리했거나 그사이 만료). 방금 만든 스캐너 세션을 되돌려
      // 승인되지 않은 세션이 남지 않게 한다(되돌리기도 실패하면 오류가 그대로 올라간다).
      await this.assignments.endScannerSession(approved.scannerSessionId, now);
      throw new DeviceApprovalError('ALREADY_HANDLED');
    }
  }

  /**
   * 실패만 10분에 다섯 번까지 받는다(identity §6.1). 먼저 세고 성공하면 돌려준다.
   * 책임자는 문을 열기 전에 스캐너 여러 대를 이어서 켜므로, 성공까지 세면 두 대 만에 막힌다
   */
  async #countingFailures<T>(accountId: string, work: (now: number) => Promise<T>): Promise<T> {
    const now = this.clock.now();
    const allowed = await this.limits.allowApproval(accountId, now);
    if (!allowed.allowed) throw new DeviceApprovalError('RATE_LIMITED', allowed.retryAfterMs);
    const done = await work(now);
    // 돌려주지 못해도 승인은 끝났다. 실패로 답하면 이미 켜진 스캐너를 다시 켜게 된다
    await this.limits.returnApproval(accountId).catch(() => undefined);
    return done;
  }

  /** 확인 코드로 요청을 찾는다(없거나 만료면 NOT_FOUND) */
  async #authorizationOf(i: { userCode: unknown }): Promise<DeviceAuthorizationRecord> {
    const code = normalizeUserCode(i.userCode);
    if (!code) throw new DeviceApprovalError('NOT_FOUND');
    const auth = await this.store.findByUserCode(code);
    if (!auth) throw new DeviceApprovalError('NOT_FOUND');
    return auth;
  }

  /** 이 기기 파트너 회차의 지금 유효한 배정. 하나도 없으면 까닭에 맞는 오류를 던진다 */
  async #activeAssignments(accountId: string, auth: DeviceAuthorizationRecord, now: number): Promise<StaffAssignmentRecord[]> {
    const assigned = await this.assignments.listAssignedByAccount({ accountId, nowMs: now });
    const byPartner = assigned.filter((a) => a.promoterId !== undefined && a.promoterId === auth.promoterId);
    if (assigned.length === 0) throw new DeviceApprovalError('STAFF_ASSIGNMENT_MISSING');
    if (byPartner.length === 0) throw new DeviceApprovalError('OTHER_PARTNER_DEVICE');
    const active = byPartner.filter((a) => inWindow(a, now));
    if (active.length === 0) throw new DeviceApprovalError('OUTSIDE_STAFF_HOURS');
    return active;
  }

  async #createScannerSession(approved: ApprovedScannerSession, auth: DeviceAuthorizationRecord, now: number): Promise<void> {
    try {
      await this.assignments.createScannerSession({
        scannerSessionId: approved.scannerSessionId,
        assignmentId: approved.assignmentId,
        deviceId: auth.deviceId,
        accountId: approved.accountId,
        approvedBySession: approved.approvedBySession,
        role: approved.role,
        proxy: approved.proxy,
        approvedAtMs: now,
        expiresAtMs: approved.expiresAtMs,
        // 승인 요청에 든 기기 원장 이름을 세션에 복사한다(휴대폰의 스캐너 세션 줄·내 배정, ADR-0362 결정 6)
        deviceName: auth.deviceName,
      });
    } catch (e) {
      if (e instanceof StaffAccountInactive) throw new DeviceApprovalError('ACCOUNT_INACTIVE');
      if (e instanceof ScannerSessionConflict) throw new DeviceApprovalError('APPROVAL_CONFLICT');
      throw e;
    }
  }
}
