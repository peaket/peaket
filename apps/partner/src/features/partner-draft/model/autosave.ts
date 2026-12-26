// 초안 하나의 자동 저장(ADR-0607 결정 2). 바뀐 것이 있을 때만 쓰고, 쓰기는 차례로 한다(늦게 끝난 옛 쓰기가 새 내용을 덮지 않게).
// 저장소·시계는 밖에서 받아 브라우저 없이 시험한다.
import type { DraftDb } from '../lib/draft-db.ts';
import { recordKey, type AccountLink, type DraftContent, type DraftRecord } from './record.ts';

export type SaveState = { status: 'idle' } | { status: 'saved'; at: number } | { status: 'failed' };

export interface AutosaveOptions {
  db: DraftDb;
  accountKey: string;
  draftId: string;
  now: () => number;
  /** 이미 저장한 내용(되살린 초안) */
  initial?: DraftContent;
  /** 이미 저장한 파일(되살린 초안) */
  files?: ReadonlyMap<string, File>;
}

export class DraftAutosave {
  readonly key: string;
  private readonly o: AutosaveOptions;
  private content: DraftContent;
  private files: Map<string, File>;
  private isDirty = false;
  /** 내용이 바뀐 횟수. 계정에 저장하는 사이 더 바뀌었는지 가린다 */
  private edits = 0;
  private isClosed = false;
  private queue: Promise<unknown> = Promise.resolve();
  private state: SaveState = { status: 'idle' };
  private readonly listeners = new Set<() => void>();

  constructor(o: AutosaveOptions) {
    this.o = o;
    this.key = recordKey(o.accountKey, o.draftId);
    this.content = o.initial ?? {};
    this.files = new Map(o.files);
  }

  /** 화면이 구독하는 저장 상태(useSyncExternalStore) */
  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  readonly getState = (): SaveState => this.state;

  value(): DraftContent {
    return this.content;
  }

  /** 이 브라우저에 있는 파일 */
  fileOf(fileKey: string): File | undefined {
    return this.files.get(fileKey);
  }

  /** 바뀐 칸만 넣는다. 값이 undefined면 그 칸을 뺀다 */
  change(patch: Omit<DraftContent, 'account'>): void {
    this.content = { ...this.content, ...patch };
    this.isDirty = true;
    // 보던 단계만 바뀐 것은 저장할 변경이 아니다
    if (Object.keys(patch).some((key) => key !== 'step')) this.markEdited();
  }

  editCount(): number {
    return this.edits;
  }

  /** 계정 초안과 잇거나(저장했다) 끊는다(지웠다) */
  link(account: AccountLink | undefined): void {
    this.content = { ...this.content, account };
    this.isDirty = true;
    this.setState({ ...this.state });
  }

  /** 다른 초안의 내용으로 통째로 바꾼다. 딸린 파일도 지운다 */
  async replace(content: DraftContent): Promise<void> {
    this.content = content;
    this.files.clear();
    this.isDirty = true;
    this.edits += 1;
    await this.enqueue(() => this.o.db.remove(this.key).catch(() => {}));
    await this.flush();
  }

  private markEdited(): void {
    this.edits += 1;
    const { account } = this.content;
    if (!account || account.hasChanges) return;
    this.link({ ...account, hasChanges: true });
  }

  /** 그 줄의 이미지가 바뀌었으므로 계정에 다시 담아야 한다 */
  private forgetStoredImage(fileKey: string): void {
    const { account } = this.content;
    if (!account) return;
    this.edits += 1;
    this.link({ ...account, hasChanges: true, imageKeys: account.imageKeys.filter((key) => key !== fileKey) });
  }

  /** 바뀐 것이 있으면 지금 쓴다. 실패하면 다음 때 다시 쓴다 */
  flush(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.isDirty || this.isClosed) return;
      const at = this.o.now();
      const record: DraftRecord = { ...this.content, key: this.key, accountKey: this.o.accountKey, draftId: this.o.draftId, savedAt: at };
      this.isDirty = false;
      try {
        await this.o.db.put(record);
        this.setState({ status: 'saved', at });
      } catch {
        this.isDirty = true;
        this.setState({ status: 'failed' });
      }
    });
  }

  putFile(fileKey: string, file: File): Promise<void> {
    this.files.set(fileKey, file);
    this.forgetStoredImage(fileKey);
    return this.writeFile(() => this.o.db.putFile(this.key, fileKey, file));
  }

  removeFile(fileKey: string): Promise<void> {
    this.files.delete(fileKey);
    this.forgetStoredImage(fileKey);
    return this.writeFile(() => this.o.db.removeFile(this.key, fileKey));
  }

  /** 저장할 것이 없어졌다(서버에 저장했거나 모두 되돌렸다). 지우고, 다음에 바뀌면 다시 쓴다 */
  clear(): Promise<void> {
    const { account } = this.content;
    this.content = account ? { account } : {};
    this.files.clear();
    this.isDirty = false;
    return this.enqueue(async () => {
      await this.o.db.remove(this.key).catch(() => {});
      this.setState({ status: 'idle' });
    });
  }

  /** 등록을 마쳤거나 사람이 버렸다: 지우고 더 쓰지 않는다 */
  async close(): Promise<void> {
    this.isClosed = true;
    await this.enqueue(() => this.o.db.remove(this.key).catch(() => {}));
  }

  private writeFile(work: () => Promise<void>): Promise<void> {
    return this.enqueue(async () => {
      if (this.isClosed) return;
      try {
        await work();
      } catch {
        this.setState({ status: 'failed' });
      }
    });
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const run = this.queue.then(work);
    this.queue = run;
    return run;
  }

  private setState(next: SaveState): void {
    this.state = next;
    for (const fn of this.listeners) fn();
  }
}
