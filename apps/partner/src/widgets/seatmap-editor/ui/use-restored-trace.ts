'use client';
// 초안에 남은 밑그림을 다시 깐다(ADR-0608 결정 2). 파일이 이 브라우저에 없으면 계정 초안에서 받는다. 받지 못하면 밑그림 칸이 다시 고르라고 알린다.
import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { TRACE_KEY } from '@/entities/seatmap';
import { accountDraftImageQuery, type DraftAutosave } from '@/features/partner-draft';
import type { EditorStore } from '../model/store';
import { decodeTrace } from './trace-image';

/** accountDraftId는 서버가 아는 초안 ID다(공연의 좌석맵 초안은 공연 ID) */
export function useRestoredTrace(store: EditorStore, autosave: DraftAutosave, accountDraftId: string): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const { trace } = autosave.value();
    // 자리만 있고 그림이 없으면 받는 중에 화면이 다시 붙은 것이다. 앞의 결과는 버려지므로 여기서 다시 받는다
    if (!trace || store.getState().traceImage) return;
    if (!store.getState().trace) store.getState().setTrace(trace);
    let isStale = false;
    const show = async () => {
      const file = autosave.fileOf(TRACE_KEY) ?? null;
      const image = await decodeTrace(file ?? (await queryClient.fetchQuery(accountDraftImageQuery(accountDraftId, TRACE_KEY))));
      // 받는 사이에 다른 배치도를 골랐으면 그것을 둔다
      if (isStale || store.getState().traceImage) image.close();
      else store.getState().setTraceImage(image, file);
    };
    show().catch(() => {});
    return () => {
      isStale = true;
    };
  }, [store, autosave, accountDraftId, queryClient]);
}
