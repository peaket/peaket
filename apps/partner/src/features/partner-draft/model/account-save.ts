// [임시저장]: 이 브라우저의 초안을 내 계정에 저장한다(ADR-0607 결정 3·4·6). 판이 다르면 아무것도 덮지 않고 사람에게 묻는다.
// 내용을 먼저 저장하고 이미지를 한 장씩 담는다. 다 담기 전에는 저장했다고 하지 않는다.
import { TRACE_KEY } from '../../../entities/seatmap/index.ts';
import type { AccountDraftImage, deleteAccountDraft, listAccountDrafts, putAccountDraft, putAccountDraftImage } from '../lib/account-api.ts';
import { toAccountContent } from './account-content.ts';
import { linkOf } from './account-open.ts';
import type { DraftAutosave } from './autosave.ts';

export interface AccountSaveDeps {
  put: typeof putAccountDraft;
  putImage: typeof putAccountDraftImage;
  list: typeof listAccountDrafts;
  remove: typeof deleteAccountDraft;
}

export type AccountSaveState =
  | { status: 'idle' }
  | { status: 'saving' }
  | { status: 'failed'; message: string; isUnauthorized: boolean }
  /** 다른 곳에서 먼저 저장했다. 그때의 판과 저장 시각 */
  | { status: 'conflict'; version: number; updatedAt: string }
  /** 다른 곳에서 지웠다 */
  | { status: 'gone' };

export interface DraftImageRow {
  key: string;
  kind: AccountDraftImage['kind'];
}

export interface AccountSaveInput {
  title: string;
  /** 이미 등록한 공연의 초안이면 그 공연 ID */
  productionId?: string;
  images: readonly DraftImageRow[];
}

/** 서버가 받는 이름의 길이 */
const TITLE_MAX = 200;
const FAILED = '내 계정에 임시저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요';
const MESSAGES: Record<string, string> = {
  'partner-draft-limit': "임시저장은 20개까지 할 수 있습니다. 공연 관리의 '작성 중'에서 쓰지 않는 것을 지운 뒤 다시 눌러 주세요",
  'server-busy': '지금 저장하는 사람이 많습니다. 잠시 뒤 다시 눌러 주세요',
};

const problemOf = (e: unknown): { status: number; type: string } => {
  const p = (typeof e === 'object' && e !== null ? e : {}) as { status?: unknown; type?: unknown };
  return { status: typeof p.status === 'number' ? p.status : 0, type: typeof p.type === 'string' ? p.type : '' };
};

function failureOf(e: unknown): AccountSaveState {
  const { status, type } = problemOf(e);
  if (status === 413) return { status: 'failed', message: '내용이 너무 커서 임시저장하지 못했습니다. 좌석 수나 구역 수를 줄여 주세요', isUnauthorized: false };
  return { status: 'failed', message: MESSAGES[type] ?? FAILED, isUnauthorized: status === 401 };
}

export class AccountSave {
  private readonly draftId: string;
  private readonly autosave: DraftAutosave;
  private readonly deps: AccountSaveDeps;
  private state: AccountSaveState = { status: 'idle' };
  private readonly listeners = new Set<() => void>();

  constructor(draftId: string, autosave: DraftAutosave, deps: AccountSaveDeps) {
    this.draftId = draftId;
    this.autosave = autosave;
    this.deps = deps;
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  readonly getState = (): AccountSaveState => this.state;

  /** 이어진 판 위에 저장한다. 처음이면 새로 만든다 */
  save(input: AccountSaveInput): Promise<void> {
    return this.send(this.autosave.value().account?.version ?? 0, input);
  }

  /** 사람이 [덮어쓰기]를 골랐다: 방금 본 판 위에 저장한다 */
  async overwrite(input: AccountSaveInput): Promise<void> {
    if (this.state.status === 'conflict') await this.send(this.state.version, input);
  }

  /** 다른 곳에서 지운 초안을 사람이 다시 만들기로 했다 */
  recreate(input: AccountSaveInput): Promise<void> {
    return this.send(0, input);
  }

  /** 할 일을 마쳤다. 지우지 못하면 목록에 남고, 다시 열면 남은 일이 없는 것으로 끝난다 */
  async discard(): Promise<void> {
    if (!this.autosave.value().account) return;
    await this.deps.remove(this.draftId).then(
      () => this.autosave.link(undefined),
      () => {},
    );
  }

  private async send(version: number, input: AccountSaveInput): Promise<void> {
    if (this.state.status === 'saving') return;
    this.setState({ status: 'saving' });
    const { autosave, draftId, deps } = this;
    await autosave.flush();
    const content = autosave.value();
    const edits = autosave.editCount();
    // 같은 줄의 파일을 바꿨으면 서버에 있는 것은 옛 그림이다. 이 브라우저에 파일이 없는 줄만 서버의 것을 믿는다
    const isCurrent = (key: string) => (content.account?.imageKeys.includes(key) ?? false) || !autosave.fileOf(key);
    try {
      const saved = await deps.put(draftId, version, {
        title: input.title.trim().slice(0, TITLE_MAX),
        step: content.step ?? 1,
        ...(input.productionId ? { productionId: input.productionId } : {}),
        content: toAccountContent(content),
      });
      autosave.link(linkOf({ ...saved, images: saved.images.filter((x) => isCurrent(x.imageKey)) }, autosave.editCount() !== edits));
    } catch (e) {
      this.setState(await this.rejected(e));
      return;
    }
    const rows: DraftImageRow[] = content.trace ? [...input.images, { key: TRACE_KEY, kind: 'TRACE' }] : [...input.images];
    this.setState(await this.putImages(rows, edits));
    await autosave.flush();
  }

  /** 서버 초안에 없는 이미지만 한 장씩 담는다 */
  private async putImages(rows: readonly DraftImageRow[], edits: number): Promise<AccountSaveState> {
    const stored = new Set(this.autosave.value().account?.imageKeys);
    let missing = 0;
    for (const { key, kind } of rows) {
      const file = this.autosave.fileOf(key);
      if (stored.has(key) || !file) continue;
      try {
        await this.deps.putImage(this.draftId, key, kind, file);
        const { account } = this.autosave.value();
        // 담는 사이에 그 줄의 파일을 바꿨으면 담은 것은 옛 그림이다
        if (account && this.autosave.fileOf(key) === file) this.autosave.link({ ...account, imageKeys: [...account.imageKeys, key], hasChanges: this.autosave.editCount() !== edits });
      } catch (e) {
        if (problemOf(e).status === 401) return failureOf(e);
        missing += 1;
      }
    }
    if (missing === 0) return { status: 'idle' };
    return { status: 'failed', message: `입력한 내용은 임시저장했지만 이미지 ${missing}장을 담지 못했습니다. 이미지를 확인하고 다시 눌러 주세요`, isUnauthorized: false };
  }

  private async rejected(e: unknown): Promise<AccountSaveState> {
    const { status } = problemOf(e);
    if (status === 404) return { status: 'gone' };
    if (status !== 412) return failureOf(e);
    try {
      const theirs = (await this.deps.list()).find((d) => d.draftId === this.draftId);
      return theirs ? { status: 'conflict', version: theirs.version, updatedAt: theirs.updatedAt } : { status: 'gone' };
    } catch (failed) {
      return failureOf(failed);
    }
  }

  private setState(next: AccountSaveState): void {
    this.state = next;
    for (const fn of this.listeners) fn();
  }
}
