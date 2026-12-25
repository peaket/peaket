// 기기 승인 로그인 시작(RFC 8628, identity §6.1, offline-gate §6.1, GAT-220).
// 기기 키 증명(DPoP 공개키 지문 jkt)을 통과한 스캐너가 1회용 기기 코드와 사용자 확인 코드를 받는다.
// 기기 원장(ticket-svc)이 ACTIVE일 때만 연다. 출력은 스캐너가 폴링에 쓸 deviceCode와, 사람이 승인 화면에 넣을 userCode의 묶음이다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock, publicAddressFromEnv } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import {
  DEVICE_CODE_INTERVAL_SEC,
  DEVICE_CODE_TTL_MS,
  hashDeviceCode,
  newDeviceCode,
  newUserCode,
} from '../domain/device-approval.js';
import { DEVICE_APPROVAL_LIMITS, DEVICE_AUTHORIZATIONS, type DeviceApprovalLimits, type DeviceAuthorizationStore, SCANNER_DEVICE_REGISTRY, type ScannerDeviceRegistry } from '../domain/ports.js';

export const SCANNER_APPROVAL_URL_ENV = 'PEAKET_SCANNER_APPROVAL_URL';
/** 승인 화면 주소. 설정에 조각이 있으면 떼고, staging·prod는 없거나 자리 표시 도메인이면 던진다(main.ts가 시작할 때도 부른다) */
export const scannerApprovalUrlFromEnv = (env: Record<string, string | undefined>): string =>
  publicAddressFromEnv({ ...env, [SCANNER_APPROVAL_URL_ENV]: env[SCANNER_APPROVAL_URL_ENV]?.replace(/#.*$/, '') }, SCANNER_APPROVAL_URL_ENV, DEFAULT_APPROVAL_URL, { path: true });
const DEFAULT_APPROVAL_URL = 'https://scanner.peaket.example/staff/approve';
/** 사용자 코드 색인이 겹칠 때 새 코드로 다시 잡는 횟수. 다 실패하면 409로 스캐너가 새 승인을 시작한다 */
export const USER_CODE_SAVE_ATTEMPTS = 5;

export class DeviceAuthorizationError extends Error {
  constructor(readonly code: 'DEVICE_UNREGISTERED' | 'DEVICE_REVOKED' | 'RATE_LIMITED' | 'USER_CODE_UNAVAILABLE') {
    super(`기기 승인 오류: ${code}`);
    this.name = 'DeviceAuthorizationError';
  }
}

/** 시험·로컬에서 사용자 확인 코드를 고정한다. 없으면 8자 난수 */
export const NEW_USER_CODE = Symbol('identity.NewUserCode');
export type NewUserCode = () => string;

export interface DeviceAuthorizationStart {
  deviceCode: string;
  userCode: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

@Injectable()
export class StartDeviceAuthorization {
  constructor(
    @Inject(SCANNER_DEVICE_REGISTRY) private readonly registry: ScannerDeviceRegistry,
    @Inject(DEVICE_AUTHORIZATIONS) private readonly store: DeviceAuthorizationStore,
    @Inject(DEVICE_APPROVAL_LIMITS) private readonly limits: DeviceApprovalLimits,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(NEW_USER_CODE) private readonly userCodeOf: NewUserCode = newUserCode,
  ) {}

  /** `nowMs`는 시험이 시각을 고정할 때만 넘긴다. 없으면 주입된 시계를 쓴다 */
  async run(i: { jkt: string; nowMs?: number }): Promise<DeviceAuthorizationStart> {
    const now = i.nowMs ?? this.clock.now();
    const device = await this.registry.byThumbprint(i.jkt);
    if (!device.found || !device.deviceId) throw new DeviceAuthorizationError('DEVICE_UNREGISTERED');
    if (device.status !== 'ACTIVE') throw new DeviceAuthorizationError('DEVICE_REVOKED');
    const allowed = await this.limits.allowIssue(device.deviceId, now);
    if (!allowed.allowed) throw new DeviceAuthorizationError('RATE_LIMITED');

    const deviceCode = newDeviceCode();
    const deviceCodeHash = hashDeviceCode(deviceCode);
    let userCode = '';
    let saved = false;
    // 사용자 코드 색인은 저장소가 SET NX로 원자적으로 잡는다. 겹치면 새 코드로 다시 잡는다(C2-06).
    for (let attempt = 0; attempt < USER_CODE_SAVE_ATTEMPTS; attempt++) {
      userCode = this.userCodeOf();
      saved = await this.store.save({
        deviceCodeHash,
        userCode,
        deviceId: device.deviceId,
        deviceName: device.name ?? '',
        promoterId: device.promoterId ?? '',
        jkt: i.jkt,
        status: 'PENDING',
        createdAtMs: now,
        expiresAtMs: now + DEVICE_CODE_TTL_MS,
        intervalSec: DEVICE_CODE_INTERVAL_SEC,
      });
      if (saved) break;
    }
    if (!saved) throw new DeviceAuthorizationError('USER_CODE_UNAVAILABLE');
    // 승인 화면 주소에 사용자 코드를 조각(#)으로 붙인다. 조각은 서버로 가지 않아 접근 로그에 코드가 남지 않는다.
    // 설정에 이미 조각이 있으면 떼어 내고 우리 코드만 붙인다.
    const base = scannerApprovalUrlFromEnv(process.env);
    return {
      deviceCode,
      userCode,
      verificationUriComplete: `${base}#code=${encodeURIComponent(userCode)}`,
      expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      interval: DEVICE_CODE_INTERVAL_SEC,
    };
  }
}

/** 시험·로컬에서 새 ID를 고정한다. 없으면 UUIDv4 */
export const NEW_SCANNER_SESSION_ID = Symbol('identity.NewScannerSessionId');
export type NewScannerSessionId = () => string;
export const defaultScannerSessionId: NewScannerSessionId = randomUUID;
