// 공연을 등록하면서 초안의 좌석맵을 저장한다(ADR-0607 결정 8). 등록 화면이 [공연 등록]을 누를 때 늦게 싣는다.
import type { EditorDoc } from '../../../entities/seatmap/index.ts';
import { saveBlockers, saveBody } from './doc.ts';
import { failedAnswer } from './save-answer.ts';
import { BodyTooLarge, failureOf, saveSeatmap, type ApiDeps } from './seatmap-api.ts';

export type SeatmapSaved = { ok: true } | { ok: false; message: string };

/** 저장할 수 없는 까닭(가격이 빈 등급 등). 없으면 빈 목록 */
export const seatmapProblems = (doc: EditorDoc): string[] => saveBlockers(doc, saveBody(doc, 0));

/**
 * 방금 등록한 공연의 첫 배치본으로 저장한다. 이미 배치본이 있다는 답(412)은 앞서 보낸 저장이 닿았는데 답을 잃은 것이거나
 * 그 뒤에 에디터에서 고친 것이다. 어느 쪽이든 초안으로 덮지 않고 저장된 것으로 본다
 */
export async function saveFirstSeatmap(productionId: string, doc: EditorDoc, deps?: ApiDeps): Promise<SeatmapSaved> {
  try {
    await saveSeatmap(productionId, saveBody(doc, 0) as { layoutVersion: number } & Record<string, unknown>, deps);
    return { ok: true };
  } catch (e) {
    if (e instanceof BodyTooLarge) return { ok: false, message: '좌석맵이 너무 큽니다. 좌석이나 구역을 줄여 주세요' };
    const failure = await failureOf(e, Date.now(), deps);
    if (failure.status === 412) return { ok: true };
    const answer = failedAnswer(failure, Date.now());
    return { ok: false, message: 'text' in answer ? answer.text : '좌석맵을 저장하지 못했습니다' };
  }
}
