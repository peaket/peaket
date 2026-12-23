// 재입장 허용 회차의 늦은 업로드(offline-gate §7.1): 메모리 짝. 실제 PostgreSQL은 test-int/late-upload-reentry.int.test.ts다.
import { randomUUID } from 'node:crypto';
import { MemoryScannerGateStore } from '../src/modules/scanner/adapters/memory-scanner-gate-store.js';
import { lateUploadStoreContract } from './scanner-late-upload-store-contract.js';

const store = new MemoryScannerGateStore();
lateUploadStoreContract('메모리', 4, () => ({
  store,
  deviceId: 'device-1',
  ticket: async ({ eventId, gateZone }) => {
    const ticketId = randomUUID();
    store.seedTicket({ ticketId, eventId, seatId: 'A-1', gateZone, status: 'ACTIVE' });
    return ticketId;
  },
  saved: async (scanId) => {
    const s = store.scans.get(scanId);
    return s && { result: s.result, reason: s.reason ?? null, flag: s.flag };
  },
}));
