// 스캐너 기기의 로그아웃(openapi DELETE /v1/scanner/sessions/{sessionId}, docs/features/identity.md §6.1 '기기에서 로그아웃', ADR-0524).
// 기기 키 증명(jkt)만으로 부른다. 그 기기에 묶인 세션만 끝내므로 스태프 토큰이 없거나 이미 지워졌어도 나중에 다시 보낼 수 있다.
import { Inject, Injectable, Optional } from '@nestjs/common';
import { CLOCK, type Clock } from '@peaket/platform';
import { SCANNER_DEVICE_REGISTRY, type ScannerDeviceRegistry, SESSION_SIGNALS, type SessionSignals } from '../domain/ports.js';
import { STAFF_ASSIGNMENT_STORE, type StaffAssignmentStore } from '../domain/staff.js';
import { DeviceAuthorizationError } from './start-device-authorization.js';

@Injectable()
export class SignOutScanner {
  constructor(
    @Inject(SCANNER_DEVICE_REGISTRY) private readonly registry: ScannerDeviceRegistry,
    @Inject(STAFF_ASSIGNMENT_STORE) private readonly staff: StaffAssignmentStore,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional() @Inject(SESSION_SIGNALS) private readonly signals?: Pick<SessionSignals, 'scannerSessionEnded'>,
  ) {}

  /**
   * 이미 끝났거나 다른 기기의 세션이면 아무것도 바꾸지 않고 조용히 끝난다(다시 보내도 같고, 남의 세션이 있는지도 알리지 않는다).
   * @throws DeviceAuthorizationError DEVICE_UNREGISTERED·DEVICE_REVOKED
   */
  async run(i: { scannerSessionId: string; jkt: string }): Promise<void> {
    const device = await this.registry.byThumbprint(i.jkt);
    if (!device.found || !device.deviceId) throw new DeviceAuthorizationError('DEVICE_UNREGISTERED');
    // 폐기할 때 그 기기의 세션을 이미 모두 끝냈다
    if (device.status !== 'ACTIVE') throw new DeviceAuthorizationError('DEVICE_REVOKED');
    const ended = await this.staff.signOutScannerSession({ deviceId: device.deviceId, scannerSessionId: i.scannerSessionId.toLowerCase(), nowMs: this.clock.now() });
    if (ended) this.signals?.scannerSessionEnded?.('device', 1);
  }
}
