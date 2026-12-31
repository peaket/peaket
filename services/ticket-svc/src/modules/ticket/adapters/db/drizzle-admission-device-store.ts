// 계정 입장 기기 저장소(Drizzle). 계정 기기 표와 티켓별 device_key 바인딩·scanner_change를 한 트랜잭션에 넣는다.
// - 활성 기기 1대(부분 유니크), 계정당 최대 3대(활성 1 + 예비 2) [가정].
// - 활성 기기가 생기거나 바뀌면 아직 입장이 시작되지 않은 보유 티켓의 유효 키를 새 활성 기기 키로 바꾼다.
//   입장이 시작된 티켓은 소유권 동결 규칙(ADR-0363 결정 2)에 따라 건드리지 않는다(현장 부스 재발급 경로만 바꾼다).
// - 기기를 지우면 그 기기 키의 티켓 바인딩을 모두 폐기하고, 활성 기기였으면 남은 예비 기기 하나를 활성으로 올린다.
import type { Database, DbTransaction } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  ADMISSION_DEVICE_LIMIT,
  isAdmissionDevicePlatform,
  type AdmissionDevice,
  type AdmissionDeviceActivationInput,
  type AdmissionDeviceActivationResult,
  type AdmissionDevicePlatform,
  type AdmissionDeviceRegistrationInput,
  type AdmissionDeviceRegistrationResult,
  type AdmissionDeviceRemovalInput,
  type AdmissionDeviceRemovalResult,
} from '../../domain/admission-device.js';
import type { AdmissionDeviceStore } from '../../domain/admission-device-ports.js';
import { keyIdTextOf, publicKeyTextOf } from '../../domain/device-key.js';
import type { ScannerChangeWriter } from './drizzle-device-key-store.js';
import { entryStarted } from '../../domain/entry-time.js';
import { timesOfRow } from './event-entry-time.js';

interface DeviceRow {
  device_id: string;
  client_device_id: string | null;
  key_id: Buffer;
  public_key: Buffer;
  name: string;
  platform: string;
  active: boolean;
  created_at: Date | string;
  last_used_at: Date | string;
}

interface TicketRow {
  id: string;
  event_id: string;
  event_starts_at: Date | string | null;
  entry_opens_at: Date | string | null;
}

interface BindingRow {
  id: string;
  ticket_id: string;
  key_id: Buffer;
}

const iso = (v: Date | string): string => (v instanceof Date ? v : new Date(v)).toISOString();
const atMs = (v: Date | string | null): number | undefined => (v === null ? undefined : v instanceof Date ? v.getTime() : Date.parse(v));
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const platformOf = (v: string): AdmissionDevicePlatform => (isAdmissionDevicePlatform(v) ? v : 'desktop');

const viewOf = (r: DeviceRow): AdmissionDevice => ({
  deviceId: r.device_id,
  keyId: keyIdTextOf(new Uint8Array(r.key_id)),
  name: r.name,
  platform: platformOf(r.platform),
  active: r.active,
  createdAt: iso(r.created_at),
  lastUsedAt: iso(r.last_used_at),
});

/** 계정의 입장 기기를 한 번에 하나만 바꾸게 잠근다. 등록·전환·삭제와 탈퇴 때의 파기가 함께 쓰고, 티켓 행보다 먼저 잡는다 */
export async function lockAdmissionDevices(tx: DbTransaction, accountId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${accountId}), 0)`);
}

export class DrizzleAdmissionDeviceStore implements AdmissionDeviceStore {
  constructor(private readonly o: { database: Database; changes?: ScannerChangeWriter }) {}

  async list(accountId: string): Promise<readonly AdmissionDevice[]> {
    const rows = (await this.o.database.db.execute(sql`
      select device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
      from account_admission_device
      where account_id = ${accountId} and revoked_at is null
      order by created_at asc, device_id asc
    `)).rows as unknown as DeviceRow[];
    return rows.map(viewOf);
  }

  private async devicesForUpdate(tx: DbTransaction, accountId: string): Promise<DeviceRow[]> {
    return (await tx.execute(sql`
      select device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
      from account_admission_device
      where account_id = ${accountId} and revoked_at is null
      order by created_at asc, device_id asc
      for update
    `)).rows as unknown as DeviceRow[];
  }

  /** 아직 입장이 시작되지 않은 보유 티켓의 유효 키를 이 기기로 바꾼다. 입장이 시작된 티켓은 동결하고 센다 */
  private async bindTickets(tx: DbTransaction, accountId: string, device: Pick<DeviceRow, 'key_id' | 'public_key'>, nowMs: number): Promise<{ reboundTicketCount: number; frozenTicketCount: number }> {
    const tickets = (await tx.execute(sql`
      select t.id, t.event_id, coalesce(e.starts_at, t.event_starts_at) as event_starts_at, e.entry_opens_at
      from ticket t left join event_entry_time e on e.event_id = t.event_id
      where t.account_id = ${accountId} and t.status in ('ISSUED', 'ACTIVE') and t.paper_issued_at is null
      order by t.id asc
      for update of t
    `)).rows as unknown as TicketRow[];
    let reboundTicketCount = 0;
    let frozenTicketCount = 0;
    for (const t of tickets) {
      if (entryStarted(timesOfRow(t), nowMs)) {
        frozenTicketCount += 1;
        continue;
      }
      const active = (await tx.execute(sql`
        select id, ticket_id, key_id from device_key
        where ticket_id = ${t.id} and revoked_at is null
        order by registered_at asc, id asc limit 1
        for update
      `)).rows as unknown as BindingRow[];
      const old = active[0];
      if (old && sameBytes(new Uint8Array(old.key_id), new Uint8Array(device.key_id))) continue;
      if (old) {
        await tx.execute(sql`update device_key set revoked_at = ${new Date(nowMs)} where id = ${old.id}`);
        await this.o.changes?.append(tx, t.event_id, 'KEY_REVOKED', { v: 1, ticketId: t.id, keyId: keyIdTextOf(new Uint8Array(old.key_id)) });
      }
      await tx.execute(sql`
        insert into device_key (id, ticket_id, key_id, public_key, account_id, reason, registered_at)
        values (${randomUUID()}, ${t.id}, ${Buffer.from(device.key_id)}, ${Buffer.from(device.public_key)}, ${accountId}, 'ISSUE', ${new Date(nowMs)})
      `);
      await this.o.changes?.append(tx, t.event_id, 'KEY_REGISTERED', {
        v: 1,
        ticketId: t.id,
        keyId: keyIdTextOf(new Uint8Array(device.key_id)),
        publicKey: publicKeyTextOf(new Uint8Array(device.public_key)),
      });
      reboundTicketCount += 1;
    }
    return { reboundTicketCount, frozenTicketCount };
  }

  /** 기기 키가 연결된 티켓 바인딩을 모두 폐기한다(기기 삭제·교체). 입장 시작 티켓도 포함한다 */
  private async revokeBindingsOfKey(tx: DbTransaction, accountId: string, keyId: Uint8Array, nowMs: number): Promise<number> {
    const rows = (await tx.execute(sql`
      select dk.id, dk.ticket_id, dk.key_id, t.event_id
      from device_key dk join ticket t on t.id = dk.ticket_id
      where t.account_id = ${accountId} and dk.key_id = ${Buffer.from(keyId)} and dk.revoked_at is null
      for update of dk
    `)).rows as unknown as (BindingRow & { event_id: string })[];
    for (const r of rows) {
      await tx.execute(sql`update device_key set revoked_at = ${new Date(nowMs)} where id = ${r.id}`);
      await this.o.changes?.append(tx, r.event_id, 'KEY_REVOKED', { v: 1, ticketId: r.ticket_id, keyId: keyIdTextOf(new Uint8Array(r.key_id)) });
    }
    return rows.length;
  }

  async register(i: AdmissionDeviceRegistrationInput): Promise<AdmissionDeviceRegistrationResult> {
    return this.o.database.transaction(async (tx) => {
      await lockAdmissionDevices(tx, i.accountId);
      const alive = await this.devicesForUpdate(tx, i.accountId);

      const existing = alive.find((d) => sameBytes(new Uint8Array(d.key_id), i.keyId));
      if (existing) {
        const updated = (await tx.execute(sql`
          update account_admission_device
          set name = ${i.name}, platform = ${i.platform}, last_used_at = ${new Date(i.nowMs)}
          where device_id = ${existing.device_id} and account_id = ${i.accountId}
          returning device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
        `)).rows as unknown as DeviceRow[];
        const row = updated[0] ?? existing;
        if (row.client_device_id === null && i.clientDeviceId !== undefined) {
          await tx.execute(sql`update account_admission_device set client_device_id = ${i.clientDeviceId} where device_id = ${existing.device_id} and account_id = ${i.accountId}`);
          row.client_device_id = i.clientDeviceId;
        }
        const bound = row.active ? await this.bindTickets(tx, i.accountId, row, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
        return { kind: 'REGISTERED' as const, device: viewOf(row), unchanged: true, ...bound };
      }

      // 같은 브라우저 프로필(clientDeviceId)이면 새 기기를 만들지 않고 기존 기기 행의 키만 교체한다.
      // 새로고침·저장소 정리로 IndexedDB 키가 새로 만들어져도 계정 기기 목록이 늘어나지 않는다.
      const sameClient = i.clientDeviceId === undefined ? undefined : alive.find((d) => d.client_device_id === i.clientDeviceId);
      if (sameClient) {
        await this.revokeBindingsOfKey(tx, i.accountId, new Uint8Array(sameClient.key_id), i.nowMs);
        const updated = (await tx.execute(sql`
          update account_admission_device
          set key_id = ${Buffer.from(i.keyId)}, public_key = ${Buffer.from(i.publicKey)},
              name = ${i.name}, platform = ${i.platform}, last_used_at = ${new Date(i.nowMs)}
          where device_id = ${sameClient.device_id} and account_id = ${i.accountId}
          returning device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
        `)).rows as unknown as DeviceRow[];
        const row = updated[0]!;
        const bound = row.active ? await this.bindTickets(tx, i.accountId, row, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
        return { kind: 'REGISTERED' as const, device: viewOf(row), unchanged: false, ...bound };
      }

      const replacing = i.replaceDeviceId === undefined ? undefined : alive.find((d) => d.device_id === i.replaceDeviceId);
      if (i.replaceDeviceId !== undefined && !replacing) return { kind: 'NOT_FOUND' as const };
      if (!replacing && alive.length >= ADMISSION_DEVICE_LIMIT) return { kind: 'LIMIT' as const, limit: ADMISSION_DEVICE_LIMIT };

      let replacedWasActive = false;
      if (replacing) {
        replacedWasActive = replacing.active;
        await tx.execute(sql`
          update account_admission_device set active = false, revoked_at = ${new Date(i.nowMs)}
          where device_id = ${replacing.device_id} and account_id = ${i.accountId}
        `);
        await this.revokeBindingsOfKey(tx, i.accountId, new Uint8Array(replacing.key_id), i.nowMs);
      }

      const remaining = alive.filter((d) => d.device_id !== replacing?.device_id);
      const activeExists = remaining.some((d) => d.active);
      const makeActive = !activeExists || replacedWasActive;
      if (makeActive) {
        await tx.execute(sql`update account_admission_device set active = false where account_id = ${i.accountId} and revoked_at is null and active`);
      }
      const deviceId = randomUUID();
      const inserted = (await tx.execute(sql`
        insert into account_admission_device
          (device_id, account_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at)
        values
          (${deviceId}, ${i.accountId}, ${i.clientDeviceId ?? null}, ${Buffer.from(i.keyId)}, ${Buffer.from(i.publicKey)}, ${i.name}, ${i.platform}, ${makeActive}, ${new Date(i.nowMs)}, ${new Date(i.nowMs)})
        returning device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
      `)).rows as unknown as DeviceRow[];
      const row = inserted[0]!;
      const bound = makeActive ? await this.bindTickets(tx, i.accountId, row, i.nowMs) : { reboundTicketCount: 0, frozenTicketCount: 0 };
      return {
        kind: 'REGISTERED' as const,
        device: viewOf(row),
        unchanged: false,
        ...(replacing ? { replacedDeviceId: replacing.device_id } : {}),
        ...bound,
      };
    });
  }

  async activate(i: AdmissionDeviceActivationInput): Promise<AdmissionDeviceActivationResult> {
    return this.o.database.transaction(async (tx) => {
      await lockAdmissionDevices(tx, i.accountId);
      const alive = await this.devicesForUpdate(tx, i.accountId);
      const target = alive.find((d) => d.device_id === i.deviceId);
      if (!target) return { kind: 'NOT_FOUND' as const };
      if (!target.active) {
        await tx.execute(sql`update account_admission_device set active = false where account_id = ${i.accountId} and revoked_at is null and active`);
        await tx.execute(sql`update account_admission_device set active = true where device_id = ${target.device_id} and account_id = ${i.accountId}`);
      }
      const updated = (await tx.execute(sql`
        update account_admission_device set last_used_at = ${new Date(i.nowMs)}
        where device_id = ${target.device_id} and account_id = ${i.accountId}
        returning device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
      `)).rows as unknown as DeviceRow[];
      const row = updated[0] ?? target;
      const bound = await this.bindTickets(tx, i.accountId, row, i.nowMs);
      return { kind: 'ACTIVATED' as const, device: viewOf(row), ...bound };
    });
  }

  async remove(i: AdmissionDeviceRemovalInput): Promise<AdmissionDeviceRemovalResult> {
    return this.o.database.transaction(async (tx) => {
      await lockAdmissionDevices(tx, i.accountId);
      const alive = await this.devicesForUpdate(tx, i.accountId);
      const target = alive.find((d) => d.device_id === i.deviceId);
      if (!target) return { kind: 'NOT_FOUND' as const };
      await tx.execute(sql`
        update account_admission_device set active = false, revoked_at = ${new Date(i.nowMs)}
        where device_id = ${target.device_id} and account_id = ${i.accountId}
      `);
      const revokedTicketCount = await this.revokeBindingsOfKey(tx, i.accountId, new Uint8Array(target.key_id), i.nowMs);
      const remaining = alive.filter((d) => d.device_id !== target.device_id);
      let activeRow = remaining.find((d) => d.active);
      if (!activeRow && remaining[0]) {
        const promoted = (await tx.execute(sql`
          update account_admission_device set active = true, last_used_at = ${new Date(i.nowMs)}
          where device_id = ${remaining[0].device_id} and account_id = ${i.accountId}
          returning device_id, client_device_id, key_id, public_key, name, platform, active, created_at, last_used_at
        `)).rows as unknown as DeviceRow[];
        activeRow = promoted[0];
        if (activeRow) await this.bindTickets(tx, i.accountId, activeRow, i.nowMs);
      }
      return { kind: 'REMOVED' as const, removedDeviceId: target.device_id, activeDevice: activeRow ? viewOf(activeRow) : null, revokedTicketCount };
    });
  }
}
