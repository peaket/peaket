// 스캐너 기기 키와 스태프 토큰의 브라우저 저장소(offline-gate §6.1, docs/frontend.md §3.8).
// - 기기 키(CryptoKey, extractable=false)와 공개 JWK를 IndexedDB에 둔다. 개인키는 페이지 스크립트가 꺼낼 수 없다.
// - 스태프 토큰도 IndexedDB에 둔다. 로그인 화면(SCR-036)이 승인 뒤 이 함수로 저장한다.
// - 시험·Node 환경에는 IndexedDB가 없으므로 부르는 쪽이 오류를 잡아 퍼블리싱 모드로 남는다.
import { generateDpopKey, type DpopKey } from './dpop.ts';
import { scannerStaffOf, type ScannerStaff } from './staff.ts';

const DB_NAME = 'peaket-scanner-auth';
const DB_VERSION = 1;
const KEY_STORE = 'keys';
const SESSION_STORE = 'session';
const DEVICE_KEY = 'device';
const STAFF_TOKEN = 'staff-token';

function requestDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 요청이 실패했다'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB 트랜잭션이 실패했다'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB 트랜잭션이 취소됐다'));
  });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE)) db.createObjectStore(KEY_STORE);
      if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE);
    };
    req.onblocked = () => reject(new Error('다른 탭이 스캐너 인증 DB를 닫지 않아 열지 못했다'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('스캐너 인증 DB를 열지 못했다'));
  });
}

async function withStore<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(store, mode);
    const value = await fn(tx.objectStore(store));
    await transactionDone(tx);
    return value;
  } finally {
    db.close();
  }
}

export async function loadDeviceKey(): Promise<DpopKey | undefined> {
  return withStore(KEY_STORE, 'readonly', async (s) => (await requestDone(s.get(DEVICE_KEY))) as DpopKey | undefined);
}

export async function saveDeviceKey(key: DpopKey): Promise<void> {
  await withStore(KEY_STORE, 'readwrite', async (s) => {
    s.put(key, DEVICE_KEY);
    return undefined;
  });
}

/** 기기 키가 없으면 만들어 저장한다(로그인·등록 모두 같은 키를 쓴다) */
export async function ensureDeviceKey(): Promise<DpopKey> {
  const existing = await loadDeviceKey();
  if (existing) return existing;
  const created = await generateDpopKey();
  await saveDeviceKey(created);
  return created;
}

/**
 * 기기 등록·재등록은 늘 새 키를 만든다. 폐기된 기기의 옛 키 지문은 다른 기기와 겹칠 수 없고,
 * 등록이 실패하면 저장하지 않아 옛 키를 그대로 둔다(C1-12).
 */
export async function enrollWithNewDeviceKey(i: {
  enroll: (key: DpopKey) => Promise<void>;
  generate?: () => Promise<DpopKey>;
  save?: (key: DpopKey) => Promise<void>;
}): Promise<DpopKey> {
  const key = await (i.generate ?? generateDpopKey)();
  await i.enroll(key);
  await (i.save ?? saveDeviceKey)(key);
  return key;
}

/** 스태프 토큰과 만료 시각(ms). 토큰 응답의 expires_in을 저장한다 */
export interface StaffSession {
  token: string;
  expiresAtMs: number;
  /** 연결 없이 다시 켰을 때 이름·역할을 여기서 읽는다. 세션과 함께 지운다 */
  staff?: ScannerStaff;
}

const SESSION_KEY = 'peaket.scanner.staff-token';
/** 만료를 모르는 옛 저장값(문자열)은 만료 없음으로 읽는다 */
const NO_EXPIRY = Number.MAX_SAFE_INTEGER;
/** 서버(Vite)가 보호 화면 요청을 먼저 /login으로 보낼 수 있게 두는 비밀이 아닌 표시 쿠키 */
const SESSION_HINT_COOKIE = 'peaket_scanner_session';

/** https에서는 `__Host-` 이름과 Secure를 쓴다(ASVS 3.3.1·3.3.3). 브라우저는 http에서 그 이름을 받지 않아 로컬 개발만 앞머리 없이 둔다 */
export function writeSessionHint(value: string, attributes: string): void {
  if (typeof document === 'undefined') return;
  const secure = globalThis.location?.protocol === 'https:';
  document.cookie = `${secure ? '__Host-' : ''}${SESSION_HINT_COOKIE}=${value}; Path=/; SameSite=Lax${secure ? '; Secure' : ''}${attributes}`;
}

function setSessionHint(expiresAtMs: number): void {
  writeSessionHint('1', expiresAtMs === NO_EXPIRY ? '' : `; Max-Age=${Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000))}`);
}

function clearSessionHint(): void {
  writeSessionHint('', '; Max-Age=0');
}

function sessionOf(v: unknown): StaffSession | undefined {
  if (typeof v === 'string' && v !== '') return { token: v, expiresAtMs: NO_EXPIRY };
  if (v && typeof v === 'object') {
    const r = v as Record<string, unknown>;
    if (typeof r.token === 'string' && r.token !== '' && typeof r.expiresAtMs === 'number' && Number.isFinite(r.expiresAtMs)) {
      const staff = scannerStaffOf(r.staff);
      return { token: r.token, expiresAtMs: r.expiresAtMs, ...(staff ? { staff } : {}) };
    }
  }
  return undefined;
}

/** 저장값(JSON 객체 또는 옛 문자열 토큰)을 세션으로 읽는다 */
export function parseStoredSession(raw: string | null): StaffSession | undefined {
  if (!raw) return undefined;
  try {
    return sessionOf(JSON.parse(raw));
  } catch {
    return sessionOf(raw);
  }
}

/** 만료 경계. 정확히 만료 시각이면 만료다(재로그인) */
export function sessionExpired(session: StaffSession, nowMs: number): boolean {
  return session.expiresAtMs <= nowMs;
}

/** 저장된 스태프 세션을 만료를 보지 않고 읽는다. 왜 끝났는지 알려면 만료된 세션의 값도 필요하다 */
export async function readStaffSession(): Promise<StaffSession | undefined> {
  let stored: StaffSession | undefined;
  try {
    stored = sessionOf(await withStore(SESSION_STORE, 'readonly', async (s) => requestDone(s.get(STAFF_TOKEN))));
  } catch {
    // IndexedDB가 없는 시험 환경은 세션 저장소로 떨어진다
  }
  if (!stored) {
    try {
      stored = parseStoredSession(sessionStorage.getItem(SESSION_KEY));
    } catch {
      stored = undefined;
    }
  }
  return stored;
}

export async function saveStaffSession(session: StaffSession): Promise<void> {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // 세션 저장소가 막혀도 IndexedDB에 남긴다
  }
  await withStore(SESSION_STORE, 'readwrite', async (s) => {
    s.put(session, STAFF_TOKEN);
    return undefined;
  });
  setSessionHint(session.expiresAtMs);
}

export async function clearStaffToken(): Promise<void> {
  clearSessionHint();
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
  await withStore(SESSION_STORE, 'readwrite', async (s) => {
    s.delete(STAFF_TOKEN);
    return undefined;
  });
}
