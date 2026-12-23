// 시험·로컬용 계정 입장 기기 저장소. DrizzleAdmissionDeviceStore와 같은 규칙(한도 3, 활성 1대, 활성 교체 시
// 입장 전 티켓 device_key 바인딩 교체·scanner_change, 입장 시작 티켓은 동결, 삭제 시 키 폐기·다음 기기 승격)을 메모리에서 지킨다.
import { randomUUID } from 'node:crypto';
import {
  ADMISSION_DEVICE_LIMIT,
  type AdmissionDevice,
  type AdmissionDeviceActivationInput,
  type AdmissionDeviceActivationResult,
  type AdmissionDevicePlatform,
  type AdmissionDeviceRegistrationInput,
  type AdmissionDeviceRegistrationResult,
  type AdmissionDeviceRemovalInput,
  type AdmissionDeviceRemovalResult,
} from '../domain/admission-device.js';
import type { AdmissionDeviceStore } from '../domain/admission-device-ports.js';
import { keyIdTextOf, publicKeyTextOf } from '../domain/device-key.js';
import { entryStarted } from '../domain/entry-time.js';

interface StoredDevice {
  deviceId: string;
  clientDeviceId?: string;
  keyId: Uint8Array;
  publicKey: Uint8Array;
  name: string;
  platform: AdmissionDevicePlatform;
  active: boolean;
  createdAtMs: number;
  lastUsedAtMs: number;
  revokedAtMs?: number;
}

interface StoredTicket {
  ticketId: string;
  eventId: string;
  accountId: string;
  status: string;
  eventStartsAtMs?: number;
  entryOpensAtMs?: number;
}

interface StoredBinding {
  keyId: Uint8Array;
  publicKey: Uint8Array;
  accountId: string;
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const iso = (ms: number): string => new Date(ms).toISOString();
const viewOf = (d: StoredDevice): AdmissionDevice => ({
  deviceId: d.deviceId,
  keyId: keyIdTextOf(d.keyId),
  name: d.name,
  platform: d.platform,
  active: d.active,
  createdAt: iso(d.createdAtMs),
  lastUsedAt: iso(d.lastUsedAtMs),
});

/**
 * 로컬·단위 시험용 저장소. 계정 기기 표와 함께 티켓별 유효 키 바인딩을 메모리에 두어 스캐너 변경분을 기록한다.
 * 운영 조립은 DrizzleAdmissionDeviceStore를 쓴다.
 */
export class MemoryAdmissionDeviceStore implements AdmissionDeviceStore {
  readonly devices = new Map<string, StoredDevice[]>();
  readonly tickets = new Map<string, StoredTicket>();
  readonly bindings = new Map<string, StoredBinding>();
  readonly changes: { eventId: string; kind: string; payload: Record<string, unknown> }[] = [];

  constructor(private readonly onChanges?: (eventId: string, kind: string, payload: Record<string, unknown>) => void) {}

  seedTicket(t: StoredTicket): void {
    this.tickets.set(t.ticketId, { ...t });
  }

  private append(eventId: string, kind: string, payload: Record<string, unknown>): void {
    this.changes.push({ eventId, kind, payload });
    this.onChanges?.(eventId, kind, payload);
  }

  async list(accountId: string): Promise<readonly AdmissionDevice[]> {
    return (this.devices.get(accountId) ?? [])
      .filter((d) => d.revokedAtMs === undefined)
      .sort((a, b) => a.createdAtMs - b.createdAtMs || a.deviceId.localeCompare(b.deviceId))
      .map(viewOf);
  }

  private ownedTickets(accountId: string): StoredTicket[] {
    return [...this.tickets.values()]
      .filter((t) => t.accountId === accountId && (t.status === 'ISSUED' || t.status === 'ACTIVE'))
      .sort((a, b) => a.ticketId.localeCompare(b.ticketId));
  }

  /** 입장 전 티켓의 유효 키를 기기의 키로 맞춘다. 입장이 시작된 티켓은 동결하고 센다 */
  private bindTickets(accountId: string, device: StoredDevice, nowMs: number): { reboundTicketCount: number; frozenTicketCount: number } {
    let reboundTicketCount = 0;
    let frozenTicketCount = 0;
    for (const t of this.ownedTickets(accountId)) {
      if (entryStarted(t, nowMs)) {
        frozenTicketCount += 1;
        continue;
      }
      const current = this.bindings.get(t.ticketId);
      if (current && sameBytes(current.keyId, device.keyId)) continue;
      if (current) this.append(t.eventId, 'KEY_REVOKED', { v: 1, ticketId: t.ticketId, keyId: keyIdTextOf(current.keyId) });
      this.bindings.set(t.ticketId, { keyId: new Uint8Array(device.keyId), publicKey: new Uint8Array(device.publicKey), accountId });
      this.append(t.eventId, 'KEY_REGISTERED', { v: 1, ticketId: t.ticketId, keyId: keyIdTextOf(device.keyId), publicKey: publicKeyTextOf(device.publicKey) });
      reboundTicketCount += 1;
    }
    return { reboundTicketCount, frozenTicketCount };
  }

  private revokeBindingsOfKey(accountId: string, keyId: Uint8Array): number {
    let revokedTicketCount = 0;
    for (const t of this.ownedTickets(accountId)) {
      const b = this.bindings.get(t.ticketId);
      if (!b || !sameBytes(b.keyId, keyId)) continue;
      this.bindings.delete(t.ticketId);
      this.append(t.eventId, 'KEY_REVOKED', { v: 1, ticketId: t.ticketId, keyId: keyIdTextOf(b.keyId) });
      revokedTicketCount += 1;
    }
    return revokedTicketCount;
  }

  async register(i: AdmissionDeviceRegistrationInput): Promise<AdmissionDeviceRegistrationResult> {
    const list = this.devices.get(i.accountId) ?? [];
    const alive = () => list.filter((d) => d.revokedAtMs === undefined);
    const existing = alive().find((d) => sameBytes(d.keyId, i.keyId));
    if (existing) {
      existing.name = i.name;
      existing.platform = i.platform;
      existing.lastUsedAtMs = i.nowMs;
      if (existing.clientDeviceId === undefined && i.clientDeviceId !== undefined) existing.clientDeviceId = i.clientDeviceId;
      const bound = existing.active ? this.bindTickets(i.accountId, existing, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
      return { kind: 'REGISTERED', device: viewOf(existing), unchanged: true, ...bound };
    }

    // 같은 브라우저 프로필(clientDeviceId)이면 새 기기를 만들지 않고 기존 기기 행의 키만 교체한다.
    // 새로고침·저장소 정리로 IndexedDB 키가 새로 만들어져도 계정 기기 목록이 늘어나지 않는다.
    const sameClient = i.clientDeviceId === undefined ? undefined : alive().find((d) => d.clientDeviceId === i.clientDeviceId);
    if (sameClient) {
      this.revokeBindingsOfKey(i.accountId, sameClient.keyId);
      sameClient.keyId = new Uint8Array(i.keyId);
      sameClient.publicKey = new Uint8Array(i.publicKey);
      sameClient.name = i.name;
      sameClient.platform = i.platform;
      sameClient.lastUsedAtMs = i.nowMs;
      const bound = sameClient.active ? this.bindTickets(i.accountId, sameClient, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
      return { kind: 'REGISTERED', device: viewOf(sameClient), unchanged: false, ...bound };
    }

    const replacing = i.replaceDeviceId === undefined ? undefined : alive().find((d) => d.deviceId === i.replaceDeviceId);
    if (i.replaceDeviceId !== undefined && !replacing) return { kind: 'NOT_FOUND' };
    if (!replacing && alive().length >= ADMISSION_DEVICE_LIMIT) return { kind: 'LIMIT', limit: ADMISSION_DEVICE_LIMIT };

    let replacedWasActive = false;
    if (replacing) {
      replacedWasActive = replacing.active;
      replacing.revokedAtMs = i.nowMs;
      replacing.active = false;
      this.revokeBindingsOfKey(i.accountId, replacing.keyId);
    }

    const activeExists = alive().some((d) => d.active);
    const makeActive = !activeExists || replacedWasActive;
    const created: StoredDevice = {
      deviceId: randomUUID(),
      ...(i.clientDeviceId !== undefined ? { clientDeviceId: i.clientDeviceId } : {}),
      keyId: new Uint8Array(i.keyId),
      publicKey: new Uint8Array(i.publicKey),
      name: i.name,
      platform: i.platform,
      active: makeActive,
      createdAtMs: i.nowMs,
      lastUsedAtMs: i.nowMs,
    };
    list.push(created);
    this.devices.set(i.accountId, list);
    const bound = makeActive ? this.bindTickets(i.accountId, created, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
    return {
      kind: 'REGISTERED',
      device: viewOf(created),
      unchanged: false,
      ...(replacing ? { replacedDeviceId: replacing.deviceId } : {}),
      ...bound,
    };
  }

  async activate(i: AdmissionDeviceActivationInput): Promise<AdmissionDeviceActivationResult> {
    const list = this.devices.get(i.accountId) ?? [];
    const target = list.find((d) => d.deviceId === i.deviceId && d.revokedAtMs === undefined);
    if (!target) return { kind: 'NOT_FOUND' };
    if (!target.active) {
      for (const d of list) if (d.revokedAtMs === undefined) d.active = false;
      target.active = true;
    }
    target.lastUsedAtMs = i.nowMs;
    const bound = this.bindTickets(i.accountId, target, i.nowMs);
    return { kind: 'ACTIVATED', device: viewOf(target), ...bound };
  }

  async remove(i: AdmissionDeviceRemovalInput): Promise<AdmissionDeviceRemovalResult> {
    const list = this.devices.get(i.accountId) ?? [];
    const target = list.find((d) => d.deviceId === i.deviceId && d.revokedAtMs === undefined);
    if (!target) return { kind: 'NOT_FOUND' };
    target.revokedAtMs = i.nowMs;
    target.active = false;
    const revokedTicketCount = this.revokeBindingsOfKey(i.accountId, target.keyId);
    let activeDevice: AdmissionDevice | null = null;
    const remaining = list.filter((d) => d.revokedAtMs === undefined).sort((a, b) => a.createdAtMs - b.createdAtMs || a.deviceId.localeCompare(b.deviceId));
    const current = remaining.find((d) => d.active);
    if (current) activeDevice = viewOf(current);
    else if (remaining[0]) {
      remaining[0].active = true;
      remaining[0].lastUsedAtMs = i.nowMs;
      this.bindTickets(i.accountId, remaining[0], i.nowMs);
      activeDevice = viewOf(remaining[0]);
    }
    return { kind: 'REMOVED', removedDeviceId: target.deviceId, activeDevice, revokedTicketCount };
  }
}
