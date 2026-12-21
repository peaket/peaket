// 계정 단위 입장 기기 유스케이스(활성 1대 + 예비, 자동 등록, 마이페이지 관리).
// 키는 브라우저가 만들고 서버는 공개키만 받는다. 활성 기기만 티켓별 유효 키(device_key)에 연결된다.
import type { Clock } from '@peaket/platform';
import { DeviceKeyInputError, deviceKeyMaterialOf, type PublicKeyJwk } from '../domain/device-key.js';
import {
  ADMISSION_DEVICE_LIMIT,
  isAdmissionDevicePlatform,
  normalizeAdmissionDeviceName,
  type AdmissionDevice,
  type AdmissionDevicePlatform,
} from '../domain/admission-device.js';
import type { AdmissionDeviceStore } from '../domain/admission-device-ports.js';

export type AdmissionDeviceErrorCode = 'INVALID_KEY' | 'INVALID_DEVICE' | 'LIMIT' | 'NOT_FOUND';

export class AdmissionDeviceError extends Error {
  constructor(readonly code: AdmissionDeviceErrorCode) {
    super(`입장 기기 처리 오류: ${code}`);
    this.name = 'AdmissionDeviceError';
  }
}

export interface AdmissionDevicesDeps {
  readonly store: AdmissionDeviceStore;
  readonly clock: Clock;
}

export interface RegisterAdmissionDeviceInput {
  readonly publicKeyJwk: PublicKeyJwk;
  readonly name: string;
  readonly platform: AdmissionDevicePlatform;
  readonly replaceDeviceId?: string;
  readonly clientDeviceId?: string;
}

const CLIENT_DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;

export interface AdmissionDeviceRegistrationView {
  readonly device: AdmissionDevice;
  readonly replacedDeviceId: string | null;
  readonly reboundTicketCount: number;
  readonly frozenTicketCount: number;
}

export interface AdmissionDeviceActivationView {
  readonly device: AdmissionDevice;
  readonly reboundTicketCount: number;
  readonly frozenTicketCount: number;
}

export interface AdmissionDeviceRemovalView {
  readonly removedDeviceId: string;
  readonly activeDevice: AdmissionDevice | null;
  readonly revokedTicketCount: number;
}

export class AdmissionDevices {
  constructor(private readonly d: AdmissionDevicesDeps) {}

  async list(accountId: string): Promise<{ items: readonly AdmissionDevice[] }> {
    return { items: await this.d.store.list(accountId) };
  }

  async register(accountId: string, input: RegisterAdmissionDeviceInput): Promise<AdmissionDeviceRegistrationView> {
    if (!isAdmissionDevicePlatform(input.platform)) throw new AdmissionDeviceError('INVALID_DEVICE');
    if (input.clientDeviceId !== undefined && !CLIENT_DEVICE_ID.test(input.clientDeviceId)) throw new AdmissionDeviceError('INVALID_DEVICE');
    let material;
    try {
      material = deviceKeyMaterialOf(input.publicKeyJwk);
    } catch (e) {
      if (e instanceof DeviceKeyInputError) throw new AdmissionDeviceError('INVALID_KEY');
      throw e;
    }
    const result = await this.d.store.register({
      accountId,
      keyId: material.keyId,
      publicKey: material.publicKey,
      name: normalizeAdmissionDeviceName(input.name, input.platform),
      platform: input.platform,
      nowMs: this.d.clock.now(),
      ...(input.clientDeviceId !== undefined ? { clientDeviceId: input.clientDeviceId } : {}),
      ...(input.replaceDeviceId !== undefined ? { replaceDeviceId: input.replaceDeviceId } : {}),
    });
    if (result.kind === 'LIMIT') throw new AdmissionDeviceError('LIMIT');
    if (result.kind === 'NOT_FOUND') throw new AdmissionDeviceError('NOT_FOUND');
    return {
      device: result.device,
      replacedDeviceId: result.replacedDeviceId ?? null,
      reboundTicketCount: result.reboundTicketCount,
      frozenTicketCount: result.frozenTicketCount,
    };
  }

  async activate(accountId: string, deviceId: string): Promise<AdmissionDeviceActivationView> {
    const result = await this.d.store.activate({ accountId, deviceId, nowMs: this.d.clock.now() });
    if (result.kind === 'NOT_FOUND') throw new AdmissionDeviceError('NOT_FOUND');
    return { device: result.device, reboundTicketCount: result.reboundTicketCount, frozenTicketCount: result.frozenTicketCount };
  }

  async remove(accountId: string, deviceId: string): Promise<AdmissionDeviceRemovalView> {
    const result = await this.d.store.remove({ accountId, deviceId, nowMs: this.d.clock.now() });
    if (result.kind === 'NOT_FOUND') throw new AdmissionDeviceError('NOT_FOUND');
    return { removedDeviceId: result.removedDeviceId, activeDevice: result.activeDevice, revokedTicketCount: result.revokedTicketCount };
  }
}

export { ADMISSION_DEVICE_LIMIT };
