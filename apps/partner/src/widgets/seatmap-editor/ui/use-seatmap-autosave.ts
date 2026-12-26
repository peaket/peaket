'use client';
// 편집이 바뀔 때마다 자동 저장할 내용을 갈아 둔다. 쓰는 때는 useAutosave가 정한다(ADR-0607 결정 2).
import { useEffect } from 'react';
import { TRACE_KEY } from '@/entities/seatmap';
import type { DraftAutosave } from '@/features/partner-draft';
import type { EditorStore } from '../model/store';

/** 공연의 배치본: 서버에 저장했거나 모두 되돌려 저장할 것이 없어지면 자동 저장도 지운다. 밑그림은 다음에 고칠 때 쓰게 남긴다 */
export function useKeepUnsaved(store: EditorStore, autosave: DraftAutosave): void {
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.rev === prev.rev) return;
        if (s.changes > 0) autosave.change({ seatmap: { doc: s.doc, version: s.version } });
        else if (s.trace) autosave.change({ seatmap: undefined });
        else void autosave.clear();
      }),
    [store, autosave],
  );
}

/** 등록 전 초안: 바뀐 문서를 초안의 좌석맵 칸에 둔다 */
export function useKeepDraft(store: EditorStore, autosave: DraftAutosave): void {
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.rev !== prev.rev) autosave.change({ seatmap: { doc: s.doc, version: 0 } });
      }),
    [store, autosave],
  );
}

/** 밑그림의 자리와 고른 파일 */
export function useKeepTrace(store: EditorStore, autosave: DraftAutosave): void {
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.trace !== prev.trace && s.trace !== (autosave.value().trace ?? null)) autosave.change({ trace: s.trace ?? undefined });
        if (s.traceFile && s.traceFile !== autosave.fileOf(TRACE_KEY)) void autosave.putFile(TRACE_KEY, s.traceFile);
        if (!s.trace && prev.trace) void autosave.removeFile(TRACE_KEY);
      }),
    [store, autosave],
  );
}
