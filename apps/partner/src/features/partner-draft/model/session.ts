// 초안 하나를 이 탭에서 여는 일(ADR-0607 결정 2). 잠금을 잡고, 저장한 내용과 파일을 읽고, 자동 저장을 붙인다.
import type { DraftDb } from '../lib/draft-db.ts';
import { DraftAutosave } from './autosave.ts';
import { DRAFT_KEEP_MS, isNewProductionDraft, recordKey, type DraftContent, type DraftRecord } from './record.ts';

export interface DraftDeps {
  db: DraftDb;
  /** 잡으면 푸는 함수, 다른 탭이 쥐고 있으면 null */
  lock: (key: string) => Promise<(() => void) | null>;
  now: () => number;
}

export interface DraftSession {
  draftId: string;
  autosave: DraftAutosave;
  content: DraftContent;
  files: ReadonlyMap<string, File>;
  /** 저장한 내용을 되살렸다(그때의 저장 시각). 새 초안이면 null */
  restoredFrom: number | null;
  release: () => void;
}

const contentOf = ({ wizard, seatmap, trace, step, requestKey, registered, account }: DraftRecord): DraftContent => ({
  ...(wizard !== undefined ? { wizard } : {}),
  ...(seatmap ? { seatmap } : {}),
  ...(trace ? { trace } : {}),
  ...(step !== undefined ? { step } : {}),
  ...(requestKey ? { requestKey } : {}),
  ...(registered ? { registered } : {}),
  ...(account ? { account } : {}),
});

/** 초안을 연다. 다른 탭이 고치는 중이면 'in-use'. 저장소를 읽지 못하면 빈 초안으로 열고, 저장할 때 실패를 알린다 */
export async function openDraftSession(deps: DraftDeps, accountKey: string, draftId: string): Promise<DraftSession | 'in-use'> {
  const key = recordKey(accountKey, draftId);
  const unlock = await deps.lock(key);
  if (!unlock) return 'in-use';
  const [record, files] = await Promise.all([deps.db.get(key), deps.db.files(key)]).catch(() => [undefined, new Map<string, File>()] as const);
  const content = record ? contentOf(record) : {};
  const autosave = new DraftAutosave({ db: deps.db, accountKey, draftId, now: deps.now, initial: content, files });
  // 마지막 내용을 쓴 뒤에 놓아야 다음 탭이 옛 내용을 읽지 않는다
  const release = () => void autosave.flush().finally(unlock);
  return { draftId, autosave, content, files, restoredFrom: record?.savedAt ?? null, release };
}

/** 이어서 할 수 있는 새 공연 초안(최근 저장 차례). 기한이 지난 기록은 먼저 지운다 */
export async function resumableDrafts(deps: Pick<DraftDeps, 'db' | 'now'>, accountKey: string): Promise<DraftRecord[]> {
  try {
    await deps.db.removeSavedBefore(deps.now() - DRAFT_KEEP_MS);
    return (await deps.db.list(accountKey)).filter(isNewProductionDraft);
  } catch {
    return [];
  }
}
