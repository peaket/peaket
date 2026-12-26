'use client';
// SCR-022 공연의 좌석맵 에디터(ADR-0264). LiveSeatmapEditor가 늦게 싣는 덩어리다: 캔버스·저장소·Worker·도구가 여기서부터 실린다.
// 불러오기(GET …/seatmap)로 열고 [좌석맵 저장]을 누를 때만 PUT을 보낸다. 배치본이 없으면(404) 시작 화면이다. 다른 파트너 공연도 같은 404라
// 시작 화면을 보이고, 저장·가져오기가 404면 '공연을 찾을 수 없습니다'로 바꾼다(ADR-0264 결정 19).
// 저장하지 않은 편집은 이 브라우저에 계정별로 자동 저장하고, 다시 열면 이어서 할지 묻는다(ADR-0607 결정 5·9).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { depsFor, openDraftSession, productionDraftId, type DraftOwner, type DraftSession, type SeatmapDraft } from '@/features/partner-draft';
import { productionChanged } from '@/shared/api/queries/productions';
import { createEditorStore, type EditorStore } from '../model/store';
import { AutosaveNote } from './AutosaveNote';
import { loadInto } from './controller';
import { RestorePrompt } from './RestorePrompt';
import { StartCards } from './StartCards';
import { Workspace } from './Workspace';

type Phase =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'notFound' }
  | { kind: 'restore'; server: EditorStore; isStart: boolean; kept: SeatmapDraft; savedAt: number }
  | { kind: 'start'; store: EditorStore }
  | { kind: 'edit'; store: EditorStore };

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
    const kept = session.current === 'in-use' ? null : session.current;
    const draft = kept?.autosave.value().seatmap;
    if (draft) return setPhase({ kind: 'restore', server: r.store, isStart, kept: draft, savedAt: kept?.restoredFrom ?? 0 });
    setPhase({ kind: isStart ? 'start' : 'edit', store: r.store });
  }, [productionId]);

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
  if (phase.kind === 'restore') {
    const { server, isStart, kept, savedAt } = phase;
    const { version, locked } = server.getState();
    return (
      <RestorePrompt
        productionId={productionId}
        kept={kept}
        savedAt={savedAt}
        serverVersion={version}
        isLocked={locked}
        // 지금 서버 판 위에서 이어 간다. 그 사이 바뀌었으면 저장이 그 내용을 덮는다고 물은 뒤다
        onResume={() => setPhase({ kind: 'edit', store: createEditorStore(kept.doc, version, false, { isUnsaved: true }) })}
        onDiscard={() => {
          if (session.current && session.current !== 'in-use') void session.current.autosave.clear();
          setPhase({ kind: isStart ? 'start' : 'edit', store: server });
        }}
      />
    );
  }
  if (phase.kind === 'start') {
    const { store } = phase;
    return <StartCards store={store} productionId={productionId} onStarted={() => setPhase({ kind: 'edit', store })} onCreated={() => void productionChanged(queryClient, productionId)} onNotFound={onNotFound} />;
  }
  return (
    <>
      <AutosaveNote store={phase.store} session={session.current} />
      <Workspace store={phase.store} productionId={productionId} onNotFound={onNotFound} />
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
