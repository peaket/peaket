'use client';
// 공연을 등록하기 전에 좌석맵을 만든다(위저드 3단계, ADR-0607 결정 1·7). 공연 ID가 없으므로 서버에 저장하지 않고 초안에만 둔다.
import { useState } from 'react';
import type { DraftAutosave } from '@/features/partner-draft';
import { docFromLayout } from '../model/doc';
import { createEditorStore } from '../model/store';
import { StartCards } from './StartCards';
import { useKeepDraft } from './use-seatmap-autosave';
import { Workspace } from './Workspace';

const nothing = () => {};

export default function DraftEditorApp({ autosave }: { autosave: DraftAutosave }) {
  const kept = autosave.value().seatmap;
  const [store] = useState(() => createEditorStore(kept?.doc ?? docFromLayout({}), 0, false));
  const [hasStarted, setHasStarted] = useState(kept !== undefined);
  useKeepDraft(store, autosave);
  if (!hasStarted) return <StartCards store={store} productionId={null} onStarted={() => setHasStarted(true)} />;
  return <Workspace store={store} productionId={null} onNotFound={nothing} />;
}
