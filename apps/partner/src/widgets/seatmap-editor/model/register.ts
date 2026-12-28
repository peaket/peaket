// 공연을 등록하면서 초안의 좌석맵을 함께 보낸다(ADR-0637). 등록 화면이 [공연 등록]을 누를 때 늦게 싣는다.
import type { EditorDoc } from '../../../entities/seatmap/index.ts';
import { saveBlockers, saveBody, sectionsInOrder } from './doc.ts';
import { failedAnswer, fieldLabel } from './save-answer.ts';
import { BodyTooLarge, failureOf, SAVE_TIMEOUT_MS, saveSeatmap, type ApiDeps } from './seatmap-api.ts';

export { SAVE_TIMEOUT_MS };
export type SeatmapSaved = { ok: true } | { ok: false; message: string };

/** 등록 본문의 seatmap 칸. 새 공연이라 판은 0이다 */
export const firstSeatmapBody = (doc: EditorDoc) => saveBody(doc, 0);

/** 저장할 수 없는 까닭(가격이 빈 등급 등). 없으면 빈 목록 */
export const seatmapProblems = (doc: EditorDoc): string[] => saveBlockers(doc, saveBody(doc, 0));

/** 오류 글에 자리를 적는 최대 개수 */
const PLACES_SHOWN = 3;

/** 좌석맵 때문에 등록하지 못했으면 그 까닭. 좌석맵 탓이 아니면 null */
export function seatmapRefusal(failure: { status: number; type: string; extensions: Record<string, unknown> }, doc: EditorDoc): string | null {
  const NOT_REGISTERED = '공연도 등록하지 않았습니다';
  switch (failure.type) {
    case 'seatmap-invalid': {
      const answer = failedAnswer(failure, Date.now());
      const rows = answer.kind === 'invalid' ? answer.rows : [];
      const names = sectionsInOrder(doc).map((s) => s.name);
      const places = rows.slice(0, PLACES_SHOWN).map((r) => `${fieldLabel(r.field, names)}: ${r.text}`);
      const more = rows.length > PLACES_SHOWN ? ` 외 ${rows.length - PLACES_SHOWN}곳` : '';
      return `좌석맵에 고칠 곳이 있어 ${NOT_REGISTERED}.${places.length > 0 ? ` ${places.join(' · ')}${more}` : ''}`;
    }
    case 'seatmap-publish-unavailable':
      return `좌석맵을 잠시 저장할 수 없어 ${NOT_REGISTERED}. 잠시 뒤 다시 눌러 주세요`;
    case 'feature-off':
      return `좌석맵 저장은 아직 열지 않은 기능이라 ${NOT_REGISTERED}`;
    default:
      return failure.status === 413 ? `좌석맵이 너무 커서 ${NOT_REGISTERED}. 좌석이나 구역을 줄여 주세요` : null;
  }
}

/**
 * 좌석맵 없이 등록만 끝난 옛 초안(ADR-0637 전)의 좌석맵을 첫 배치본으로 저장한다. 이미 배치본이 있다는 답(412)은 앞서 보낸 저장이
 * 닿았거나 그 뒤에 에디터에서 고친 것이다. 어느 쪽이든 초안으로 덮지 않고 저장된 것으로 본다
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
