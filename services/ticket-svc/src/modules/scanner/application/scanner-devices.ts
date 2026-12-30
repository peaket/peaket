// 스캐너 기기 원장 쓰임새(BUILD_ORDER GAT-170, offline-gate §6.1). 등록·목록·폐기·등록 코드 소비·재발급.
import type { Clock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import type {
  EnrollmentAttemptLimiter,
  EnrollmentCodeStore,
  ScannerDeviceCommandStore,
  ScannerDeviceStore,
  ScannerOpsAlertSink,
  ScannerSessionTerminator,
  ScannerShiftStore,
} from '../domain/ports.js';
import {
  assertAccountId,
  assertCursor,
  assertDeviceId,
  assertDeviceName,
  assertJkt,
  assertLimit,
  assertPromoterId,
  assertRequestId,
  assertRevokeReason,
  deviceView,
  ENROLLMENT_CODE_TTL_MS,
  enrollmentCodeHash,
  newEnrollmentCode,
  normalizeEnrollmentCode,
  ScannerDeviceInputError,
  ScannerDeviceKeyConflict,
  type ScannerDeviceView,
} from '../domain/scanner-device.js';

export class ScannerDeviceNotFound extends Error {
  constructor() {
    super('스캐너 기기를 찾을 수 없다');
    this.name = 'ScannerDeviceNotFound';
  }
}

/** 퇴역한 기기에는 등록 코드를 만들지 않는다 */
export class ScannerDeviceInactive extends Error {
  constructor() {
    super('퇴역한 스캐너 기기다');
    this.name = 'ScannerDeviceInactive';
  }
}

/** 그 출발지 IP가 등록 실패 한도를 넘었다(429) */
export class EnrollmentRateLimited extends Error {
  constructor() {
    super('등록 시도가 너무 많다');
    this.name = 'EnrollmentRateLimited';
  }
}

export class EnrollmentCodeRejected extends Error {
  constructor(readonly reason: 'INVALID' | 'USED' | 'DEVICE' | 'KEY_IN_USE') {
    super(`등록 코드 거절: ${reason}`);
    this.name = 'EnrollmentCodeRejected';
  }
}

/** 기기 키 묶기 저장이 일시 오류로 끝났다. 등록 코드는 되살렸고 실패로 세지 않는다(503 scanner-auth-unavailable, O-T42 ⑤) */
export class ScannerEnrollmentUnavailable extends Error {
  constructor(cause?: unknown) {
    super('스캐너 기기 키를 지금 저장하지 못했다', cause === undefined ? undefined : { cause });
    this.name = 'ScannerEnrollmentUnavailable';
  }
}

export interface ScannerDevicesDeps {
  store: ScannerDeviceStore;
  codes: EnrollmentCodeStore;
  clock: Clock;
  /** 등록 시도 IP 실패 제한. 없으면 세지 않는다(시험 기본값) */
  limiter?: EnrollmentAttemptLimiter;
  /** 기기 폐기 때 identity 스캐너 세션을 끝내는 포트. 없으면 부르지 않는다 */
  sessions?: ScannerSessionTerminator;
  /** 기기 폐기 때 SESSION_TERMINATED 변경분을 남기는 포트(다른 스캐너 화면, O-T27). 없으면 남기지 않는다 */
  shifts?: Pick<ScannerShiftStore, 'appendSessionTerminated'>;
  /** ops-svc 기기 명령의 request_id 멱등 기록. 없으면 매번 새로 처리한다 */
  commands?: ScannerDeviceCommandStore;
  /** SEV3 경보·세션 종료 실패를 남기는 곳. 없으면 버린다 */
  alert?: (message: string, fields: Record<string, unknown>) => void;
  /** ops-svc ops_alert 경로(SEV3). 없으면 alert 한 줄로만 남긴다 */
  opsAlert?: ScannerOpsAlertSink;
  /** 시험에서 고정 ID를 주입한다. 없으면 UUIDv4 */
  newId?: () => string;
}

export class ScannerDevices {
  constructor(private readonly d: ScannerDevicesDeps) {}

  async list(q: { cursor?: unknown; limit?: unknown }): Promise<{ items: ScannerDeviceView[]; nextCursor?: string }> {
    const cursor = assertCursor(q.cursor);
    const limit = assertLimit(q.limit);
    const r = await this.d.store.list({ ...(cursor !== undefined ? { cursor } : {}), limit });
    return { items: r.devices.map(deviceView), ...(r.nextCursor !== undefined ? { nextCursor: r.nextCursor } : {}) };
  }

  /** 기기를 만들고 1회용 등록 코드를 이 응답에만 싣는다. 코드 원문은 저장하지 않는다. requestId가 같으면 다시 만들지 않는다 */
  async register(q: {
    name: unknown;
    promoterId: unknown;
    enrolledBy: unknown;
    requestId?: unknown;
  }): Promise<{ device: ScannerDeviceView; enrollmentCode: string; enrollmentCodeExpiresAt: string; alreadyDone: boolean }> {
    const requestId = q.requestId === undefined ? undefined : assertRequestId(q.requestId);
    if (requestId !== undefined && this.d.commands) {
      const prior = await this.d.commands.get(requestId);
      if (prior) {
        if (prior.action !== 'REGISTER') throw new ScannerDeviceInputError('REQUEST');
        const device = await this.d.store.findById(prior.deviceId);
        if (!device) throw new ScannerDeviceNotFound();
        return { device: deviceView(device), enrollmentCode: '', enrollmentCodeExpiresAt: '', alreadyDone: true };
      }
    }
    const name = assertDeviceName(q.name);
    const promoterId = assertPromoterId(q.promoterId);
    const enrolledBy = assertAccountId(q.enrolledBy);
    const atMs = this.d.clock.now();
    const deviceId = (this.d.newId ?? randomUUID)();
    const device = await this.d.store.register({ deviceId, name, promoterId, enrolledBy, atMs });
    const code = newEnrollmentCode();
    await this.d.codes.put({ codeHash: enrollmentCodeHash(code), deviceId, ttlMs: ENROLLMENT_CODE_TTL_MS });
    if (requestId !== undefined && this.d.commands) await this.d.commands.put({ requestId, action: 'REGISTER', deviceId, atMs });
    return { device: deviceView(device), enrollmentCode: code, enrollmentCodeExpiresAt: new Date(atMs + ENROLLMENT_CODE_TTL_MS).toISOString(), alreadyDone: false };
  }

  async revoke(q: { deviceId: unknown; reason: unknown; requestId?: unknown }): Promise<{ device: ScannerDeviceView; alreadyDone: boolean }> {
    const requestId = q.requestId === undefined ? undefined : assertRequestId(q.requestId);
    if (requestId !== undefined && this.d.commands) {
      const prior = await this.d.commands.get(requestId);
      if (prior) {
        if (prior.action !== 'REVOKE') throw new ScannerDeviceInputError('REQUEST');
        const device = await this.d.store.findById(prior.deviceId);
        if (!device) throw new ScannerDeviceNotFound();
        return { device: deviceView(device), alreadyDone: true };
      }
    }
    const deviceId = assertDeviceId(q.deviceId);
    const reason = assertRevokeReason(q.reason);
    const atMs = this.d.clock.now();
    const device = await this.d.store.revoke({ deviceId, reason, atMs });
    if (!device) throw new ScannerDeviceNotFound();
    // 기기 상태가 REVOKED가 된 뒤 identity 스캐너 세션을 끝내고 control.sessions-terminated(DEVICE_REVOKED)를 남긴다.
    // identity에 닿지 못해도 다음 스캐너 요청은 기기 상태 확인에서 403이므로 안전은 유지되고, 실패만 남긴다.
    if (this.d.sessions) {
      try {
        await this.d.sessions.terminateByDevice({ deviceId, reason: 'DEVICE_REVOKED', atMs });
      } catch (e) {
        this.d.alert?.('스캐너 기기 폐기 뒤 identity 세션 종료에 실패했다', { deviceId, err: e instanceof Error ? e.message : String(e) });
      }
    }
    // 다른 스캐너 화면이 이 기기의 세션 종료를 변경분으로 받는다(O-T27). identity 종료 성공 여부와 무관하게 기기는 이미 REVOKED다.
    if (this.d.shifts) {
      try {
        await this.d.shifts.appendSessionTerminated({ deviceId, reason: 'DEVICE_REVOKED', atMs });
      } catch (e) {
        this.d.alert?.('스캐너 기기 폐기 뒤 SESSION_TERMINATED 변경분을 남기지 못했다', { deviceId, err: e instanceof Error ? e.message : String(e) });
      }
    }
    if (requestId !== undefined && this.d.commands) await this.d.commands.put({ requestId, action: 'REVOKE', deviceId, atMs });
    return { device: deviceView(device), alreadyDone: false };
  }

  /**
   * 등록 코드를 새로 만든다. 폐기한 기기에도 만든다: 되찾은 기기가 그 코드로 등록하면 같은 기기로 되살아나 남은 입장 기록을 올린다(ADR-0687).
   * 코드를 만들기만 하면 기기는 폐기된 채다. 같은 기기의 옛 코드는 덮어써 무효가 된다(SCR-053 '새 코드 만들기'). requestId가 같으면 코드를 다시 만들지 않는다
   */
  async issueCode(q: { deviceId: unknown; requestId?: unknown }): Promise<{ enrollmentCode: string; enrollmentCodeExpiresAt: string; alreadyDone: boolean }> {
    const requestId = q.requestId === undefined ? undefined : assertRequestId(q.requestId);
    if (requestId !== undefined && this.d.commands) {
      const prior = await this.d.commands.get(requestId);
      if (prior) {
        if (prior.action !== 'REISSUE') throw new ScannerDeviceInputError('REQUEST');
        return { enrollmentCode: '', enrollmentCodeExpiresAt: '', alreadyDone: true };
      }
    }
    const deviceId = assertDeviceId(q.deviceId);
    const device = await this.d.store.findById(deviceId);
    if (!device) throw new ScannerDeviceNotFound();
    if (device.status === 'RETIRED') throw new ScannerDeviceInactive();
    const code = newEnrollmentCode();
    const atMs = this.d.clock.now();
    await this.d.codes.put({ codeHash: enrollmentCodeHash(code), deviceId, ttlMs: ENROLLMENT_CODE_TTL_MS });
    if (requestId !== undefined && this.d.commands) await this.d.commands.put({ requestId, action: 'REISSUE', deviceId, atMs });
    return { enrollmentCode: code, enrollmentCodeExpiresAt: new Date(atMs + ENROLLMENT_CODE_TTL_MS).toISOString(), alreadyDone: false };
  }

  /**
   * 등록 코드(정규화·SHA-256)를 한 번만 꺼내 기기에 jkt를 묶는다. 폐기한 기기는 폐기한 뒤에 만든 코드로만 되살린다.
   * 출발지 IP 실패 한도는 코드를 꺼내기 전에 본다(막힌 IP가 코드를 소모하지 않게).
   * 실패는 IP·전체 카운터에 세고, 성공은 세지 않는다(O-T42).
   */
  async enroll(q: { code: unknown; jkt: unknown; ip?: string; credentialType?: 'DEVICE_KEY' | 'MTLS_CERT'; thumbprint?: string }): Promise<{ deviceId: string }> {
    const ip = q.ip && q.ip.length <= 128 ? q.ip : 'unknown';
    if (this.d.limiter && !(await this.d.limiter.allowed(ip))) throw new EnrollmentRateLimited();
    const fail = async (reason: EnrollmentCodeRejected['reason']): Promise<never> => {
      await this.#countEnrollFailure(ip);
      throw new EnrollmentCodeRejected(reason);
    };
    const code = normalizeEnrollmentCode(q.code);
    if (!code) return fail('INVALID');
    const jkt = assertJkt(q.jkt);
    const codeHash = enrollmentCodeHash(code);
    const taken = await this.d.codes.take(codeHash);
    if (!taken) return fail('USED');
    let device: Awaited<ReturnType<ScannerDeviceStore['bindCredential']>>;
    try {
      device = await this.d.store.bindCredential({
        deviceId: taken.deviceId,
        jkt,
        atMs: this.d.clock.now(),
        // 저장소가 만료 시각을 1초 안쪽으로 당겨 주므로 만든 시각도 그만큼 이르게 나온다. 폐기 뒤 1초 안에 만든 코드는 되살리지 못할 뿐이다
        codeIssuedAtMs: taken.expiresAtMs - ENROLLMENT_CODE_TTL_MS,
        ...(q.credentialType ? { credentialType: q.credentialType } : {}),
        ...(q.thumbprint ? { thumbprint: q.thumbprint } : {}),
      });
    } catch (e) {
      if (e instanceof ScannerDeviceKeyConflict) return fail('KEY_IN_USE');
      // 일시 오류(DB 끊김 등): 코드를 처음 만료 시각 그대로 되살리고 실패로 세지 않는다(offline-gate §6.1 'GAT-170 마감 규칙', O-T42 ⑤, 감사 C1-19).
      // 그 사이 같은 기기의 새 코드가 나왔거나 만료됐으면 저장소가 되살리지 않는다.
      try {
        await this.d.codes.restore({ codeHash, deviceId: taken.deviceId, expiresAtMs: taken.expiresAtMs });
      } catch (restoreError) {
        this.d.alert?.('스캐너 등록 코드를 되살리지 못했다', { deviceId: taken.deviceId, err: restoreError instanceof Error ? restoreError.message : String(restoreError) });
      }
      throw new ScannerEnrollmentUnavailable(e);
    }
    if (!device) return fail('DEVICE');
    return { deviceId: device.deviceId };
  }

  /** 등록 실패를 IP·전체 카운터에 세고, 전체 실패가 한도를 넘으면 ops 경보로 알린다(ops가 없거나 실패하면 로그 경보) */
  async #countEnrollFailure(ip: string): Promise<void> {
    if (!this.d.limiter) return;
    const { globalAlert, globalFailures } = await this.d.limiter.failed(ip);
    if (!globalAlert) return;
    const message = '스캐너 등록 전체 실패가 10분 100회를 넘었다(SEV3, 등록 경로는 닫지 않는다)';
    if (!this.d.opsAlert) {
      this.d.alert?.(message, { failures: globalFailures });
      return;
    }
    try {
      await this.d.opsAlert.open({
        eventKey: 'scanner-enrollment',
        kind: 'ENROLLMENT_GLOBAL_FAILURES',
        severity: 'SEV3',
        source: 'ticket-svc',
        reason: message,
        detail: { failures: globalFailures },
        atMs: this.d.clock.now(),
      });
    } catch (e) {
      this.d.alert?.(message, { failures: globalFailures, err: e instanceof Error ? e.message : String(e) });
    }
  }
}
