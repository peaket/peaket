// 로그아웃 확인을 띄울지 가르는 작은 조회(2026-12-18, ADR-0488). 이 기기의 월렛 DB(`peaket-wallet`)에 티켓 스냅샷이나
// 입장 키가 저장되어 있는지만 본다. DB를 새로 만들지 않고, Dexie를 싣지 않아 대기실 경량 페이지도 그대로 쓴다.
import { WALLET_DATABASE } from './keys.ts';

const WALLET_STORES = ['deviceKeys', 'tickets'] as const;

function openExisting(name: string): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return (async () => {
    const factory = indexedDB as IDBFactory & { databases?: () => Promise<{ name?: string }[]> };
    if (typeof factory.databases === 'function') {
      try {
        const dbs = await factory.databases();
        if (!dbs.some((d) => d.name === name)) return null;
      } catch {
        // 목록을 못 읽으면 아래 열기로 확인한다
      }
    }
    return new Promise<IDBDatabase | null>((resolve) => {
      let settled = false;
      let upgrading = false;
      const done = (db: IDBDatabase | null) => {
        if (settled) {
          db?.close();
          return;
        }
        settled = true;
        resolve(db);
      };
      let request: IDBOpenDBRequest;
      try {
        request = indexedDB.open(name);
      } catch {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        // 없는 DB를 열면 새로 만들려 한다. 만들지 않고 바로 중단한다
        upgrading = true;
        try {
          request.transaction?.abort();
        } catch {
          // 아래 오류 처리로 끝난다
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (upgrading) {
          db.close();
          done(null);
          return;
        }
        done(db);
      };
      request.onerror = () => done(null);
      request.onblocked = () => done(null);
    });
  })();
}

/** 이 기기에 저장된 티켓 스냅샷이나 입장 키가 있는가 */
export async function hasStoredWalletData(): Promise<boolean> {
  const db = await openExisting(WALLET_DATABASE);
  if (!db) return false;
  try {
    const names = WALLET_STORES.filter((n) => db.objectStoreNames.contains(n));
    if (names.length === 0) return false;
    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const settle = (value: boolean) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let tx: IDBTransaction;
      try {
        tx = db.transaction([...names], 'readonly');
      } catch {
        settle(false);
        return;
      }
      let pending = names.length;
      let any = false;
      for (const storeName of names) {
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => {
          if (Number(req.result) > 0) any = true;
          pending -= 1;
          if (pending === 0) settle(any);
        };
        req.onerror = () => settle(false);
      }
      tx.onabort = () => settle(false);
      tx.onerror = () => settle(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}
