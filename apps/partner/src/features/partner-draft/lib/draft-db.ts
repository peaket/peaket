// 초안의 브라우저 저장소(IndexedDB `peaket-partner-drafts`, docs/frontend.md §3.12, ADR-0607 결정 2).
// 5만 석 배치는 localStorage에 들지 않는다. 고른 이미지는 기록과 따로 두어, 글을 고칠 때마다 큰 파일을 다시 쓰지 않는다.
// 저장소를 쓸 수 없으면(사생활 보호 모드·공간 부족) 던진다. 부르는 쪽이 사람에게 알린다.
import type { DraftRecord } from '../model/record.ts';

export const DRAFT_DB_NAME = 'peaket-partner-drafts';
const RECORDS = 'records';
const FILES = 'files';
const BY_ACCOUNT = 'accountKey';
const BY_RECORD = 'recordKey';

/**
 * 초안에 딸린 파일 하나(이미지 줄 키마다 하나). File을 그대로 넣지 않고 내용을 넣는다:
 * 사파리의 개인정보 보호 창처럼 임시 저장소를 쓰는 WebKit은 IndexedDB에 File을 넣지 못한다(2026-12-27 확인)
 */
interface StoredFile {
  recordKey: string;
  fileKey: string;
  name: string;
  type: string;
  bytes: ArrayBuffer;
}

export interface DraftDb {
  get(key: string): Promise<DraftRecord | undefined>;
  /** 그 계정의 기록을 최근 저장 차례로 */
  list(accountKey: string): Promise<DraftRecord[]>;
  put(record: DraftRecord): Promise<void>;
  /** 기록과 딸린 파일을 함께 지운다 */
  remove(key: string): Promise<void>;
  removeAccount(accountKey: string): Promise<void>;
  /** 이 때보다 앞서 저장한 기록을 계정과 상관없이 지운다 */
  removeSavedBefore(ms: number): Promise<void>;
  files(key: string): Promise<ReadonlyMap<string, File>>;
  putFile(key: string, fileKey: string, file: File): Promise<void>;
  removeFile(key: string, fileKey: string): Promise<void>;
}

const done = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** 트랜잭션이 디스크에 닿을 때까지 기다린다. 요청이 성공해도 공간이 모자라면 여기서 실패한다 */
const settled = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });

function openDb(): Promise<IDBDatabase> {
  const req = indexedDB.open(DRAFT_DB_NAME, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore(RECORDS, { keyPath: 'key' }).createIndex(BY_ACCOUNT, BY_ACCOUNT);
    req.result.createObjectStore(FILES, { keyPath: ['recordKey', 'fileKey'] }).createIndex(BY_RECORD, BY_RECORD);
  };
  return done(req);
}

export function openDraftDb(): DraftDb {
  let opened: Promise<IDBDatabase> | null = null;
  const db = () => {
    opened ??= openDb().catch((e: unknown) => {
      opened = null;
      throw e;
    });
    return opened;
  };
  const write = async (work: (tx: IDBTransaction) => void | Promise<void>): Promise<void> => {
    const tx = (await db()).transaction([RECORDS, FILES], 'readwrite');
    const finished = settled(tx);
    await work(tx);
    await finished;
  };
  const eraseRecord = async (tx: IDBTransaction, key: string): Promise<void> => {
    tx.objectStore(RECORDS).delete(key);
    const keys = await done(tx.objectStore(FILES).index(BY_RECORD).getAllKeys(key));
    for (const k of keys) tx.objectStore(FILES).delete(k);
  };
  const records = async (query?: string): Promise<DraftRecord[]> => {
    const store = (await db()).transaction(RECORDS).objectStore(RECORDS);
    return done(query === undefined ? store.getAll() : store.index(BY_ACCOUNT).getAll(query)) as Promise<DraftRecord[]>;
  };
  const removeAll = async (targets: readonly DraftRecord[]): Promise<void> => {
    if (targets.length === 0) return;
    await write(async (tx) => {
      for (const r of targets) await eraseRecord(tx, r.key);
    });
  };
  return {
    get: async (key) => done((await db()).transaction(RECORDS).objectStore(RECORDS).get(key)) as Promise<DraftRecord | undefined>,
    list: async (accountKey) => (await records(accountKey)).sort((a, b) => b.savedAt - a.savedAt),
    put: (record) => write((tx) => void tx.objectStore(RECORDS).put(record)),
    remove: (key) => write((tx) => eraseRecord(tx, key)),
    removeAccount: async (accountKey) => removeAll(await records(accountKey)),
    removeSavedBefore: async (ms) => removeAll((await records()).filter((r) => r.savedAt < ms)),
    files: async (key) => {
      const rows = (await done((await db()).transaction(FILES).objectStore(FILES).index(BY_RECORD).getAll(key))) as StoredFile[];
      return new Map(rows.map(({ fileKey, name, type, bytes }) => [fileKey, new File([bytes], name, { type })]));
    },
    putFile: async (key, fileKey, file) => {
      // 트랜잭션을 연 채 기다리면 저절로 끝나므로 먼저 읽는다
      const bytes = await file.arrayBuffer();
      await write((tx) => void tx.objectStore(FILES).put({ recordKey: key, fileKey, name: file.name, type: file.type, bytes } satisfies StoredFile));
    },
    removeFile: (key, fileKey) => write((tx) => void tx.objectStore(FILES).delete([key, fileKey])),
  };
}
