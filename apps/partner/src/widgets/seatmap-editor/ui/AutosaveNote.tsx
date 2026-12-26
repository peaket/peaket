'use client';
// 좌석맵 편집의 자동 저장 상태(ADR-0607 결정 10). '저장함'은 서버 저장의 말이라 '이 브라우저에'를 늘 붙인다.
import { useAutosave, type DraftSession } from '@/features/partner-draft';
import type { EditorStore } from '../model/store';
import { useKeepUnsaved } from './use-seatmap-autosave';

const kstTime = (t: number) => new Date(t + 9 * 3_600_000).toISOString().slice(11, 16);

export function AutosaveNote({ store, session }: { store: EditorStore; session: DraftSession | 'in-use' | null }) {
  if (session === null) return null;
  if (session === 'in-use')
    return (
      <div className="banner banner-warning" role="status">
        <div className="banner-body">다른 탭에서 이 좌석맵을 고치고 있습니다. 이 탭의 변경은 자동 저장되지 않습니다.</div>
      </div>
    );
  return <KeptNote store={store} session={session} />;
}

function KeptNote({ store, session }: { store: EditorStore; session: DraftSession }) {
  useKeepUnsaved(store, session.autosave);
  const save = useAutosave(session.autosave);
  if (save.status === 'idle') return null;
  if (save.status === 'failed')
    return (
      <div className="banner banner-warning" role="status">
        <div className="banner-body">이 브라우저에 자동 저장하지 못했습니다. [좌석맵 저장]으로 서버에 저장해 주세요.</div>
      </div>
    );
  return (
    <p className="t-xs muted" role="status">
      {`이 브라우저에 자동 저장됨 ${kstTime(save.at)}`}
    </p>
  );
}
