// ticket-svc ScannerDeviceLookupService.GetScannerDeviceByCredential 시험(GAT-220, identity §6.1).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { describe, expect, test } from 'vitest';
import { scannerDeviceLookupHandlers } from '../src/modules/scanner/inbound/scanner-device-lookup.grpc.js';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import type { ScannerGateStore } from '../src/modules/scanner/domain/ports.js';
import type { ScannerDeviceRecord } from '../src/modules/scanner/domain/scanner-device.js';

const JKT = 'A'.repeat(43);

function handlersWith(device: ScannerDeviceRecord | null, gate: Pick<ScannerGateStore, 'staffScanCounts'> = new MemoryScannerGateStore()) {
  const errors: string[] = [];
  const handlers = scannerDeviceLookupHandlers(
    {
      store: {
        byThumbprint: async () => device,
      },
      gate,
    },
    (method, err) => errors.push(`${method}:${String(err)}`),
  );
  const call = (request: Record<string, unknown>, method: 'GetScannerDeviceByCredential' | 'CountStaffScans' = 'GetScannerDeviceByCredential') =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      (handlers[method] as unknown as (c: unknown, cb: (e: unknown, v?: Record<string, unknown>) => void) => void)(
        { request },
        (e, v) => (e ? reject(e) : resolve(v ?? {})),
      );
    });
  return { call, errors };
}

const device: ScannerDeviceRecord = {
  deviceId: '0190f3a1-7c2e-7a00-8000-000000000006',
  name: '동문-03',
  promoterId: '0190f3a1-7c2e-7a00-8000-000000000007',
  status: 'ACTIVE',
  credentialType: 'DEVICE_KEY',
  credentialThumbprint: JKT,
  enrolledBy: '0190f3a1-7c2e-7a00-8000-000000000005',
  enrolledAtMs: Date.parse('2026-11-14T03:00:00.000Z'),
};

describe('ScannerDeviceLookupService [GAT-220]', () => {
  test('기기 키 지문으로 기기 ID·상태·이름·배정 파트너를 돌려준다', async () => {
    const h = handlersWith(device);
    const r = await h.call({ credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY', credential_thumbprint: Buffer.from(JKT, 'base64url') });
    expect(r).toEqual({
      found: true,
      device_id: device.deviceId,
      status: 'SCANNER_DEVICE_STATUS_ACTIVE',
      name: '동문-03',
      promoter_id: device.promoterId,
    });
  });

  test('폐기 기기도 found=true와 상태로 답한다', async () => {
    const h = handlersWith({ ...device, status: 'REVOKED' });
    const r = await h.call({ credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY', credential_thumbprint: Buffer.from(JKT, 'base64url') });
    expect(r).toMatchObject({ found: true, status: 'SCANNER_DEVICE_STATUS_REVOKED' });
  });

  test('없는 기기·다른 자격 종류·지문 누락은 found=false다', async () => {
    const none = handlersWith(null);
    expect(await none.call({ credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY', credential_thumbprint: Buffer.from(JKT, 'base64url') })).toEqual({ found: false });
    expect(await none.call({ credential_type: 'SCANNER_CREDENTIAL_TYPE_MTLS_CERT', credential_thumbprint: Buffer.from(JKT, 'base64url') })).toEqual({ found: false });
    expect(await none.call({ credential_type: 'SCANNER_CREDENTIAL_TYPE_DEVICE_KEY' })).toEqual({ found: false });
  });
});

describe('CountStaffScans [ADR-0688]', () => {
  const EVENT = '0190f3a1-7c2e-7a00-8000-000000000101';
  const [LEAD, STAFF, OUTSIDER] = ['0190f3a1-7c2e-7a00-8000-000000000201', '0190f3a1-7c2e-7a00-8000-000000000202', '0190f3a1-7c2e-7a00-8000-000000000203'];

  test('I-T102 ④ 물은 계정마다 QR로 판정한 수와 예외 통과 수를 준다. 확인 스캔과 다른 회차, 묻지 않은 계정은 세지 않는다', async () => {
    const gate = new MemoryScannerGateStore();
    let deviceSeq = 0;
    const scan = async (staffAccountId: string, method: 'QR' | 'OVERRIDE' | 'VERIFY', eventId = EVENT) => {
      const [ticketId, sessionId] = [randomUUID(), randomUUID()];
      gate.seedTicket({ ticketId, eventId, seatId: randomUUID(), gateZone: '동문', status: 'ACTIVE' } as Parameters<typeof gate.seedTicket>[0]);
      const at = '2026-12-31T05:00:00.000Z';
      await gate.acceptScans({ eventId, deviceId: randomUUID(), sessionId, staffAccountId, nowMs: Date.parse(at), scans: [{ id: randomUUID(), eventId, ticketId, scannerSessionId: sessionId, direction: 'IN', method, result: 'PASS', gateZone: '동문', scannedAtDevice: at, knownSeq: 0, deviceSeq: ++deviceSeq, ...(method === 'OVERRIDE' ? { overrideNote: '액정 파손' } : {}) }] });
    };
    await scan(LEAD!, 'QR');
    await scan(LEAD!, 'OVERRIDE');
    await scan(LEAD!, 'OVERRIDE');
    await scan(LEAD!, 'VERIFY');
    await scan(STAFF!, 'QR');
    await scan(STAFF!, 'QR', '0190f3a1-7c2e-7a00-8000-000000000102');
    await scan(OUTSIDER!, 'QR');
    const r = await handlersWith(null, gate).call({ event_id: EVENT, account_ids: [LEAD, STAFF] }, 'CountStaffScans');
    expect(r).toEqual({ counts: [{ account_id: LEAD, scans: 1, overrides: 2 }, { account_id: STAFF, scans: 1, overrides: 0 }] });
  });

  test('I-T102 ⑤ 회차나 계정 ID가 틀렸거나 100개를 넘으면 INVALID_ARGUMENT다', async () => {
    const h = handlersWith(null);
    for (const request of [{ event_id: 'x', account_ids: [] }, { event_id: EVENT, account_ids: ['x'] }, { event_id: EVENT, account_ids: Array.from({ length: 101 }, () => LEAD) }]) {
      await expect(h.call(request, 'CountStaffScans')).rejects.toMatchObject({ code: grpc.status.INVALID_ARGUMENT });
    }
  });
});
