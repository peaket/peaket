// 시험·로컬용 스캐너 기기 원장. 운영은 DrizzleScannerDeviceStore다.
import type { ScannerDeviceCommand, ScannerDeviceCommandStore, ScannerDeviceListInput, ScannerDeviceListResult, ScannerDeviceStore } from '../domain/ports.js';
import { assertJkt, type ScannerDeviceRecord, ScannerDeviceKeyConflict } from '../domain/scanner-device.js';

export class MemoryScannerDeviceStore implements ScannerDeviceStore {
  readonly devices = new Map<string, ScannerDeviceRecord>();

  async list(i: ScannerDeviceListInput): Promise<ScannerDeviceListResult> {
    const ids = [...this.devices.keys()].sort();
    const start = i.cursor === undefined ? 0 : ids.findIndex((id) => id > i.cursor!);
    const from = start < 0 ? ids.length : start;
    const page = ids.slice(from, from + i.limit);
    return { devices: page.map((id) => structuredClone(this.devices.get(id)!)), ...(from + i.limit < ids.length ? { nextCursor: page.at(-1) } : {}) };
  }

  async findById(deviceId: string): Promise<ScannerDeviceRecord | undefined> {
    const d = this.devices.get(deviceId);
    return d ? structuredClone(d) : undefined;
  }

  async activeOf(promoterId: string): Promise<ScannerDeviceRecord[]> {
    return [...this.devices.values()]
      .filter((d) => d.promoterId === promoterId && d.status === 'ACTIVE')
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.deviceId < b.deviceId ? -1 : 1))
      .map((d) => structuredClone(d));
  }

  async register(i: { deviceId: string; name: string; promoterId: string; enrolledBy: string; atMs: number }): Promise<ScannerDeviceRecord> {
    const d: ScannerDeviceRecord = {
      deviceId: i.deviceId,
      name: i.name,
      promoterId: i.promoterId,
      status: 'ACTIVE',
      credentialType: 'DEVICE_KEY',
      enrolledBy: i.enrolledBy,
      enrolledAtMs: i.atMs,
    };
    this.devices.set(d.deviceId, d);
    return structuredClone(d);
  }

  async revoke(i: { deviceId: string; reason: string; atMs: number }): Promise<ScannerDeviceRecord | undefined> {
    const d = this.devices.get(i.deviceId);
    if (!d || d.status !== 'ACTIVE') return undefined;
    const next: ScannerDeviceRecord = { ...d, status: 'REVOKED', revokedAtMs: i.atMs, revokeReason: i.reason };
    this.devices.set(i.deviceId, next);
    return structuredClone(next);
  }

  async bindCredential(i: { deviceId: string; jkt: string; atMs: number; codeIssuedAtMs?: number; credentialType?: 'DEVICE_KEY' | 'MTLS_CERT'; thumbprint?: string }): Promise<ScannerDeviceRecord | undefined> {
    const d = this.devices.get(i.deviceId);
    if (!d) return undefined;
    const isRecoverable = d.status === 'REVOKED' && i.codeIssuedAtMs !== undefined && d.revokedAtMs! < i.codeIssuedAtMs;
    if (d.status !== 'ACTIVE' && !isRecoverable) return undefined;
    const thumbprint = i.thumbprint ?? i.jkt;
    for (const other of this.devices.values()) {
      if (other.deviceId !== i.deviceId && other.credentialThumbprint === thumbprint) throw new ScannerDeviceKeyConflict();
    }
    const { revokedAtMs: _revokedAtMs, revokeReason: _revokeReason, ...kept } = d;
    const next: ScannerDeviceRecord = { ...kept, status: 'ACTIVE', credentialType: i.credentialType ?? 'DEVICE_KEY', credentialThumbprint: thumbprint };
    this.devices.set(i.deviceId, next);
    return structuredClone(next);
  }

  async byThumbprint(jkt: string): Promise<ScannerDeviceRecord | null> {
    const valid = assertJkt(jkt);
    for (const d of this.devices.values()) if (d.credentialThumbprint === valid) return structuredClone(d);
    return null;
  }

  async touch(deviceId: string, atMs: number): Promise<void> {
    const d = this.devices.get(deviceId);
    if (d) this.devices.set(deviceId, { ...d, lastSeenAtMs: atMs });
  }

  async touchChanges(deviceId: string, atMs: number): Promise<void> {
    const d = this.devices.get(deviceId);
    if (d) this.devices.set(deviceId, { ...d, lastChangesAtMs: atMs });
  }
}

/** 시험·로컬용 기기 명령 멱등 저장소. 운영은 DrizzleScannerDeviceCommandStore다 */
export class MemoryScannerDeviceCommandStore implements ScannerDeviceCommandStore {
  readonly commands = new Map<string, ScannerDeviceCommand>();

  async get(requestId: string): Promise<ScannerDeviceCommand | undefined> {
    const c = this.commands.get(requestId);
    return c ? { ...c } : undefined;
  }

  async put(command: ScannerDeviceCommand): Promise<void> {
    this.commands.set(command.requestId, { ...command });
  }
}
