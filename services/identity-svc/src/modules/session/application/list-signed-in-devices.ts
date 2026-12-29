// 관제가 묻는 '이 기기에 지금 스태프가 로그인해 있는가'(gRPC ScannerSessionQueryService, ADR-0148 결정 1, ADR-0653).
import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { STAFF_ASSIGNMENT_STORE, type StaffAssignmentStore } from '../domain/staff.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 한 번에 묻는 기기 수 상한(docs/api/guidelines.md §3의 한 쪽 크기) */
export const SIGNED_IN_DEVICES_MAX = 100;

export class SignedInDevicesInputError extends Error {
  override readonly name = 'SignedInDevicesInputError';
}

export interface SignedInDevice {
  deviceId: string;
  isSignedIn: boolean;
  nickname: string;
}

@Injectable()
export class ListSignedInDevices {
  constructor(
    @Inject(STAFF_ASSIGNMENT_STORE) private readonly store: StaffAssignmentStore,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** 물은 기기마다 한 줄, 물은 차례대로 */
  async run(deviceIds: readonly string[]): Promise<SignedInDevice[]> {
    if (deviceIds.length > SIGNED_IN_DEVICES_MAX || !deviceIds.every((id) => UUID.test(id))) throw new SignedInDevicesInputError('device_ids');
    const asked = deviceIds.map((id) => id.toLowerCase());
    const signedIn = new Map((await this.store.signedInDevices({ deviceIds: asked, nowMs: this.clock.now() })).map((d) => [d.deviceId, d.nickname]));
    return asked.map((deviceId) => ({ deviceId, isSignedIn: signedIn.has(deviceId), nickname: signedIn.get(deviceId) ?? '' }));
  }
}
