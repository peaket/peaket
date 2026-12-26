'use client';
// 공연의 좌석맵 편집을 [좌석맵 저장] 전에 남겨 두는 두 저장(ADR-0607 결정 9·10): 이 브라우저의 자동 저장과 내 계정의 [임시저장].
// '저장함'은 공연에 반영한 저장의 말이라 '이 브라우저에'와 '내 계정에'를 늘 붙인다.
import { useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand';
import { AccountSaveNotice, accountSaveText, autosaveText, useAccountSave, useAutosave, type AccountSaveInput, type DraftSession } from '@/features/partner-draft';
import { productionWithEtagQuery } from '@/shared/api/queries/productions';
import type { EditorStore } from '../model/store';
import { useRestoredTrace } from './use-restored-trace';
import { useKeepTrace, useKeepUnsaved } from './use-seatmap-autosave';

interface DraftBarProps {
  store: EditorStore;
  productionId: string;
  session: DraftSession | 'in-use' | null;
  /** 다른 곳에서 저장한 임시저장을 연다 */
  onOpenTheirs: () => void;
}

export function DraftBar({ session, ...rest }: DraftBarProps) {
  if (session === null) return null;
  if (session === 'in-use')
    return (
      <div className="banner banner-warning" role="status">
        <div className="banner-body">다른 탭에서 이 좌석맵을 고치고 있습니다. 이 탭의 변경은 자동 저장되지 않습니다.</div>
      </div>
    );
  return <KeptDraftBar session={session} {...rest} />;
}

function KeptDraftBar({ store, productionId, session: { autosave }, onOpenTheirs }: DraftBarProps & { session: DraftSession }) {
  const queryClient = useQueryClient();
  const hasChanges = useStore(store, (s) => s.changes > 0 || s.trace !== null);
  useKeepUnsaved(store, autosave);
  useKeepTrace(store, autosave);
  useRestoredTrace(store, autosave, productionId);
  const kept = useAutosave(autosave);
  const { save, state } = useAccountSave(productionId, autosave);
  const isSaving = state.status === 'saving';

  const inputOf = async (): Promise<AccountSaveInput> => {
    // 목록에 보일 이름이다. 읽지 못해도 임시저장은 한다
    const title = await queryClient.ensureQueryData(productionWithEtagQuery(productionId)).then(({ detail }) => detail.title, () => '');
    return { title, productionId, images: [] };
  };

  return (
    <>
      <AccountSaveNotice state={state} onOpenTheirs={onOpenTheirs} onOverwrite={() => void inputOf().then((x) => save.overwrite(x))} onRecreate={() => void inputOf().then((x) => save.recreate(x))} />
      <div className="row wrap" style={{ gap: 12, justifyContent: 'flex-end' }}>
        <span className="t-xs muted" role="status">
          {[autosaveText(kept), accountSaveText(state, autosave.value().account)].filter(Boolean).join(' · ')}
        </span>
        <button className="btn btn-secondary btn-sm" type="button" disabled={!hasChanges} aria-busy={isSaving || undefined} aria-disabled={isSaving || undefined} onClick={() => void inputOf().then((x) => save.save(x))}>
          임시저장
        </button>
      </div>
    </>
  );
}
