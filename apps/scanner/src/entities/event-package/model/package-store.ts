// 스캐너 회차 목록 저장소(offline-gate §6.4, docs/frontend.md §3.8 '회차 목록 저장', 계획 §3).
// - 브라우저 IndexedDB `peaket-scanner`(판 1): meta·tickets·keys·revoked·entryState·cursor.
// - 스캔 큐는 따로 `peaket-scanner-queue`(strict)다. 여기는 목록·입장 상태만 둔다.
// - Node 시험은 MemoryPackageStore를 쓴다. 브라우저에서 DB를 열지 못하면 메모리로 숨기지 않고 던진다.
// - 관람객 이름·연락처 칸은 두지 않는다(ASVS 14.3.3).
import { withLocalEntry, type EntryState, type PackageState, type PaperKey, type Placement, type StoredTicket } from './package-state.ts';

export const SCANNER_DB_NAME = 'peaket-scanner';
export const SCANNER_DB_VERSION = 1;

const META = 'meta';
const TICKETS = 'tickets';
/** 전에 티켓의 키를 한 번 더 적던 표. 키는 tickets 줄에 함께 있어 이제 쓰지 않고, 목록 전체를 새로 쓸 때 남은 줄을 비운다 */
const KEYS = 'keys';
const REVOKED = 'revoked';
const ENTRY_STATE = 'entryState';
const CURSOR = 'cursor';
const STORES = [META, TICKETS, KEYS, REVOKED, ENTRY_STATE, CURSOR] as const;

/** 역할 유효 끝 뒤에 큐 비움을 보고할 회차(offline-gate §7.3, ADR-0521 결정 5) */
export interface CloseReport {
  eventId: string;
  /** 서버 시각(ms) */
  roleEndsAtMs: number;
}

/** 저장한 회차 목록을 스스로 지울 때(docs/frontend.md §3.8 '지우는 때': 회차 끝 + 24시간) */
export interface PackageExpiry {
  eventId: string;
  /** 서버 시각(ms) */
  atMs: number;
}

export interface DeviceMeta {
  deviceSeq: number;
  clockOffsetMs?: number;
  scannerSessionId?: string;
  closeReports?: CloseReport[];
  packageExpiry?: PackageExpiry;
  /** 로그아웃했지만 서버에 아직 알리지 못한 스캐너 세션 */
  signedOutSessionId?: string;
}

export interface PackageStore {
  load(): Promise<PackageState | undefined>;
  /** 목록 전체를 한 트랜잭션으로 저장한다. 중간에 끊기면 앞의 목록이 그대로 남는다 */
  save(state: PackageState): Promise<void>;
  /** 통과 한 번의 입장 상태 한 줄. 저장한 목록이 없거나 회차가 다르면 쓰지 않는다. 진행 중인 save 뒤에 쓴다 */
  saveEntry(eventId: string, ticketId: string, entry: EntryState): Promise<void>;
  /** 1부터 하나씩. 올린 값을 쓴 뒤에 준다. 동시에 불러도 겹치지 않고 다시 열어도 이어진다 */
  nextDeviceSeq(): Promise<number>;
  meta(): Promise<DeviceMeta>;
  setMeta(patch: Partial<Omit<DeviceMeta, 'deviceSeq'>>): Promise<void>;
  /** 마감 보고 목록을 읽고 고쳐 쓰는 한 번. 실행 고리와 DeviceSync가 함께 고쳐도 서로의 것을 지우지 않는다 */
  editCloseReports(edit: (reports: readonly CloseReport[]) => CloseReport[]): Promise<void>;
  /** 그 회차의 목록·키·폐기 목록·입장 상태를 지운다. 기기 값(meta)은 남기고, 다른 회차의 목록이면 그대로 둔다 */
  dropPackage(eventId: string): Promise<void>;
  clear(): Promise<void>;
}

/** 회차 값(입장 정책·배치·종이 표 공개키) */
interface EventRow {
  eventId: string;
  reentryAllowed: boolean;
  gateZones: string[];
  placement: Placement;
  /** 종이 표를 모르던 앱 판이 쓴 행에는 없다 */
  paperKeys?: PaperKey[];
  resyncRequired: boolean;
}

/** 저장소 안의 meta 행. event는 옛 앱 판이 여기에 두던 회차 값이다(읽기만 한다) */
interface MetaRow extends DeviceMeta {
  event?: EventRow;
}

/**
 * 저장한 목록의 회차와 마지막 번호. 회차 값도 여기에 두어 티켓과 한 트랜잭션에서 함께 바뀐다.
 * 기기 값(일련번호·시계 오차)이 든 meta는 목록 저장이 건드리지 않는다.
 */
interface CursorRow {
  eventId: string;
  lastSeq: number;
  versionVector: PackageState['versionVector'];
  event?: EventRow;
  /** 저장마다 새로 만드는 표시. 내가 아는 목록이 지금 커밋된 것인지 견준다. 옛 앱 판의 행에는 없다 */
  stamp?: string;
}

/** 목록 저장이 잡는 표(meta는 뺀다) */
const PACKAGE_STORES = [TICKETS, KEYS, REVOKED, ENTRY_STATE, CURSOR] as const;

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

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('이 환경에는 IndexedDB가 없다'));
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(SCANNER_DB_NAME, SCANNER_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
      if (!db.objectStoreNames.contains(TICKETS)) db.createObjectStore(TICKETS, { keyPath: 'ticketId' });
      if (!db.objectStoreNames.contains(KEYS)) db.createObjectStore(KEYS, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(REVOKED)) db.createObjectStore(REVOKED, { keyPath: 'keyId' });
      if (!db.objectStoreNames.contains(ENTRY_STATE)) db.createObjectStore(ENTRY_STATE, { keyPath: 'ticketId' });
      if (!db.objectStoreNames.contains(CURSOR)) db.createObjectStore(CURSOR, { keyPath: 'eventId' });
    };
    req.onblocked = () => reject(new Error('다른 탭이 스캐너 목록 DB를 닫지 않아 열지 못했다'));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('스캐너 목록 DB를 열지 못했다'));
  });
}

/** 브라우저 IndexedDB 어댑터 */
export class IndexedDbPackageStore implements PackageStore {
  readonly #db: IDBDatabase;
  /** deviceSeq를 올리는 일은 한 번에 하나씩(동시에 불러도 같은 번호를 두 번 주지 않는다) */
  #seqChain: Promise<unknown> = Promise.resolve();
  /** 이 연결이 마지막으로 읽거나 쓴 목록과 그 표시. 커밋된 표시와 같을 때만 바뀐 줄을 가리는 기준이 된다 */
  #known: { state: PackageState; stamp: string } | undefined;

  private constructor(db: IDBDatabase) {
    this.#db = db;
  }

  static async open(): Promise<IndexedDbPackageStore> {
    return new IndexedDbPackageStore(await openDatabase());
  }

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#seqChain.then(fn, fn);
    this.#seqChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async load(): Promise<PackageState | undefined> {
    const tx = this.#db.transaction([META, TICKETS, REVOKED, ENTRY_STATE, CURSOR], 'readonly');
    const cursors = (await requestDone(tx.objectStore(CURSOR).getAll() as IDBRequest<CursorRow[]>)) ?? [];
    if (cursors.length === 0) return undefined;
    const cursor = cursors[0]!;
    const meta = (await requestDone(tx.objectStore(META).get(META) as IDBRequest<MetaRow | undefined>)) ?? { deviceSeq: 0 };
    const ticketRows = (await requestDone(tx.objectStore(TICKETS).getAll() as IDBRequest<StoredTicket[]>)) ?? [];
    const revokedRows = (await requestDone(tx.objectStore(REVOKED).getAll() as IDBRequest<{ keyId: string }[]>)) ?? [];
    const entryRows = (await requestDone(tx.objectStore(ENTRY_STATE).getAll() as IDBRequest<(EntryState & { ticketId: string })[]>)) ?? [];
    await transactionDone(tx);
    // 회차 값이 없거나 다른 회차의 것이면 섞인 저장이다. 저장한 목록이 없는 것으로 본다
    const event = cursor.event ?? meta.event;
    if (event?.eventId !== cursor.eventId) return undefined;
    const tickets = new Map<string, StoredTicket>();
    for (const t of ticketRows) {
      tickets.set(t.ticketId, {
        ticketId: t.ticketId,
        gateZone: t.gateZone,
        seatLabel: t.seatLabel,
        ...(t.invitation ? { invitation: true } : {}),
        status: t.status,
        statusVersion: t.statusVersion,
        ...(t.paperValidFromMs === undefined ? {} : { paperValidFromMs: t.paperValidFromMs }),
        keys: (t.keys ?? []).map((k) => ({ keyId: k.keyId, ...(k.publicKey !== undefined ? { publicKey: k.publicKey } : {}) })),
      });
    }
    const entries = new Map<string, EntryState>();
    for (const e of entryRows) entries.set(e.ticketId, { lastDirection: e.lastDirection, lastAtMs: e.lastAtMs, gateZone: e.gateZone, source: e.source });
    const state: PackageState = {
      eventId: cursor.eventId,
      reentryAllowed: event.reentryAllowed,
      gateZones: event.gateZones,
      tickets,
      paperKeys: event.paperKeys ?? [],
      revoked: new Set(revokedRows.map((r) => r.keyId)),
      entries,
      lastSeq: cursor.lastSeq,
      versionVector: cursor.versionVector,
      placement: event.placement,
      resyncRequired: event.resyncRequired,
    };
    this.#known = cursor.stamp === undefined ? undefined : { state, stamp: cursor.stamp };
    return state;
  }

  async save(state: PackageState): Promise<void> {
    // 트랜잭션은 부르는 즉시 연다. 뒤에 부른 saveEntry가 이 저장 뒤에 쓰이게 하는 차례다
    const tx = this.#db.transaction(PACKAGE_STORES, 'readwrite');
    const done = transactionDone(tx);
    done.catch(() => undefined); // 쓰기가 먼저 던지면 아래에서 기다리지 못한다
    const cursors = tx.objectStore(CURSOR);
    const stored = (await requestDone(cursors.getAll() as IDBRequest<CursorRow[]>))[0];
    // 표시가 다르면 앞 저장이 커밋되지 않았거나 다른 탭이 그 사이 저장한 것이다. 그때는 전체를 쓴다
    const base = this.#known && this.#known.stamp === stored?.stamp ? this.#known.state : undefined;
    if (base?.eventId === state.eventId) writeChangedRows(tx, base, state);
    else writeAllRows(tx, state);
    const stamp = crypto.randomUUID();
    cursors.clear();
    cursors.put({ eventId: state.eventId, lastSeq: state.lastSeq, versionVector: state.versionVector, event: eventRowOf(state), stamp } satisfies CursorRow);
    // 커밋 전에 적어도 된다. 커밋되지 않으면 이 표시가 저장소에 없어 다음 저장이 기준으로 쓰지 않는다
    this.#known = { state, stamp };
    await done;
  }

  async saveEntry(eventId: string, ticketId: string, entry: EntryState): Promise<void> {
    const tx = this.#db.transaction([ENTRY_STATE, CURSOR], 'readwrite');
    const done = transactionDone(tx);
    done.catch(() => undefined);
    const cursor = await requestDone(tx.objectStore(CURSOR).get(eventId) as IDBRequest<CursorRow | undefined>);
    if (cursor) tx.objectStore(ENTRY_STATE).put(entryRowOf(ticketId, entry));
    await done;
    // 커밋된 뒤에만 기준에 넣는다. 실패한 줄은 기준과 달라 다음 목록 저장이 쓴다
    if (cursor && this.#known && this.#known.stamp === cursor.stamp) this.#known = { ...this.#known, state: withLocalEntry(this.#known.state, ticketId, entry) };
  }

  nextDeviceSeq(): Promise<number> {
    return this.#serial(async () => {
      const tx = this.#db.transaction(META, 'readwrite');
      const store = tx.objectStore(META);
      const old = (await requestDone(store.get(META) as IDBRequest<MetaRow | undefined>)) ?? { deviceSeq: 0 };
      const next = old.deviceSeq + 1;
      store.put({ ...old, deviceSeq: next }, META);
      await transactionDone(tx);
      return next;
    });
  }

  async meta(): Promise<DeviceMeta> {
    const tx = this.#db.transaction(META, 'readonly');
    const row = await requestDone(tx.objectStore(META).get(META) as IDBRequest<MetaRow | undefined>);
    await transactionDone(tx);
    return deviceMetaOf(row);
  }

  setMeta(patch: Partial<Omit<DeviceMeta, 'deviceSeq'>>): Promise<void> {
    return this.#editMeta((old) => mergeMeta(old, patch));
  }

  editCloseReports(edit: (reports: readonly CloseReport[]) => CloseReport[]): Promise<void> {
    return this.#editMeta((old) => ({ ...old, closeReports: edit(old.closeReports ?? []) }));
  }

  /** 읽고 고쳐 쓰는 일을 한 트랜잭션에서 한다 */
  async #editMeta(edit: (old: MetaRow) => MetaRow): Promise<void> {
    const tx = this.#db.transaction(META, 'readwrite');
    const store = tx.objectStore(META);
    const old = (await requestDone(store.get(META) as IDBRequest<MetaRow | undefined>)) ?? { deviceSeq: 0 };
    store.put(edit(old), META);
    await transactionDone(tx);
  }

  async dropPackage(eventId: string): Promise<void> {
    const tx = this.#db.transaction(PACKAGE_STORES, 'readwrite');
    const done = transactionDone(tx);
    done.catch(() => undefined);
    const stored = await requestDone(tx.objectStore(CURSOR).get(eventId) as IDBRequest<CursorRow | undefined>);
    if (stored) {
      for (const name of PACKAGE_STORES) tx.objectStore(name).clear();
      this.#known = undefined;
    }
    await done;
  }

  async clear(): Promise<void> {
    const tx = this.#db.transaction(STORES, 'readwrite');
    for (const name of STORES) tx.objectStore(name).clear();
    this.#known = undefined;
    await transactionDone(tx);
  }
}

const eventRowOf = (s: PackageState): EventRow => ({
  eventId: s.eventId,
  reentryAllowed: s.reentryAllowed,
  gateZones: [...s.gateZones],
  placement: s.placement,
  paperKeys: s.paperKeys.map((k) => ({ keyId: k.keyId, publicKey: k.publicKey })),
  resyncRequired: s.resyncRequired,
});
const entryRowOf = (ticketId: string, e: EntryState) => ({ ticketId, lastDirection: e.lastDirection, lastAtMs: e.lastAtMs, gateZone: e.gateZone, source: e.source });

function putTicket(tx: IDBTransaction, t: StoredTicket): void {
  const keys = t.keys.map((k) => ({ keyId: k.keyId, ...(k.publicKey !== undefined ? { publicKey: k.publicKey } : {}) }));
  tx.objectStore(TICKETS).put({ ticketId: t.ticketId, gateZone: t.gateZone, seatLabel: t.seatLabel, ...(t.invitation ? { invitation: true } : {}), status: t.status, statusVersion: t.statusVersion, ...(t.paperValidFromMs === undefined ? {} : { paperValidFromMs: t.paperValidFromMs }), keys });
}

function writeAllRows(tx: IDBTransaction, state: PackageState): void {
  for (const name of [TICKETS, KEYS, REVOKED, ENTRY_STATE]) tx.objectStore(name).clear();
  for (const t of state.tickets.values()) putTicket(tx, t);
  for (const keyId of state.revoked) tx.objectStore(REVOKED).put({ keyId });
  for (const [ticketId, e] of state.entries) tx.objectStore(ENTRY_STATE).put(entryRowOf(ticketId, e));
}

/** 앞에 저장한 것과 다른 줄만 쓴다. 60초 변경분이 큰 목록 전체를 다시 쓰지 않게 한다 */
function writeChangedRows(tx: IDBTransaction, base: PackageState, state: PackageState): void {
  for (const [ticketId, t] of state.tickets) {
    const old = base.tickets.get(ticketId);
    if (old && sameTicket(old, t)) continue;
    putTicket(tx, t);
  }
  for (const ticketId of base.tickets.keys()) if (!state.tickets.has(ticketId)) tx.objectStore(TICKETS).delete(ticketId);
  for (const keyId of state.revoked) if (!base.revoked.has(keyId)) tx.objectStore(REVOKED).put({ keyId });
  for (const keyId of base.revoked) if (!state.revoked.has(keyId)) tx.objectStore(REVOKED).delete(keyId);
  for (const [ticketId, e] of state.entries) if (!sameEntry(base.entries.get(ticketId), e)) tx.objectStore(ENTRY_STATE).put(entryRowOf(ticketId, e));
  for (const ticketId of base.entries.keys()) if (!state.entries.has(ticketId)) tx.objectStore(ENTRY_STATE).delete(ticketId);
}

function sameTicket(a: StoredTicket, b: StoredTicket): boolean {
  if (a === b) return true;
  const sameKeys = a.keys.length === b.keys.length && a.keys.every((k, i) => k.keyId === b.keys[i]!.keyId && k.publicKey === b.keys[i]!.publicKey);
  return sameKeys && a.gateZone === b.gateZone && a.seatLabel === b.seatLabel && a.invitation === b.invitation && a.status === b.status && a.statusVersion === b.statusVersion && a.paperValidFromMs === b.paperValidFromMs;
}

const sameEntry = (a: EntryState | undefined, b: EntryState): boolean =>
  a === b || (a !== undefined && a.lastDirection === b.lastDirection && a.lastAtMs === b.lastAtMs && a.gateZone === b.gateZone && a.source === b.source);

function deviceMetaOf(row: MetaRow | undefined): DeviceMeta {
  if (!row) return { deviceSeq: 0 };
  return {
    deviceSeq: row.deviceSeq,
    ...(row.clockOffsetMs !== undefined ? { clockOffsetMs: row.clockOffsetMs } : {}),
    ...(row.scannerSessionId !== undefined ? { scannerSessionId: row.scannerSessionId } : {}),
    ...(row.closeReports !== undefined ? { closeReports: row.closeReports } : {}),
    ...(row.packageExpiry !== undefined ? { packageExpiry: row.packageExpiry } : {}),
    ...(row.signedOutSessionId !== undefined ? { signedOutSessionId: row.signedOutSessionId } : {}),
  };
}

function mergeMeta(old: MetaRow, patch: Partial<Omit<DeviceMeta, 'deviceSeq'>>): MetaRow {
  const next: MetaRow = { ...old };
  if (patch.clockOffsetMs !== undefined) next.clockOffsetMs = patch.clockOffsetMs;
  if (patch.scannerSessionId !== undefined) next.scannerSessionId = patch.scannerSessionId;
  if (patch.closeReports !== undefined) next.closeReports = patch.closeReports;
  if ('packageExpiry' in patch) next.packageExpiry = patch.packageExpiry;
  // 알린 뒤에는 undefined를 넣어 지운다
  if ('signedOutSessionId' in patch) next.signedOutSessionId = patch.signedOutSessionId;
  return next;
}

/** 시험·Node 환경의 메모리 저장소. 운영 저장으로 쓰지 않는다 */
export class MemoryPackageStore implements PackageStore {
  #state: PackageState | undefined;
  #meta: MetaRow = { deviceSeq: 0 };
  #chain: Promise<unknown> = Promise.resolve();

  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(fn, fn);
    this.#chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async load(): Promise<PackageState | undefined> {
    return this.#state;
  }

  async save(state: PackageState): Promise<void> {
    this.#state = state;
  }

  async saveEntry(eventId: string, ticketId: string, entry: EntryState): Promise<void> {
    if (this.#state?.eventId === eventId) this.#state = withLocalEntry(this.#state, ticketId, entry);
  }

  nextDeviceSeq(): Promise<number> {
    return this.#serial(async () => {
      this.#meta = { ...this.#meta, deviceSeq: this.#meta.deviceSeq + 1 };
      return this.#meta.deviceSeq;
    });
  }

  async meta(): Promise<DeviceMeta> {
    return deviceMetaOf(this.#meta);
  }

  async setMeta(patch: Partial<Omit<DeviceMeta, 'deviceSeq'>>): Promise<void> {
    this.#meta = mergeMeta(this.#meta, patch);
  }

  async editCloseReports(edit: (reports: readonly CloseReport[]) => CloseReport[]): Promise<void> {
    this.#meta = { ...this.#meta, closeReports: edit(this.#meta.closeReports ?? []) };
  }

  async dropPackage(eventId: string): Promise<void> {
    if (this.#state?.eventId === eventId) this.#state = undefined;
  }

  async clear(): Promise<void> {
    this.#state = undefined;
    this.#meta = { deviceSeq: 0 };
  }
}

/** 브라우저면 IndexedDB, Node(시험)면 메모리. 브라우저에서 열지 못하면 오류를 낸다 */
export async function openPackageStore(): Promise<PackageStore> {
  if (typeof indexedDB === 'undefined') {
    if (typeof window === 'undefined' && typeof self === 'undefined') return new MemoryPackageStore();
    throw new Error('이 환경에서는 IndexedDB를 쓸 수 없어 회차 목록을 안전하게 저장할 수 없다');
  }
  return IndexedDbPackageStore.open();
}
