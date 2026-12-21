// 로그아웃 확인을 띄울지 가르는 월렛 저장물 조회(ADR-0488). fake-indexeddb로 실제 IndexedDB API를 흉내 낸다.
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WALLET_DATABASE } from './keys.ts';
import { hasStoredWalletData } from './wallet-presence.ts';

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function createWallet(stores) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(WALLET_DATABASE, 1);
    request.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(stores)) request.result.createObjectStore(name, { keyPath });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function write(db, store, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function clearStore(db, store) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

test('ADR-0488 이 기기의 티켓·입장 키가 저장되어 있는지만 보고, 없는 DB는 만들지 않는다', async () => {
  await done(indexedDB.deleteDatabase(WALLET_DATABASE));
  assert.equal(await hasStoredWalletData(), false, '월렛 DB가 없으면 저장물 없음');
  if (typeof indexedDB.databases === 'function') {
    assert.equal((await indexedDB.databases()).some((d) => d.name === WALLET_DATABASE), false, '확인하다가 빈 DB를 만들었다');
  }

  const db = await createWallet({ deviceKeys: 'ticketId', tickets: 'ticketId', meta: 'id' });
  try {
    assert.equal(await hasStoredWalletData(), false, '빈 저장소는 저장물 없음');
    await write(db, 'tickets', { ticketId: 'tkt-1', eventId: 'evt-1', status: 'ISSUED' });
    assert.equal(await hasStoredWalletData(), true, '구매한 티켓 스냅샷이 있으면 true');
    await clearStore(db, 'tickets');
    assert.equal(await hasStoredWalletData(), false);
    await write(db, 'deviceKeys', { ticketId: 'tkt-1', keyId: 'key-1' });
    assert.equal(await hasStoredWalletData(), true, '이 기기에 등록한 입장 키가 있으면 true');
    await clearStore(db, 'deviceKeys');
    await write(db, 'meta', { id: 'wallet', lastSyncedAt: 1 });
    assert.equal(await hasStoredWalletData(), false, '티켓·입장 키 없이 동기화 시각만 있으면 false');
  } finally {
    db.close();
    await done(indexedDB.deleteDatabase(WALLET_DATABASE));
  }
});
