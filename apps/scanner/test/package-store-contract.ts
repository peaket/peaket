// F-05-4 회차 목록 저장소(PackageStore) 계약 시험 묶음(계획 docs/review/plans/F-05-4.md §4 package-store.ts·§6 '기기 일련번호 동시'·14.3.3).
// 같은 묶음을 메모리 어댑터(package-store.test.ts)에 돌린다. 실제 IndexedDB 쪽은 화면 시험(tools/web-checks/scanner-scan)이 저장값을 본다.
// 정본: docs/frontend.md §3.8 '회차 목록 저장'(peaket-scanner 판 1, 이름·연락처 칸 없음), docs/features/offline-gate.md §6.4 '쓰는 차례'(같은 deviceSeq를 두 번 쓰지 않는다).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntryState } from '../src/entities/event-package/model/package-state.ts';
import type { DeviceMeta, PackageStore } from '../src/entities/event-package/model/package-store.ts';
import { EVENT, SESSION, stateOf, ticketOf, vectorOf } from './scanner-fixture.ts';

const T = '0190f3a1-7c2e-7a00-8b2a-6c1d5e720001';
const T2 = '0190f3a1-7c2e-7a00-8b2a-6c1d5e720002';

/** 입장 상태 한 줄 쓰기(계획 §2 IR-11) */
type EntryStore = PackageStore & { saveEntry(eventId: string, ticketId: string, entry: EntryState): Promise<void> };
function entryStore(store: PackageStore): EntryStore {
  assert.equal(typeof (store as Partial<EntryStore>).saveEntry, 'function', 'PackageStore.saveEntry가 없다');
  return store as EntryStore;
}
const entryAt = (atMs: number): EntryState => ({ lastDirection: 'OUT', lastAtMs: atMs, gateZone: '동문', source: 'LOCAL' });

/** 저장한 값의 칸 이름 전부(Map 값·배열·객체를 끝까지 내려간다) */
export function fieldNames(v: unknown, out = new Set<string>()): Set<string> {
  if (v instanceof Map) for (const x of v.values()) fieldNames(x, out);
  else if (v instanceof Set || Array.isArray(v)) for (const x of v) fieldNames(x, out);
  else if (v && typeof v === 'object' && !(v instanceof Uint8Array)) {
    for (const [k, x] of Object.entries(v)) {
      out.add(k);
      fieldNames(x, out);
    }
  }
  return out;
}

/** 관람객 이름·연락처·이메일·전화로 읽히는 칸 이름 */
export const PERSONAL_FIELD = /name|phone|mobile|tel$|email|mail|contact|holder|buyer|이름|연락처|전화/i;

export function sampleState() {
  return stateOf({
    tickets: [ticketOf(T, { keyId: 'ldN7EyqkmYs', publicKey: 'A70f5MAk1-Q6FQ8rhRJlHN-XSrPOqLJdnGxyvW5X2KOb' }), ticketOf(T2, undefined, { gateZone: '서문', status: 'REFUNDED', statusVersion: 4, paperValidFromMs: Date.parse('2026-11-23T09:50:00.000Z') })],
    paperKeys: [{ keyId: 'zjms343TBFw', publicKey: 'AlGCFkhM2_4ke5-mOWhau3KR263eBQiOrdsglECREbNM' }],
    revoked: ['atN7EyqkmYs'],
    entries: [[T, { lastDirection: 'IN', lastAtMs: Date.parse('2026-11-23T09:59:00.000Z'), gateZone: '동문', source: 'LOCAL' }]],
    reentryAllowed: true,
    placement: { gateZone: '동문', mode: 'OUT', version: 7 },
    lastSeq: 57,
    versionVector: vectorOf({ seq: 57 }),
  });
}

export function packageStoreContract(name: string, make: () => Promise<PackageStore>): void {
  test(`GAT-140 ${name}: 처음에는 목록이 없고, 저장한 상태를 그대로 읽는다(Map·Set 포함)`, async () => {
    const store = await make();
    assert.equal(await store.load(), undefined);
    const s = sampleState();
    await store.save(s);
    const got = await store.load();
    assert.deepEqual(got, s);
    assert.equal(got!.eventId, EVENT);
  });

  test(`GAT-140 ${name}: 다시 저장하면 마지막 상태로 바뀐다`, async () => {
    const store = await make();
    await store.save(sampleState());
    const next = { ...sampleState(), lastSeq: 60, reentryAllowed: false };
    await store.save(next);
    assert.deepEqual(await store.load(), next);
  });

  test(`GAT-140 ${name}: 기기 일련번호는 1부터 하나씩 오르고, 20번을 동시에 불러도 1~20이 겹치지 않는다`, async () => {
    const store = await make();
    const seqs = await Promise.all(Array.from({ length: 20 }, () => store.nextDeviceSeq()));
    assert.deepEqual([...seqs].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
    assert.equal(new Set(seqs).size, 20);
    assert.equal((await store.meta()).deviceSeq, 20);
    assert.equal(await store.nextDeviceSeq(), 21);
  });

  test(`GAT-140 ${name}: meta는 deviceSeq·시계 오차·스캐너 세션 ID를 담고 setMeta는 deviceSeq를 바꾸지 않는다`, async () => {
    const store = await make();
    assert.equal((await store.meta()).deviceSeq, 0);
    assert.equal((await store.meta()).clockOffsetMs, undefined, '오차를 잰 적 없음');
    await store.nextDeviceSeq();
    await store.nextDeviceSeq();
    await store.setMeta({ clockOffsetMs: -60_000, scannerSessionId: SESSION });
    const meta: DeviceMeta = await store.meta();
    assert.deepEqual(meta, { deviceSeq: 2, clockOffsetMs: -60_000, scannerSessionId: SESSION });
    await store.setMeta({ clockOffsetMs: 400 });
    assert.deepEqual(await store.meta(), { deviceSeq: 2, clockOffsetMs: 400, scannerSessionId: SESSION });
  });

  test(`[ASVS v5.0.0-14.3.1] ${name}: dropPackage는 그 회차의 목록·키·입장 상태만 지우고 기기 값은 남기며, 다른 회차면 건드리지 않는다`, async () => {
    const store = await make();
    await store.save(sampleState());
    const deviceSeq = await store.nextDeviceSeq();
    await store.setMeta({ clockOffsetMs: 7, packageExpiry: { eventId: EVENT, atMs: 1_000 } });
    await store.dropPackage('0190f3a1-7c2e-7a00-8b2a-6c1d5e72ffff');
    assert.deepEqual(await store.load(), sampleState());
    await store.dropPackage(EVENT);
    assert.equal(await store.load(), undefined);
    assert.deepEqual(await store.meta(), { deviceSeq, clockOffsetMs: 7, packageExpiry: { eventId: EVENT, atMs: 1_000 } });
    // 알린 값을 지울 수 있고, 새 목록은 그대로 저장된다
    await store.setMeta({ packageExpiry: undefined });
    assert.equal((await store.meta()).packageExpiry, undefined);
    await store.save(sampleState());
    assert.deepEqual(await store.load(), sampleState());
  });

  test(`GAT-140 ${name}: clear 뒤에는 목록이 없다`, async () => {
    const store = await make();
    await store.save(sampleState());
    await store.clear();
    assert.equal(await store.load(), undefined);
  });

  test(`GAT-140 O-T17 ${name}: 저장한 목록·meta의 칸 이름 전수에 이름·연락처·이메일·전화가 없고 스태프 토큰이 없다 [ASVS v5.0.0-14.3.3]`, async () => {
    const store = await make();
    await store.save(sampleState());
    await store.setMeta({ clockOffsetMs: 10, scannerSessionId: SESSION });
    const names = fieldNames([await store.load(), await store.meta()]);
    assert.ok(names.has('seatLabel') && names.has('deviceSeq'), `칸을 실제로 모았다: ${[...names].join(',')}`);
    assert.deepEqual([...names].filter((n) => PERSONAL_FIELD.test(n)), []);
    assert.deepEqual([...names].filter((n) => /token|authorization|dpop/i.test(n)), []);
  });

  test(`O-T54 SW-17 ⑨ ${name}: 마감 보고할 회차(closeReports)를 저장하고, 다른 칸을 바꾸거나 목록을 다시 저장해도 남으며, 빈 목록으로 지운다`, async () => {
    const store = await make();
    const closeReports = [{ eventId: EVENT, roleEndsAtMs: Date.parse('2026-12-23T13:00:00.000Z') }];
    await store.setMeta({ closeReports } as Partial<DeviceMeta>);
    await store.setMeta({ clockOffsetMs: 400 });
    await store.save(sampleState());
    await store.nextDeviceSeq();
    assert.deepEqual(await store.meta(), { deviceSeq: 1, clockOffsetMs: 400, closeReports });
    await store.setMeta({ closeReports: [] } as Partial<DeviceMeta>);
    assert.deepEqual(((await store.meta()) as { closeReports?: unknown[] }).closeReports ?? [], []);
  });

  test(`O-T54 SW-20 IR-11 ${name}: saveEntry는 그 티켓의 입장 상태만 바꾸고 나머지 목록·meta는 그대로다`, async () => {
    const store = entryStore(await make());
    const s = sampleState();
    await store.save(s);
    await store.nextDeviceSeq();
    await store.saveEntry(EVENT, T, entryAt(1_000));
    await store.saveEntry(EVENT, T2, entryAt(2_000));
    assert.deepEqual(await store.load(), { ...s, entries: new Map([[T, entryAt(1_000)], [T2, entryAt(2_000)]]) });
    assert.equal((await store.meta()).deviceSeq, 1);
  });

  test(`O-T54 SW-20 IR-11 ${name}: 저장한 회차가 다르거나 저장한 목록이 없으면 saveEntry는 쓰지 않는다`, async () => {
    const store = entryStore(await make());
    await store.saveEntry(EVENT, T, entryAt(1_000));
    assert.equal(await store.load(), undefined);
    await store.save(sampleState());
    await store.saveEntry('0190f3a1-7c2e-7a00-8000-0000000f0599', T, entryAt(1_000));
    assert.deepEqual(await store.load(), sampleState());
  });

  test(`O-T54 SW-20 IR-11 ${name}: 목록을 저장하는 도중에 쓴 입장 상태를 잃지 않는다`, async () => {
    const store = entryStore(await make());
    await store.save(sampleState());
    const next = { ...sampleState(), lastSeq: 60 };
    const saving = store.save(next);
    await store.saveEntry(EVENT, T2, entryAt(3_000));
    await saving;
    const got = await store.load();
    assert.deepEqual([got!.lastSeq, got!.entries.get(T2)], [60, entryAt(3_000)]);
  });
}
