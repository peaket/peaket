// F-05-4 회차 목록 저장소 계약을 IndexedDB 어댑터에도 돌린다(시험 리뷰 RV-04: 짝 가짜와 같은 계약 시험을 진짜에도, 계획 §3 package-store.ts).
// Node에는 IndexedDB가 없어 fake-indexeddb(@peaket/scanner 개발 의존성, 판 고정 6.2.8)를 쓴다. 시험마다 새 IDBFactory를 전역에 올려
// 서로 다른 시험의 DB가 섞이지 않게 한다(어댑터에 close()를 요구하지 않는다, 반영 확인 RV-19).
// 브라우저의 실제 IndexedDB 값은 tools/web-checks/scanner-scan이 본다(새로고침 뒤 deviceSeq 2 등).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { PackageStore } from '../src/entities/event-package/model/package-store.ts';
import type { EntryState, PackageState } from '../src/entities/event-package/model/package-state.ts';
import { packageStoreContract, sampleState } from './package-store-contract.ts';

type StoreModule = { IndexedDbPackageStore: { open(): Promise<PackageStore> } };
const MODULE = '../src/entities/event-package/model/package-store.ts';
const loaded = (await import(MODULE).catch(() => ({}))) as Partial<StoreModule>;
function mod(): StoreModule {
  assert.equal(typeof loaded.IndexedDbPackageStore?.open, 'function', `${MODULE}의 IndexedDbPackageStore가 없다`);
  return loaded as StoreModule;
}

/** 빈 IndexedDB(새 IDBFactory) 위에 어댑터를 연다 */
async function freshStore(): Promise<PackageStore> {
  const m = mod();
  globalThis.indexedDB = new IDBFactory();
  return m.IndexedDbPackageStore.open();
}

packageStoreContract('IndexedDB 목록 저장소(fake-indexeddb)', freshStore);

test('GAT-140 IndexedDB 목록 저장소: 같은 DB를 다시 열어도 저장한 meta와 기기 일련번호가 이어진다(같은 번호를 두 번 주지 않는다)', async () => {
  const first = await freshStore();
  await first.nextDeviceSeq();
  await first.nextDeviceSeq();
  await first.nextDeviceSeq();
  await first.setMeta({ clockOffsetMs: -60_000 });
  // 같은 IDBFactory(같은 저장 공간)에서 다시 연다
  const again = await mod().IndexedDbPackageStore.open();
  assert.equal(await again.nextDeviceSeq(), 4);
  assert.deepEqual(await again.meta(), { deviceSeq: 4, clockOffsetMs: -60_000 });
});

test('O-T54 SW-20 IR-11 IndexedDB 목록 저장소: saveEntry는 entryState 한 줄만 쓰고 티켓·키·폐기 목록에는 쓰지 않는다(목록 크기와 상관없다)', async (t) => {
  const store = (await freshStore()) as PackageStore & { saveEntry?(eventId: string, ticketId: string, entry: EntryState): Promise<void> };
  const state = sampleState();
  await store.save(state);
  assert.equal(typeof store.saveEntry, 'function', 'PackageStore.saveEntry가 없다');
  const writes: string[] = [];
  for (const op of ['put', 'add', 'delete', 'clear'] as const) {
    const real = IDBObjectStore.prototype[op] as (this: IDBObjectStore, ...args: unknown[]) => IDBRequest;
    t.mock.method(IDBObjectStore.prototype, op, function (this: IDBObjectStore, ...args: unknown[]) {
      writes.push(`${op} ${this.name}`);
      return real.apply(this, args);
    });
  }
  await store.saveEntry!(state.eventId, [...state.tickets.keys()][0]!, { lastDirection: 'IN', lastAtMs: 1, gateZone: '동문', source: 'LOCAL' });
  assert.deepEqual(writes, ['put entryState']);
});

// ---- RV-29 저장 도중에 끊긴 목록 ----
const WRITES = ['put', 'add', 'delete', 'clear'] as const;
/**
 * run이 도는 동안 n번째 쓰기에서 끊는다. 쓰기 오류가 나면 브라우저는 그 트랜잭션을 통째로 되돌린다.
 * dead면 앱이 닫힌 것이라 그 뒤의 쓰기도 모두 되지 않는다. 쓰기를 몇 번 불렀는지 준다(n이 0이면 끊지 않는다)
 */
async function interruptedAt(n: number, dead: boolean, run: () => Promise<unknown>): Promise<number> {
  const proto = IDBObjectStore.prototype;
  const real = Object.fromEntries(WRITES.map((op) => [op, proto[op]])) as Pick<IDBObjectStore, (typeof WRITES)[number]>;
  let calls = 0;
  for (const op of WRITES) {
    proto[op] = function (this: IDBObjectStore, ...args: never[]) {
      calls += 1;
      if (n > 0 && (dead ? calls >= n : calls === n)) {
        this.transaction.abort();
        throw new DOMException('시험이 끊은 쓰기', 'AbortError');
      }
      return (real[op] as (...a: never[]) => IDBRequest).apply(this, args);
    } as never;
  }
  try {
    await run().catch(() => undefined);
  } finally {
    Object.assign(proto, real);
  }
  return calls;
}
/** 판정이 쓰는 것 가운데 입장 상태를 뺀 전부. 이것이 한 판에서 온 것이어야 한다 */
const listOf = ({ entries: _, ...list }: PackageState) => list;
const LOCAL: EntryState = { lastDirection: 'IN', lastAtMs: 5_000, gateZone: '동문', source: 'LOCAL' };

const ticket = '0190f3a1-7c2e-7a00-8b2a-6c1d5e720001';
const older: PackageState = { ...sampleState(), entries: new Map([[ticket, LOCAL]]) };
/** 다른 회차: 티켓·배치·입장 정책·번호가 모두 다르다 */
const otherEvent: PackageState = (() => {
  const eventId = '0190f3a1-7c2e-7a00-8000-0000000f0599';
  const id = '0190f3a1-7c2e-7a00-8b2a-6c1d5e7200b1';
  return {
    ...older,
    eventId,
    reentryAllowed: false,
    tickets: new Map([[id, { ticketId: id, gateZone: '남문', seatLabel: 'B구역 1열 1번', status: 'ACTIVE', statusVersion: 0, keys: [{ keyId: 'btN7EyqkmYs' }] }]]),
    revoked: new Set<string>(),
    entries: new Map([[id, { ...LOCAL, gateZone: '남문' }]]),
    lastSeq: 3,
    versionVector: { ...older.versionVector, eventId, seq: 3 },
    placement: { gateZone: '남문', mode: 'IN', version: 1 },
  };
})();
/** 같은 회차의 새 판: 티켓이 취소되고 키가 폐기되고 배치와 번호가 앞섰다 */
const newer: PackageState = {
  ...older,
  tickets: new Map([...older.tickets].map(([id, t]) => [id, id === ticket ? { ...t, status: 'REFUNDED', statusVersion: 9, keys: [] } : t])),
  revoked: new Set([...older.revoked, 'ldN7EyqkmYs']),
  lastSeq: older.lastSeq + 5,
  versionVector: { ...older.versionVector, seq: older.versionVector.seq + 5 },
  placement: { gateZone: '서문', mode: 'IN', version: 8 },
};

for (const [name, next] of [['다른 회차', otherEvent], ['같은 회차의 새 판', newer]] as const) {
  test(`O-T54 SW-20 IR-11 RV-29 IndexedDB 목록 저장소: ${name}: 저장하는 도중 어느 쓰기에서 끊겨도 다시 열면 온전한 앞 목록이나 온전한 새 목록이거나 목록 없음이고, 기기 일련번호는 이어진다`, async () => {
    const prepared = async () => {
      const store = await freshStore();
      await store.save(older);
      for (let i = 0; i < 3; i++) await store.nextDeviceSeq();
      return store;
    };
    const total = await (async () => {
      const store = await prepared();
      return interruptedAt(0, false, () => store.save(next));
    })();
    assert.ok(total > 0, '저장이 쓰기를 불렀다');
    for (const dead of [false, true]) {
      for (let n = 1; n <= total; n++) {
        const label = `${total}번 가운데 ${n}번째 쓰기, ${dead ? '앱이 닫힘' : '그 쓰기만 실패'}`;
        const store = await prepared();
        await interruptedAt(n, dead, () => store.save(next));
        const again = await mod().IndexedDbPackageStore.open();
        const got = await again.load();
        if (got) {
          const whole = got.lastSeq === next.lastSeq ? next : older;
          assert.deepEqual(listOf(got), listOf(whole), label);
          for (const [id, entry] of whole.entries) assert.deepEqual(got.entries.get(id), entry, `${label}: 입장 상태`);
        }
        assert.equal(await again.nextDeviceSeq(), 4, label);
      }
    }
  });
}

/** 앞 판(d6726ed10까지)의 저장 모양: 배치·입장 정책이 meta 행의 event에 있고 cursor에는 번호만 있다 */
async function writeOldLayout(state: PackageState, deviceSeq: number): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('peaket-scanner');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction(['meta', 'tickets', 'keys', 'revoked', 'entryState', 'cursor'], 'readwrite');
  const { eventId, reentryAllowed, gateZones, placement, resyncRequired, lastSeq, versionVector } = state;
  tx.objectStore('meta').put({ deviceSeq, clockOffsetMs: 400, event: { eventId, reentryAllowed, gateZones, placement, resyncRequired } }, 'meta');
  for (const t of state.tickets.values()) {
    tx.objectStore('tickets').put(t);
    for (const k of t.keys) tx.objectStore('keys').put({ id: `${t.ticketId}:${k.keyId}`, ticketId: t.ticketId, ...k });
  }
  for (const keyId of state.revoked) tx.objectStore('revoked').put({ keyId });
  for (const [ticketId, e] of state.entries) tx.objectStore('entryState').put({ ticketId, ...e });
  tx.objectStore('cursor').put({ eventId, lastSeq, versionVector });
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

test('O-T54 SW-20 IR-11 RV-29 IndexedDB 목록 저장소: 앞 판이 남긴 저장값은 온전히 읽거나 목록 없음이고, 새 목록을 저장하면 앞 판의 배치·정책이 섞이지 않는다', async () => {
  await freshStore(); // 표를 만든다
  await writeOldLayout(older, 3);
  const store = await mod().IndexedDbPackageStore.open();
  const got = await store.load();
  // 앞 판은 종이 표를 몰라 그 공개키가 없다(ADR-0648). 전체 목록을 다시 받을 때 채운다
  if (got) assert.deepEqual(got, { ...older, paperKeys: [] });
  assert.equal(await store.nextDeviceSeq(), 4);
  assert.equal((await store.meta()).clockOffsetMs, 400);
  await store.save(otherEvent);
  assert.deepEqual(await (await mod().IndexedDbPackageStore.open()).load(), otherEvent);
});

// ---- RV-35 같은 저장소 객체로 이어서 저장하기: 바뀐 줄만 쓰는 구현이 무엇과 견주는가 ----
/** run이 하는 n번째 쓰기를 해 놓고 그 트랜잭션을 되돌린다(쓰기는 받았지만 끝맺을 때 실패한 것). 쓰기 횟수를 준다 */
async function undoneAt(n: number, run: () => Promise<unknown>): Promise<number> {
  const proto = IDBObjectStore.prototype;
  const real = Object.fromEntries(WRITES.map((op) => [op, proto[op]])) as Pick<IDBObjectStore, (typeof WRITES)[number]>;
  let calls = 0;
  for (const op of WRITES) {
    proto[op] = function (this: IDBObjectStore, ...args: never[]) {
      const request = (real[op] as (...a: never[]) => IDBRequest).apply(this, args);
      if (++calls === n) this.transaction.abort();
      return request;
    } as never;
  }
  try {
    await run().catch(() => undefined);
  } finally {
    Object.assign(proto, real);
  }
  return calls;
}
const FAILURES = [
  ['쓰기가 던짐', (n: number, run: () => Promise<unknown>) => interruptedAt(n, false, run)],
  ['끝맺을 때 되돌려짐', undoneAt],
] as const;
const reopened = async () => (await mod().IndexedDbPackageStore.open()).load();
const entryStoreOf = (store: PackageStore) => store as PackageStore & { saveEntry(eventId: string, ticketId: string, entry: EntryState): Promise<void> };
const secondTicket = '0190f3a1-7c2e-7a00-8b2a-6c1d5e720002';

test('O-T54 SW-20 IR-11 RV-35 ① IndexedDB 목록 저장소: 저장이 어느 쓰기에서 실패했든, 이어서 번호만 앞선 상태를 저장하면 실패한 줄까지 모두 남는다', async () => {
  const last: PackageState = { ...newer, lastSeq: newer.lastSeq + 1, versionVector: { ...newer.versionVector, seq: newer.versionVector.seq + 1 } };
  const counting = await freshStore();
  await counting.save(older);
  const total = await interruptedAt(0, false, () => counting.save(newer));
  assert.ok(total > 0);
  for (const [how, fail] of FAILURES) {
    for (let n = 1; n <= total; n++) {
      const store = await freshStore();
      await store.save(older);
      await fail(n, () => store.save(newer));
      await store.save(last);
      assert.deepEqual(await reopened(), last, `${total}번 가운데 ${n}번째, ${how}`);
    }
  }
});

test('O-T54 SW-20 IR-11 RV-35 ② IndexedDB 목록 저장소: 통과 한 줄의 저장이 실패해도 그 줄이 든 상태를 저장하면 남는다', async () => {
  for (const [how, fail] of FAILURES) {
    for (const ahead of [0, 1]) {
      const store = await freshStore();
      await store.save(older);
      assert.equal(typeof entryStoreOf(store).saveEntry, 'function', 'PackageStore.saveEntry가 없다');
      const writes = await fail(1, () => entryStoreOf(store).saveEntry(older.eventId, secondTicket, LOCAL));
      assert.ok(writes >= 1, '쓰기에 실제로 닿았다');
      const next: PackageState = { ...older, entries: new Map([...older.entries, [secondTicket, LOCAL]]), lastSeq: older.lastSeq + ahead };
      await store.save(next);
      assert.deepEqual(await reopened(), next, `${how}, 번호 +${ahead}`);
    }
  }
});

test('O-T54 SW-20 IR-11 RV-35 ③ IndexedDB 목록 저장소: 같은 회차에서 티켓·폐기 키·입장 상태가 빠지면 저장한 것에서도 빠진다', async () => {
  const full: PackageState = { ...older, entries: new Map([...older.entries, [secondTicket, LOCAL]]) };
  const without: [string, PackageState][] = [
    ['티켓', { ...full, tickets: new Map([...full.tickets].filter(([id]) => id !== secondTicket)) }],
    ['폐기 키', { ...full, revoked: new Set<string>() }],
    ['입장 상태', { ...full, entries: older.entries }],
  ];
  for (const [what, next] of without) {
    const store = await freshStore();
    await store.save(full);
    await store.save(next);
    assert.deepEqual(await reopened(), next, what);
  }
});

test('O-T54 SW-20 IR-11 RV-35 ④ IndexedDB 목록 저장소: 탭 둘이 같은 DB를 쓸 때, 둘째가 저장한 뒤 첫째가 저장하면 다시 열었을 때 첫째가 저장한 그대로다', async () => {
  // 둘째 탭의 번호가 첫째가 아는 번호보다 앞섰을 때와, 번호는 같은데 내용이 다를 때(같은 번호의 전체 목록을 다시 받음)
  for (const seconds of [newer, { ...newer, lastSeq: older.lastSeq, versionVector: older.versionVector }]) {
    for (const ahead of [0, 1, 6]) {
      const first = await freshStore();
      await first.save(older);
      const second = await mod().IndexedDbPackageStore.open();
      await second.load();
      await second.save(seconds);
      const mine: PackageState = { ...older, lastSeq: older.lastSeq + ahead };
      await first.save(mine);
      assert.deepEqual(await reopened(), mine, `둘째 #${seconds.lastSeq}, 첫째 #${mine.lastSeq}`);
    }
  }
});
