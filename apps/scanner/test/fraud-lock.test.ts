// O-T43 잠금 걸린 티켓의 정상 입장 — 스캐너 앱 비행기 모드 몫(F-05-11-t1, GAT-050 T1).
// 정본: docs/features/offline-gate.md §9 O-T43, transfer-refund.md §4.1(잠금은 양도만 막고 입장은 막지 않는다, 스캐너는 잠금을 모른다).
// 받은 회차 목록·변경분을 IndexedDB 저장소(fake-indexeddb)에 넣고 네트워크 없이(목록 다시 받기·올리기 없음) 세 표와 잠금 없는 표를 스캔한다.
// 판정은 진짜 judgeScan·runScan, 저장소·큐는 진짜 IndexedDB 어댑터다. 서버 쪽 목록·변경분·ENTRY_SCANNED는 ticket-svc test-int/scanner-fraud-lock이 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { ScannerPackageResponse } from '../src/shared/api/client.ts';
import { runScan } from '../src/features/ticket-scan/model/scan-flow.ts';
import { applyChangePage, packageStateOf } from '../src/entities/event-package/model/package-state.ts';
import { IndexedDbPackageStore, SCANNER_DB_NAME } from '../src/entities/event-package/model/package-store.ts';
import { IndexedDbScanQueue, SCAN_QUEUE_DB_NAME } from '../src/entities/scan-record/model/scan-queue.ts';
import { DEVICE, packageOf, pageOf, QR_MS, QR_SEC, qrText, SESSION, walletKey } from './scanner-fixture.ts';

const CASE_ID = '0190f3a1-7c2e-7a00-8000-0000000f4301';
const LOCKED = ['0190f3a1-7c2e-7a00-8000-0000000f4311', '0190f3a1-7c2e-7a00-8000-0000000f4312', '0190f3a1-7c2e-7a00-8000-0000000f4313'] as const;
const PLAIN = '0190f3a1-7c2e-7a00-8000-0000000f4314';
/** 잠금·사건을 가리키는 칸 이름(fraudLockCaseId, transferLocked, caseId, 소명·조사·의심 류, 시험 리뷰 TR-03). clock은 잠금이 아니다 */
const LOCK_KEY = /fraud|(?<!c)lock|case|appeal|investigation|suspect/i;

function keysOf(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (value instanceof Map) for (const [k, v] of value) (into.add(String(k)), keysOf(v, into));
  else if (value instanceof Set) for (const v of value) keysOf(v, into);
  else if (Array.isArray(value)) for (const v of value) keysOf(v, into);
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      keysOf(v, into);
    }
  }
  return into;
}

/** 이름으로 연 IndexedDB의 모든 저장소 행을 읽는다(저장소가 실제로 쓴 값) */
async function dumpDb(name: string): Promise<Record<string, unknown[]>> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const out: Record<string, unknown[]> = {};
  for (const store of Array.from(db.objectStoreNames)) {
    out[store] = await new Promise<unknown[]>((resolve, reject) => {
      const req = db.transaction(store, 'readonly').objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  db.close();
  return out;
}

function assertNoLockTrace(label: string, value: unknown): void {
  assert.deepEqual([...keysOf(value)].filter((k) => LOCK_KEY.test(k)), [], `${label}의 잠금 칸`);
  assert.equal(JSON.stringify(value, (_k, v: unknown) => (v instanceof Map ? [...v] : v instanceof Set ? [...v] : v)).includes(CASE_ID), false, `${label}의 사건 ID`);
}

test('O-T43 비행기 모드: 받은 목록을 저장소에 넣고 세 표를 스캔하면 잠금 없는 표와 같은 사유로 통과하고 저장소에 잠금 칸·사건 ID가 없다', async () => {
  globalThis.indexedDB = new IDBFactory();
  const ids = [...LOCKED, PLAIN];
  const keys = new Map(await Promise.all(ids.map(async (id) => [id, await walletKey()] as const)));

  // 서버 목록 모양(openapi ScannerPackage). 잠긴 세 표에는 서버가 잘못 실어 보낸 잠금 칸이 섞였다고 두고, 저장소가 그 칸을 남기지 않는지도 본다
  const leaked = { transferLocked: true, fraudLockCaseId: CASE_ID };
  const tickets: ScannerPackageResponse['tickets'] = ids.map((id) => {
    const k = keys.get(id)!;
    const t = { ticketId: id, gateZone: '동문', seatLabel: `R구역 1열 ${id.slice(-1)}번`, status: 'ACTIVE', keys: [{ keyId: k.keyId, publicKey: k.publicKey }] };
    return (LOCKED as readonly string[]).includes(id) ? { ...t, ...leaked } : t;
  });
  const placement = { gateZone: '동문', mode: 'IN' as const, version: 1 };
  const received = packageStateOf(packageOf({ tickets, lastSeq: 40 }), placement);
  // 변경분: 잠긴 표의 상태 줄(서버 payload 모양 {v, ticketId, status, version})에도 같은 칸이 섞였다고 둔다
  const page = pageOf(LOCKED.map((id, i) => ({ seq: 41 + i, kind: 'TICKET_STATUS', payload: { v: 1, ticketId: id, status: 'ACTIVE', version: 2, ...leaked } })));
  const state0 = applyChangePage(received, page, DEVICE);
  assert.equal(state0.lastSeq, 43);

  const store = await IndexedDbPackageStore.open();
  await store.save(state0);
  const queue = await IndexedDbScanQueue.open();

  // 비행기 모드: 저장소에서 다시 읽은 상태만으로 판정한다(네트워크 부름 없음)
  let state = (await store.load())!;
  assert.deepEqual([...state.tickets.keys()].sort(), [...ids].sort());
  const outcomes = new Map<string, Record<string, unknown>>();
  for (const [i, id] of ids.entries()) {
    const raw = await qrText(keys.get(id)!, { ticketId: id, timestampSec: QR_SEC });
    const r = await runScan({ raw, state, store, queue, nowMs: QR_MS + i * 100, clockOffsetMs: 0, scannerSessionId: SESSION });
    assert.equal(r.recorded, true, `${id} 기록`);
    assert.equal(r.persisted, true, `${id} 저장`);
    outcomes.set(id, r.outcome as Record<string, unknown>);
    state = r.state;
  }
  const verdictOf = (o: Record<string, unknown>) => ({ result: o['result'], reason: o['reason'], direction: o['direction'] });
  assert.deepEqual(verdictOf(outcomes.get(PLAIN)!), { result: 'PASS', reason: undefined, direction: 'IN' });
  for (const id of LOCKED) {
    assert.deepEqual(verdictOf(outcomes.get(id)!), verdictOf(outcomes.get(PLAIN)!), `잠긴 표 ${id}의 판정`);
    assert.deepEqual(Object.keys(outcomes.get(id)!).sort(), Object.keys(outcomes.get(PLAIN)!).sort(), `잠긴 표 ${id}의 판정 칸`);
  }

  // 저장소(회차 목록 DB)와 올릴 큐(DB)에 잠금 칸·사건 ID가 0건
  const scannerDb = await dumpDb(SCANNER_DB_NAME);
  // 저장소가 표 넷과 그 입장 상태를 실제로 썼다(빈 저장소에서 단언이 헛돌지 않게)
  const storedIds = (rows: unknown[] | undefined) => (rows ?? []).map((r) => (r as { ticketId: string }).ticketId).sort();
  assert.deepEqual(storedIds(scannerDb['tickets']), [...ids].sort());
  assert.deepEqual(storedIds(scannerDb['entryState']), [...ids].sort());
  assertNoLockTrace('스캐너 저장소', scannerDb);
  const queueDb = await dumpDb(SCAN_QUEUE_DB_NAME);
  const queued = Object.values(queueDb).flat() as { ticketId: string; payload: string }[];
  assert.deepEqual(queued.map((r) => r.ticketId).sort(), [...ids].sort());
  assertNoLockTrace('올릴 큐', queueDb);
  for (const r of queued) assertNoLockTrace(`올릴 기록 ${r.ticketId}`, JSON.parse(r.payload));
  assertNoLockTrace('판정 뒤 상태', state);
});
