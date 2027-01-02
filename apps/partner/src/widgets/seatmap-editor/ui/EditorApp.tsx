'use client';
// SCR-022 공연의 좌석맵 에디터(ADR-0264). LiveSeatmapEditor가 늦게 싣는 덩어리다: 캔버스·저장소·Worker·도구가 여기서부터 실린다.
// 불러오기(GET …/seatmap)로 열고 [좌석맵 저장]을 누를 때만 PUT을 보낸다. 배치본이 없으면(404) 시작 화면이다. 다른 파트너 공연도 같은 404라
// 시작 화면을 보이고, 저장·가져오기가 404면 '공연을 찾을 수 없습니다'로 바꾼다(ADR-0264 결정 19).
// 저장하지 않은 편집은 이 브라우저에 계정별로 자동 저장하고, 다시 열면 이어서 할지 묻는다(ADR-0607 결정 5·9).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { accountDraftQuery, accountOpeningOf, contentFromAccount, deleteAccountDraft, depsFor, openDraftSession, productionDraftId, type AccountDraft, type DraftContent, type DraftOwner, type DraftSession } from '@/features/partner-draft';
import { productionChanged } from '@/shared/api/queries/productions';
import { createEditorStore, type EditorStore } from '../model/store';
import { loadInto } from './controller';
import { DraftBar } from './DraftBar';
import { type KeptEdit, RestorePrompt } from './RestorePrompt';
import { StartCards } from './StartCards';
import { Workspace } from './Workspace';

type Phase =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'notFound' }
  | { kind: 'restore'; server: EditorStore; isStart: boolean; edits: KeptEdit[]; account: AccountDraft | null }
  | { kind: 'start'; store: EditorStore }
  | { kind: 'edit'; store: EditorStore; templateName?: string | undefined };

/** 이 브라우저와 내 계정에 남은 편집. 둘이 같은 내용이면 하나만 준다 */
function keptEditsOf(session: DraftSession | null, account: AccountDraft | null, fromAccount: DraftContent): KeptEdit[] {
  const mine = session?.autosave.value();
  const browser: KeptEdit[] = mine?.seatmap ? [{ place: 'browser', seatmap: mine.seatmap, savedAt: session?.restoredFrom ?? 0 }] : [];
  if (!account || !fromAccount.seatmap) return browser;
  const theirs: KeptEdit = { place: 'account', seatmap: fromAccount.seatmap, savedAt: account.updatedAt };
  return accountOpeningOf(mine?.seatmap ? mine : undefined, account) === 'ask' ? [...browser, theirs] : [theirs];
}

export default function EditorApp({ productionId, owner }: { productionId: string; owner: DraftOwner }) {
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const session = useRef<DraftSession | 'in-use' | null>(null);
  const { status } = owner;
  const accountKey = owner.status === 'known' ? owner.accountKey : '';

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const r = await loadInto(productionId);
    if (r.kind === 'error') return setPhase({ kind: 'error' });
    const isStart = r.kind === 'none';
    const mine = session.current === 'in-use' ? null : session.current;
    // 다른 탭이 고치는 중이면 묻지 않는다. 계정의 것을 읽지 못해도 편집은 열고, 저장할 때 판이 다르면 묻는다
    const account = mine && status === 'known' ? await queryClient.fetchQuery(accountDraftQuery(productionId)).catch(() => null) : null;
    const edits = keptEditsOf(mine, account, account ? contentFromAccount(account) : {});
    // 계정에 밑그림만 있으면 물을 것이 없다. 그대로 깐다
    if (edits.length === 0 && account && !mine?.autosave.value().trace) await mine?.autosave.replace(contentFromAccount(account));
    if (edits.length > 0) return setPhase({ kind: 'restore', server: r.store, isStart, edits, account });
    setPhase({ kind: isStart ? 'start' : 'edit', store: r.store });
  }, [productionId, status, queryClient]);

  useEffect(() => {
    if (status === 'loading') return;
    let isLeft = false;
    const deps = depsFor(status === 'known' ? { status, accountKey } : { status: 'unknown' });
    void openDraftSession(deps, accountKey, productionDraftId(productionId)).then((opened) => {
      if (isLeft) {
        if (opened !== 'in-use') opened.release();
        return;
      }
      session.current = opened;
      void load();
    });
    return () => {
      isLeft = true;
      if (session.current && session.current !== 'in-use') session.current.release();
      session.current = null;
    };
  }, [status, accountKey, productionId, load]);

  if (phase.kind === 'loading') return <p className="t-sm muted" role="status">좌석맵을 불러오는 중입니다</p>;
  if (phase.kind === 'notFound') return <NotFound />;
  if (phase.kind === 'error')
    return (
      <div className="banner banner-danger" role="alert">
        <div className="banner-body">좌석맵을 불러오지 못했습니다.</div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void load()}>
          다시 불러오기
        </button>
      </div>
    );
  const onNotFound = () => setPhase({ kind: 'notFound' });
  const mine = session.current === 'in-use' ? null : session.current;
  /** 공연에 저장했거나 사람이 버렸다. 지우지 못하면 다음에 열 때 다시 묻는다 */
  const forgetAccountDraft = async () => {
    if (!mine?.autosave.value().account) return;
    await deleteAccountDraft(productionId).then(
      () => mine.autosave.link(undefined),
      () => {},
    );
  };
  if (phase.kind === 'restore') {
    const { server, isStart, edits, account } = phase;
    const { version, locked } = server.getState();
    const onResume = async ({ place, seatmap }: KeptEdit) => {
      if (place === 'account' && account) await mine?.autosave.replace(contentFromAccount(account));
      // 지금 서버 판 위에서 이어 간다. 그 사이 바뀌었으면 저장이 그 내용을 덮는다고 알린 뒤다
      setPhase({ kind: 'edit', store: createEditorStore(seatmap.doc, version, false, { isUnsaved: true }) });
    };
    const onDiscard = async () => {
      if (account) {
        if (!window.confirm('내 계정에 임시저장한 편집도 지웁니다. 되돌릴 수 없습니다. 버릴까요?')) return;
        mine?.autosave.link(contentFromAccount(account).account);
        await forgetAccountDraft();
      }
      await mine?.autosave.clear();
      setPhase({ kind: isStart ? 'start' : 'edit', store: server });
    };
    return <RestorePrompt productionId={productionId} edits={edits} serverVersion={version} isLocked={locked} onResume={(edit) => void onResume(edit)} onDiscard={() => void onDiscard()} />;
  }
  if (phase.kind === 'start') {
    const { store } = phase;
    return <StartCards store={store} productionId={productionId} onStarted={(templateName) => setPhase({ kind: 'edit', store, templateName })} onCreated={() => void productionChanged(queryClient, productionId)} onNotFound={onNotFound} />;
  }
  return (
    <>
      <DraftBar store={phase.store} productionId={productionId} session={session.current} onOpenTheirs={() => void load()} />
      <Workspace store={phase.store} productionId={productionId} onNotFound={onNotFound} onSaved={() => void forgetAccountDraft()} />
    </>
  );
}

function NotFound() {
  return (
    <section className="card pad-lg col" style={{ gap: 8 }} role="alert">
      <h2 className="t-lg">공연을 찾을 수 없습니다</h2>
      <p className="t-sm muted">주소를 확인하거나 공연 관리에서 다시 고르세요.</p>
    </section>
  );
}
