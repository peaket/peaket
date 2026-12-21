// 브라우저 프로필 입장 기기 키 저장소(IndexedDB `peaket-admission-device`).
// 월렛 티켓 캐시 DB(`peaket-wallet`)와 분리한다: 로그아웃은 티켓·QR 캐시만 지우고 기기 등록 키는 남긴다(승인 설계).
// 개인키는 WebCrypto CryptoKey 그대로 구조화 복제해 두고 페이지 스크립트가 원문을 꺼낼 수 없다.
import { ADMISSION_CLIENT_DEVICE_ID_KEY, CLIENT_DEVICE_ID_PATTERN, type AdmissionDeviceKey, type AdmissionDevicePlatform } from './model.ts';
import { generateAdmissionDeviceKey } from './key.ts';

export const ADMISSION_DEVICE_DB_NAME = 'peaket-admission-device';
const STORE = 'identity';
const KEY = 'browser';

/** localStorage에 영구 보관하는 브라우저 프로필 식별자(128비트 base64url 22자). 로그아웃해도 지우지 않는다 */
export function newClientDeviceId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function readClientDeviceId(): string | undefined {
  try {
    const value = typeof localStorage === 'undefined' ? null : localStorage.getItem(ADMISSION_CLIENT_DEVICE_ID_KEY);
    return value && CLIENT_DEVICE_ID_PATTERN.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export function saveClientDeviceId(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ADMISSION_CLIENT_DEVICE_ID_KEY, id);
  } catch {
    // 저장소를 못 써도 메모리 키와 IndexedDB 키는 그대로 쓴다
  }
}

function openDb(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(ADMISSION_DEVICE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function loadAdmissionDeviceKey(): Promise<AdmissionDeviceKey | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    let value: AdmissionDeviceKey | undefined;
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(KEY);
      req.onsuccess = () => {
        value = req.result as AdmissionDeviceKey | undefined;
      };
      tx.oncomplete = () => {
        db.close();
        resolve(value);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        resolve(undefined);
      };
    } catch {
      db.close();
      resolve(undefined);
    }
  });
}

export async function saveAdmissionDeviceKey(key: AdmissionDeviceKey): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(key, KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function deleteAdmissionDeviceKey(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(KEY);
      tx.oncomplete = tx.onerror = tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export type AdmissionDeviceStorageProbe =
  | { ok: true }
  | { ok: false; reason: 'no-indexeddb' | 'storage-unavailable' | 'key-not-persisted' };

function openProbeDb(factory: IDBFactory, timeoutMs = 3_000): Promise<IDBDatabase | undefined> {
  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (db: IDBDatabase | undefined) => {
      if (done) {
        try {
          db?.close();
        } catch {
          /* noop */
        }
        return;
      }
      done = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve(db);
    };
    try {
      const req = factory.open(ADMISSION_DEVICE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(undefined);
      timer = setTimeout(() => finish(undefined), timeoutMs);
    } catch {
      finish(undefined);
    }
  });
}

/**
 * 입장 기기 키가 실제로 저장·재조회되는지 임시 레코드(`__probe__`)로 확인한다. 실제 기기 키(`browser`)는 건드리지 않고,
 * 트랜잭션 완료 뒤 DB를 닫는다. 사생활 보호 모드·저장소 차단·IndexedDB 멈춤을 실패 사유로 돌려준다.
 */
export async function probeAdmissionDeviceKeyStorage(subtle: SubtleCrypto, factory: IDBFactory | null | undefined = typeof indexedDB !== 'undefined' ? indexedDB : undefined): Promise<AdmissionDeviceStorageProbe> {
  if (!factory) return { ok: false, reason: 'no-indexeddb' };
  let probe: AdmissionDeviceKey;
  try {
    probe = await generateAdmissionDeviceKey(subtle);
  } catch {
    return { ok: false, reason: 'key-not-persisted' };
  }
  const db = await openProbeDb(factory);
  if (!db) return { ok: false, reason: 'storage-unavailable' };
  const probeKey = '__probe__';
  return new Promise<AdmissionDeviceStorageProbe>((resolve) => {
    let done = false;
    const finish = (r: AdmissionDeviceStorageProbe) => {
      if (done) return;
      done = true;
      try {
        db.close();
      } catch {
        /* noop */
      }
      resolve(r);
    };
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.put(probe, probeKey);
      const read = store.get(probeKey);
      let saved: unknown;
      read.onsuccess = () => {
        saved = read.result;
      };
      store.delete(probeKey);
      tx.oncomplete = () => {
        const got = saved as Partial<AdmissionDeviceKey> | undefined;
        if (!got || got.keyId !== probe.keyId || got.privateKey?.extractable !== false) {
          finish({ ok: false, reason: 'key-not-persisted' });
          return;
        }
        void subtle
          .sign({ name: 'ECDSA', hash: 'SHA-256' }, got.privateKey as CryptoKey, new TextEncoder().encode('PEAKET-admission-device-probe'))
          .then(
            (sig) => finish(sig.byteLength > 0 ? { ok: true } : { ok: false, reason: 'key-not-persisted' }),
            () => finish({ ok: false, reason: 'key-not-persisted' }),
          );
      };
      tx.onerror = tx.onabort = () => finish({ ok: false, reason: 'storage-unavailable' });
    } catch {
      finish({ ok: false, reason: 'storage-unavailable' });
    }
  });
}

export function cachedDeviceOf(key: AdmissionDeviceKey | undefined): { deviceId: string; keyId: string; active: boolean; name: string; platform: AdmissionDevicePlatform; createdAt: string; lastUsedAt: string } | undefined {
  if (!key?.deviceId) return undefined;
  return {
    deviceId: key.deviceId,
    keyId: key.keyId,
    active: key.active === true,
    name: key.name ?? '이 기기',
    platform: key.platform ?? 'desktop',
    createdAt: new Date(key.createdAt).toISOString(),
    lastUsedAt: key.lastUsedAt ?? new Date(key.createdAt).toISOString(),
  };
}
